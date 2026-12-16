'use strict';
// Daftar platform + pemilih adaptor (tiruan untuk simulasi, sungguhan untuk live).
const { createMockAdapter } = require('./mock');
const { createYoutubeAdapter } = require('./youtube');
const { createTiktokAdapter } = require('./tiktok');
const { createMetaAdapter } = require('./meta');

// ready: sudah bisa dipakai di fase ini. Platform lain tampil sebagai "segera".
// led: warna angka di papan views kanvas (layar gelap), sengaja berbeda jauh antar platform dan lebih terang dari `color`.
const PLATFORMS = [
  { id: 'youtube', name: 'YouTube', emoji: '▶️', color: '#ff0033', led: '#ff4b4b', ready: true, phase: 1 },
  { id: 'instagram', name: 'Instagram', emoji: '📸', color: '#e1306c', led: '#ff7ac6', ready: true, phase: 2 },
  { id: 'facebook', name: 'Facebook', emoji: '📘', color: '#1877f2', led: '#5aa2ff', ready: true, phase: 2 },
  { id: 'tiktok', name: 'TikTok', emoji: '🎵', color: '#25f4ee', led: '#25f4ee', ready: true, phase: 3 },
];
const PLATFORM_IDS = PLATFORMS.map((p) => p.id);

function createAdapters(cfg) {
  const out = {};
  for (const p of PLATFORMS) {
    if (!p.ready) continue;
    if (cfg.mockSocial) out[p.id] = createMockAdapter(p, { speed: cfg.mockSpeed || 1 });
    else if (p.id === 'youtube') out[p.id] = createYoutubeAdapter(cfg);
    else if (p.id === 'tiktok') out[p.id] = createTiktokAdapter(cfg);
    else if (p.id === 'instagram' || p.id === 'facebook') out[p.id] = createMetaAdapter(p.id, cfg);
  }
  return out;
}

module.exports = { PLATFORMS, PLATFORM_IDS, createAdapters };
