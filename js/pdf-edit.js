/* =========================================
   pdf-edit.js — Edit teks langsung di PDF
   Baris lama ditutup warna latar, lalu teks baru ditulis di posisi yang sama.
   ========================================= */
'use strict';

const PdfEdit = (() => {
  const fresh = () => ({ file: null, pdf: null, page: 1, pages: {}, busy: false });
  let state = fresh();

  const $ = id => document.getElementById(id);
  const CSS_FONTS = { serif: '"Times New Roman", serif', monospace: 'Courier, monospace', 'sans-serif': 'Helvetica, Arial, sans-serif' };
  const PDF_FONTS = {
    'sans-serif': ['Helvetica', 'HelveticaBold'],
    serif: ['TimesRoman', 'TimesRomanBold'],
    monospace: ['Courier', 'CourierBold']
  };

  const _changed = line => line.value !== line.text;
  const _allLines = () => Object.values(state.pages).flatMap(p => p.lines);

  function _error(err) {
    const msg = err?.name === 'PasswordException' || /encrypted|password/i.test(err?.message || '')
      ? 'PDF dilindungi kata sandi; buka proteksi terlebih dahulu.'
      : err?.message || String(err);
    Swal.fire('Error', msg, 'error');
  }

  async function _confirmDiscard() {
    if (!_allLines().some(_changed)) return true;
    const res = await Swal.fire({ title: 'Buang editan?', text: 'Perubahan yang belum diunduh akan hilang.', icon: 'warning', showCancelButton: true, confirmButtonText: 'Ya, buang', cancelButtonText: 'Batal' });
    return res.isConfirmed;
  }

  async function upload(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file || state.busy) return;
    const check = window.validatePdfFile(file);
    if (!check.valid) { Swal.fire('Error', check.error, 'error'); return; }
    if (!(await _confirmDiscard())) return;

    try {
      const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      if (state.pdf) state.pdf.destroy();
      state = { ...fresh(), file, pdf };
    } catch (err) { _error(err); return; }
    window.showToolbox('page-pdf-edit');
    $('editDropzone').style.display = 'none';
    $('editWorkspace').classList.add('show');
    await _showPage(1);
  }

  // Warna latar = warna terbanyak di tepi kotak; warna teks = piksel paling kontras di dalamnya
  function _colors(ctx, box) {
    const x = Math.max(0, Math.floor(box.x)), y = Math.max(0, Math.floor(box.y));
    const w = Math.max(1, Math.min(ctx.canvas.width - x, Math.ceil(box.w)));
    const h = Math.max(1, Math.min(ctx.canvas.height - y, Math.ceil(box.h)));
    const px = ctx.getImageData(x, y, w, h).data;
    const rgb = i => [px[i], px[i + 1], px[i + 2]];
    const counts = new Map();
    for (let row = 0; row < h; row++) {
      for (let col = 0; col < w; col++) {
        if (row && row < h - 1 && col && col < w - 1) continue;
        const key = rgb((row * w + col) * 4).join();
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
    const bg = [...counts].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number);
    let fg = bg, far = 0;
    for (let i = 0; i < px.length; i += 4) {
      const d = Math.abs(px[i] - bg[0]) + Math.abs(px[i + 1] - bg[1]) + Math.abs(px[i + 2] - bg[2]);
      if (d > far) { far = d; fg = rgb(i); }
    }
    return { bg, fg: far > 60 ? fg : [0, 0, 0] };
  }

  // Baris dari lapisan teks PDF; potongan yang berjauhan (kolom tabel) tetap terpisah
  async function _textLines(page, vp) {
    const content = await page.getTextContent();
    const lines = [];
    for (const item of content.items) {
      if (!item.str?.trim()) continue;
      const t = pdfjsLib.Util.transform(vp.transform, item.transform);
      if (Math.abs(t[1]) > 0.01 || t[0] <= 0) continue; // teks miring tidak didukung
      const size = Math.hypot(t[2], t[3]);
      const x = t[4], base = t[5], w = item.width * vp.scale;
      const prev = lines[lines.length - 1];
      const gap = prev ? x - (prev.x + prev.w) : 0;
      if (prev && Math.abs(prev.base - base) < size * 0.3 && Math.abs(prev.size - size) < size * 0.15 && gap > -size * 0.5 && gap < size) {
        if (gap > size * 0.15 && !/\s$/.test(prev.text) && !/^\s/.test(item.str)) prev.text += ' ';
        prev.text += item.str;
        prev.w = x + w - prev.x;
        continue;
      }
      let name = '';
      try { name = page.commonObjs.get(item.fontName)?.name || ''; } catch { /* font belum dimuat */ }
      lines.push({
        text: item.str, x, base, w, size,
        family: content.styles[item.fontName]?.fontFamily || 'sans-serif',
        bold: /bold|black|heavy/i.test(name)
      });
    }
    return lines.map(l => ({ ...l, box: { x: l.x - 1, y: l.base - l.size * 0.95, w: l.w + 2, h: l.size * 1.23 } }));
  }

  // Halaman scan: posisi baris didapat dari OCR
  async function _ocrLines(canvas) {
    if (!window.Tesseract) throw new Error('Library OCR gagal dimuat. Periksa koneksi internet lalu muat ulang halaman.');
    const worker = await Tesseract.createWorker($('editLang').value, 1, { errorHandler: () => {} });
    try {
      const { data } = await worker.recognize(canvas, {}, { blocks: true });
      const measure = document.createElement('canvas').getContext('2d');
      measure.font = '100px Helvetica, Arial, sans-serif';
      return (data.blocks || []).flatMap(b => b.paragraphs).flatMap(p => p.lines)
        .filter(l => l.text.trim() && l.confidence > 30)
        .map(l => {
          const { x0, y0, x1, y1 } = l.bbox;
          const text = l.text.trim(), h = y1 - y0, w = x1 - x0;
          // Ukuran huruf dicocokkan dari lebar baris asli
          const size = Math.min(h * 1.4, Math.max(h * 0.6, w / measure.measureText(text).width * 100));
          const base = l.baseline ? (l.baseline.y0 + l.baseline.y1) / 2 : y1 - h * 0.2;
          return { text, x: x0, base, w, size, family: 'sans-serif', bold: false, box: { x: x0 - 2, y: y0 - 2, w: w + 4, h: h + 4 } };
        });
    } finally { worker.terminate(); }
  }

  async function _showPage(n) {
    state.busy = true;
    window.showLoader('editLoader'); window.setLoaderText('editLoaderText', `Memuat halaman ${n}...`);
    $('editStage').replaceChildren();
    try {
      const page = await state.pdf.getPage(n);
      const unit = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: Math.min(3, 3000 / Math.max(unit.width, unit.height)) });
      const canvas = document.createElement('canvas');
      canvas.width = vp.width; canvas.height = vp.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      await page.render({ canvasContext: ctx, viewport: vp }).promise;

      if (!state.pages[n]) {
        let lines = await _textLines(page, vp);
        const scanned = !lines.length;
        if (scanned) {
          window.setLoaderText('editLoaderText', 'Halaman scan, membaca teks dengan OCR...');
          lines = await _ocrLines(canvas);
        }
        lines.forEach(l => Object.assign(l, _colors(ctx, l.box), { value: l.text }));
        state.pages[n] = { vp, lines, scanned };
      }
      state.page = n;
      _render(canvas);
    } catch (err) { _error(err); }
    finally { state.busy = false; window.hideLoader('editLoader'); }
  }

  function _render(canvas) {
    const { vp, lines, scanned } = state.pages[state.page];
    const pct = (v, total) => `${v / total * 100}%`;
    canvas.style.cssText = 'display:block;width:100%';
    const measure = canvas.getContext('2d');
    // Kotak editor melebar mengikuti teks pengganti yang lebih panjang
    const fit = (input, line) => {
      measure.font = `${line.bold ? 700 : 400} 100px ${input.style.fontFamily}`;
      const ratio = measure.measureText(line.value).width / (measure.measureText(line.text).width || 1);
      input.style.width = pct(line.box.w * Math.max(1, ratio), vp.width);
    };
    const inputs = lines.map(line => {
      const input = document.createElement('input');
      input.className = 'edit-line';
      input.value = line.value;
      input.spellcheck = false;
      input.setAttribute('aria-label', `Edit teks: ${line.text}`);
      Object.assign(input.style, {
        left: pct(line.box.x, vp.width), top: pct(line.box.y, vp.height),
        width: pct(line.box.w, vp.width), height: pct(line.box.h, vp.height),
        fontSize: `${line.size / vp.width * 100}cqw`,
        fontFamily: CSS_FONTS[line.family] || CSS_FONTS['sans-serif'],
        fontWeight: line.bold ? '700' : '400'
      });
      input.style.setProperty('--bg', `rgb(${line.bg})`);
      input.style.setProperty('--fg', `rgb(${line.fg})`);
      input.classList.toggle('changed', _changed(line));
      fit(input, line);
      input.oninput = () => {
        line.value = input.value;
        fit(input, line);
        input.classList.toggle('changed', _changed(line));
        _updateButtons();
      };
      return input;
    });
    $('editStage').replaceChildren(canvas, ...inputs);
    $('editNote').textContent = !lines.length
      ? 'Tidak ada teks yang terbaca di halaman ini.'
      : scanned ? 'Halaman scan: teks dibaca dengan OCR, periksa ejaannya sebelum mengedit.' : 'Klik teks di halaman untuk mengedit.';
    $('editPageTxt').textContent = `${state.page} / ${state.pdf.numPages}`;
    _updateButtons();
  }

  function _updateButtons() {
    $('btnEditPrev').disabled = state.page <= 1;
    $('btnEditNext').disabled = !state.pdf || state.page >= state.pdf.numPages;
    $('btnEditDownload').disabled = !_allLines().some(_changed);
  }

  function go(step) {
    const n = state.page + step;
    if (!state.busy && n >= 1 && n <= state.pdf.numPages) _showPage(n);
  }

  async function process() {
    if (state.busy || !state.file) return;
    state.busy = true;
    window.showLoader('editLoader'); window.setLoaderText('editLoaderText', 'Menyimpan perubahan...');
    try {
      const doc = await PDFLib.PDFDocument.load(await state.file.arrayBuffer());
      const pages = doc.getPages();
      const fonts = {};
      const color = c => PDFLib.rgb(c[0] / 255, c[1] / 255, c[2] / 255);
      for (const [n, { vp, lines }] of Object.entries(state.pages)) {
        const page = pages[n - 1];
        for (const line of lines.filter(_changed)) {
          const name = (PDF_FONTS[line.family] || PDF_FONTS['sans-serif'])[line.bold ? 1 : 0];
          fonts[name] ||= await doc.embedFont(PDFLib.StandardFonts[name]);
          const [ax, ay] = vp.convertToPdfPoint(line.box.x, line.box.y);
          const [bx, by] = vp.convertToPdfPoint(line.box.x + line.box.w, line.box.y + line.box.h);
          page.drawRectangle({ x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay), color: color(line.bg) });
          if (!line.value) continue;
          const [x, y] = vp.convertToPdfPoint(line.x, line.base);
          try {
            page.drawText(line.value, { x, y, size: line.size / vp.scale, font: fonts[name], color: color(line.fg), rotate: PDFLib.degrees(vp.rotation) });
          } catch (err) {
            if (/cannot encode/i.test(err.message)) throw new Error(`Halaman ${n}: "${line.value}" berisi karakter yang tidak didukung font PDF standar (mis. emoji atau aksara non-Latin).`);
            throw err;
          }
        }
      }
      const out = await doc.save();
      window.triggerDownloadModal(state.file.name.replace(/\.pdf$/i, '') + '_edited', URL.createObjectURL(new Blob([out], { type: 'application/pdf' })), '.pdf', out);
    } catch (err) { _error(err); }
    finally { state.busy = false; window.hideLoader('editLoader'); }
  }

  async function clear() {
    if (state.busy || !(await _confirmDiscard())) return;
    if (state.pdf) state.pdf.destroy();
    state = fresh();
    window.showHero('page-pdf-edit');
    $('editDropzone').style.display = '';
    $('editWorkspace').classList.remove('show');
    $('editStage').replaceChildren();
    $('btnEditDownload').disabled = true;
  }

  return { upload, go, process, clear };
})();

window.PdfEdit = PdfEdit;
