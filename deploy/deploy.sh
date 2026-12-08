#!/usr/bin/env bash
# Dijalankan DI SERVER oleh GitHub Actions (lewat `ssh ... bash -s < deploy/deploy.sh`).
# Bisa juga dijalankan manual di VPS: bash deploy/deploy.sh
#
# Variabel (opsional):
#   APP_DIR        folder aplikasi           (default: ~/kantor-digital)
#   SERVICE        nama service systemd      (default: kantor-digital)
#   PORT           port aplikasi             (default: baca .env, lalu 8787)
#   EXPECTED_SHA   commit yang memicu deploy (hanya untuk peringatan)
#   IDLE_WAIT      detik maksimal menunggu antrean kosong sebelum restart (default: 600)
set -euo pipefail

APP_DIR="${APP_DIR:-}"
[ -n "$APP_DIR" ] || APP_DIR="$HOME/kantor-digital"
SERVICE="${SERVICE:-kantor-digital}"
IDLE_WAIT="${IDLE_WAIT:-600}"

log() { printf '[deploy] %s\n' "$*"; }

cd "$APP_DIR"
PORT="${PORT:-$(grep -E '^PORT=' .env 2>/dev/null | tail -1 | cut -d= -f2 | tr -d '"' || true)}"
PORT="${PORT:-8787}"

PREV="$(git rev-parse HEAD)"
log "versi sekarang: ${PREV:0:7}"

# 1. Tarik kode. --ff-only: gagal (bukan menimpa) jika server punya commit lokal.
git fetch --prune origin main
git merge --ff-only origin/main
NEW="$(git rev-parse HEAD)"
if [ -n "${EXPECTED_SHA:-}" ] && [ "$NEW" != "$EXPECTED_SHA" ]; then
  log "catatan: server di ${NEW:0:7}, workflow memicu ${EXPECTED_SHA:0:7} (ada commit lebih baru di main)"
fi
if [ "$PREV" = "$NEW" ]; then
  log "tidak ada perubahan kode, tetap memverifikasi service"
fi

# 2. Dependensi (hanya jika package.json mendeklarasikannya).
if node -e "process.exit(Object.keys(require('./package.json').dependencies||{}).length?0:1)"; then
  log "memasang dependensi"
  npm install --omit=dev --no-audit --no-fund
fi
node --check server.js

# 3. Tunggu antrean kosong supaya render yang sedang berjalan tidak terpotong.
busy() {
  [ -f data/state.json ] || return 1
  node -e "
    const s = JSON.parse(require('fs').readFileSync('data/state.json', 'utf8'));
    process.exit((s.jobs || []).some((j) => ['running', 'queued'].includes(j.status)) ? 0 : 1);
  " 2>/dev/null
}
waited=0
while busy && [ "$waited" -lt "$IDLE_WAIT" ]; do
  [ "$waited" -eq 0 ] && log "ada pekerjaan berjalan, menunggu selesai (maks ${IDLE_WAIT} dtk)"
  sleep 15
  waited=$((waited + 15))
done
if busy; then log "batas tunggu habis, restart dilanjutkan (tahap yang berjalan ditandai gagal dan bisa diulang)"; fi

# 4. Restart + cek kesehatan; kembalikan versi lama jika gagal.
healthy() {
  for _ in $(seq 1 15); do
    if curl -fsS -o /dev/null "http://127.0.0.1:${PORT}/"; then return 0; fi
    sleep 2
  done
  return 1
}
log "restart service ${SERVICE}"
sudo -n systemctl restart "$SERVICE"
if healthy; then
  log "sehat. terpasang: ${NEW:0:7}"
  exit 0
fi

log "GAGAL sehat setelah restart, mengembalikan ke ${PREV:0:7}"
git reset --hard "$PREV"
sudo -n systemctl restart "$SERVICE"
if healthy; then log "versi lama pulih"; else log "versi lama juga tidak sehat, periksa: journalctl -u ${SERVICE} -n 80"; fi
exit 1
