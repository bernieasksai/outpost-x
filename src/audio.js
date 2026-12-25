'use strict';

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    try {
      this.muted = localStorage.getItem('outpostx_muted') === '1';
    } catch (_) {}
    this.master = null;
    this.compressor = null;
    this.noiseBuf = null;
    this.lastTime = {};
    this.maxVoices = 14;
    this.activeVoices = 0;
    this._boomWindow = []; // timestamps of recent boom/bigboom (max 3 per 100ms)

    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && this.ctx && this.ctx.state !== 'running' && !this.muted) {
          this.ctx.resume().catch(() => {});
        }
      });
    }
  }

  init() {
    if (this.ctx) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.28;

      if (typeof this.ctx.createDynamicsCompressor === 'function') {
        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.setValueAtTime(-12, this.ctx.currentTime);
        this.compressor.knee.setValueAtTime(6, this.ctx.currentTime);
        this.compressor.ratio.setValueAtTime(12, this.ctx.currentTime);
        this.compressor.attack.setValueAtTime(0.003, this.ctx.currentTime);
        this.compressor.release.setValueAtTime(0.15, this.ctx.currentTime);
        this.master.connect(this.compressor);
        this.compressor.connect(this.ctx.destination);
      } else {
        this.master.connect(this.ctx.destination);
      }

      const len = this.ctx.sampleRate * 1.2;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    } catch (_) {}
  }

  unlock() {
    this.init();
    if (this.ctx && this.ctx.state !== 'running') {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(m) {
    this.muted = !!m;
    try { localStorage.setItem('outpostx_muted', this.muted ? '1' : '0'); } catch (_) {}
    if (this.master && this.ctx) {
      this.master.gain.setValueAtTime(this.muted ? 0 : 0.28, this.ctx.currentTime);
    }
  }

  _canPlay(key, minGap) {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return false;
    if (this.activeVoices >= this.maxVoices) return false;
    const now = this.ctx.currentTime;
    if (this.lastTime[key] && now - this.lastTime[key] < minGap) return false;
    if (key === 'boom' || key === 'bigboom') {
      this._boomWindow = this._boomWindow.filter(ts => now - ts < 0.1);
      if (this._boomWindow.length >= 3) return false;
      this._boomWindow.push(now);
    }
    this.lastTime[key] = now;
    return true;
  }

  _trackVoice(node) {
    this.activeVoices++;
    let done = false;
    const dec = () => {
      if (done) return;
      done = true;
      this.activeVoices = Math.max(0, this.activeVoices - 1);
    };
    node.onended = dec;
  }

  play(type, vol = 1) {
    if (!this.ctx) this.init();
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    if (type === 'mg') {
      if (!this._canPlay('mg', 0.045)) return;
      this._osc('square', 340, 110, 0.055, 0.16 * vol, now);
      this._noise(0.04, 1800, 0.08 * vol, now);
    } else if (type === 'cannon') {
      if (!this._canPlay('cannon', 0.08)) return;
      this._osc('triangle', 150, 38, 0.19, 0.42 * vol, now);
      this._noise(0.16, 520, 0.32 * vol, now);
    } else if (type === 'rail') {
      if (!this._canPlay('rail', 0.08)) return;
      this._osc('sawtooth', 920, 180, 0.2, 0.28 * vol, now);
      this._noise(0.12, 3200, 0.18 * vol, now);
    } else if (type === 'missile') {
      if (!this._canPlay('missile', 0.06)) return;
      this._osc('sawtooth', 260, 520, 0.14, 0.14 * vol, now);
      this._noise(0.18, 1200, 0.15 * vol, now);
    } else if (type === 'crunch') {
      if (!this._canPlay('crunch', 0.06)) return;
      this._osc('sawtooth', 120, 42, 0.14, 0.34 * vol, now);
      this._noise(0.14, 700, 0.35 * vol, now);
    } else if (type === 'collapse') {
      if (!this._canPlay('collapse', 0.12)) return;
      this._osc('triangle', 95, 24, 0.48, 0.55 * vol, now);
      this._noise(0.45, 360, 0.48 * vol, now);
    } else if (type === 'boom') {
      if (!this._canPlay('boom', 0.07)) return;
      this._osc('sine', 125, 28, 0.32, 0.5 * vol, now);
      this._noise(0.32, 480, 0.44 * vol, now);
    } else if (type === 'bigboom') {
      if (!this._canPlay('bigboom', 0.12)) return;
      this._osc('sine', 110, 20, 0.62, 0.65 * vol, now);
      this._noise(0.6, 300, 0.55 * vol, now);
    } else if (type === 'powerup') {
      if (!this._canPlay('powerup', 0.05)) return;
      this._osc('triangle', 520, 780, 0.09, 0.28 * vol, now);
      this._osc('triangle', 780, 1180, 0.13, 0.28 * vol, now + 0.07);
    } else if (type === 'boost') {
      if (!this._canPlay('boost', 0.1)) return;
      this._osc('sawtooth', 180, 440, 0.22, 0.22 * vol, now);
      this._noise(0.24, 1500, 0.2 * vol, now);
    } else if (type === 'emp' || type === 'blackout') {
      if (!this._canPlay('emp', 0.12)) return;
      this._osc('sine', 880, 90, 0.38, 0.38 * vol, now);
    } else if (type === 'tesla') {
      if (!this._canPlay('tesla', 0.08)) return;
      this._osc('sawtooth', 1200, 320, 0.09, 0.18 * vol, now);
    } else if (type === 'siege') {
      if (!this._canPlay('siege', 0.15)) return;
      this._osc('sawtooth', 160, 75, 0.24, 0.32 * vol, now);
      this._noise(0.18, 420, 0.22 * vol, now);
    } else if (type === 'lock') {
      if (!this._canPlay('lock', 0.09)) return;
      this._osc('sine', 960, 1320, 0.06, 0.14 * vol, now);
    } else if (type === 'overheat') {
      if (!this._canPlay('overheat', 0.2)) return;
      this._noise(0.35, 2200, 0.28 * vol, now);
      this._osc('sawtooth', 260, 90, 0.28, 0.22 * vol, now);
    } else if (type === 'mortar') {
      if (!this._canPlay('mortar', 0.12)) return;
      this._osc('triangle', 120, 34, 0.28, 0.52 * vol, now);
      this._osc('sine', 420, 190, 0.34, 0.12 * vol, now + 0.05);
      this._noise(0.22, 400, 0.34 * vol, now);
    } else if (type === 'ricochet') {
      if (!this._canPlay('ricochet', 0.06)) return;
      this._osc('sine', 1650, 2900, 0.09, 0.20 * vol, now);
      this._osc('triangle', 2200, 980, 0.11, 0.14 * vol, now + 0.03);
    } else if (type === 'medal') {
      if (!this._canPlay('medal', 0.04)) return;
      this._osc('triangle', 740, 1110, 0.07, 0.24 * vol, now);
      this._osc('triangle', 1110, 1480, 0.11, 0.24 * vol, now + 0.06);
    } else if (type === 'convoy') {
      if (!this._canPlay('convoy', 0.25)) return;
      this._osc('square', 440, 660, 0.10, 0.18 * vol, now);
      this._osc('square', 440, 660, 0.10, 0.18 * vol, now + 0.14);
    } else if (type === 'swap') {
      if (!this._canPlay('swap', 0.08)) return;
      this._osc('square', 330, 660, 0.12, 0.22 * vol, now);
      this._osc('square', 660, 880, 0.12, 0.22 * vol, now + 0.09);
    } else if (type === 'train_horn') {
      if (!this._canPlay('train_horn', 0.8)) return;
      this._osc('sawtooth', 148, 144, 0.55, 0.28 * vol, now);
      this._osc('sawtooth', 186, 182, 0.55, 0.22 * vol, now);
      this._osc('triangle', 110, 108, 0.62, 0.20 * vol, now + 0.06);
    } else if (type === 'boss_phase') {
      if (!this._canPlay('boss_phase', 0.4)) return;
      this._osc('sawtooth', 110, 42, 0.55, 0.42 * vol, now);
      this._osc('triangle', 520, 880, 0.28, 0.24 * vol, now + 0.12);
      this._noise(0.45, 420, 0.36 * vol, now);
    } else if (type === 'plasma_beam') {
      if (!this._canPlay('plasma_beam', 0.25)) return;
      this._osc('sawtooth', 220, 460, 0.42, 0.26 * vol, now);
      this._osc('sine', 660, 310, 0.46, 0.20 * vol, now + 0.04);
      this._noise(0.35, 2400, 0.16 * vol, now);
    } else if (type === 'super_aa') {
      if (!this._canPlay('super_aa', 0.12)) return;
      this._osc('sine', 880, 1420, 0.08, 0.18 * vol, now);
      this._osc('sawtooth', 320, 740, 0.22, 0.24 * vol, now + 0.06);
      this._noise(0.24, 1800, 0.18 * vol, now + 0.06);
    } else if (type === 'casing_clink') {
      if (!this._canPlay('casing_clink', 0.25)) return;
      this._osc('triangle', 2400, 1450, 0.055, 0.10 * vol, now);
    } else if (type === 'scrap_pickup') {
      if (!this._canPlay('scrap_pickup', 0.045)) return;
      this._osc('triangle', 820, 1240, 0.06, 0.16 * vol, now);
    } else if (type === 'supply_upgrade') {
      if (!this._canPlay('supply_upgrade', 0.15)) return;
      this._osc('triangle', 440, 660, 0.10, 0.24 * vol, now);
      this._osc('triangle', 660, 880, 0.11, 0.24 * vol, now + 0.08);
      this._osc('triangle', 880, 1320, 0.16, 0.26 * vol, now + 0.16);
    }
  }

  _osc(type, f0, f1, dur, gainVal, t) {
    if (this.activeVoices >= this.maxVoices) return;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(gainVal, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g);
    g.connect(this.master);
    this._trackVoice(o);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  _noise(dur, freq, gainVal, t) {
    if (!this.noiseBuf || this.activeVoices >= this.maxVoices) return;
    const s = this.ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(freq, t);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gainVal, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(flt);
    flt.connect(g);
    g.connect(this.master);
    this._trackVoice(s);
    s.start(t);
    s.stop(t + dur + 0.02);
  }
}

const SFX = new SoundEngine();
