'use strict';

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.master = null;
    this.noiseBuf = null;
    this.lastTime = {};
  }

  init() {
    if (this.ctx) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.28;
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate * 1.2;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    } catch (_) {}
  }

  unlock() {
    this.init();
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(m) {
    this.muted = !!m;
    if (this.master && this.ctx) {
      this.master.gain.setValueAtTime(this.muted ? 0 : 0.28, this.ctx.currentTime);
    }
  }

  _canPlay(key, minGap) {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return false;
    const now = this.ctx.currentTime;
    if (this.lastTime[key] && now - this.lastTime[key] < minGap) return false;
    this.lastTime[key] = now;
    return true;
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
    } else if (type === 'emp') {
      if (!this._canPlay('emp', 0.12)) return;
      this._osc('sine', 880, 90, 0.38, 0.38 * vol, now);
    } else if (type === 'tesla') {
      if (!this._canPlay('tesla', 0.08)) return;
      this._osc('sawtooth', 1200, 320, 0.09, 0.18 * vol, now);
    } else if (type === 'swap') {
      this._osc('square', 330, 660, 0.12, 0.22 * vol, now);
      this._osc('square', 660, 880, 0.12, 0.22 * vol, now + 0.09);
    }
  }

  _osc(type, f0, f1, dur, gainVal, t) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(15, f1), t + dur);
    g.gain.setValueAtTime(gainVal, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g);
    g.connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  _noise(dur, freq, gainVal, t) {
    if (!this.noiseBuf) return;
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
    s.start(t);
    s.stop(t + dur + 0.02);
  }
}

const SFX = new SoundEngine();
