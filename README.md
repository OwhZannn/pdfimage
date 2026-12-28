# PDF & Image Tools

Alat PDF dan gambar yang memproses file sepenuhnya di browser; file tidak diunggah ke server aplikasi.

## Jalankan

Jalankan melalui HTTP(S), bukan `file://`, agar PDF worker dan browser security policy bekerja konsisten:

```sh
python3 -m http.server 8080
```

Buka `http://localhost:8080`.

## OCR

Tool OCR membaca teks dari gambar (PNG, JPEG, WEBP) dan PDF (bahasa Indonesia/Inggris). File tidak diunggah; mesin OCR dan data bahasa diunduh dari CDN saat dipakai. Akurasi menurun untuk tulisan tangan, foto buram/miring, dan tabel rumit.

## Edit Teks PDF

Klik baris teks di halaman, ketik penggantinya, lalu simpan. Halaman tanpa lapisan teks (scan) dibaca dengan OCR. Teks lama hanya ditutup warna latar dan masih tersimpan di dalam file, jadi ini bukan alat redaksi. Font diganti dengan font PDF standar (karakter Latin saja), paragraf tidak menyesuaikan otomatis, dan teks miring tidak bisa diedit.

## Verifikasi

```sh
node tests.js
for file in js/*.js; do node --check "$file"; done
```

## Batasan PDF Compress

Fitur Compress PDF merender setiap halaman menjadi JPEG. Teks tidak lagi dapat dipilih/dicari; anotasi dan formulir dapat hilang, dan ukuran hasil pada PDF tertentu dapat lebih besar.
