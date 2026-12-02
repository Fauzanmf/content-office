'use strict';
// Penyimpanan JSON sederhana dengan penulisan atomik (tmp + rename).
const fs = require('fs');
const path = require('path');

class Store {
  constructor(dataDir) {
    this.dir = dataDir;
    this.file = path.join(dataDir, 'state.json');
    fs.mkdirSync(dataDir, { recursive: true });
    this.data = { divisions: [], jobs: [], rules: [] };
    if (fs.existsSync(this.file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        this.data.divisions = Array.isArray(parsed.divisions) ? parsed.divisions : [];
        this.data.jobs = Array.isArray(parsed.jobs) ? parsed.jobs : [];
        this.data.rules = Array.isArray(parsed.rules) ? parsed.rules : [];
      } catch (e) {
        const bak = this.file + '.rusak-' + Date.now();
        fs.copyFileSync(this.file, bak);
        console.error(`[store] state.json tidak terbaca, disalin ke ${bak}:`, e.message);
      }
    }
    this._timer = null;
  }

  save() {
    if (this._timer) return;
    this._timer = setTimeout(() => {
      this._timer = null;
      this.flush();
    }, 400);
  }

  flush() {
    const out = {
      divisions: this.data.divisions,
      rules: this.data.rules,
      // Log di state.json dipotong; log lengkap ada di log.txt tiap folder job.
      jobs: this.data.jobs.map((j) => ({ ...j, log: (j.log || []).slice(-80) })),
    };
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(out, null, 2));
    fs.renameSync(tmp, this.file);
  }

  division(id) {
    return this.data.divisions.find((d) => d.id === id);
  }
  job(id) {
    return this.data.jobs.find((j) => j.id === id);
  }
}

module.exports = Store;
