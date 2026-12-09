# Panduan untuk Claude di repo ini

Berlaku untuk siapa pun (pemilik maupun kontributor) yang memakai Claude Code di repo ini.

## Perubahan UI wajib memakai skill antislop-ui

Setiap pekerjaan yang menyentuh tampilan (`public/app.js`, `public/office.js`,
`public/style.css`, `public/index.html`, teks yang tampil di layar, atau teks aktivitas
job di `lib/`) harus mengikuti aturan **antislop-ui**.

1. Muat skill `antislop-ui` sebelum menulis atau mengubah UI. Salinannya ada di repo ini:
   [.claude/skills/antislop-ui/SKILL.md](.claude/skills/antislop-ui/SKILL.md).
2. Baca [DESIGN.md](DESIGN.md). Itu arah desain proyek ini; skill dipakai sebagai penyaring
   di atasnya. Perubahan UI tanpa membaca arah desain dianggap draf, bukan hasil akhir.
3. Sebelum menyatakan UI selesai, jalankan "UI Skill Checklist" di akhir `SKILL.md` dan
   cek hasilnya di browser, termasuk lebar sempit (sekitar 400 px) dan navigasi keyboard.
   Laporkan yang gagal; jangan menyebut sudah dicek bila belum.
4. Konvensi tampilan di [README.md](README.md) bagian 10 tetap berlaku: tanpa emoji atau
   panah dekoratif di tombol, judul, label, dan teks aktivitas.

Tinjauan PR yang mengubah UI memakai checklist yang sama.

## Aturan umum

- Tanpa dependency npm. Server ditulis dengan Node.js murni.
- Jangan commit `.env`, folder `data/`, token, atau kunci API.
- `npm test` harus lolos. Logika baru di `lib/` disertai tes di `test/`.
- Bahasa antarmuka dan dokumentasi: Indonesia.
- Tahap produksi dan prompt staf ada di `lib/stages.js`; urutan tahap di `STAGES` juga
  dipakai UI (`/api/state`) dan kanvas kantor (`STATIONS` di `public/office.js`). Ubah
  ketiganya bersama.
