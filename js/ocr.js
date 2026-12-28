/* =========================================
   ocr.js — OCR gambar & PDF (Tesseract.js)
   ========================================= */
'use strict';

const Ocr = (() => {
  let file = null;
  let job = null; // { worker, cancelled, abort }

  const $ = id => document.getElementById(id);

  function upload(e) {
    const picked = e.target.files[0];
    e.target.value = '';
    if (!picked) return;
    const isPdf = picked.type === 'application/pdf' || /\.pdf$/i.test(picked.name);
    const check = isPdf ? window.validatePdfFile(picked) : window.validateImageFile(picked);
    if (!check.valid) { Swal.fire('Error', check.error, 'error'); return; }

    file = picked;
    window.showToolbox('page-ocr');
    $('ocrDropzone').style.display = 'none';
    $('ocrWorkspace').classList.add('show');
    $('ocrFileName').textContent = file.name;
    _setResult('');
    $('btnOcrProcess').disabled = false;
  }

  function _setResult(text) {
    $('ocrResult').value = text;
    $('btnOcrCopy').disabled = !text;
    $('btnOcrDownload').disabled = !text;
  }

  async function _imageToCanvas(source) {
    const bmp = await createImageBitmap(source);
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width; canvas.height = bmp.height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; // PNG transparan jangan jadi hitam
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    return canvas;
  }

  async function _pageToCanvas(pdf, n) {
    const page = await pdf.getPage(n);
    const base = page.getViewport({ scale: 1 });
    // ~216 DPI, dibatasi agar halaman besar tidak menghabiskan memori
    const vp = page.getViewport({ scale: Math.min(3, 3000 / Math.max(base.width, base.height)) });
    const canvas = document.createElement('canvas');
    canvas.width = vp.width; canvas.height = vp.height;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    return canvas;
  }

  async function process() {
    if (!file || job) return;
    const current = { worker: null, cancelled: false, abort: null };
    // Worker yang di-terminate tidak menyelesaikan promise-nya, jadi batal harus di-race
    const aborted = new Promise((_, reject) => { current.abort = () => reject(new Error('cancelled')); });
    aborted.catch(() => {});
    const step = promise => Promise.race([promise, aborted]);
    job = current;

    let label = 'Menyiapkan OCR (unduhan pertama bisa agak lama)...';
    const status = text => window.setLoaderText('ocrLoaderText', text);
    _setResult('');
    window.showLoader('ocrLoader'); status(label);
    const texts = [];
    let pdf = null;
    try {
      if (!window.Tesseract) throw new Error('Library OCR gagal dimuat. Periksa koneksi internet lalu muat ulang halaman.');
      const created = Tesseract.createWorker($('ocrLang').value, 1, {
        logger: m => {
          if (!current.cancelled && m.status === 'recognizing text') status(`${label} ${Math.round(m.progress * 100)}%`);
        },
        errorHandler: () => {}
      });
      // Simpan worker walau dibatalkan saat masih inisialisasi, supaya tetap dihentikan
      created.then(w => { if (current.cancelled) w.terminate(); else current.worker = w; }, () => {});
      const worker = await step(created);

      const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
      if (isPdf) pdf = await step(pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise);
      const total = pdf ? pdf.numPages : 1;
      for (let i = 1; i <= total; i++) {
        label = pdf ? `Membaca halaman ${i}/${total}...` : 'Membaca gambar...';
        status(label);
        const canvas = await step(pdf ? _pageToCanvas(pdf, i) : _imageToCanvas(file));
        const { data } = await step(worker.recognize(canvas));
        canvas.width = canvas.height = 0; // lepaskan memori
        const text = data.text.trim();
        texts.push(total > 1 ? `--- Halaman ${i} ---\n${text}` : text);
        _setResult(texts.join('\n\n'));
      }
      if (!$('ocrResult').value) Swal.fire('Info', 'Tidak ada teks yang terbaca.', 'info');
    } catch (err) {
      if (!current.cancelled) {
        const msg = err?.name === 'PasswordException'
          ? 'PDF dilindungi kata sandi; buka proteksi terlebih dahulu.'
          : err?.message || String(err) || 'Terjadi kesalahan';
        Swal.fire('Error', msg, 'error');
      }
    } finally {
      if (current.worker) current.worker.terminate();
      if (pdf) pdf.destroy();
      job = null;
      window.hideLoader('ocrLoader');
    }
  }

  // Teks halaman yang sudah selesai tetap ditampilkan
  function cancel() {
    if (!job) return;
    job.cancelled = true;
    job.abort();
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText($('ocrResult').value);
      Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Teks disalin', showConfirmButton: false, timer: 1500 });
    } catch {
      $('ocrResult').select();
      Swal.fire('Info', 'Tidak bisa menyalin otomatis. Teks sudah dipilih, tekan Ctrl/Cmd+C.', 'info');
    }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([$('ocrResult').value], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name.replace(/\.[^.]+$/, '') + '.txt';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function clear() {
    cancel();
    file = null;
    window.showHero('page-ocr');
    $('ocrDropzone').style.display = '';
    $('ocrWorkspace').classList.remove('show');
    $('btnOcrProcess').disabled = true;
    _setResult('');
  }

  return { upload, process, cancel, copy, download, clear };
})();

window.Ocr = Ocr;
