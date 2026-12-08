'use strict';
// Notifikasi opsional: POST JSON {title, text, url, content} ke NOTIFY_WEBHOOK_URL. Gagal kirim tidak mengganggu kerja.
// `content` menggabungkan judul, teks, dan tautan, sehingga webhook Discord langsung bisa menampilkannya.

function createNotifier(cfg) {
  const url = cfg.notifyWebhookUrl;
  return function notify({ title, text, url: link }) {
    if (!url) return;
    const base = cfg.publicUrl || '';
    const full = link ? (link.startsWith('http') ? link : base + link) : base || undefined;
    const t = String(title || '');
    const x = String(text || '');
    const content = [`**${t}**`, x, full].filter(Boolean).join('\n').slice(0, 1900);
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: t, text: x, url: full, content }),
      signal: AbortSignal.timeout(10000),
    }).catch((e) => console.warn(`[notify] gagal mengirim: ${e.message}`));
  };
}

module.exports = { createNotifier };
