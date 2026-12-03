# 🏢 Kantor Digital

Kantor isometrik 2.5D di browser. Setiap **divisi niche** punya ruangan sendiri dengan empat staf AI yang bisa kamu tonton bekerja:

| Stasiun | Staf | Hasil |
|---|---|---|
| 💡 Brainstorm | Ideator | `01-ide.md`: ide terbaik + hook |
| ✍️ Script | Penulis | `02-script.md`: naskah per adegan |
| 🎬 Studio | Sutradara (skill **Lemo-Opuscar**) | `final.mp4`: film animasi + narasi + musik |
| ✅ QC | Editor | `04-publikasi.md`: status QC, judul, deskripsi, tag, teks thumbnail |

Di tengah gedung ada **👑 Ruang CEO**, pusat semua divisi:
- **Aturan Do & Don't**: berlaku untuk semua niche atau satu niche saja. Aturan ini disertakan ke prompt setiap staf, dan Editor QC memeriksa kepatuhannya (`STATUS: PERLU PERBAIKAN` jika ada yang dilanggar). Salinan aturan yang dipakai tersimpan sebagai `aturan-ceo.md` di setiap folder video. Aturan bisa dijeda tanpa dihapus.
- **Kelola niche/divisi**: tambah, ubah, hapus, dan isi kanal YouTube tiap divisi.
- **Analitik YouTube**: tempatnya sudah disiapkan, tetapi belum terhubung ke data mana pun.

**Klik karakter untuk memberi arahan langsung.** Setiap staf (Ideator, Penulis, Sutradara, Editor) bisa diajak bicara:
- **Arahan untuk satu video**: dititipkan dan dipakai saat video itu tiba di meja staf tersebut. Kalau tahapnya sedang berjalan atau sudah lewat, pilih **Kerjakan ulang dari tahap ini**. Staf mengulang tahapnya dengan arahanmu, lalu tahap sesudahnya ikut diperbarui. Versi lama disimpan di `versi-lama/<waktu>/`.
- **Arahan tetap**: dipakai staf itu untuk semua video baru di divisinya.
- Di kantor, memo 📨 terbang dari meja CEO ke staf, lalu staf menjawab "Siap, CEO!". Ikon 📌 menandai staf yang punya arahan tetap, dan 📝 menandai video yang punya arahan khusus.

Kamu cukup memilih divisi, memberi arahan topik (atau mengosongkannya), lalu klik **Kerjakan**. Staf mengambil berkas dari kotak masuk, membawanya ke meja berikutnya, dan gelembung di atas kepala mereka menampilkan apa yang sedang dikerjakan Claude Code saat itu. Video yang sudah jadi bisa diputar dan diunduh dari panel.

Server tidak memerlukan dependency npm (cukup Node 20+). Semua pekerjaan AI dijalankan oleh **Claude Code** di server (`claude -p … --output-format stream-json`).

---

## 1. Coba dulu di komputer sendiri (mode simulasi)

```bash
cd kantor-digital
npm run demo          # = MOCK_MODE=1 ALLOW_NO_AUTH=1 node server.js
```
Buka http://127.0.0.1:8787, buat 2–3 divisi, lalu kirim perintah. Di mode simulasi, staf bergerak dan file contoh dibuat tanpa memanggil Claude. Video contoh membutuhkan ffmpeg.

---

## 2. Pasang di VPS

Contoh ini untuk Ubuntu 22.04 atau 24.04. Jalankan sebagai user yang punya sudo.

### 2.1 Swap (penting untuk VPS 2–4 GB)
Render Lemo-Opuscar cukup berat. Tambahkan swap 4 GB:
```bash
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

### 2.2 Paket sistem
```bash
sudo apt update
sudo apt install -y git curl xz-utils python3 python3-venv nginx
# Node 20+ (contoh lewat NodeSource)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
python3 --version   # Lemo-Opuscar butuh Python 3.11+ (Ubuntu 24.04 sudah 3.12)
```

**ffmpeg 7+:** ffmpeg bawaan Ubuntu 24.04 (6.1) terlalu lama untuk Lemo-Opuscar. Pasang build statis:
```bash
cd /tmp
curl -LO https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz
tar xf ffmpeg-release-amd64-static.tar.xz
sudo cp ffmpeg-*-amd64-static/ffmpeg ffmpeg-*-amd64-static/ffprobe /usr/local/bin/
ffmpeg -version | head -1    # pastikan versi 7 atau lebih baru
```

### 2.3 User khusus `kantor`
Agen berjalan dengan `--dangerously-skip-permissions`, artinya Claude boleh menjalankan perintah apa pun **sebagai user ini**. Karena itu:
- jangan jalankan sebagai root (Claude Code juga menolak mode ini untuk root);
- jangan beri user ini akses sudo;
- jangan simpan rahasia lain di folder home-nya.
```bash
sudo adduser --disabled-password --gecos "" kantor
sudo -iu kantor
```

### 2.4 Claude Code + login (sebagai user `kantor`)
```bash
mkdir -p ~/.npm-global && npm config set prefix ~/.npm-global
echo 'export PATH=$HOME/.npm-global/bin:$HOME/.local/bin:$PATH' >> ~/.bashrc && source ~/.bashrc
npm install -g @anthropic-ai/claude-code
claude          # login dengan akun Claude-mu, ikuti petunjuk di layar, lalu keluar (/exit)
```
Alternatif untuk server tanpa browser: jalankan `claude setup-token`, lalu isi token yang dihasilkan ke `CLAUDE_CODE_OAUTH_TOKEN` di file `.env`.

Uji apakah Claude Code bisa berjalan headless:
```bash
claude -p "jawab: halo" --output-format stream-json --verbose --max-turns 1
```

### 2.5 Pasang Lemo-Opuscar (sebagai user `kantor`)
```bash
claude plugin marketplace add lemomo-ai/lemo-opuscar
claude plugin install lemo-opuscar@lemolab
```
Sumbernya ada di https://github.com/lemomo-ai/lemo-opuscar. Baca dulu sebelum memasang. Beberapa gaya Lemo-Opuscar membutuhkan generator gambar tambahan. Pilih gaya yang tidak membutuhkannya, atau kosongkan kolom gaya agar Sutradara memilih sendiri.

### 2.6 Pasang aplikasi (sebagai user `kantor`)
```bash
cd ~
# salin folder kantor-digital ke sini (scp/rsync/git), lalu:
cd ~/kantor-digital
cp .env.example .env
sed -i "s/^ACCESS_TOKEN=.*/ACCESS_TOKEN=$(openssl rand -hex 24)/" .env
grep ACCESS_TOKEN .env      # simpan token ini untuk login
npm start                   # uji, lalu Ctrl+C
exit                        # kembali ke user sudo
```
Jika port 8787 sudah dipakai aplikasi lain di VPS, ubah `PORT` di `.env` dan di konfigurasi nginx.

### 2.7 Jalankan otomatis dengan systemd
```bash
sudo cp /home/kantor/kantor-digital/deploy/kantor-digital.service /etc/systemd/system/
# cek path node & claude: sudo -iu kantor which node claude  → sesuaikan baris PATH/ExecStart
sudo systemctl daemon-reload
sudo systemctl enable --now kantor-digital
sudo journalctl -u kantor-digital -f      # lihat log
```

### 2.8 Domain + HTTPS (nginx)
```bash
sudo cp /home/kantor/kantor-digital/deploy/nginx-kantor.conf /etc/nginx/sites-available/kantor
sudo nano /etc/nginx/sites-available/kantor     # ganti server_name
sudo ln -s /etc/nginx/sites-available/kantor /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d kantor.domainmu.com
```
Setelah HTTPS aktif, isi `COOKIE_SECURE=1` di `.env`, lalu `sudo systemctl restart kantor-digital`.

---

## 3. Cara pakai
1. Tab **👑 Ruang CEO** → **＋ Divisi baru** (di bagian Niche / Divisi). Isi nama, niche, penonton, format (9:16 Shorts / 16:9), durasi, warna ruang, gaya Lemo-Opuscar (opsional), dan catatan gaya kanal.
2. Tab **Perintah** → pilih divisi → isi arahan topik (atau kosongkan) → jumlah video → **Kerjakan**.
3. Tonton prosesnya di kantor. Klik staf atau berkas untuk membuka detail: tahap, log, file, dan pemutar video.
4. Saat melihat sesuatu yang boleh/tidak boleh di konten, tambahkan di **Ruang CEO → Aturan Do & Don't**. Aturan berlaku mulai tahap berikutnya yang dimulai.
5. Jika ada tahap yang gagal (misalnya batas pemakaian Claude habis), klik **Ulangi**. Pekerjaan dilanjutkan dari tahap yang gagal, tanpa mengulang dari awal.

Semua hasil tersimpan di `data/jobs/<divisi>/<tanggal-id>/`.

### Ruang Server, Asisten, dan papan reklame
- **🖥️ Ruang Server** (sudut belakang gedung, atau tab **Server**) menampilkan CPU, RAM, swap, disk, dan load. Ruangan ini juga memisahkan beban **kantor** (server, agen Claude, render, ffmpeg) dari **proses lain** di mesin yang sama, sehingga terlihat apakah kantor mengganggu service lain. Peringatan muncul jika RAM/swap/disk hampir penuh atau CPU penuh terus-menerus.
- **Pemakaian Claude per sesi:** setiap tahap staf dan setiap pertanyaan ke asisten dicatat (token masuk/keluar/cache, langkah, durasi, model, estimasi biaya), lengkap dengan rekap harian dan tanggal berakhirnya login Claude Code.
- **🤖 Asisten CEO** (karakter ungu di Ruang CEO, atau tab **Asisten**) bisa diajak berdiskusi tentang apa pun di kantor. Ia membaca ringkasan kantor dan berkas video. Ia berjalan **hanya dengan alat baca** (`--restricted --tools Read,Glob,Grep --strict-mcp-config`), terbatas di folder data, dan tidak bisa mengubah apa pun.
- **Papan reklame digital** di belakang gedung menampilkan nama perusahaan dan slogan. Ubah lewat **Ruang CEO → Identitas perusahaan**, atau klik papannya.

Pengaturan tambahan di `.env` (semuanya opsional):
```
MONITOR_SERVICES=nginx,mysql   # service systemd lain di VPS yang ikut dipantau (Linux)
MONITOR_INTERVAL_SEC=5         # interval sampel Ruang Server
ASSISTANT_MODEL=               # model khusus asisten, misal claude-sonnet-5-5 agar lebih hemat
TIMEOUT_ASSISTANT_MIN=6
MAX_TURNS_ASSISTANT=20
```

## 4. Yang perlu diketahui
- **Waktu & kuota:** satu film Lemo-Opuscar bisa makan 30–60 menit dan banyak token. Langganan Claude punya batas pemakaian. Jika batas tercapai, tahap akan gagal dan bisa diulang nanti. Angka "≈ $" di panel adalah estimasi dari Claude Code, bukan tagihan.
- **VPS kecil:** default-nya hanya satu tahap Studio dan maksimal dua tahap berjalan bersamaan. Untuk VPS 2 GB, isi `MAX_TOTAL_CONCURRENCY=1`. Pekerjaan lain menunggu giliran (ikon ⏳).
- **Tampilan hanya untuk memantau:** animasi kantor digambar di browser yang membukanya (dibatasi ±30 fps, berhenti saat tab disembunyikan). Server hanya mengirim perubahan status lewat SSE. Membuka atau menutup halaman tidak memengaruhi pekerjaan agen.
- **Mengubah cara kerja staf:** semua prompt ada di `lib/stages.js`.
- **Server restart:** tahap yang sedang berjalan ditandai gagal. Klik **Ulangi** untuk melanjutkannya.
- **Belum termasuk:** upload otomatis ke YouTube. File `04-publikasi.md` sudah berisi judul, deskripsi, dan tag yang siap disalin.

## 5. Struktur
```
server.js            HTTP + login + SSE realtime + API
lib/orchestrator.js  antrean & alur tahap
lib/runner.js        menjalankan Claude Code (atau simulator)
lib/stages.js        definisi tahap & prompt staf
public/office.js     renderer kantor isometrik (canvas)
public/app.js        panel kontrol
deploy/              contoh systemd & nginx
```
