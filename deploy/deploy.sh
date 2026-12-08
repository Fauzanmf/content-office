#!/usr/bin/env bash
# Dijalankan DI SERVER oleh GitHub Actions (lewat `ssh ... bash -s < deploy/deploy.sh`).
# Bisa juga dijalankan manual di VPS: bash deploy/deploy.sh
#
# Variabel (opsional):
#   APP_DIR        folder aplikasi           (default: ~/kantor-digital)
#   SERVICE        nama service systemd      (default: kantor-digital)
#   PORT           port aplikasi             (default: baca .env, lalu 8787)
#   DEPLOY_TAG     tag rilis yang dipasang, misal v1.2.3
#                  (default: tag terbaru yang ada di main)
#   EXPECTED_SHA   commit tag menurut GitHub Actions; deploy dibatalkan jika berbeda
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

# 1. Ambil tag rilis. Server memasang tag (HEAD terlepas), bukan branch main,
#    jadi kode yang baru di-merge tidak jalan sebelum kamu membuat rilis.
git fetch --prune --force --tags origin main
if [ -z "${DEPLOY_TAG:-}" ]; then
  DEPLOY_TAG="$(git describe --tags --abbrev=0 --match 'v*' origin/main 2>/dev/null || true)"
  [ -n "$DEPLOY_TAG" ] || { log "belum ada tag rilis v* di main"; exit 1; }
fi
if ! printf '%s' "$DEPLOY_TAG" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$'; then
  log "nama tag tidak valid: $DEPLOY_TAG"; exit 1
fi
NEW="$(git rev-parse --verify --quiet "refs/tags/${DEPLOY_TAG}^{commit}" || true)"
[ -n "$NEW" ] || { log "tag $DEPLOY_TAG tidak ditemukan di origin"; exit 1; }
if [ -n "${EXPECTED_SHA:-}" ] && [ "$NEW" != "$EXPECTED_SHA" ]; then
  log "tag $DEPLOY_TAG menunjuk ${NEW:0:7}, padahal workflow memicu ${EXPECTED_SHA:0:7}. Dibatalkan"
  exit 1
fi
if ! git merge-base --is-ancestor "$NEW" origin/main; then
  log "commit tag $DEPLOY_TAG tidak ada di main. Dibatalkan"; exit 1
fi
# Gagal (bukan menimpa) jika ada perubahan lokal yang belum di-commit di server.
if ! git diff --quiet || ! git diff --cached --quiet; then
  log "ada perubahan lokal di $APP_DIR (lihat git status). Dibatalkan"; exit 1
fi
git checkout --quiet --detach "$NEW"
log "memasang $DEPLOY_TAG (${NEW:0:7})"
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
  log "sehat. terpasang: $DEPLOY_TAG (${NEW:0:7})"
  exit 0
fi

log "GAGAL sehat setelah restart, mengembalikan ke ${PREV:0:7}"
git checkout --quiet --detach "$PREV"
sudo -n systemctl restart "$SERVICE"
if healthy; then log "versi lama pulih"; else log "versi lama juga tidak sehat, periksa: journalctl -u ${SERVICE} -n 80"; fi
exit 1
