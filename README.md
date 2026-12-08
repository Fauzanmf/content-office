# 🏢 Kantor Digital

Kantor isometrik 2.5D di browser. Setiap **divisi niche** punya ruangan sendiri dengan empat staf AI yang bisa kamu tonton bekerja:

| Stasiun | Staf | Hasil |
|---|---|---|
| 💡 Brainstorm | Ideator | `01-ide.md`: ide terbaik + hook |
| ✍️ Script | Penulis | `02-script.md`: naskah per adegan |
| 🎬 Studio | Sutradara (skill **Lemo-Opuscar**) | `final.mp4`: film animasi + narasi + musik |
| ✅ QC | Editor | `04-publikasi.md`: status QC, judul, deskripsi, tag, teks thumbnail |

Semua pekerjaan AI dijalankan oleh **[Claude Code](https://docs.claude.com/en/docs/claude-code)** di mesinmu sendiri (`claude -p … --output-format stream-json`). Server ditulis dengan Node.js murni, **tanpa dependency npm**.

> ⚠️ **Keamanan.** Agen staf berjalan dengan `--dangerously-skip-permissions`. Artinya Claude boleh menjalankan perintah apa pun sebagai user yang menjalankan server. Siapa pun yang memegang `ACCESS_TOKEN` bisa menyuruh agen bekerja di mesinmu. Jalankan server dengan user khusus tanpa sudo, pakai token acak yang panjang, dan aktifkan HTTPS jika diakses dari internet.

---

## Daftar isi
1. [Fitur](#1-fitur)
2. [Prasyarat](#2-prasyarat)
3. [Coba mode simulasi (tanpa Claude)](#3-coba-mode-simulasi-tanpa-claude)
4. [Jalankan sungguhan di komputer sendiri](#4-jalankan-sungguhan-di-komputer-sendiri)
5. [Pasang di VPS (Ubuntu)](#5-pasang-di-vps-ubuntu)
6. [Update](#6-update)
7. [Cara pakai](#7-cara-pakai)
8. [Pengaturan `.env`](#8-pengaturan-env)
9. [Troubleshooting](#9-troubleshooting)
10. [Struktur kode](#10-struktur-kode)
11. [Lisensi](#11-lisensi)

---

## 1. Fitur

- **Divisi niche:** tiap divisi punya ruangan, staf, warna, format (9:16 Shorts / 16:9), durasi, gaya visual, dan catatan gaya kanal sendiri.
- **👑 Ruang CEO** di tengah gedung:
  - **Aturan Do & Don't** untuk semua niche atau satu niche saja. Aturan disertakan ke prompt setiap staf, dan Editor QC memeriksa kepatuhannya (`STATUS: PERLU PERBAIKAN` jika ada yang dilanggar). Salinan aturan yang dipakai tersimpan sebagai `aturan-ceo.md` di setiap folder video. Aturan bisa dijeda tanpa dihapus.
  - **Kelola niche/divisi** dan kolom kanal YouTube tiap divisi. Panel analitik YouTube sudah disiapkan, tetapi belum terhubung ke data mana pun.
  - **Identitas perusahaan:** nama, slogan, dan warna yang tampil di papan reklame digital di belakang gedung.
- **Arahan langsung ke staf.** Klik karakter mana pun:
  - **Arahan untuk satu video** dipakai saat video itu tiba di meja staf tersebut. Kalau tahapnya sudah lewat, pilih **Kerjakan ulang dari tahap ini**. Tahap sesudahnya ikut diperbarui, dan versi lama disimpan di `versi-lama/<waktu>/`.
  - **Arahan tetap** dipakai staf itu untuk semua video baru di divisinya.
- **🤖 Asisten CEO** (karakter ungu di Ruang CEO): teman diskusi untuk saran apa pun tentang kantor. Ia membaca ringkasan kantor dan berkas video, tetapi berjalan **hanya dengan alat baca** (`--restricted --tools Read,Glob,Grep --strict-mcp-config`), terbatas di folder data, dan tidak bisa mengubah apa pun. Percakapan diingat sampai kamu menekan **Percakapan baru**.
- **🖥️ Ruang Server:** CPU, RAM, swap, disk, dan load mesin. Beban **kantor** (server, agen Claude, render, ffmpeg) dipisahkan dari **proses lain**, sehingga terlihat apakah kantor mengganggu service lain. Status service systemd lain juga bisa dipantau. Peringatan muncul jika RAM, swap, atau disk hampir penuh, atau CPU penuh terus-menerus.
- **Pemakaian Claude per sesi:** setiap tahap staf dan setiap pertanyaan ke asisten dicatat (token masuk/keluar/cache, langkah, durasi, model, estimasi biaya), lengkap dengan rekap harian dan tanggal berakhirnya login Claude Code.
- **Antrean cerdas:** tahap ringan (Brainstorm, Script, QC) berjalan paralel. Tahap berat (Studio/render) diantrekan agar mesin tidak kehabisan RAM.
- **📦 Arsip Telegram (opsional):** file kerja video yang sudah selesai dikompres, dikirim ke channel Telegram private, lalu dihapus dari disk server (`final.mp4` dan berkas `.md` tetap disimpan). Saat video direvisi, file kerja otomatis diambil lagi dari arsip dan dicek checksum-nya. Indeks arsip di-pin di channel, dan `state.json` dicadangkan ke sana setiap hari. Tahap render juga ditunda jika sisa disk kurang dari `MIN_FREE_DISK_GB`. Lihat [Arsip Telegram](#arsip-telegram).
- **Realtime:** perubahan dikirim lewat SSE. Animasi kantor digambar di browser (±30 fps, berhenti saat tab disembunyikan). Membuka atau menutup halaman tidak memengaruhi pekerjaan agen.

---

## 2. Prasyarat

| Kebutuhan | Keterangan |
|---|---|
| **Node.js 20+** | Untuk server dan renderer Lemo-Opuscar |
| **Claude Code** | `npm install -g @anthropic-ai/claude-code`, login dengan akun Claude (langganan Pro/Max) atau API key |
| **Lemo-Opuscar** | Skill pembuat film untuk tahap Studio. Lihat [langkah 4.3](#43-lemo-opuscar) |
| **ffmpeg 7+** | Untuk menyusun video. Versi 6 terlalu lama |
| **Python 3.11–3.13** atau **[uv](https://docs.astral.sh/uv/)** | Untuk paket suara narasi Lemo-Opuscar. `uv` disarankan |
| **git** | Untuk clone repo dan library Lemo-Opuscar |
| **RAM** | Minimal 2 GB + swap 4 GB. Disarankan 4 GB atau lebih. Render memakai Chromium headless |

Mode simulasi hanya membutuhkan Node.js 20+ (dan ffmpeg jika ingin video contoh).

---

## 3. Coba mode simulasi (tanpa Claude)

```bash
git clone https://github.com/Fauzanmf/content-office.git kantor-digital
cd kantor-digital
npm run demo          # = MOCK_MODE=1 ALLOW_NO_AUTH=1 node server.js
```

Buka http://127.0.0.1:8787, buat 2–3 divisi di Ruang CEO, lalu kirim perintah. Staf bergerak dan file contoh dibuat tanpa memanggil Claude. Asisten menjawab dengan teks contoh.

---

## 4. Jalankan sungguhan di komputer sendiri

Langkah ini untuk macOS atau Linux desktop.

### 4.1 ffmpeg 7+ dan uv
```bash
# macOS (Homebrew)
brew install ffmpeg uv
# Linux: lihat langkah 5.2 untuk ffmpeg statis; uv: curl -LsSf https://astral.sh/uv/install.sh | sh
ffmpeg -version | head -1      # pastikan versi 7 atau lebih baru
```

### 4.2 Claude Code
```bash
npm install -g @anthropic-ai/claude-code
claude          # login, ikuti petunjuk di layar, lalu keluar (/exit)
claude -p "jawab: halo" --output-format stream-json --verbose --max-turns 1   # uji mode headless
```

### 4.3 Lemo-Opuscar
```bash
claude plugin marketplace add lemomo-ai/lemo-opuscar
claude plugin install lemo-opuscar@lemolab

# Siapkan library dan paketnya sekarang, supaya tahap Studio pertama tidak habis waktu untuk memasang.
S=$(find ~/.claude/plugins/cache -path '*skills/lemo-opuscar/scripts/setup.sh' | head -1)
sh "$S"                    # mengunduh library ke ~/lemo-opuscar dan menampilkan yang masih kurang
sh "$S" deps voice         # paket inti + suara narasi (beberapa menit)
sh "$S" deps voice music   # opsional: generator musik (gagal di Mac Intel; tanpa ini film tetap jadi)
```
Sumbernya ada di https://github.com/lemomo-ai/lemo-opuscar. Baca dulu sebelum memasang. Beberapa gaya membutuhkan generator gambar tambahan. Pilih gaya yang tidak membutuhkannya, atau kosongkan kolom gaya agar Sutradara memilih sendiri.

### 4.4 Jalankan kantor
```bash
cd kantor-digital
cp .env.example .env
# isi ACCESS_TOKEN dengan token acak:
sed -i.bak "s/^ACCESS_TOKEN=.*/ACCESS_TOKEN=$(openssl rand -hex 24)/" .env && rm .env.bak
grep ACCESS_TOKEN .env    # simpan token ini untuk login
npm start
```
Buka http://127.0.0.1:8787 dan masuk dengan token tadi. Log awal harus menampilkan versi Claude Code dan `(mode: live)`.

---

## 5. Pasang di VPS (Ubuntu)

Contoh ini untuk Ubuntu 22.04 atau 24.04. Jalankan sebagai user yang punya sudo.

### 5.1 Swap (penting untuk VPS 2–4 GB)
```bash
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

### 5.2 Paket sistem
```bash
sudo apt update
sudo apt install -y git curl xz-utils python3 python3-venv nginx
# Node 20+ (contoh lewat NodeSource)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
python3 --version   # butuh 3.11+ (Ubuntu 24.04 sudah 3.12). Di 22.04, uv dari langkah 5.4 yang menyediakan Python
```

**ffmpeg 7+:** ffmpeg bawaan Ubuntu 24.04 (6.1) terlalu lama. Pasang build statis:
```bash
cd /tmp
curl -LO https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz
tar xf ffmpeg-release-amd64-static.tar.xz
sudo cp ffmpeg-*-amd64-static/ffmpeg ffmpeg-*-amd64-static/ffprobe /usr/local/bin/
ffmpeg -version | head -1    # pastikan versi 7 atau lebih baru
```

### 5.3 User khusus `kantor`
Karena agen boleh menjalankan perintah apa pun sebagai user ini:
- jangan jalankan sebagai root (Claude Code juga menolak mode ini untuk root);
- jangan beri user ini akses sudo;
- jangan simpan rahasia lain di folder home-nya.
```bash
sudo adduser --disabled-password --gecos "" kantor
sudo -iu kantor
```

### 5.4 Claude Code, uv, dan Lemo-Opuscar (sebagai user `kantor`)
```bash
mkdir -p ~/.npm-global && npm config set prefix ~/.npm-global
echo 'export PATH=$HOME/.npm-global/bin:$HOME/.local/bin:$PATH' >> ~/.bashrc && source ~/.bashrc
npm install -g @anthropic-ai/claude-code
curl -LsSf https://astral.sh/uv/install.sh | sh && source ~/.bashrc
claude          # login, lalu /exit
```
Server tanpa browser: jalankan `claude setup-token`, lalu isi hasilnya ke `CLAUDE_CODE_OAUTH_TOKEN` di `.env`.

Lalu pasang Lemo-Opuscar persis seperti [langkah 4.3](#43-lemo-opuscar). Di VPS Linux x86, tier `music` biasanya bisa dipasang.

### 5.5 Pasang aplikasi (sebagai user `kantor`)
```bash
cd ~
git clone https://github.com/Fauzanmf/content-office.git kantor-digital
cd ~/kantor-digital
cp .env.example .env
sed -i "s/^ACCESS_TOKEN=.*/ACCESS_TOKEN=$(openssl rand -hex 24)/" .env
grep ACCESS_TOKEN .env      # simpan token ini untuk login
nano .env                   # sesuaikan concurrency (lihat bagian 8) dan MONITOR_SERVICES
npm start                   # uji, lalu Ctrl+C
exit                        # kembali ke user sudo
```
Jika port 8787 sudah dipakai aplikasi lain, ubah `PORT` di `.env` dan di konfigurasi nginx.

### 5.6 Jalankan otomatis dengan systemd
```bash
sudo cp /home/kantor/kantor-digital/deploy/kantor-digital.service /etc/systemd/system/
sudo -iu kantor which node claude    # sesuaikan baris PATH/ExecStart di file service jika berbeda
sudo systemctl daemon-reload
sudo systemctl enable --now kantor-digital
sudo journalctl -u kantor-digital -f      # lihat log
```

### 5.7 Domain + HTTPS (nginx)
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

## 6. Update

Tunggu sampai tidak ada video yang sedang dikerjakan. Restart menghentikan proses Claude dan render yang berjalan, dan tahap itu ditandai gagal (bisa dilanjutkan dengan **Ulangi**).

```bash
# VPS
sudo -u kantor -H bash -c 'cd ~/kantor-digital && git pull'
sudo systemctl restart kantor-digital
sudo journalctl -u kantor-digital -n 20 --no-pager

# Komputer sendiri
git pull && npm start
```
Data di `data/` (divisi, aturan, video, catatan usage) tetap aman dan otomatis terbaca oleh versi baru. Bandingkan `.env.example` dengan `.env` setelah update untuk melihat pengaturan baru.

Update Lemo-Opuscar:
```bash
claude plugin marketplace update lemolab && claude plugin update lemo-opuscar@lemolab
```

---

## 7. Cara pakai
1. Tab **👑 CEO** → **＋ Divisi baru**. Isi nama, niche, penonton, format, durasi, warna ruang, gaya Lemo-Opuscar (opsional), dan catatan gaya kanal.
2. Tab **🎬 Perintah** → pilih divisi → isi arahan topik (atau kosongkan) → jumlah video → **Kerjakan**.
3. Tonton prosesnya. Klik staf atau berkas untuk membuka detail: tahap, log, file, dan pemutar video. Video yang sudah jadi bisa diputar dan diunduh dari panel.
4. Saat melihat sesuatu yang boleh/tidak boleh di konten, tambahkan di **CEO → Aturan Do & Don't**. Aturan berlaku mulai tahap berikutnya yang dimulai.
5. Jika ada tahap yang gagal, klik **Ulangi**. Pekerjaan dilanjutkan dari tahap yang gagal, tanpa mengulang dari awal.
6. Pantau beban mesin dan biaya di **🖥️ Server**. Tanyakan pendapat ke **🤖 Asisten** (setiap pertanyaan memakai Claude).

Semua hasil tersimpan di `data/jobs/<divisi>/<tanggal-id>/`.

---

## 8. Pengaturan `.env`

Semua pengaturan ada di `.env.example` beserta penjelasannya. Yang paling sering diubah:

| Variabel | Default | Keterangan |
|---|---|---|
| `ACCESS_TOKEN` | — | **Wajib.** Token login. Server menolak jalan tanpa token kecuali `ALLOW_NO_AUTH=1` (hanya untuk uji lokal) |
| `PORT` / `HOST` | `8787` / `127.0.0.1` | Biarkan `127.0.0.1` jika memakai nginx |
| `COOKIE_SECURE` | `0` | Isi `1` setelah HTTPS aktif |
| `DATA_DIR` | `./data` | Folder state dan semua hasil video |
| `CLAUDE_MODEL` | (default Claude Code) | Misal `claude-opus-5-5` atau `claude-sonnet-5-5`. Bisa juga diganti dari tab CEO → Model Claude (tanpa restart) |
| `CLAUDE_CODE_OAUTH_TOKEN` | — | Token login jangka panjang dari `claude setup-token` |
| `LIGHT_CONCURRENCY` | `1` | Tahap ringan (Brainstorm, Script, QC) yang boleh jalan bersamaan |
| `HEAVY_CONCURRENCY` | `1` | Tahap Studio/render yang boleh jalan bersamaan |
| `MAX_TOTAL_CONCURRENCY` | `2` | Batas total semua tahap yang berjalan |
| `TIMEOUT_*_MIN` | 15 / 20 / 150 / 15 | Batas waktu Brainstorm / Script / Studio / QC (menit). Naikkan `TIMEOUT_PRODUCTION_MIN` (misal 240) jika render sering timeout |
| `MAX_TURNS_*` | 25 / 30 / 600 / 30 | Langkah maksimal Claude per tahap |
| `MONITOR_SERVICES` | — | Service systemd lain yang ikut dipantau, misal `nginx,mysql` (Linux) |
| `MONITOR_INTERVAL_SEC` | `5` | Interval sampel Ruang Server |
| `ASSISTANT_MODEL` | — | Model khusus asisten, misal `claude-sonnet-5-5` agar lebih hemat |
| `TIMEOUT_ASSISTANT_MIN` / `MAX_TURNS_ASSISTANT` | `6` / `20` | Batas asisten |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` | — | Arsip Telegram. Kosong = fitur mati (tidak ada file yang dihapus). Lihat [Arsip Telegram](#arsip-telegram) |
| `ARCHIVE_ENABLED` | `1` | Isi `0` untuk mematikan arsip otomatis walau token sudah diisi |
| `MIN_FREE_DISK_GB` | `3` | Tahap render tidak dimulai jika sisa disk di bawah angka ini |
| `MOCK_MODE` / `MOCK_SPEED` | `0` / `1` | Mode simulasi dan kecepatannya |

### Arsip Telegram

1. Chat **@BotFather** → kirim `/newbot` → salin token bot.
2. Buat **channel private** baru, lalu tambahkan bot sebagai **admin** dengan izin *Post Messages* dan *Pin Messages*.
3. Kirim satu pesan di channel tersebut, lalu ambil ID channel (angka berawalan `-100`):
   ```bash
   curl -s "https://api.telegram.org/bot<TOKEN>/getUpdates" | grep -o '"chat":{"id":-100[0-9]*'
   ```
4. Isi `TELEGRAM_BOT_TOKEN` dan `TELEGRAM_CHAT_ID` di `.env`, lalu restart server.

Job yang selesai diarsipkan otomatis, kecuali yang QC-nya minta perbaikan. Job itu bisa diarsipkan manual dengan tombol **📦 Arsipkan sekarang**, dan dipulihkan dengan **📥 Pulihkan file kerja**. Karena batas Bot API (unduhan maks. 20 MB), arsip dipecah per 19 MB. Token bot dan `ACCESS_TOKEN` tidak diteruskan ke agen Claude.

**Saran concurrency menurut RAM:**

| RAM | `LIGHT` | `HEAVY` | `MAX_TOTAL` |
|---|---|---|---|
| 2 GB | 1 | 1 | 1 |
| 4 GB | 2 | 1 | 2–3 |
| 8 GB+ | 3 | 1–2 | 4 |

Pekerjaan yang belum kebagian giliran ditandai ⏳. Pantau tab **Server**: kalau swap terus tinggi, turunkan angkanya.

---

## 9. Troubleshooting

| Gejala | Penyebab dan solusi |
|---|---|
| Server berhenti dengan pesan `ACCESS_TOKEN belum diisi` | Isi `ACCESS_TOKEN` di `.env` dengan `openssl rand -hex 24` |
| Semua tahap gagal cepat, log menyebut login/auth | Claude Code belum login untuk user yang menjalankan server. Jalankan `claude` sebagai user itu (`sudo -iu kantor claude` di VPS), atau isi `CLAUDE_CODE_OAUTH_TOKEN` |
| Tahap gagal karena batas pemakaian | Kuota langganan Claude habis. Tunggu kuota pulih, lalu klik **Ulangi** |
| `final.mp4` berukuran 0 byte atau tidak bisa diputar | ffmpeg belum terpasang atau versinya di bawah 7. Pasang ffmpeg 7+, lalu ulangi dari tahap Studio |
| Video tanpa suara narasi | Tier `voice` Lemo-Opuscar belum terpasang. Jalankan `sh "$S" deps voice` (langkah 4.3) |
| Tahap Studio timeout | Render panjang. Naikkan `TIMEOUT_PRODUCTION_MIN` (misal 240), lalu **Ulangi**. Sutradara melanjutkan dari hasil yang sudah ada di folder |
| Mesin terasa berat atau service lain melambat | Lihat tab **Server**. Turunkan `HEAVY_CONCURRENCY`/`MAX_TOTAL_CONCURRENCY`, atau tambah swap |
| Tidak bisa login lewat HTTP biasa | `COOKIE_SECURE=1` hanya untuk HTTPS. Isi `0` jika belum memakai HTTPS |
| "Terlalu banyak percobaan. Tunggu 15 menit." | Terlalu banyak login gagal dari alamat yang sama. Tunggu 15 menit |

---

## 10. Struktur kode
```
server.js             HTTP + login + SSE realtime + API
lib/config.js         pembacaan .env dan nilai default
lib/store.js          penyimpanan state JSON (divisi, job, aturan, usage, chat)
lib/orchestrator.js   antrean ringan/berat & alur tahap
lib/runner.js         menjalankan Claude Code (atau simulator) dan membaca usage
lib/stages.js         definisi tahap & prompt staf (ubah di sini untuk mengubah cara kerja staf)
lib/monitor.js        pemantau CPU/RAM/disk/proses untuk Ruang Server
lib/assistant.js      Asisten CEO (Claude Code mode baca saja)
public/office.js      renderer kantor isometrik (canvas)
public/app.js         panel kontrol
deploy/               contoh systemd & nginx
```

**Belum termasuk:** upload otomatis ke YouTube. File `04-publikasi.md` sudah berisi judul, deskripsi, dan tag yang siap disalin. Angka "≈ $" di panel adalah estimasi dari Claude Code, bukan tagihan.

---

## 11. Lisensi

[MIT](LICENSE). Lemo-Opuscar dan Claude Code adalah proyek terpisah dengan lisensi dan ketentuannya sendiri.
