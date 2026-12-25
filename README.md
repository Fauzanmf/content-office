# 🏢 Kantor Digital

Kantor isometrik 2.5D di browser. Setiap **divisi niche** punya ruangan sendiri dengan lima staf AI yang bisa kamu tonton bekerja, ditambah Manajer Sosmed yang menerbitkan hasilnya:

| Stasiun | Staf | Hasil |
|---|---|---|
| 💡 Brainstorm | Ideator | `01-ide.md`: ide terbaik + hook |
| ✍️ Script | Penulis | `02-script.md`: naskah per adegan |
| 🎬 Studio | Sutradara (skill **Lemo-Opuscar**) | `final.mp4`: film animasi + narasi + musik |
| ✅ QC | Editor | `04-publikasi.md`: status QC, judul, deskripsi, tag, teks thumbnail |
| 🖼️ Thumbnail (di area Studio) | Desainer Thumbnail | `thumbnail-final.jpg`: thumbnail dari frame terbaik + teks thumbnail. Hanya dikerjakan untuk video yang lolos QC |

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
   - [Agen Sosmed: upload otomatis ke YouTube dan TikTok](#agen-sosmed-upload-otomatis-ke-youtube-dan-tiktok)
   - [Manager Hubungan Eksternal](#manager-hubungan-eksternal)
   - [Status sosmed](#status-sosmed)
8. [Pengaturan `.env`](#8-pengaturan-env)
9. [Troubleshooting](#9-troubleshooting)
10. [Struktur kode](#10-struktur-kode)
11. [Kontribusi & keamanan](#11-kontribusi--keamanan)
12. [Lisensi](#12-lisensi)
13. [Dukung proyek ini](#13-dukung-proyek-ini)

---

## 1. Fitur

- **Divisi niche:** tiap divisi punya ruangan, staf, warna, format (9:16 Shorts / 16:9), durasi, gaya visual, dan catatan gaya kanal sendiri.
- **Ruang CEO** di tengah gedung:
  - **Aturan Do & Don't** untuk semua niche atau satu niche saja. Aturan disertakan ke prompt setiap staf, dan Editor QC memeriksa kepatuhannya (`STATUS: PERLU PERBAIKAN` jika ada yang dilanggar). Salinan aturan yang dipakai tersimpan sebagai `aturan-ceo.md` di setiap folder video. Aturan bisa dijeda tanpa dihapus.
  - **Kelola niche/divisi** dan kolom kanal YouTube tiap divisi. Views dan likes per video tampil di tab **Sosmed** setelah akun kanal dihubungkan.
  - **Identitas perusahaan:** nama, slogan, dan warna yang tampil di papan reklame digital di belakang gedung.
- **Arahan langsung ke staf.** Klik karakter mana pun:
  - **Arahan untuk satu video** dipakai saat video itu tiba di meja staf tersebut. Kalau tahapnya sudah lewat, pilih **Kerjakan ulang dari tahap ini**. Tahap sesudahnya ikut diperbarui, dan versi lama disimpan di `versi-lama/<waktu>/`.
  - **Arahan tetap** dipakai staf itu untuk semua video baru di divisinya.
- **Asisten CEO** (karakter ungu di Ruang CEO): teman diskusi untuk saran apa pun tentang kantor. Ia membaca ringkasan kantor dan berkas video, tetapi berjalan **hanya dengan alat baca** (`--restricted --tools Read,Glob,Grep --strict-mcp-config`), terbatas di folder data, dan tidak bisa mengubah apa pun. Percakapan diingat sampai kamu menekan **Percakapan baru**.
- **Ruang Server:** CPU, RAM, swap, disk, dan load mesin. Beban **kantor** (server, agen Claude, render, ffmpeg) dipisahkan dari **proses lain**, sehingga terlihat apakah kantor mengganggu service lain. Status service systemd lain juga bisa dipantau. Peringatan muncul jika RAM, swap, atau disk hampir penuh, atau CPU penuh terus-menerus.
- **Pemakaian Claude per sesi:** setiap tahap staf dan setiap pertanyaan ke asisten dicatat (token masuk/keluar/cache, langkah, durasi, model, estimasi biaya), lengkap dengan rekap harian dan tanggal berakhirnya login Claude Code.
- **Agen Sosmed** (YouTube, TikTok, Facebook, dan Instagram): video yang lolos QC masuk meja Manajer Sosmed, langsung diterbitkan (atau masuk antrean terjadwal bila kamu membuatnya), lalu diunggah sendiri tanpa menunggu proses lain. Tiap divisi memakai akunnya sendiri. Koneksi aplikasi (Client ID Google, alamat kantor) disiapkan sekali oleh **Manager Hubungan Eksternal** di Ruang CEO; Manajer Sosmed tiap divisi cukup menghubungkan akunnya. Ada tuas **Jeda semua** di Ruang CEO. Status antrean, upload, dan akun tiap divisi terlihat di menu Sosmed dan Ruang CEO ([Status sosmed](#status-sosmed)). Video yang sudah tayang di satu sosmed bisa diterbitkan juga ke sosmed baru tanpa render ulang. Papan views per lantai berganti antar sosmed dengan warna angka berbeda. Setup Facebook dan Instagram: [docs/SETUP-META.md](docs/SETUP-META.md).
- **Rak video:** galeri semua video per divisi (tab **Rak**). Satu halaman per video untuk menonton, melihat hasil QC, analitik tiap kanal, menyetujui atau menerbitkan, menambah aturan Do & Don't, meminta QC ulang, dan mengirim revisi. Yang paling sering dipakai (status, publikasi, analitik) selalu terlihat. QC, aturan, revisi, dan berkas ada di bagian yang bisa dilipat.
- **Antrean cerdas:** tahap ringan (Brainstorm, Script, QC, Thumbnail) berjalan paralel. Tahap berat (Studio/render) diantrekan agar mesin tidak kehabisan RAM.
- **Lanjut otomatis setelah limit Claude reset:** bila staf atau asisten kena limit langganan (5 jam atau mingguan), tahap itu tidak ditandai gagal. Tahapnya kembali ke antrean, semua tahap lain ditahan, dan kanvas menampilkan jam antrean dilanjutkan. Waktu reset dibaca dari pesan Claude (misalnya `resets 4:20pm (Asia/Jakarta)`). Setelah lewat jam itu ditambah `LIMIT_RESUME_DELAY_MIN`, tahap diulang sendiri dari awal tahap yang terhenti; tahap yang sudah selesai tidak diulang. Tombol **Coba sekarang** melepas penahan lebih awal. Bila waktu reset tidak terbaca, antrean dicoba lagi 1 jam kemudian (10 menit untuk rate limit API). Penahan tetap berlaku walau server dimulai ulang.
- **📦 Arsip Telegram (opsional):** file kerja video yang sudah selesai dikompres, dikirim ke channel Telegram private, lalu dihapus dari disk server (`final.mp4` dan berkas `.md` tetap disimpan). Saat video direvisi, file kerja otomatis diambil lagi dari arsip dan dicek checksum-nya. Indeks arsip di-pin di channel, dan `state.json` dicadangkan ke sana setiap hari. Tahap render juga ditunda jika sisa disk kurang dari `MIN_FREE_DISK_GB`. Lihat [Arsip Telegram](#arsip-telegram).
- **Deploy otomatis dari rilis:** setiap push dan PR dites di GitHub Actions. VPS hanya diperbarui saat kamu membuat tag rilis (`v1.2.3`), lewat SSH, dengan cek kesehatan dan pemulihan otomatis ([langkah 5.8](#58-deploy-otomatis-github-actions)).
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
git checkout "$(git describe --tags --abbrev=0 --match 'v*')"   # pakai rilis terbaru, bukan main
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

### 5.8 Deploy otomatis (GitHub Actions)

Repo ini publik, jadi **merge ke `main` tidak langsung men-deploy**. Alurnya:

- Setiap push ke `main` dan setiap pull request hanya menjalankan tes (`.github/workflows/ci.yml`).
- Deploy berjalan saat kamu mendorong **tag rilis** `v*` yang commit-nya sudah ada di `main`. Workflow masuk ke VPS lewat SSH, memasang tag itu, me-restart service, lalu memeriksa kesehatannya. Jika service tidak sehat, versi sebelumnya dikembalikan otomatis. Skrip menunggu sampai tidak ada video yang dikerjakan (maksimal 10 menit) sebelum restart.
- Server memasang tag (HEAD terlepas), bukan branch, sehingga kode kontributor yang baru di-merge tidak jalan sebelum kamu merilisnya.

Persiapan sekali saja:

1. **Kunci SSH khusus deploy** (di komputer sendiri):
   ```bash
   ssh-keygen -t ed25519 -f ~/.ssh/kantor_deploy -N "" -C "github-actions-deploy"
   ssh-copy-id -i ~/.ssh/kantor_deploy.pub kantor@IP_VPS
   ```
2. **Izin restart tanpa password** (di VPS, hanya untuk service ini):
   ```bash
   sudo cp /home/kantor/kantor-digital/deploy/sudoers-kantor /etc/sudoers.d/kantor-digital
   sudo chmod 440 /etc/sudoers.d/kantor-digital && sudo visudo -c
   ```
3. **Pastikan folder di VPS adalah klon git** dari repo ini dengan remote `origin` yang bisa di-`fetch` tanpa password (repo publik lewat HTTPS, atau deploy key read-only).
4. **Isi secret** di GitHub: Settings → Secrets and variables → Actions:

   | Secret | Isi |
   |---|---|
   | `SSH_HOST` | IP atau domain VPS |
   | `SSH_USER` | user di VPS, misal `kantor` |
   | `SSH_KEY` | isi file `~/.ssh/kantor_deploy` (kunci **privat**) |
   | `SSH_KNOWN_HOSTS` | hasil `ssh-keyscan -H IP_VPS` (disarankan; tanpa ini sidik jari dipercaya saat pertama kali) |
   | `SSH_PORT` | opsional, default 22 |
   | `APP_DIR` | opsional, default `~/kantor-digital` |

5. **Amankan repo** (Settings di GitHub, wajib untuk repo publik):

   | Menu | Atur |
   |---|---|
   | Rules → Rulesets → *New branch ruleset* untuk `main` | Require a pull request, Require status checks (`Tes`), Block force pushes, Restrict deletions. Opsional: Require review from Code Owners. Tambahkan *Repository admin* ke **Bypass list** agar kamu tetap bisa push langsung |
   | Rules → Rulesets → *New tag ruleset* untuk `v*` | Restrict creations, updates, deletions, dengan bypass hanya untuk *Repository admin*. Hanya kamu yang bisa membuat tag rilis, dan tag yang sudah ada tidak bisa dipindah |
   | Environments → `production` | **Required reviewers**: kamu sendiri (deploy menunggu tombol *Approve*). **Deployment branches and tags** → *Selected* → tambah aturan **tag** `v*` |
   | Actions → General | *Fork pull request workflows*: **Require approval for all external contributors**. *Workflow permissions*: **Read repository contents** |
   | Code security | Aktifkan **Private vulnerability reporting** dan **Secret scanning / Push protection** |

   Jangan memakai *self-hosted runner* di repo publik, dan jangan mengganti trigger menjadi `pull_request_target`: keduanya membuka jalan bagi PR dari orang lain untuk menjalankan kode dengan akses ke secret atau mesinmu.

Selama `SSH_HOST`, `SSH_USER`, atau `SSH_KEY` belum diisi, langkah deploy dilewati dan hanya tes yang berjalan. File `.env` dan folder `data/` tidak pernah disentuh deploy.

**Merilis dan rollback:**
```bash
# Rilis: dari main yang sudah berisi semua perubahan
git checkout main && git pull
git tag -a v1.2.0 -m "v1.2.0" && git push origin v1.2.0
```
Rollback ke rilis lama: tab **Actions → CI/CD → Run workflow**, pilih tag lama (misal `v1.1.0`) di *Use workflow from*, lalu jalankan. Workflow menolak tag yang namanya tidak berformat `v1.2.3` atau yang commit-nya tidak ada di `main`.

---

## 6. Update

Jika deploy otomatis sudah diatur ([5.8](#58-deploy-otomatis-github-actions)), cukup dorong tag rilis baru (`git tag -a v1.2.0 -m v1.2.0 && git push origin v1.2.0`): skrip menunggu antrean kosong, memasang tag itu, me-restart service, dan memeriksa kesehatannya. Cara manual di bawah tetap bisa dipakai.

Tunggu sampai tidak ada video yang sedang dikerjakan. Restart menghentikan proses Claude dan render yang berjalan, dan tahap itu ditandai gagal (bisa dilanjutkan dengan **Ulangi**).

```bash
# VPS: pasang rilis terbaru di main (atau DEPLOY_TAG=v1.2.0 untuk rilis tertentu)
sudo -u kantor -H bash -c 'cd ~/kantor-digital && bash deploy/deploy.sh'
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
1. Tab **CEO** → **Divisi baru**. Isi nama, niche, penonton, format, durasi, warna ruang, gaya Lemo-Opuscar (opsional), dan catatan gaya kanal.
2. Tab **Perintah** → pilih divisi → isi arahan topik (atau kosongkan) → jumlah video → **Kerjakan**.
3. Tonton prosesnya. Klik staf atau berkas untuk membuka detail: tahap, log, file, dan pemutar video. Video yang sudah jadi bisa diputar dan diunduh dari panel.
4. Saat melihat sesuatu yang boleh/tidak boleh di konten, tambahkan di **CEO → Aturan Do & Don't**. Aturan berlaku mulai tahap berikutnya yang dimulai.
5. Jika ada tahap yang gagal, klik **Ulangi**. Pekerjaan dilanjutkan dari tahap yang gagal, tanpa mengulang dari awal.
6. Pantau beban mesin dan biaya di **Server**. Tanyakan pendapat ke **Asisten** (setiap pertanyaan memakai Claude).

Semua hasil tersimpan di `data/jobs/<divisi>/<tanggal-id>/`.

### Agen Sosmed: upload otomatis ke YouTube dan TikTok

Setiap video berstatus **SIAP UPLOAD** dari QC lebih dulu dibuatkan thumbnail oleh **Desainer Thumbnail**, lalu masuk ke meja **Manajer Sosmed** (staf berheadset di tiap ruangan). Video berstatus **PERLU PERBAIKAN** tidak pernah diunggah dan tidak dibuatkan thumbnail.

**Thumbnail.** Hasilnya disimpan di folder video sebagai `thumbnail-final.jpg` (1280x720 untuk video horizontal, 720x1280 untuk vertikal, JPEG maksimal 2 MB) dan dipakai sebagai thumbnail di galeri rak. Setelah video tayang di YouTube, Manajer Sosmed memasangnya sebagai thumbnail kustom. YouTube hanya menerima thumbnail kustom dari kanal yang sudah terverifikasi (youtube.com/verify, nomor HP). Kalau ditolak, video tetap tayang dan alasannya tampil di kartu kanal pada detail video (tab **Rak** dan **Sosmed**). Setelah kanal diverifikasi, tekan **Pasang ulang thumbnail** di kartu itu: thumbnail dikirim ke postingan yang sama tanpa mengunggah ulang video. Tombol ini ada untuk YouTube dan Facebook. Instagram hanya menerima sampul saat video diunggah: kantor mengirim `thumbnail-final.jpg` lewat URL sementara yang diunduh sendiri oleh server Meta, jadi alamat kantor harus bisa dibuka dari internet. Bila alamat kantor kosong atau lokal, atau Meta menolak sampulnya, Instagram memakai frame detik ke-1 dan alasannya tampil sebagai catatan. TikTok tidak menerima thumbnail lewat API.

**Catatan dari sosmed.** Masalah dari platform yang tidak menghalangi video tayang ditampilkan sebagai catatan di kartu kanal itu, dan kartu video di rak diberi tanda **Ada catatan dari ...**. Isinya: thumbnail yang ditolak, statistik yang gagal diambil dua kali berturut-turut (misalnya video dihapus, dijadikan privat, atau kuota API habis), dan tautan postingan yang tidak didapat dari Instagram. Catatan statistik hilang sendiri begitu statistik berhasil diambil lagi. Bila Claude gagal membuat thumbnail, kantor memakai cuplikan dari video sebagai gantinya. Platform lain akan memakai berkas yang sama saat adaptornya tersedia.

**Coba dulu di mode simulasi.** Dengan `npm run demo`, tombol **Hubungkan** memakai akun tiruan dan upload tidak keluar ke mana pun.

**Setup YouTube (sekali saja, untuk semua kanal), langsung dari aplikasi:** klik karakter **Manager Hubungan Eksternal** di Ruang CEO (atau tab CEO → Hubungan eksternal) → **Mulai setup YouTube**. Tata cara setup awal juga ada di sana. Tidak perlu mengedit `.env`, dan tidak perlu restart.
1. **Alamat kantor:** sudah terisi otomatis dengan alamat yang sedang kamu pakai. Wajib https, kecuali `http://localhost` untuk uji lokal.
2. **Di Google Cloud Console** (tautan langsung ada di modal):
   - Aktifkan **YouTube Data API v3**.
   - Di **OAuth consent screen**, pilih *External*, lalu klik **Publish app**.
   - Di **Credentials**, buat **OAuth client ID** tipe *Web application* dengan redirect URI yang ditampilkan di modal. Ada tombol **Salin**.
3. **Tempel Client ID dan Client secret**, lalu klik **Simpan**. Client lama tetap dipakai sampai client baru berhasil disimpan.
4. **Kebijakan privasi & ketentuan** (opsional selama *Testing*, wajib sebelum publish dan audit): tautan https ke halaman kebijakan milikmu. Tautan yang sama diisi di Google Auth Platform → *Branding*, dan tampil di samping tombol **Hubungkan** bersama Ketentuan Layanan YouTube dan Kebijakan Privasi Google.

**Setiap pemasang memakai client Google miliknya sendiri.** Ketentuan Google API melarang client ID dan secret dibagikan ke pihak lain atau ditanam di proyek open source. Karena itu repo ini tidak membawa client bawaan. Jangan pernah meng-commit client-mu ke repo. Kuota (100 upload per hari per proyek), verifikasi, dan audit YouTube berlaku per proyek Google Cloud.

**Setup macet?** Klik **Reset setup** di kartu YouTube (Manager Hubungan Eksternal). Semua kanal divisi diputus (akses dicabut di Google, statistiknya dihapus), lalu client dihapus. Alamat kantor dan tautan kebijakan tetap. Setelah itu setup bisa diulang dari awal. Reset tidak tersedia jika client diatur dari `.env`.

Client ID dan secret disimpan terenkripsi (AES-256-GCM) di `data/secrets/_app-youtube.json` dan tidak pernah dikirim balik ke browser. Kunci enkripsi dibuat otomatis di `data/secrets/.master-key`, jadi **ikutkan folder `data/` saat backup**.

Isian yang sama juga bisa ditaruh di `.env` (`PUBLIC_URL`, `SECRET_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `PRIVACY_URL`, `TERMS_URL`). Kalau diisi di sana, nilai dari `.env` yang dipakai dan terkunci di aplikasi.

**TikTok.** Setup dilakukan sekali di Ruang CEO (kartu TikTok: alamat kantor `https`, lalu Client key dan secret dari app di TikTok for Developers). Tiap divisi menghubungkan akunnya sendiri dan memilih cara posting di pengaturan sosmed:

- **Kirim ke draf** (bawaan): video masuk kotak masuk aplikasi TikTok dan pemilik akun yang menayangkannya. API TikTok tidak menerima caption untuk mode ini, jadi caption disalin dari detail video (tombol **Salin caption**). Tidak terkena batasan audit.
- **Langsung tayang**: video tayang otomatis dengan caption dari kantor. Sebelum aplikasi lolos audit TikTok, hanya privasi **Hanya saya** yang diterima dan akun tujuan harus privat. Privasi yang tidak tersedia untuk akun jatuh ke **Hanya saya**.

Scope yang diminta: `user.info.basic`, `video.publish`, `video.upload`, `video.list`. Unggahan dipecah per 10 MB dan `publish_id` disimpan, jadi restart tidak menggandakan video. Video privat dan draf tidak punya tautan atau statistik; statistik hanya ditarik untuk video yang sudah publik. Token akses berlaku 2 jam (diperbarui otomatis) dan izin akun 180 hari. Kuota harian dihitung per hari UTC. Kode: `lib/social/tiktok.js`.

**Panduan langkah demi langkah** untuk YouTube, Instagram, Facebook, dan TikTok ada di aplikasi: tombol **Panduan** di setiap kartu platform pada panel Manager Hubungan Eksternal (Ruang CEO). Isinya: yang perlu disiapkan, langkah dengan tautan langsung ke console, redirect URI siap salin, dan batasan tiap platform (misalnya TikTok hanya bisa posting privat sebelum lolos audit). Facebook dan Instagram memakai satu aplikasi Meta; versi lengkapnya ada di [docs/SETUP-META.md](docs/SETUP-META.md). Teks panduan di aplikasi ada di `public/guides.js`.

**Kenapa Google Cloud Console tetap perlu dibuka sekali:** Google mewajibkan setiap aplikasi yang mengunggah ke YouTube punya OAuth client sendiri, dan pembuatannya tidak bisa lewat API.

**Uji di komputer sendiri tanpa domain/HTTPS:** buka kantor lewat `http://localhost:8787`, bukan `127.0.0.1`, lalu lakukan setup seperti di atas. Cookie login terikat ke nama host.

**Hubungkan dan atur tiap divisi:** buka tab **Sosmed**, pilih divisi, buka **Akun & Pengaturan**, klik **Hubungkan** di kartu YouTube, lalu login dengan akun kanal divisi itu. Setelah itu atur:
- **Platform tujuan.**
- **Antrean terjadwal (opsional):** tanpa antrean, setiap video yang lolos QC langsung diterbitkan. Kalau kamu membuat antrean, semua video yang masuk ditampung di antrean. Tiap antrean punya rentang jam (misal 12:00 sampai 15:00), pilihan **Setiap hari**, **Hari tertentu** (centang hari dalam seminggu, misal Senin, Rabu, Jumat; sesi hanya terbuka di hari itu), atau **Tanggal tertentu**, dan jumlah **slot** per sesi. Jumlah video yang menunggu tidak dibatasi; slot hanya membatasi berapa yang diunggah per sesi (antrean harian dengan 1 slot = 1 video per hari). Antrean dibuat di tab **Antrean** (form di bagian atas; input tanggal hanya muncul untuk **Tanggal tertentu**, kotak hari hanya untuk **Hari tertentu**; mencentang ketujuh hari sama dengan **Setiap hari**). Tiap antrean tampil sebagai kartu berisi video yang menunggu di dalamnya. Video baru masuk otomatis ke antrean yang paling cepat mengunggah dan masih bisa menampung (antrean tanggal hanya menampung sebanyak slotnya; antrean harian dan hari tertentu tanpa batas); video lain bisa dimasukkan manual dari rak lewat kartu antrean. Saat sesi terbuka, video diunggah berurutan sesuai urutan masuk. Antrean tanggal terhapus sendiri setelah tugasnya selesai. Menghapus antrean (atau antrean tanggal yang selesai) mengembalikan semua videonya ke **rak** (tidak diunggah otomatis); dari sana bisa dimasukkan ke antrean lain, diterbitkan sekarang, atau dibatalkan.
- **Zona waktu.**
- **Visibilitas, label AI, dan template hashtag.**

**Sehari-hari:**
- **Antrean:** tambah dan hapus antrean, lihat video di tiap antrean beserta perkiraan jam tayangnya, keluarkan video dari antrean dengan tombol x (kembali ke rak), terbitkan sekarang atau batalkan, dan coba ulang yang gagal.
- **Rak video:** galeri semua video yang pernah dibuat divisi itu (klik rak di ruangan divisi atau tab **Rak**). Di sana kamu bisa menonton, melihat hasil QC, analitik tiap kanal tempat video tayang, menambah aturan Do & Don't, meminta QC ulang atau revisi, dan menerbitkan, tanpa membuka menu Kerja.
- **Terbitkan video lama ke kanal baru:** setelah sosmed baru dihubungkan ke divisi (misalnya TikTok, sementara video lama sudah tayang di YouTube), tidak ada yang terbit otomatis. Tab **Antrean** menampilkan bagian **Belum ada di TikTok (n)** dengan tombol **Pilih video**, dan detail video (tab **Rak** atau **Sosmed**) punya tombol **Terbitkan ke TikTok** untuk satu video. Pilih videonya, lalu pilih antrean, atau **Sekarang, di luar antrean** (hanya untuk satu video). Video tidak dirender ulang dan postingan di kanal lama tidak disentuh: tautan, statistik, dan caption-nya tetap. Memilih banyak video wajib lewat antrean supaya kanal baru tidak dibanjiri; video baru yang lolos QC didahulukan, dan video lama mengisi slot yang tersisa. Caption kanal baru diambil dari bagian kanal itu di `publikasi.json` bila ada, kalau tidak diturunkan dari caption kanal yang sudah tayang (tanpa biaya Claude), lalu ditambah template hashtag divisi. Caption bisa diedit sampai unggahan ke kanal itu dimulai. Membatalkan atau mengeluarkan video dari antrean hanya membatalkan kanal baru; videonya tetap berstatus **Tayang**. Yang tidak ditawarkan: video yang sedang diunggah atau direvisi, berstatus **PERLU PERBAIKAN**, atau sudah ditarik dari semua kanal (yang ditarik hanya lewat **Unggah ulang**). Arsip Telegram kini menyimpan `thumbnail-final.jpg` dan `publikasi.json`; video yang sudah diarsipkan sebelumnya tetap bisa terbit dengan thumbnail bawaan platform, atau klik **Pulihkan file kerja** dulu. TikTok mode draf menerima maksimal 5 draf per 24 jam.
- **Video sudah tayang tetapi kantor tidak mencatatnya** (misalnya setelah pindah server): status tayang hanya tersimpan di `data/state.json`, jadi video yang tayang sebelum data dipindah terbaca "belum dikirim ke meja Sosmed". Jangan kirim video itu ke meja Sosmed karena akan terunggah dua kali. Hubungkan akun kanal divisi dulu (login lama tidak ikut pindah), lalu buka **Cocokkan dengan kanal** di tab **Antrean** atau **Rak**. Ada satu baris per sosmed yang terhubung: YouTube, Facebook, Instagram, dan TikTok. Kantor membaca daftar video di kanal (hanya membaca, 500 video terbaru) dan memasangkannya dengan video divisi lewat judul (dari `publikasi.json`, `04-publikasi.md`, judul job, dan judul di sosmed lain) dan durasi. Hasilnya:
  - **Cocok:** judul sama dan durasi selisih paling banyak 1,5 detik, sudah tercentang.
  - **Perlu dicek:** mirip, ada beberapa calon, atau durasinya tidak diketahui (selalu begitu di Instagram). Pilih sendiri.
  - **Tidak ditemukan:** pilih dari daftar video kanal (durasi terdekat di atas) atau tempel URL-nya. Ini jalannya bila caption Facebook berbeda dari judul YouTube.
  - **Ada di kanal, belum ada di rak:** centang lalu **Masukkan ke rak**, lihat butir berikutnya.

  **Tandai tayang** mencatat tautan, tanggal tayang asli, dan statistik dari kanal tanpa mengunggah apa pun. Satu video juga bisa ditandai lewat tombol **Sudah tayang, tempel URL** di detail video. Tautan pendek (`fb.watch`, `facebook.com/share`, `vm.tiktok.com`) ditolak; pakai tautan lengkap atau pilih dari daftar. Server mengecek ulang tiap postingan: harus milik kanal yang terhubung ke divisi itu dan belum dipakai video lain. Video yang sudah menunggu di antrean atau rak ikut berhenti diunggah ke kanal itu. Kode: `lib/sync.js`, `lib/publisher.js` (`scanChannel`, `linkPosts`, `adoptPosts`).
- **Video ada di sosmed tetapi filenya tidak ada di server ini:** **Masukkan ke rak** membuat catatan berlabel **Tayang, tanpa file**. Analitiknya terpantau seperti video lain (rak, papan views, pembaruan berkala) dan judulnya ikut daftar ide yang tidak boleh diulang. Video ini tidak bisa diputar di kantor, direvisi, diunggah ulang, atau diterbitkan ke sosmed baru, dan tidak dihitung sebagai hasil produksi (tab **Kerja**, jumlah "selesai"). Gambarnya diambil langsung dari YouTube bila videonya tayang di sana. Riwayat grafik dimulai dari saat video dimasukkan. **Hapus dari rak** hanya menghapus catatannya, bukan postingannya.
- **Satu video di beberapa sosmed:** setelah mencocokkan satu kanal, klik **Lanjut cocokkan dengan ...** untuk kanal berikutnya. Urutannya bebas. Views semua sosmed dijumlahkan di satu video. Bila video yang sama terlanjur punya dua catatan tanpa file, pasangkan lewat **Cocokkan dengan kanal**; keduanya digabung dan views-nya tidak terhitung dua kali. Batasan: di Facebook dan Instagram hanya Reels yang terbaca, di TikTok hanya video publik. Pembacaan daftar Facebook, Instagram, dan TikTok baru diuji dengan jawaban API tiruan, belum dengan akun sungguhan; coba satu video dulu.
- **Papan views di kanvas:** bila satu lantai punya lebih dari satu sosmed terhubung, papan views di dinding kanan lantai itu berganti tiap 5 detik antara total semua sosmed dan angka per sosmed, masing-masing dengan warna angka sendiri dan nama sosmed tertulis di bawah angka. Sosmed tanpa statistik (misalnya TikTok mode draf) tampil sebagai "belum ada statistik". Dengan `prefers-reduced-motion`, papan tidak berganti dan rincian per sosmed tampil diam di bawah total.
- **Tarik dari penayangan:** di detail video (tab **Rak** atau **Sosmed**) ada tombol **Tarik dari penayangan** untuk video yang sudah tayang. Pilih kanalnya (atau **Semua kanal**), lalu ketik `TARIK` untuk mengonfirmasi; tanpa dua langkah itu server menolak permintaannya. Di YouTube postingan dihapus lewat API, termasuk views dan komentarnya, dan tidak bisa dibatalkan. TikTok tidak menyediakan hapus lewat aplikasi lain, begitu juga video yang dikirim ke draf: kanal itu hanya ditandai ditarik, dan videonya kamu hapus sendiri di aplikasinya. Bila tidak ada kanal yang tayang lagi, video kembali ke rak berstatus **Ditarik dari penayangan** dan tidak pernah diunggah otomatis lagi (antrean, QC ulang, dan revisi tidak menyentuhnya). Satu-satunya jalan tayang lagi adalah tombol **Unggah ulang**, yang membuat postingan baru. Izin hapus (`youtube.force-ssl`) baru ditambahkan: kanal YouTube yang dihubungkan sebelum fitur ini perlu **Hubungkan ulang** satu kali, kalau tidak penarikannya ditolak YouTube dengan pesan yang menjelaskannya.
- **CEO → Jeda semua:** menghentikan upload baru di semua divisi dalam ±30 detik. Upload yang sedang berjalan dibiarkan selesai.
- Jika upload gagal, sistem mencoba ulang otomatis setelah 1 menit, 5 menit, 30 menit, 2 jam, lalu 6 jam. Jika token akun ditolak, video ditahan dan kartu akun meminta **Hubungkan ulang**. Restart server tidak membuat video terunggah dua kali.

**Penting sebelum dipakai sungguhan:**
- **Uji dulu dengan 1 video berstatus Privat** (Akun & Pengaturan → Visibilitas).
- Selama aplikasi OAuth masih berstatus *Testing*, Google mencabut refresh token setelah sekitar 7 hari, sehingga kartu akun meminta hubungkan ulang. Klik **Publish app** agar sambungan bertahan.
- Beberapa kanal di satu akun Google (Brand Account) tetap bisa dipisah per divisi: saat login, Google menanyakan kanal mana yang dipakai.
- Proyek API yang belum lolos audit YouTube bisa dipaksa mengunggah sebagai **privat**. Kuota harian upload juga terbatas. Cek di Google Cloud Console → *APIs & Services → Quotas*.
- Token disimpan terenkripsi di `data/secrets/`. Token tidak pernah dikirim ke browser atau ditulis ke log. Jangan ganti atau hapus kunci enkripsi (`SECRET_KEY` atau `.master-key`) setelah akun terhubung. Kalau terlanjur, isi ulang setup dan hubungkan ulang semua akun.
- Callback OAuth tetap bisa diakses tanpa login kantor, tetapi dilindungi `state` bertanda tangan yang kedaluwarsa dalam 10 menit dan hanya bisa dipakai sekali.
- **Data YouTube mengikuti kebijakan YouTube API:** **Putuskan** mencabut akses di Google lalu menghapus token dan statistik divisi itu. Jika Google terus menolak akses lebih dari 3 hari (dicabut dari akun Google atau kedaluwarsa), token dan statistiknya dihapus otomatis. Riwayat statistik hanya menyimpan 30 hari terakhir. Asisten CEO (Claude) tidak bisa membaca `data/secrets/` maupun `data/state.json` (berisi nama kanal dan statistik dari YouTube), jadi data akun Google tidak dikirim ke model AI. Semua staf AI juga memegang **batas konten bawaan** (tanpa konten seksual/intim, tanpa meniru orang nyata, tanpa kekerasan grafis) yang diperiksa ulang Editor QC dan tidak bisa dilonggarkan lewat aturan CEO.

### Manager Hubungan Eksternal

Satu tempat untuk koneksi tingkat aplikasi yang dipakai semua divisi. Buka lewat karakter **Manager Hubungan Eksternal** di Ruang CEO, atau tab **CEO** → **Hubungan eksternal**. Akun tiap divisi tidak diatur di sini, tetapi di tab **Sosmed** divisi itu (**Akun & Pengaturan**).

Panel ini berisi tiga bagian:
- **Aplikasi per platform:** satu kartu per platform. Tiap platform berstatus **Siap**, **Belum lengkap** (client tersimpan tetapi alamat kantor belum diisi), atau **Belum disetup**. Tombol di kartu: **Mulai setup** atau **Ubah setup**, **Panduan** (langkah demi langkah dan redirect URI siap salin), dan **Reset setup** (hanya bila client tidak diatur dari `.env`).
- **Fondasi kantor:** alamat kantor, tautan kebijakan privasi, dan ketentuan layanan, dengan tombol **Atur tautan**. Alamat kantor dipakai sebagai alamat kembali setelah login platform. Kebijakan dan ketentuan boleh kosong selama aplikasi Google masih *Testing*.
- **Akun tiap divisi:** status koneksi per divisi (**tanpa sosmed**, **menunggu setup kantor**, **akun belum terhubung**, atau **terhubung**). Klik divisi untuk membuka pengaturan sosmednya.

Di Ruang CEO, ringkasannya tampil sebagai satu penanda: **YouTube dan TikTok siap**, **YouTube siap** (atau TikTok saja), **Belum disetup**, atau **mode simulasi** (`npm run demo`: koneksi tiruan, tanpa setup apa pun). Selama koneksi platform belum siap, divisi belum bisa menghubungkan akunnya dan video yang disetujui menunggu.

### Status sosmed

Status sosmed tampil di empat tempat:
- **Titik di menu Sosmed:** muncul bila ada video di rak yang belum masuk antrean, ada upload yang gagal, atau semua upload dijeda. Titik berwarna merah bila ada yang gagal atau dijeda; arahkan kursor untuk melihat rinciannya.
- **Ringkasan di Ruang CEO:** per divisi, jumlah video **di antrean**, **diterbitkan**, **tayang hari ini**, dan **gagal**, ditambah kanal yang terhubung. Tanda **dijeda** dan **akun bermasalah** muncul di baris divisi. Tuas **Jeda semua** ada di bagian yang sama.
- **Status video:** **Dalam antrean**, **Di rak**, **Diterbitkan**, **Mengunggah**, **Tayang**, **Tayang sebagian**, **Gagal**, **Dibatalkan**, dan **Ditarik dari penayangan**. Video yang sudah tayang di satu kanal tetapi sedang diterbitkan ke kanal baru berstatus, misalnya, **Tayang, menunggu antrean TikTok**.
- **Status per kanal** di detail video: menunggu giliran, mengunggah, tayang, gagal (akan dicoba lagi), gagal, menunggu akun dihubungkan, atau ditarik.

Bila akun bermasalah, kartu akun dan peringatan di tab Sosmed menyebut penyebabnya: koneksi kantor belum disiapkan, akun belum dihubungkan, atau akun perlu **Hubungkan ulang** (token ditolak platform). Video yang sudah disetujui menunggu sampai masalahnya selesai, dan tidak hilang.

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
| `LIGHT_CONCURRENCY` | `1` | Tahap ringan (Brainstorm, Script, QC, Thumbnail) yang boleh jalan bersamaan |
| `HEAVY_CONCURRENCY` | `1` | Tahap Studio/render yang boleh jalan bersamaan |
| `MAX_TOTAL_CONCURRENCY` | `2` | Batas total semua tahap yang berjalan |
| `TIMEOUT_*_MIN` | 15 / 20 / 150 / 15 / 10 | Batas waktu Brainstorm / Script / Studio / QC / Thumbnail (menit). Naikkan `TIMEOUT_PRODUCTION_MIN` (misal 240) jika render sering timeout |
| `MAX_TURNS_*` | 25 / 30 / 600 / 30 / 25 | Langkah maksimal Claude per tahap |
| `MONITOR_SERVICES` | — | Service systemd lain yang ikut dipantau, misal `nginx,mysql` (Linux) |
| `MONITOR_INTERVAL_SEC` | `5` | Interval sampel Ruang Server |
| `ASSISTANT_MODEL` | — | Model khusus asisten, misal `claude-sonnet-5-5` agar lebih hemat |
| `TIMEOUT_ASSISTANT_MIN` / `MAX_TURNS_ASSISTANT` | `6` / `20` | Batas asisten |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` | — | Arsip Telegram. Kosong = fitur mati (tidak ada file yang dihapus). Lihat [Arsip Telegram](#arsip-telegram) |
| `ARCHIVE_ENABLED` | `1` | Isi `0` untuk mematikan arsip otomatis walau token sudah diisi |
| `MIN_FREE_DISK_GB` | `3` | Tahap render tidak dimulai jika sisa disk di bawah angka ini |
| `LIMIT_RESUME_DELAY_MIN` | `2` | Jeda (menit) setelah limit Claude reset sebelum antrean dilanjutkan otomatis |
| `MOCK_MODE` / `MOCK_SPEED` | `0` / `1` | Mode simulasi dan kecepatannya |
| `PUBLIC_URL` | — | Opsional, bisa diisi dari aplikasi. Alamat publik kantor untuk callback OAuth |
| `SECRET_KEY` | otomatis | Opsional. Kunci enkripsi token dan client (64 hex). Kosong = dibuat otomatis di `data/secrets/.master-key` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | — | Opsional, bisa diisi dari aplikasi (Manager Hubungan Eksternal di Ruang CEO). Milikmu sendiri, jangan di-commit |
| `TIKTOK_CLIENT_KEY` / `TIKTOK_CLIENT_SECRET` | — | Opsional, bisa diisi dari aplikasi (Manager Hubungan Eksternal di Ruang CEO). Dari app TikTok for Developers milikmu sendiri, jangan di-commit |
| `PRIVACY_URL` / `TERMS_URL` | — | Opsional, bisa diisi dari aplikasi. Tautan https kebijakan privasi dan ketentuan kantor ini, wajib sebelum aplikasi Google dipublish dan diaudit |
| `MOCK_SOCIAL` | ikut `MOCK_MODE` | Upload tiruan tanpa layanan luar |
| `STATS_INTERVAL_HOURS` | `6` | Interval pembaruan views/likes |
| `MAX_CONCURRENT_UPLOADS` | `0` | Batas upload bersamaan di semua divisi. `0` = tanpa batas (tiap divisi tetap satu upload sekaligus) |
| `NOTIFY_WEBHOOK_URL` | — | Webhook (misal Discord) untuk kabar tayang, gagal, atau akun bermasalah |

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
| Setelah pindah server, video yang sudah tayang terbaca "belum dikirim ke meja Sosmed" | Catatan tayang ada di `data/state.json` server lama. Pindahkan seluruh folder `data/` dari server yang aktif, termasuk `data/secrets/` dan `.master-key` (tanpa itu login sosmed tidak terbaca), dan hentikan service di server lama supaya tidak ikut mengunggah. Kalau catatan tayang sudah tidak ada, hubungkan akun lalu pakai **Cocokkan dengan kanal** di tab Antrean atau Rak (lihat bagian Agen Sosmed). Jangan kirim video lama ke meja Sosmed |
| Setelah pindah server, rak kosong padahal videonya masih tayang di sosmed | File ada di server lama. Hubungkan akun divisi, buka tab **Rak**, lalu **Cocokkan dengan kanal** dan **Masukkan ke rak**. Analitik terpantau walau filenya tidak ada. Kalau server lama nanti bisa diakses, pindahkan folder `data/` seutuhnya sebelum memasukkan video ke rak |
| Folder `data/` sudah dipindah tetapi video tidak bisa diputar | Dulu terjadi bila folder aplikasi di server baru berbeda. Sekarang lokasi job disesuaikan otomatis ke `DATA_DIR` saat server dinyalakan; restart server. Kalau tetap gagal, pastikan `data/jobs/` ikut tersalin |
| Server berhenti dengan pesan `ACCESS_TOKEN belum diisi` | Isi `ACCESS_TOKEN` di `.env` dengan `openssl rand -hex 24` |
| Semua tahap gagal cepat, log menyebut login/auth | Claude Code belum login untuk user yang menjalankan server. Jalankan `claude` sebagai user itu (`sudo -iu kantor claude` di VPS), atau isi `CLAUDE_CODE_OAUTH_TOKEN` |
| Antrean berhenti dengan tulisan "Limit Claude tercapai" | Kuota langganan Claude habis. Tidak perlu apa-apa: antrean dilanjutkan sendiri pada jam yang tertulis. Sudah menaikkan paket? Klik **Coba sekarang** |
| `final.mp4` berukuran 0 byte atau tidak bisa diputar | ffmpeg belum terpasang atau versinya di bawah 7. Pasang ffmpeg 7+, lalu ulangi dari tahap Studio |
| Video tanpa suara narasi | Tier `voice` Lemo-Opuscar belum terpasang. Jalankan `sh "$S" deps voice` (langkah 4.3) |
| Tahap Studio timeout | Render panjang. Naikkan `TIMEOUT_PRODUCTION_MIN` (misal 240), lalu **Ulangi**. Sutradara melanjutkan dari hasil yang sudah ada di folder |
| Mesin terasa berat atau service lain melambat | Lihat tab **Server**. Turunkan `HEAVY_CONCURRENCY`/`MAX_TOTAL_CONCURRENCY`, atau tambah swap |
| Tidak bisa login lewat HTTP biasa | `COOKIE_SECURE=1` hanya untuk HTTPS. Isi `0` jika belum memakai HTTPS |
| "Terlalu banyak percobaan. Tunggu 15 menit." | Terlalu banyak login gagal dari alamat yang sama. Tunggu 15 menit |
| Tombol **Hubungkan** belum muncul | Selesaikan dulu setup YouTube di **Manager Hubungan Eksternal** (Ruang CEO) |
| Google menampilkan `redirect_uri_mismatch` | *Authorized redirect URI* di Google Cloud harus persis sama dengan yang tampil di modal Setup YouTube (Manager Hubungan Eksternal) |
| Kartu akun meminta **Hubungkan ulang** setiap ±7 hari | Aplikasi OAuth masih berstatus *Testing*. Klik **Publish app** di OAuth consent screen |
| Setup YouTube berantakan atau client salah | **Reset setup** di kartu YouTube (Manager Hubungan Eksternal), lalu ulangi setup |
| Statistik video hilang setelah akun lama bermasalah | Google menolak akses akun itu lebih dari 3 hari, jadi datanya dihapus sesuai kebijakan YouTube API. Hubungkan ulang, dan statistik terkumpul lagi |
| Video terunggah sebagai privat walau diatur publik | Proyek API belum lolos audit YouTube. Ajukan audit, atau ubah visibilitas manual di YouTube Studio |
| Upload tidak jalan padahal sudah dijadwalkan | Cek tuas **Jeda semua** di CEO dan jeda per divisi. Bila divisi punya antrean, video baru diunggah saat sesi antrean terbuka dan slotnya masih ada |
| Tab Actions menampilkan "Deploy dilewati" | Secret `SSH_HOST`, `SSH_USER`, atau `SSH_KEY` belum diisi di GitHub (langkah 5.8). Tes tetap berjalan |
| Deploy gagal: `sudo: a password is required` | Izin restart belum dipasang. Salin `deploy/sudoers-kantor` ke `/etc/sudoers.d/kantor-digital` di VPS (langkah 5.8) |
| Push ke `main` tidak memperbarui VPS | Memang begitu. Deploy hanya dari tag rilis `v*` (langkah 5.8) |
| Deploy berhenti di "Waiting for review" | Environment `production` memakai Required reviewers. Buka run di tab Actions → **Review deployments** → Approve |
| Deploy ditolak: "Branch/tag is not allowed to deploy to production" | Tambahkan aturan **tag** `v*` di Environments → `production` → Deployment branches and tags |
| Deploy gagal: `ada perubahan lokal` | Ada file yang diubah langsung di VPS. Periksa `git status` di VPS, bereskan, lalu jalankan ulang workflow. Skrip sengaja tidak menimpa |
| Deploy gagal: `commit tag ... tidak ada di main` | Tag dibuat dari branch lain. Merge ke `main` dulu, hapus tag itu, lalu buat tag baru dari `main` |
| Deploy gagal: `Nama tag ... tidak valid` | Pakai format `v1.2.3` atau `v1.2.3-rc.1` |
| Deploy gagal: `SyntaxError: Unexpected token '?'` atau `butuh 20+` | Sesi SSH menemukan Node lama. Skrip memakai node dari `ExecStart` service; jika masih salah, cek `which -a node` di VPS, hapus Node lama, atau isi `NODE_BIN` di `deploy.sh` |
| Deploy gagal: `Host key verification failed` | Isi secret `SSH_KNOWN_HOSTS` dengan hasil `ssh-keyscan -H IP_VPS`, atau periksa `SSH_PORT` |
| Deploy berhasil di Actions tapi tampilan lama | Muat ulang paksa browser (Ctrl/Cmd+Shift+R). Jika masih sama, cek `git describe --tags` di VPS dan `journalctl -u kantor-digital -n 40` |

---

## 10. Struktur kode
```
server.js             HTTP + login + SSE realtime + API
lib/config.js         pembacaan .env dan nilai default
lib/store.js          penyimpanan state JSON (divisi, job, aturan, usage, chat)
lib/orchestrator.js   antrean ringan/berat & alur tahap
lib/runner.js         menjalankan Claude Code (atau simulator) dan membaca usage
lib/limit.js          membaca pesan limit Claude dan menghitung waktu reset
lib/stages.js         definisi tahap & prompt staf (ubah di sini untuk mengubah cara kerja staf)
lib/monitor.js        pemantau CPU/RAM/disk/proses untuk Ruang Server
lib/assistant.js      Asisten CEO (Claude Code mode baca saja)
lib/publisher.js      Agen Sosmed: antrean terjadwal, upload, retry, statistik
lib/social/           adaptor per platform (youtube.js, tiktok.js, mock.js untuk simulasi)
lib/secrets.js        penyimpanan token & client sosmed terenkripsi (kunci otomatis)
lib/appsetup.js       setup aplikasi sosmed dari UI (alamat kantor, client Google)
lib/notify.js         webhook notifikasi opsional
test/                 tes otomatis (npm test)
public/office.js      renderer kantor isometrik (canvas)
public/app.js         panel kontrol
public/guides.js      panduan setup per platform sosmed
deploy/               systemd, nginx, deploy.sh (dipakai CI), sudoers-kantor
.github/workflows/   ci.yml: tes setiap push/PR, deploy SSH dari tag rilis
.github/CODEOWNERS    jalur yang wajib di-review pemilik
CONTRIBUTING.md       cara berkontribusi
CLAUDE.md             panduan untuk Claude Code (UI wajib lewat skill antislop-ui)
DESIGN.md             arah desain dan token tampilan
.claude/skills/       skill antislop-ui yang dipakai kontributor yang memakai Claude Code
SECURITY.md           cara melaporkan celah keamanan
```

**Konvensi tampilan** (`public/`): arah desain lengkap ada di [DESIGN.md](DESIGN.md), dan perubahan UI wajib lolos checklist skill `antislop-ui` (lihat [CLAUDE.md](CLAUDE.md)). Ringkasnya: tanpa emoji atau panah dekoratif di tombol, judul, dan label. Emoji hanya untuk identitas (avatar staf, kanvas kantor). Informasi berupa daftar fakta memakai `kv()`, bagian bergaris memakai `section()`, dan isi sekunder dilipat dengan `details.fold` (beri `data-k` agar status buka/tutup bertahan saat data diperbarui). Satu aksi utama per kartu, aksi merusak memakai `btn quiet danger`, teks panjang dipotong dengan `longText()`.

**Belum termasuk:** video biasa (non-Reels) di Facebook, penggantian sampul Instagram setelah tayang, dan penarikan video Instagram dari kantor. Angka "≈ $" di panel adalah estimasi dari Claude Code, bukan tagihan.

---

## 11. Kontribusi & keamanan

Kontribusi terbuka untuk semua orang lewat fork dan pull request. Baca [CONTRIBUTING.md](CONTRIBUTING.md) dulu. Singkatnya: `npm test` harus lolos, tanpa dependency npm baru, dan tanpa `.env` atau `data/` di commit.

**Celah keamanan jangan dilaporkan lewat issue publik.** Pakai **Security → Report a vulnerability** di GitHub. Lihat [SECURITY.md](SECURITY.md).

Untuk yang memasang sendiri dari repo ini: pakai tag rilis, bukan `main`, dan baca perubahan di antara dua rilis sebelum memperbarui server (`git log --oneline v1.1.0..v1.2.0`).

---

## 12. Lisensi

[MIT](LICENSE). Lemo-Opuscar dan Claude Code adalah proyek terpisah dengan lisensi dan ketentuannya sendiri.

---

## 13. Dukung proyek ini

Kantor Digital gratis dan terbuka. Kalau proyek ini membantu pekerjaanmu, kamu bisa mendukung pengembangannya lewat [Trakteer](https://trakteer.id/fauzan_m_fajri) (QRIS, e-wallet, atau transfer bank).
