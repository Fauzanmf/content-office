# Berkontribusi

Terima kasih sudah mau membantu. Alurnya:

1. **Fork** repo ini, buat branch dari `main`.
2. Jalankan tes sebelum mengirim: `npm test`. Untuk mencoba tampilan tanpa Claude: `npm run demo`.
3. Kirim **pull request** ke `main`. CI menjalankan cek sintaks dan tes otomatis.
4. Pemilik repo me-review lalu merge. Workflow dari kontributor baru perlu disetujui dulu sebelum berjalan.

## Aturan

- **Tanpa dependency npm.** Server sengaja ditulis dengan Node.js murni. PR yang menambah
  dependency perlu didiskusikan dulu di issue.
- **Jangan commit rahasia atau data:** `.env`, folder `data/`, token, kunci API. Tambahkan
  pengaturan baru ke `.env.example` dengan nilai kosong dan jelaskan di README bagian 8.
- **Perubahan di `.github/`, `deploy/`, `package.json`, `server.js`, dan `lib/secrets.js`**
  di-review lebih ketat karena memengaruhi server produksi atau penyimpanan rahasia.
  Jelaskan alasannya di deskripsi PR.
- Ikuti **konvensi tampilan** di README bagian 10 dan arah desain di [DESIGN.md](DESIGN.md) untuk perubahan
  di `public/`. Perubahan UI harus lolos "UI Skill Checklist" skill `antislop-ui`
  (salinannya di `.claude/skills/antislop-ui/`; Claude Code memuatnya sesuai [CLAUDE.md](CLAUDE.md)).
  Cantumkan hasil cek di deskripsi PR, termasuk tampilan di lebar sempit.
- Satu PR untuk satu perubahan. Sertakan tes untuk logika baru di `lib/`.

## Celah keamanan

Jangan lewat issue atau PR publik. Ikuti [SECURITY.md](SECURITY.md).

## Rilis

Merge ke `main` **tidak** langsung men-deploy. Pemilik repo membuat tag rilis (`v1.2.3`)
setelah `main` dianggap siap. Lisensi kontribusi mengikuti [MIT](LICENSE).
