'use strict';

class OutpostRenderer {
  constructor(canvas, minimapCanvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.mmCanvas = minimapCanvas;
    this.mmCtx = minimapCanvas ? minimapCanvas.getContext('2d') : null;
    this.camX = WORLD_W * 0.5;
    this.camY = WORLD_H - 450;
    this.camFocusX = this.camX;
    this.camLeadX = 0;
    this._camInitMissionKey = '';
    this.lastAllyMarkers = [];
    this.viewW = 1280;
    this.viewH = 800;
    this.dpr = 1;
    this.camZoom = 1;
    this.patterns = {};
    this.lights = {};
    this.vignetteCache = null;
    this.vignetteKey = '';

    // Persistent chunked scar layer (512x512 world chunks at 0.5x = 256x256 px = 0.25 MiB each, cap 20 = 5 MiB peak)
    this.scarChunkSize = 512;
    this.scarScale = 0.5;
    this.scarChunks = new Map();
    this.scarMaxChunks = 20;
    this._scarVisibleKeys = new Set();
    this._scarMissionKey = '';
    this._lastTick = -1;

    // Transient one-shot VFX from sim.drainFxEvents()
    this._fxList = [];

    // Per-player visual animation state (tread scroll, walk stride, recoil, afterimages)
    this._pAnim = new Map();

    this._buildPatterns();
    this._buildLightSprites();
  }

  _makeTile(size, drawFn) {
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const g = c.getContext('2d');
    drawFn(g, size);
    return this.ctx.createPattern(c, 'repeat');
  }

  _buildPatterns() {
    // 1. Coastal night-ops gritty slate/mud/gravel (lifted slightly for unit contrast)
    this.patterns.coastal = this._makeTile(128, (g, s) => {
      g.fillStyle = '#1b2422';
      g.fillRect(0, 0, s, s);
      const rng = makeRng(701);
      for (let i = 0; i < 220; i++) {
        g.fillStyle = rng() < 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.22)';
        g.fillRect(Math.floor(rng() * s), Math.floor(rng() * s), 2 + Math.floor(rng() * 4), 2 + Math.floor(rng() * 3));
      }
      g.strokeStyle = 'rgba(0,0,0,0.20)';
      g.lineWidth = 1;
      g.strokeRect(0.5, 0.5, s - 1, s - 1);
    });

    // 2. Scorched Refinery ash/rust/gravel
    this.patterns.refinery = this._makeTile(128, (g, s) => {
      g.fillStyle = '#241e1a';
      g.fillRect(0, 0, s, s);
      const rng = makeRng(702);
      for (let i = 0; i < 240; i++) {
        const r = rng();
        g.fillStyle = r < 0.38 ? 'rgba(180,83,9,0.07)' : (r < 0.68 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.24)');
        g.fillRect(Math.floor(rng() * s), Math.floor(rng() * s), 2 + Math.floor(rng() * 5), 2 + Math.floor(rng() * 4));
      }
      g.strokeStyle = 'rgba(0,0,0,0.32)';
      g.beginPath();
      g.moveTo(18, 22); g.lineTo(54, 48); g.lineTo(86, 40);
      g.stroke();
    });

    // 3. Iron Citadel blackout tactical concrete/steel (lifted for boss readability)
    this.patterns.citadel = this._makeTile(128, (g, s) => {
      g.fillStyle = '#191d27';
      g.fillRect(0, 0, s, s);
      g.strokeStyle = 'rgba(56,189,248,0.07)';
      g.lineWidth = 1;
      g.strokeRect(0.5, 0.5, s - 1, s - 1);
      g.strokeRect(64.5, 0.5, 63, 63);
      g.strokeRect(0.5, 64.5, 63, 63);
      const rng = makeRng(703);
      for (let i = 0; i < 150; i++) {
        g.fillStyle = rng() < 0.5 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.22)';
        g.fillRect(Math.floor(rng() * s), Math.floor(rng() * s), 2, 2);
      }
    });

    // 4. Weathered Dark Asphalt with cracks & oil stains
    this.patterns.asphalt = this._makeTile(128, (g, s) => {
      g.fillStyle = '#222833';
      g.fillRect(0, 0, s, s);
      const rng = makeRng(704);
      for (let i = 0; i < 250; i++) {
        g.fillStyle = rng() < 0.5 ? 'rgba(255,255,255,0.038)' : 'rgba(0,0,0,0.22)';
        g.fillRect(Math.floor(rng() * s), Math.floor(rng() * s), 2, 2);
      }
      g.fillStyle = 'rgba(6, 10, 16, 0.34)';
      g.beginPath(); g.ellipse(42, 74, 16, 10, 0.4, 0, Math.PI * 2); g.fill();
      g.strokeStyle = 'rgba(5, 8, 12, 0.58)';
      g.lineWidth = 1.2;
      g.beginPath(); g.moveTo(80, 12); g.lineTo(94, 42); g.lineTo(86, 68); g.stroke();
    });

    // 5. Industrial Steel-Reinforced Concrete
    this.patterns.concrete = this._makeTile(96, (g, s) => {
      g.fillStyle = '#2a313d';
      g.fillRect(0, 0, s, s);
      g.strokeStyle = 'rgba(15,23,42,0.72)';
      g.lineWidth = 2;
      g.strokeRect(1, 1, s - 2, s - 2);
      g.fillStyle = 'rgba(148,163,184,0.12)';
      g.fillRect(6, 6, 4, 4); g.fillRect(s - 10, 6, 4, 4);
      g.fillRect(6, s - 10, 4, 4); g.fillRect(s - 10, s - 10, 4, 4);
    });
  }

  _makeGlowSprite(size, innerRgba, midRgba, outerRgba) {
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const g = c.getContext('2d');
    const h = size * 0.5;
    const grad = g.createRadialGradient(h, h, size * 0.04, h, h, h);
    grad.addColorStop(0, innerRgba);
    grad.addColorStop(0.45, midRgba);
    grad.addColorStop(1, outerRgba);
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    return c;
  }

  _makeConeSprite(len, halfAngle, innerRgba, midRgba, outerRgba) {
    const pad = 8;
    const halfH = Math.ceil(Math.sin(halfAngle) * len) + pad;
    const w = len + pad;
    const h = halfH * 2;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(4, halfH, 6, 4, halfH, len);
    grad.addColorStop(0, innerRgba);
    grad.addColorStop(0.55, midRgba);
    grad.addColorStop(1, outerRgba);
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(4, halfH);
    g.arc(4, halfH, len, -halfAngle, halfAngle);
    g.closePath();
    g.fill();
    return { canvas: c, ox: 4, oy: halfH, len };
  }

  _buildLightSprites() {
    // Pre-baked radial glow sprites (ZERO per-frame createRadialGradient in render loop!)
    this.lights.white  = this._makeGlowSprite(128, 'rgba(255,255,255,0.85)', 'rgba(255,255,255,0.28)', 'rgba(255,255,255,0)');
    this.lights.orange = this._makeGlowSprite(128, 'rgba(255,214,102,0.88)', 'rgba(249,115,22,0.38)', 'rgba(249,115,22,0)');
    this.lights.red    = this._makeGlowSprite(128, 'rgba(255,120,120,0.88)', 'rgba(244,63,94,0.38)', 'rgba(244,63,94,0)');
    this.lights.cyan   = this._makeGlowSprite(128, 'rgba(186,230,253,0.85)', 'rgba(56,189,248,0.34)', 'rgba(56,189,248,0)');
    this.lights.yellow = this._makeGlowSprite(128, 'rgba(254,240,138,0.85)', 'rgba(250,204,21,0.34)', 'rgba(250,204,21,0)');
    this.lights.violet = this._makeGlowSprite(128, 'rgba(221,214,254,0.85)', 'rgba(167,139,250,0.34)', 'rgba(167,139,250,0)');
    this.lights.green  = this._makeGlowSprite(128, 'rgba(187,247,208,0.85)', 'rgba(74,222,128,0.34)', 'rgba(74,222,128,0)');

    // Pre-baked headlight & searchlight cones
    this.lights.headlight = this._makeConeSprite(210, 0.32, 'rgba(186,230,253,0.22)', 'rgba(125,211,252,0.09)', 'rgba(56,189,248,0)');
    this.lights.searchCyan   = this._makeConeSprite(360, 0.22, 'rgba(56,189,248,0.32)', 'rgba(56,189,248,0.12)', 'rgba(56,189,248,0)');
    this.lights.searchAmber  = this._makeConeSprite(360, 0.22, 'rgba(251,191,36,0.32)', 'rgba(251,191,36,0.12)', 'rgba(251,191,36,0)');
    this.lights.searchRed    = this._makeConeSprite(360, 0.22, 'rgba(244,63,94,0.34)', 'rgba(244,63,94,0.13)', 'rgba(244,63,94,0)');
    this.lights.searchWhite  = this._makeConeSprite(360, 0.22, 'rgba(226,232,240,0.28)', 'rgba(226,232,240,0.11)', 'rgba(226,232,240,0)');
  }

  _pickGlow(color) {
    if (!color) return this.lights.orange;
    const c = color.toLowerCase();
    if (c.includes('38bd') || c.includes('06b6') || c.includes('67e8') || c.includes('60a5') || c.includes('7dd3')) return this.lights.cyan;
    if (c.includes('f43f') || c.includes('ef44') || c.includes('dc26') || c.includes('e11d') || c.includes('fb71')) return this.lights.red;
    if (c.includes('facc') || c.includes('fde0') || c.includes('fbbf')) return this.lights.yellow;
    if (c.includes('a78b') || c.includes('c084') || c.includes('e879') || c.includes('f472')) return this.lights.violet;
    if (c.includes('4ade') || c.includes('22c5') || c.includes('34d3')) return this.lights.green;
    return this.lights.orange;
  }

  _pickSearchCone(color) {
    if (!color) return this.lights.searchCyan;
    const c = color.toLowerCase();
    if (c.includes('f43f') || c.includes('ef44') || c.includes('fb71')) return this.lights.searchRed;
    if (c.includes('fb92') || c.includes('facc') || c.includes('fbbf') || c.includes('f59e')) return this.lights.searchAmber;
    if (c.includes('38bd') || c.includes('7dd3') || c.includes('60a5')) return this.lights.searchCyan;
    return this.lights.searchWhite;
  }

  _blitGlow(ctx, sprite, x, y, r, alpha = 1) {
    if (alpha <= 0.01 || r <= 0.5) return;
    const prev = ctx.globalAlpha;
    ctx.globalAlpha = prev * alpha;
    ctx.drawImage(sprite, x - r, y - r, r * 2, r * 2);
    ctx.globalAlpha = prev;
  }

  _getVignette(W, H, strength) {
    const key = Math.round(W) + 'x' + Math.round(H) + ':' + strength.toFixed(2);
    if (this.vignetteCache && this.vignetteKey === key) return this.vignetteCache;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(W * 0.5));
    c.height = Math.max(1, Math.round(H * 0.5));
    const g = c.getContext('2d');
    const cw = c.width, ch = c.height;
    const grad = g.createRadialGradient(cw * 0.5, ch * 0.5, Math.min(cw, ch) * 0.34, cw * 0.5, ch * 0.5, Math.max(cw, ch) * 0.72);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(3, 6, 12, ' + (strength + 0.22).toFixed(2) + ')');
    g.fillStyle = grad;
    g.fillRect(0, 0, cw, ch);
    this.vignetteCache = c;
    this.vignetteKey = key;
    return c;
  }

  resize(w, h) {
    // Mobile-safe DPR cap: 1.5 on phone/compact screens, 2.0 max on desktop/tablet
    const maxDpr = (w <= 960 || h <= 500) ? 1.5 : 2;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    this.dpr = dpr;
    this.viewW = w;
    this.viewH = h;
    this.canvas.width = Math.max(1, Math.floor(w * dpr));
    this.canvas.height = Math.max(1, Math.floor(h * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  screenToWorld(sx, sy) {
    const z = this.camZoom || 1;
    const effW = this.viewW / z;
    const effH = this.viewH / z;
    return {
      x: this.camX - effW * 0.5 + sx / z,
      y: this.camY - effH * 0.5 + sy / z,
    };
  }

  // Bottom edge (CSS px) of the top HUD band: left status panel, center panel incl. boss bar, right minimap/buttons.
  _topHudSafeBottom() {
    const now = (typeof performance !== 'undefined') ? performance.now() : Date.now();
    if (this._hudSafeCache && now - this._hudSafeCache.t < 250 && this._hudSafeCache.h === this.viewH && this._hudSafeCache.w === this.viewW) {
      return this._hudSafeCache.v;
    }
    let b = 0;
    const hud = document.getElementById('hud');
    if (hud && hud.classList.contains('active')) {
      for (const sel of ['.hud-left-col', '.hud-center', '.hud-right']) {
        const el = hud.querySelector(sel);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (r.height > 0 && r.bottom < this.viewH * 0.6) b = Math.max(b, r.bottom);
      }
    }
    this._hudSafeCache = { t: now, v: b, h: this.viewH, w: this.viewW };
    return b;
  }

  _shortBossFrame(boss, focus, H, z) {
    const safeTop = this._topHudSafeBottom() + 10;
    const bossHalf = (boss.radius || 60) * 1.25;
    const playerHalf = 26;
    const bottomLimit = H - this._bossBottomSafePx(H) - playerHalf; // max screen Y for player center
    const sep = Math.max(0, focus.y - boss.y);
    // Largest zoom at which the boss (below the HUD band) and the player (above bottom controls) both fit.
    const fit = (bottomLimit - safeTop) / Math.max(1, sep + bossHalf + playerHalf);
    let zoom = z;
    if (fit < z) zoom = Math.max(0.3, fit);
    const zz = Math.min(z, zoom);
    const viewWorldH = H / zz;
    // Camera top so the boss top edge lands at safeTop.
    let top = boss.y - bossHalf - safeTop / zz;
    // ...but never let the player drop below the bottom limit.
    const topForPlayer = focus.y + playerHalf - (H - this._bossBottomSafePx(H)) / zz;
    if (top > topForPlayer) top = topForPlayer;
    // Never scroll past the bottom edge; allow a limited dark margin above the top edge.
    top = Math.min(top, WORLD_H - viewWorldH);
    top = Math.max(top, -Math.min(300, viewWorldH * 0.35));
    return { ty: top + viewWorldH * 0.5, zoom };
  }

  // Bottom reserve (CSS px) during boss fights on short screens: touch action row / sticks.
  _bossBottomSafePx(H) {
    if (H <= 500) return 96; // Pixel landscape: action buttons sit in a row along the bottom
    return document.body.classList.contains('is-touch') ? 60 : 40;
  }

  worldToScreen(wx, wy) {
    const z = this.camZoom || 1;
    const effW = this.viewW / z;
    const effH = this.viewH / z;
    return {
      x: (wx - (this.camX - effW * 0.5)) * z,
      y: (wy - (this.camY - effH * 0.5)) * z,
    };
  }

  // ===== PERSISTENT CHUNKED SCAR LAYER =====
  _resetScars(key) {
    this.scarChunks.clear();
    this._scarMissionKey = key;
  }

  _scarBounds(ev) {
    if (ev.w && ev.h) {
      return { x1: ev.x - 16, y1: ev.y - 16, x2: ev.x + ev.w + 16, y2: ev.y + ev.h + 16 };
    }
    const r = (ev.r || 24) + 12;
    return { x1: ev.x - r, y1: ev.y - r, x2: ev.x + r, y2: ev.y + r };
  }

  _getOrCreateScarChunk(cx, cy, sim) {
    const key = cx + ',' + cy;
    let entry = this.scarChunks.get(key);
    if (entry) {
      entry.used = sim.tick;
      return entry;
    }
    if (this.scarChunks.size >= this.scarMaxChunks) {
      let oldestKey = null, oldestTick = Infinity;
      for (const [k, v] of this.scarChunks.entries()) {
        if (this._scarVisibleKeys.has(k)) continue;
        if (v.used < oldestTick) { oldestTick = v.used; oldestKey = k; }
      }
      if (!oldestKey) {
        for (const [k, v] of this.scarChunks.entries()) {
          if (v.used < oldestTick) { oldestTick = v.used; oldestKey = k; }
        }
      }
      if (oldestKey) this.scarChunks.delete(oldestKey);
    }
    const sz = this.scarChunkSize;
    const sc = this.scarScale || 0.5;
    const c = document.createElement('canvas');
    c.width = Math.round(sz * sc); c.height = Math.round(sz * sc);
    const g = c.getContext('2d');
    if (g && sc !== 1) g.setTransform(sc, 0, 0, sc, 0, 0);
    entry = { canvas: c, ctx: g, cx, cy, used: sim.tick, lastSeq: 0 };
    this.scarChunks.set(key, entry);

    // Re-bake any historical scars in sim.scarLog that overlap this chunk
    const log = sim.scarLog || [];
    const wx0 = cx * sz, wy0 = cy * sz, wx1 = wx0 + sz, wy1 = wy0 + sz;
    for (const ev of log) {
      const b = this._scarBounds(ev);
      if (b.x2 < wx0 || b.x1 > wx1 || b.y2 < wy0 || b.y1 > wy1) continue;
      this._stampScarToChunk(g, ev, wx0, wy0);
      if (ev.seq && ev.seq > entry.lastSeq) entry.lastSeq = ev.seq;
    }
    return entry;
  }

  _stampScarToChunk(g, ev, wx0, wy0) {
    const lx = ev.x - wx0, ly = ev.y - wy0;
    const rng = makeRng((ev.seq || 1) * 97 + Math.round(ev.x) * 13 + Math.round(ev.y) * 7);
    g.save();

    if (ev.kind === 'tread') {
      g.translate(lx, ly);
      g.rotate(ev.a || 0);
      g.fillStyle = 'rgba(8, 10, 14, 0.30)';
      g.fillRect(-5, -16, 10, 5);
      g.fillRect(-5, 11, 10, 5);
    } else if (ev.kind === 'scorch') {
      const r = ev.r || 20;
      g.fillStyle = 'rgba(8, 10, 14, 0.42)';
      g.beginPath(); g.arc(lx, ly, r, 0, Math.PI * 2); g.fill();
      g.fillStyle = 'rgba(28, 22, 18, 0.36)';
      g.beginPath(); g.arc(lx, ly, r * 0.6, 0, Math.PI * 2); g.fill();
    } else if (ev.kind === 'crater') {
      const r = ev.r || 24;
      // Outer ash & scorched dirt ring
      g.fillStyle = 'rgba(9, 10, 13, 0.50)';
      g.beginPath(); g.arc(lx, ly, r * 1.18, 0, Math.PI * 2); g.fill();
      // Jagged crater rim
      g.fillStyle = '#29241f';
      g.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        const rr = r * (0.78 + rng() * 0.25);
        if (i === 0) g.moveTo(lx + Math.cos(a) * rr, ly + Math.sin(a) * rr);
        else g.lineTo(lx + Math.cos(a) * rr, ly + Math.sin(a) * rr);
      }
      g.closePath(); g.fill();
      // Deep charred pit
      g.fillStyle = '#090b0f';
      g.beginPath(); g.arc(lx + 1, ly + 1, r * 0.52, 0, Math.PI * 2); g.fill();
      // Rim highlight (NW)
      g.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      g.lineWidth = 1.5;
      g.beginPath(); g.arc(lx, ly, r * 0.72, Math.PI * 0.85, Math.PI * 1.65); g.stroke();
    } else if (ev.kind === 'rubble' || ev.kind === 'topple') {
      const w = ev.w || 64, h = ev.h || 64;
      // Scorched collapsed footprint
      g.fillStyle = 'rgba(10, 12, 16, 0.65)';
      g.fillRect(lx - 4, ly - 4, w + 8, h + 8);
      g.fillStyle = '#242933';
      g.fillRect(lx, ly, w, h);
      // Concrete slab chunks with NW highlight
      const count = Math.min(28, Math.max(10, Math.floor((w * h) / 360)));
      for (let i = 0; i < count; i++) {
        const cw = 6 + Math.floor(rng() * 14);
        const ch = 5 + Math.floor(rng() * 12);
        const cx = lx + 2 + rng() * Math.max(4, w - cw - 4);
        const cy = ly + 2 + rng() * Math.max(4, h - ch - 4);
        g.fillStyle = 'rgba(0,0,0,0.45)';
        g.fillRect(cx + 2, cy + 2, cw, ch);
        g.fillStyle = rng() < 0.5 ? '#3a4252' : '#2d3442';
        g.fillRect(cx, cy, cw, ch);
        g.fillStyle = 'rgba(148,163,184,0.32)';
        g.fillRect(cx, cy, cw, 1.5);
      }
      // Exposed bent rebar / girders
      g.strokeStyle = '#64748b';
      g.lineWidth = 1.6;
      const bars = ev.kind === 'topple' ? 7 : 5;
      for (let i = 0; i < bars; i++) {
        const bx = lx + 6 + rng() * Math.max(6, w - 12);
        const by = ly + 6 + rng() * Math.max(6, h - 12);
        const ang = ev.kind === 'topple'
          ? (ev.dir === 'E' ? 0 : ev.dir === 'W' ? Math.PI : ev.dir === 'N' ? -Math.PI * 0.5 : Math.PI * 0.5) + (rng() - 0.5) * 0.45
          : rng() * Math.PI * 2;
        const len = 10 + rng() * 16;
        g.beginPath(); g.moveTo(bx, by); g.lineTo(bx + Math.cos(ang) * len, by + Math.sin(ang) * len); g.stroke();
      }
      // Subtle ember dots
      for (let i = 0; i < 4; i++) {
        g.fillStyle = 'rgba(249, 115, 22, 0.55)';
        g.fillRect(lx + 8 + rng() * Math.max(6, w - 16), ly + 8 + rng() * Math.max(6, h - 16), 3, 3);
      }
    } else if (ev.kind === 'breach') {
      const r = ev.r || 18;
      g.fillStyle = '#090b0f';
      g.beginPath(); g.arc(lx, ly, r * 0.8, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#475569';
      g.lineWidth = 2;
      g.beginPath(); g.arc(lx, ly, r * 0.85, 0, Math.PI * 2); g.stroke();
    } else if (ev.kind === 'tree') {
      g.fillStyle = '#1c1917';
      g.beginPath(); g.arc(lx, ly, 7, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#57361e';
      g.beginPath(); g.arc(lx, ly, 4, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#3f2716'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(lx + 3, ly); g.lineTo(lx + 14, ly + 5); g.stroke();
    } else if (ev.kind === 'bridge_ford') {
      const w = ev.w || 80, h = ev.h || 100;
      g.fillStyle = 'rgba(71, 85, 105, 0.45)';
      g.fillRect(lx + 4, ly + 2, w - 8, h - 4);
      for (let i = 0; i < 12; i++) {
        g.fillStyle = i % 2 ? '#475569' : '#334155';
        g.fillRect(lx + 8 + rng() * (w - 22), ly + 6 + rng() * (h - 18), 8 + rng() * 10, 6 + rng() * 8);
      }
    }
    g.restore();
  }

  _ingestEvents(sim) {
    const mKey = (sim.mission ? sim.mission.id + ':' + sim.mission.seed : '0');
    if (mKey !== this._scarMissionKey || sim.tick < this._lastTick || (sim.scarLog && sim.scarLog.length === 0 && this.scarChunks.size > 0)) {
      this._resetScars(mKey);
      this._fxList.length = 0;
      this._pAnim.clear();
    }
    this._lastTick = sim.tick;

    // Drain persistent scar events into cached 512x512 chunks
    if (typeof sim.drainScarEvents === 'function') {
      const newScars = sim.drainScarEvents();
      const sz = this.scarChunkSize;
      for (const ev of newScars) {
        const b = this._scarBounds(ev);
        const cx0 = Math.max(0, Math.floor(b.x1 / sz));
        const cx1 = Math.min(Math.floor(WORLD_W / sz), Math.floor(b.x2 / sz));
        const cy0 = Math.max(0, Math.floor(b.y1 / sz));
        const cy1 = Math.min(Math.floor(WORLD_H / sz), Math.floor(b.y2 / sz));
        for (let cy = cy0; cy <= cy1; cy++) {
          for (let cx = cx0; cx <= cx1; cx++) {
            const key = cx + ',' + cy;
            const entry = this.scarChunks.get(key);
            if (entry && (!ev.seq || ev.seq > entry.lastSeq)) {
              this._stampScarToChunk(entry.ctx, ev, cx * sz, cy * sz);
              if (ev.seq) entry.lastSeq = ev.seq;
              entry.used = sim.tick;
            }
          }
        }
      }
    }

    // Drain transient VFX hints
    if (typeof sim.drainFxEvents === 'function') {
      const fxEvs = sim.drainFxEvents();
      for (const ev of fxEvs) {
        let dur = 0.42;
        if (ev.kind === 'boom') dur = 0.46;
        else if (ev.kind === 'collapse') dur = 0.65;
        else if (ev.kind === 'blackout') dur = 0.85;
        else if (ev.kind === 'part_break' || ev.kind === 'paint_det') dur = 0.55;
        else if (ev.kind === 'coolant_vent' || ev.kind === 'alpha_strike') dur = 0.50;
        this._fxList.push(Object.assign({ age: 0, dur }, ev));
      }
      if (this._fxList.length > 64) this._fxList.splice(0, this._fxList.length - 64);
    }
  }

  _drawScars(ctx, sim, ox, oy, W, H) {
    const sz = this.scarChunkSize;
    const cx0 = Math.max(0, Math.floor((ox - 32) / sz));
    const cx1 = Math.min(Math.floor(WORLD_W / sz), Math.floor((ox + W + 32) / sz));
    const cy0 = Math.max(0, Math.floor((oy - 32) / sz));
    const cy1 = Math.min(Math.floor(WORLD_H / sz), Math.floor((oy + H + 32) / sz));
    this._scarVisibleKeys.clear();
    // Sliding window: release chunk rows more than 2 rows outside the current viewport
    for (const [k, v] of this.scarChunks.entries()) {
      if (v.cy < cy0 - 2 || v.cy > cy1 + 2) this.scarChunks.delete(k);
    }
    const visCols = Math.max(1, cx1 - cx0 + 1);
    const visRows = Math.max(1, cy1 - cy0 + 1);
    // Keep cap bounded (~5 MiB at 0.5x = 20 chunks; allow up to visCols*visRows if zoom 0.3 needs more, capped at 36 = 9 MiB)
    this.scarMaxChunks = Math.min(36, Math.max(20, visCols * visRows + 2));
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        this._scarVisibleKeys.add(cx + ',' + cy);
        const entry = this._getOrCreateScarChunk(cx, cy, sim);
        ctx.drawImage(entry.canvas, cx * sz, cy * sz, sz, sz);
      }
    }
  }

  render(sim, focusSlot = 0) {
    this._ingestEvents(sim);
    const dt = sim.paused ? 0 : FIXED_DT;
    for (let i = this._fxList.length - 1; i >= 0; i--) {
      this._fxList[i].age += dt || 0.016;
      if (this._fxList[i].age >= this._fxList[i].dur) this._fxList.splice(i, 1);
    }

    const ctx = this.ctx;
    const W = this.viewW, H = this.viewH;
    const focus = sim.players.find(p => p.slot === focusSlot) || sim.players[0];
    const boss = sim.enemies.find(e => e.isBoss);

    // Snap camera cleanly on mission reset
    const camMKey = sim.missionIdx + ':' + (sim.resetId || 0);
    if (camMKey !== this._camInitMissionKey && focus) {
      this._camInitMissionKey = camMKey;
      this.camX = focus.x;
      this.camY = focus.y;
      this.camFocusX = focus.x;
      this.camLeadX = 0;
    }

    // Smart camera zoom: keep >= ~780 world px vertical visibility on short landscape screens (e.g. Pixel 915x412)
    let targetZoom = H < 740 ? clamp(H / 780, 0.50, 1.0) : 1.0;
    const shortBoss = !!(boss && focus && H <= 560);
    if (boss && focus) {
      const spanY = Math.abs(focus.y - boss.y) + 260;
      if (spanY > H / targetZoom) {
        targetZoom = clamp(H / spanY, 0.45, targetZoom);
      }
      const spanX = Math.abs(focus.x - boss.x) + boss.radius * 2 + 160;
      if (spanX > W / targetZoom) {
        targetZoom = clamp(W / spanX, 0.45, targetZoom);
      }
    }
    if (shortBoss && this._shortBossZoomTarget) targetZoom = Math.min(targetZoom, this._shortBossZoomTarget);
    this._shortBossZoomTarget = 0;
    this.camZoom += (targetZoom - this.camZoom) * (shortBoss ? 0.3 : 0.15);
    const z = this.camZoom;
    const effW = W / z;
    const effH = H / z;

    if (focus) {
      const halfW = effW * 0.5;
      const halfH = effH * 0.5;
      const deadX = typeof CAM_DEADZONE_X !== 'undefined' ? CAM_DEADZONE_X : 56;

      // Horizontal deadzone (+-56 px): small strafes inside deadzone do not rock camera X
      const dxFocus = focus.x - this.camFocusX;
      if (Math.abs(dxFocus) > deadX) {
        this.camFocusX += dxFocus - Math.sign(dxFocus) * deadX;
      }

      // Smooth velocity look-ahead on X and Y
      const wantLeadX = clamp((focus.vx || 0) * 0.30, -110, 110);
      this.camLeadX += (wantLeadX - this.camLeadX) * 0.08;
      const velLeadY = clamp(-(focus.vy || 0) * 0.25, -40, 110);

      // Bounded co-op teammate pull (keeps local player safely centered while pulling nearby mates into view)
      let gx = this.camFocusX + this.camLeadX;
      let gy = focus.y - Math.min(90, effH * 0.1) + velLeadY * 0.35;
      const aliveMates = sim.players.filter(p => p.alive && p.slot !== focus.slot);
      if (aliveMates.length) {
        const cx = aliveMates.reduce((a, p) => a + p.x, focus.x) / (aliveMates.length + 1);
        const cy = aliveMates.reduce((a, p) => a + p.y, focus.y) / (aliveMates.length + 1);
        const leashX = effW * 0.16;
        const leashY = effH * 0.12;
        gx += clamp(cx - focus.x, -leashX, leashX) * 0.5;
        gy += clamp(cy - focus.y, -leashY, leashY) * 0.5;
      }

      let tx = effW >= WORLD_W ? WORLD_W * 0.5 : clamp(gx, halfW, WORLD_W - halfW);
      let ty = clamp(gy, halfH, WORLD_H - halfH);
      if (boss) {
        const midX = (focus.x * 0.65 + boss.x * 0.35);
        tx = effW >= WORLD_W ? WORLD_W * 0.5 : clamp(midX, halfW, WORLD_W - halfW);
        const midY = (focus.y * 0.55 + boss.y * 0.45);
        ty = clamp(midY, halfH, WORLD_H - halfH);
        const minBossY = boss.y - 90;
        if (ty - halfH > minBossY) ty = clamp(minBossY + halfH, halfH, WORLD_H - halfH);
        if (shortBoss) {
          const f = this._shortBossFrame(boss, focus, H, z);
          ty = f.ty;
          this._shortBossZoomTarget = f.zoom;
        }
      }
      const stepDt = dt || FIXED_DT;
      const ax = 1 - Math.exp(-6 * stepDt);
      const ay = 1 - Math.exp(-9 * stepDt);
      this.camX += (tx - this.camX) * ax;
      this.camY += (ty - this.camY) * ay;
      // Hard clamp after smoothing (preserve short-screen boss top margin)
      this.camX = effW >= WORLD_W ? WORLD_W * 0.5 : clamp(this.camX, halfW, WORLD_W - halfW);
      if (!shortBoss) this.camY = clamp(this.camY, halfH, WORLD_H - halfH);
    }

    const shakeX = sim.shake > 0.2 ? (Math.random() - 0.5) * sim.shake * 1.4 : 0;
    const shakeY = sim.shake > 0.2 ? (Math.random() - 0.5) * sim.shake * 1.4 : 0;
    let ox = Math.round(this.camX - effW * 0.5 + shakeX);
    let oy = Math.round(this.camY - effH * 0.5 + shakeY);
    if (effW < WORLD_W) ox = clamp(ox, 0, Math.max(0, Math.round(WORLD_W - effW)));
    if (!shortBoss) oy = clamp(oy, 0, Math.max(0, Math.round(WORLD_H - effH)));

    ctx.save();
    ctx.fillStyle = '#0d1117';
    ctx.fillRect(0, 0, W, H);
    ctx.scale(z, z);
    ctx.translate(-ox, -oy);

    this._drawTerrain(ctx, sim, ox, oy, effW, effH, boss);
    this._drawScars(ctx, sim, ox, oy, effW, effH);
    // Legacy per-decal pass is redundant: every sim.decals entry is mirrored into the persistent
    // chunked scar layer via addDecal -> emitScar. Only run it if the scar layer is unavailable.
    if (!this.scarChunks) this._drawDecals(ctx, sim, ox, oy, effW, effH);
    this._drawRubbleEmbers(ctx, sim, ox, oy, effW, effH);
    this._drawPads(ctx, sim);
    this._drawMines(ctx, sim, ox, oy, effW, effH);
    this._drawDriveThroughInteriors(ctx, sim, ox, oy, effW, effH);
    this._drawStructuresBase(ctx, sim, ox, oy, effW, effH);
    this._drawTrees(ctx, sim, ox, oy, effW, effH);
    this._drawPickups(ctx, sim);

    // Pre-fire enemy telegraphs (ground level, underneath units/projectiles)
    this._drawTelegraphs(ctx, sim, ox, oy, effW, effH);

    // Ground entities
    for (const e of sim.enemies) if (!e.isAir) this._drawEnemy(ctx, e, sim.time);
    for (const p of sim.players) if (p.alive && !VEHICLES[p.vehicle].isAir && p.jumpZ <= 0.05) this._drawPlayer(ctx, p, sim);

    // Drive-Through 2.5D roofs (cutaway alpha when ground vehicle inside!)
    this._drawDriveThroughRoofs(ctx, sim, ox, oy, effW, effH);

    // Air entities & Jumping Mechs
    for (const e of sim.enemies) if (e.isAir) this._drawEnemy(ctx, e, sim.time);
    for (const p of sim.players) if (p.alive && (VEHICLES[p.vehicle].isAir || p.jumpZ > 0.05)) this._drawPlayer(ctx, p, sim);

    // Lock-on & Paint reticles above entities
    this._drawCombatMarkers(ctx, sim);

    // Heavy lingering dark smoke layer
    this._drawSmoke(ctx, sim, ox, oy, effW, effH);

    // Projectiles, 4-step fireballs & Cached Additive Lighting Layer
    this._drawProjectiles(ctx, sim);
    this._drawFxEvents(ctx, sim);
    this._drawAdditiveLighting(ctx, sim, ox, oy, effW, effH);
    this._drawPopups(ctx, sim, focus);

    ctx.restore();

    // M3 Power Transformer Blackout atmospheric overlay
    if (sim.blackoutTimer > 0) {
      const ba = clamp(sim.blackoutTimer / 1.5, 0.25, 1) * 0.26;
      ctx.fillStyle = 'rgba(4, 14, 30, ' + ba.toFixed(2) + ')';
      ctx.fillRect(0, 0, W, H);
    }

    // Cached atmospheric tactical vignette (zero per-frame gradient allocation!)
    const vig = this._getVignette(W, H, sim.mission.ambientDark || 0.22);
    ctx.drawImage(vig, 0, 0, W, H);

    // Objective & off-screen co-op ally edge arrows
    this._drawObjectiveArrows(ctx, sim, ox, oy, effW, effH, focusSlot);

    // Vertical corridor minimap
    if (this.mmCtx) this._drawMinimap(sim, focusSlot);
  }

  _drawTerrain(ctx, sim, ox, oy, W, H, boss) {
    const theme = sim.mission.theme || 'coastal';
    ctx.fillStyle = this.patterns[theme] || this.patterns.coastal;
    ctx.fillRect(Math.max(0, ox - 20), Math.max(0, oy - 20), Math.min(WORLD_W, W + 40), Math.min(WORLD_H, H + 40));

    // Industrial concrete staging plazas
    ctx.fillStyle = this.patterns.concrete;
    for (const cz of sim.concreteZones) {
      if (cz.y + cz.h < oy - 40 || cz.y > oy + H + 40) continue;
      ctx.fillRect(cz.x, cz.y, cz.w, cz.h);
      ctx.strokeStyle = cz.border || '#475569';
      ctx.lineWidth = 3;
      ctx.strokeRect(cz.x + 2, cz.y + 2, cz.w - 4, cz.h - 4);
    }

    // Weathered Asphalt Highways
    for (const r of sim.roads) {
      if (r.y + r.h < oy - 40 || r.y > oy + H + 40) continue;
      ctx.fillStyle = this.patterns.asphalt;
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.strokeStyle = '#3b4656';
      ctx.lineWidth = 4;
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      ctx.strokeStyle = 'rgba(217, 165, 33, 0.52)';
      ctx.lineWidth = 3;
      ctx.setLineDash([24, 20]);
      ctx.beginPath();
      if (r.dir === 'h') {
        ctx.moveTo(r.x, r.y + r.h * 0.5); ctx.lineTo(r.x + r.w, r.y + r.h * 0.5);
      } else {
        ctx.moveTo(r.x + r.w * 0.5, r.y); ctx.lineTo(r.x + r.w * 0.5, r.y + r.h);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Dark churning water canals, coastal surf & steel/destructible bridges
    for (const w of sim.waterZones) {
      if (w.y + w.h < oy - 40 || w.y > oy + H + 40) continue;
      ctx.fillStyle = theme === 'refinery' ? '#1f1a17' : '#0a2740';
      ctx.fillRect(w.x, w.y, w.w, w.h);
      ctx.fillStyle = theme === 'refinery' ? 'rgba(194, 98, 26, 0.24)' : 'rgba(14, 116, 144, 0.28)';
      ctx.fillRect(w.x, w.y + 8, w.w, w.h - 16);

      const waveOff = (sim.time * 28) % 64;
      ctx.strokeStyle = theme === 'refinery' ? 'rgba(251, 146, 60, 0.35)' : 'rgba(191, 230, 251, 0.30)';
      ctx.lineWidth = 2;
      for (let wy = w.y + 18; wy < w.y + w.h - 10; wy += 24) {
        ctx.beginPath();
        for (let wx = Math.max(0, ox - 64) + waveOff; wx < Math.min(WORLD_W, ox + W + 64); wx += 64) {
          ctx.moveTo(wx, wy);
          ctx.lineTo(wx + 24, wy + Math.sin(sim.time * 3 + wx * 0.05) * 3);
        }
        ctx.stroke();
      }
      ctx.strokeStyle = theme === 'refinery' ? '#fb923c' : 'rgba(191, 230, 251, 0.55)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(w.x, w.y + 2); ctx.lineTo(w.x + w.w, w.y + 2);
      if (!w.surfSouth) { ctx.moveTo(w.x, w.y + w.h - 2); ctx.lineTo(w.x + w.w, w.y + w.h - 2); }
      ctx.stroke();

      // Heavy steel girder bridges & destructible flank bridges / shallow fords
      for (const br of (w.bridges || [])) {
        if (br.state === 'ford') {
          // Collapsed bridge -> shallow ford (0.55x speed) with girder stubs & foaming rubble
          ctx.fillStyle = 'rgba(100, 116, 139, 0.38)';
          ctx.fillRect(br.x + 6, w.y + 2, br.w - 12, w.h - 4);
          // Broken steel stubs at north & south banks
          ctx.fillStyle = '#334155';
          ctx.fillRect(br.x, w.y - 2, br.w, 12);
          ctx.fillRect(br.x, w.y + w.h - 10, br.w, 12);
          ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2;
          ctx.strokeRect(br.x, w.y - 2, br.w, 12);
          ctx.strokeRect(br.x, w.y + w.h - 10, br.w, 12);
          // Jagged rebar teeth & churning ford ripples
          ctx.strokeStyle = 'rgba(191, 230, 251, 0.65)';
          ctx.lineWidth = 2;
          ctx.setLineDash([8, 8]);
          ctx.strokeRect(br.x + 8, w.y + 12, br.w - 16, w.h - 24);
          ctx.setLineDash([]);
          ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
          ctx.font = '900 11px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('FORD', br.x + br.w * 0.5, w.y + w.h * 0.5 + 4);
        } else {
          // Intact bridge
          ctx.fillStyle = 'rgba(0,0,0,0.45)';
          ctx.fillRect(br.x + 8, w.y + 8, br.w, w.h);
          ctx.fillStyle = br.spine ? '#384354' : '#334155';
          ctx.fillRect(br.x, w.y - 4, br.w, w.h + 8);
          ctx.fillStyle = '#1f2937';
          ctx.fillRect(br.x + 12, w.y - 4, br.w - 24, w.h + 8);
          // Steel girders / side rails
          ctx.fillStyle = br.spine ? '#d9a521' : '#64748b';
          ctx.fillRect(br.x, w.y - 4, 8, w.h + 8);
          ctx.fillRect(br.x + br.w - 8, w.y - 4, 8, w.h + 8);
          // Expansion joints
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 2;
          for (let by = w.y + 18; by < w.y + w.h - 10; by += 26) {
            ctx.beginPath(); ctx.moveTo(br.x + 8, by); ctx.lineTo(br.x + br.w - 8, by); ctx.stroke();
          }
          // Cracks & HP bar if destructible flank bridge is damaged
          if (!br.spine && br.hp < br.maxHp) {
            const ratio = clamp(br.hp / br.maxHp, 0, 1);
            ctx.strokeStyle = '#090d12'; ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.moveTo(br.x + br.w * 0.25, w.y + w.h * 0.3);
            ctx.lineTo(br.x + br.w * 0.55, w.y + w.h * 0.52);
            ctx.lineTo(br.x + br.w * 0.35, w.y + w.h * 0.72);
            ctx.stroke();
            this._drawHpBar(ctx, br.x + br.w * 0.5, w.y - 12, Math.min(80, br.w * 0.8), ratio, '#fb923c');
          }
        }
      }
    }

    // Tactical Zone Landmark Stencils (skipped within 160px of a live boss for readability)
    ctx.textAlign = 'center';
    ctx.font = '900 18px system-ui, sans-serif';
    for (const lm of sim.landmarks) {
      if (lm.y < oy - 60 || lm.y > oy + H + 60) continue;
      if (boss && Math.hypot(lm.x - boss.x, lm.y - boss.y) < 160) continue;
      ctx.fillStyle = 'rgba(226, 232, 240, 0.22)';
      ctx.fillText(lm.name || lm.text || '', lm.x, lm.y);
    }

    // Corridor outer hazard boundary
    ctx.strokeStyle = 'rgba(226, 59, 59, 0.78)';
    ctx.lineWidth = 5;
    ctx.strokeRect(10, 10, WORLD_W - 20, WORLD_H - 20);
  }

  _drawDecals(ctx, sim, ox, oy, W, H) {
    // Keep legacy sim.decals support cleanly in case anything writes directly to it
    for (const d of sim.decals) {
      if (d.x < ox - 90 || d.x > ox + W + 90 || d.y < oy - 90 || d.y > oy + H + 90) continue;
      ctx.save();
      ctx.translate(d.x, d.y);
      if (d.type === 'tread') {
        ctx.rotate(d.a);
        ctx.fillStyle = 'rgba(10, 12, 16, 0.26)';
        ctx.fillRect(-5, -16, 10, 5);
        ctx.fillRect(-5, 11, 10, 5);
      } else if (d.type === 'crater') {
        ctx.fillStyle = 'rgba(8, 10, 14, 0.42)';
        ctx.beginPath(); ctx.arc(0, 0, d.r, 0, Math.PI * 2); ctx.fill();
      } else if (d.type === 'rubble') {
        ctx.fillStyle = 'rgba(30, 36, 46, 0.55)';
        ctx.fillRect(-d.r, -d.r * 0.7, d.r * 2, d.r * 1.4);
      }
      ctx.restore();
    }
  }

  _drawRubbleEmbers(ctx, sim, ox, oy, W, H) {
    // Live subtle embers on collapsed Stage-3 building roughZones
    for (const rz of (sim.roughZones || [])) {
      if (rz.x + rz.w < ox - 40 || rz.x > ox + W + 40 || rz.y + rz.h < oy - 40 || rz.y > oy + H + 40) continue;
      const pulse = 0.45 + Math.sin(sim.time * 6 + (rz.structId || 1)) * 0.35;
      ctx.fillStyle = 'rgba(249, 115, 22, ' + (pulse * 0.55).toFixed(2) + ')';
      ctx.beginPath();
      ctx.arc(rz.x + rz.w * 0.35, rz.y + rz.h * 0.45, 4, 0, Math.PI * 2);
      ctx.arc(rz.x + rz.w * 0.68, rz.y + rz.h * 0.62, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  _drawPads(ctx, sim) {
    for (const pd of sim.pads) {
      const pulse = 0.5 + Math.sin(sim.time * 4.5) * 0.5;
      const isExt = pd.isExtract;
      const active = !isExt || sim.extractActive;
      const col = isExt ? (active ? '#4ade80' : '#64748b') : '#38bdf8';

      ctx.save();
      ctx.translate(pd.x, pd.y);
      ctx.fillStyle = 'rgba(12, 18, 28, 0.85)';
      ctx.beginPath(); ctx.arc(0, 0, pd.r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 3.5;
      ctx.stroke();

      ctx.strokeStyle = col;
      ctx.globalAlpha = 0.25 + pulse * 0.45;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, pd.r - 12 - pulse * 4, 0, Math.PI * 2); ctx.stroke();
      ctx.globalAlpha = 1;

      ctx.fillStyle = col;
      ctx.font = '900 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(pd.label || (isExt ? 'EXTRACT' : 'SWAP PAD'), 0, 5);
      ctx.restore();
    }
  }

  _drawMines(ctx, sim, ox, oy, W, H) {
    for (const m of (sim.mines || [])) {
      if (m.x < ox - 40 || m.x > ox + W + 40 || m.y < oy - 40 || m.y > oy + H + 40) continue;
      ctx.save();
      ctx.translate(m.x, m.y);
      if (m.armed) {
        ctx.strokeStyle = 'rgba(244, 63, 94, 0.22)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 5]);
        ctx.beginPath(); ctx.arc(0, 0, 26, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      // 4 spider legs
      ctx.strokeStyle = '#05080d'; ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-10, -7); ctx.lineTo(10, 7);
      ctx.moveTo(10, -7); ctx.lineTo(-10, 7);
      ctx.stroke();
      ctx.strokeStyle = '#64748b'; ctx.lineWidth = 1.5;
      ctx.stroke();
      // Chassis
      ctx.fillStyle = '#1e293b';
      ctx.beginPath(); ctx.arc(0, 0, 7.5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2; ctx.stroke();
      // Armed blinking LED
      const blink = m.armed && Math.sin(sim.time * 16 + m.id) > 0;
      ctx.fillStyle = blink ? '#ff3b5c' : (m.armed ? '#991b1b' : '#facc15');
      ctx.beginPath(); ctx.arc(0, 0, 3, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }

  _drawTrees(ctx, sim, ox, oy, W, H) {
    for (const tr of sim.trees) {
      if (!tr.alive) continue;
      if (tr.x < ox - 40 || tr.x > ox + W + 40 || tr.y < oy - 40 || tr.y > oy + H + 40) continue;
      ctx.fillStyle = 'rgba(0,0,0,0.42)';
      ctx.beginPath(); ctx.arc(tr.x + 6, tr.y + 7, tr.r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#143322';
      ctx.beginPath(); ctx.arc(tr.x, tr.y, tr.r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = '#1f4d34';
      ctx.beginPath(); ctx.arc(tr.x - 3, tr.y - 3, tr.r * 0.65, 0, Math.PI * 2); ctx.fill();
    }
  }

  _drawDriveThroughInteriors(ctx, sim, ox, oy, W, H) {
    for (const s of sim.structures) {
      if (s.kind !== 'drive_through') continue;
      if (s.x + s.w < ox - 40 || s.x > ox + W + 40 || s.y + s.h < oy - 40 || s.y > oy + H + 40) continue;

      ctx.fillStyle = '#151c27';
      ctx.fillRect(s.x, s.y, s.w, s.h);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.20)';
      ctx.lineWidth = 2;
      ctx.strokeRect(s.x + 6, s.y + 6, s.w - 12, s.h - 12);

      // Painted drive-thru bay lane arrows
      ctx.fillStyle = 'rgba(250, 204, 21, 0.24)';
      const midX = s.x + s.w * 0.5;
      for (let ay = s.y + 32; ay < s.y + s.h - 24; ay += 46) {
        ctx.beginPath();
        ctx.moveTo(midX, ay - 12); ctx.lineTo(midX + 12, ay + 6); ctx.lineTo(midX - 12, ay + 6);
        ctx.closePath(); ctx.fill();
      }

      // Synced interior blast breaches
      for (const br of (s.breaches || [])) {
        ctx.fillStyle = '#070a0f';
        ctx.beginPath(); ctx.arc(br.x, br.y, br.r || 16, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#475569'; ctx.lineWidth = 2; ctx.stroke();
      }

      // Crushable interior props
      for (const pr of (s.interiorProps || [])) {
        if (!pr.alive) continue;
        ctx.fillStyle = pr.kind === 'barrel' ? '#dc2626' : '#92400e';
        ctx.fillRect(pr.x - 10, pr.y - 10, 20, 20);
        ctx.strokeStyle = pr.kind === 'barrel' ? '#fde047' : '#f59e0b';
        ctx.lineWidth = 2;
        ctx.strokeRect(pr.x - 10, pr.y - 10, 20, 20);
      }
    }
  }

  _drawDriveThroughRoofs(ctx, sim, ox, oy, W, H) {
    for (const s of sim.structures) {
      if (s.kind !== 'drive_through') continue;
      if (s.x + s.w < ox - 60 || s.x > ox + W + 60 || s.y + s.h < oy - 60 || s.y > oy + H + 60) continue;

      const ext = s.extH || 26;
      const ry = s.y - ext * 0.4;
      const alpha = s.roofAlpha !== undefined ? s.roofAlpha : 1;

      ctx.save();
      ctx.globalAlpha = clamp(alpha, 0.14, 1);

      // Cast shadow SE
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(s.x + 10, s.y + 12, s.w, s.h);

      // South facade pillars flanking open bay door
      const doorW = Math.min(s.w * 0.52, 112);
      const sideW = (s.w - doorW) * 0.5;
      ctx.fillStyle = '#1b2330';
      ctx.fillRect(s.x, s.y + s.h - 4, sideW, ext * 0.75);
      ctx.fillRect(s.x + s.w - sideW, s.y + s.h - 4, sideW, ext * 0.75);

      // Corrugated steel roof
      ctx.fillStyle = '#304255';
      ctx.fillRect(s.x, ry, s.w, s.h);
      // NW rim highlight
      ctx.fillStyle = '#47617a';
      ctx.fillRect(s.x, ry, s.w, 3);
      ctx.fillRect(s.x, ry, 3, s.h);

      // Corrugated roof ribs
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
      ctx.lineWidth = 2;
      for (let rx = s.x + 14; rx < s.x + s.w - 10; rx += 14) {
        ctx.beginPath(); ctx.moveTo(rx, ry + 4); ctx.lineTo(rx, ry + s.h - 4); ctx.stroke();
      }

      // Roof HVAC blocks
      ctx.fillStyle = '#1d2531';
      ctx.fillRect(s.x + 14, ry + 14, 24, 18);
      ctx.fillRect(s.x + s.w - 38, ry + s.h - 32, 24, 18);
      ctx.strokeStyle = '#52627a'; ctx.lineWidth = 1.5;
      ctx.strokeRect(s.x + 14, ry + 14, 24, 18);
      ctx.strokeRect(s.x + s.w - 38, ry + s.h - 32, 24, 18);

      // Neon / Hazard bay chevron strip
      const neon = s.neonColor || '#facc15';
      ctx.strokeStyle = neon;
      ctx.lineWidth = 3;
      ctx.strokeRect(s.x + 1.5, ry + 1.5, s.w - 3, s.h - 3);

      // Crisp outlined roof label
      if (s.label) {
        ctx.font = '900 13px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#05080d';
        ctx.strokeText(s.label, s.x + s.w * 0.5, ry + s.h * 0.5 + 4);
        ctx.fillStyle = '#f1f5f9';
        ctx.fillText(s.label, s.x + s.w * 0.5, ry + s.h * 0.5 + 4);
      }
      ctx.restore();
    }
  }

  _drawStructuresBase(ctx, sim, ox, oy, W, H) {
    for (const s of sim.structures) {
      if (s.destroyed || s.kind === 'drive_through') continue;
      if (s.x + s.w < ox - 60 || s.x > ox + W + 60 || s.y + s.h < oy - 60 || s.y > oy + H + 60) continue;

      const hpRatio = clamp(s.hp / s.maxHp, 0, 1);
      const stage = s.stage !== undefined ? s.stage : (hpRatio > 0.66 ? 0 : (hpRatio > 0.33 ? 1 : 2));

      if (s.kind === 'crushable') {
        ctx.fillStyle = 'rgba(0,0,0,0.40)';
        ctx.fillRect(s.x + 3, s.y + 4, s.w, s.h);
        if (s.sub === 'sandbag') {
          ctx.fillStyle = '#857350'; ctx.fillRect(s.x, s.y, s.w, s.h);
          ctx.fillStyle = '#a38f68'; ctx.fillRect(s.x, s.y, s.w, 3);
          ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2; ctx.strokeRect(s.x, s.y, s.w, s.h);
        } else if (s.sub === 'fence') {
          ctx.fillStyle = '#64748b'; ctx.fillRect(s.x, s.y, s.w, s.h);
          ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2; ctx.strokeRect(s.x, s.y, s.w, s.h);
        } else if (s.sub === 'crate') {
          ctx.fillStyle = '#92400e'; ctx.fillRect(s.x, s.y, s.w, s.h);
          ctx.fillStyle = '#b45309'; ctx.fillRect(s.x, s.y, s.w, 3);
          ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 2; ctx.strokeRect(s.x, s.y, s.w, s.h);
        } else {
          ctx.fillStyle = '#7c2d12'; ctx.fillRect(s.x, s.y, s.w, s.h);
          ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2; ctx.strokeRect(s.x, s.y, s.w, s.h);
        }
        continue;
      }

      if (s.kind === 'explosive') {
        const cx = s.x + s.w * 0.5, cy = s.y + s.h * 0.5;
        const r = s.w * 0.5;
        ctx.fillStyle = 'rgba(0,0,0,0.48)';
        ctx.beginPath(); ctx.arc(cx + 6, cy + 8, r, 0, Math.PI * 2); ctx.fill();
        if (s.sub === 'silo') {
          ctx.fillStyle = '#7f1d1d';
          ctx.beginPath(); ctx.arc(cx, cy + 7, r, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = s.sub === 'silo' ? '#dc2626' : '#ef4444';
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
        // NW specular rim
        ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(cx, cy, r - 3, Math.PI * 0.9, Math.PI * 1.65); ctx.stroke();
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = s.sub === 'silo' ? 3 : 2;
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
        if (s.sub === 'silo') {
          ctx.fillStyle = '#fef08a';
          ctx.font = '900 12px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('FUEL', cx, cy + 4);
        }
        if (hpRatio < 0.65) {
          // Flickering leak spark
          ctx.fillStyle = '#facc15';
          ctx.beginPath(); ctx.arc(cx + Math.sin(sim.time * 24 + s.id) * 5, cy - r * 0.3, 4, 0, Math.PI * 2); ctx.fill();
        }
        if (hpRatio < 1) this._drawHpBar(ctx, cx, s.y - 10, s.w, hpRatio, '#ef4444');
        continue;
      }

      if (s.kind === 'wall') {
        const ext = s.extH || 18;
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        ctx.fillRect(s.x + 6, s.y + 8, s.w, s.h + 4);
        // 2.5D concrete front face
        ctx.fillStyle = stage >= 2 ? '#1e222a' : '#2b3442';
        ctx.fillRect(s.x, s.y + s.h - 4, s.w, ext * 0.55);
        // Top cap
        ctx.fillStyle = stage === 0 ? '#51607a' : (stage === 1 ? '#3f4959' : '#292c34');
        ctx.fillRect(s.x, s.y - 5, s.w, s.h);
        // NW highlight
        if (stage < 2) {
          ctx.fillStyle = '#6b7c99';
          ctx.fillRect(s.x, s.y - 5, s.w, 2.5);
        }
        ctx.strokeStyle = '#05080d';
        ctx.lineWidth = 2;
        ctx.strokeRect(s.x, s.y - 5, s.w, s.h);
        if (stage >= 1) {
          ctx.strokeStyle = '#090d12';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(s.x + s.w * 0.2, s.y - 3);
          ctx.lineTo(s.x + s.w * 0.55, s.y + s.h * 0.45);
          ctx.lineTo(s.x + s.w * 0.35, s.y + s.h - 6);
          ctx.stroke();
        }
        if (stage >= 2) {
          // Exposed steel rebar rods
          ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(s.x + s.w * 0.4, s.y + 2); ctx.lineTo(s.x + s.w * 0.65, s.y + s.h - 4);
          ctx.moveTo(s.x + s.w * 0.6, s.y); ctx.lineTo(s.x + s.w * 0.45, s.y + s.h - 2);
          ctx.stroke();
        }
        continue;
      }

      // ===== 2.5D-EXTRUDED SOLID MILITARY BUILDING (4-STAGE DESTRUCTION) =====
      const ext = s.extH || 22;
      // Collapse sag/jitter telegraph when s.collapseT > 0
      let jx = 0, jy = 0, sag = 0;
      if (s.collapseT > 0) {
        const k = 1 - clamp(s.collapseT / 0.4, 0, 1);
        sag = k * ext * 0.55;
        jx = (Math.sin(sim.time * 90 + s.id) * 3.5);
        jy = (Math.cos(sim.time * 80 + s.id) * 2.5);
        if (s.fallDir === 'E') jx += k * 8;
        else if (s.fallDir === 'W') jx -= k * 8;
        else if (s.fallDir === 'S') jy += k * 8;
        else if (s.fallDir === 'N') jy -= k * 6;
      }

      const bx = s.x + jx, by = s.y + jy;
      const effExt = Math.max(4, ext - sag);
      const ry = by - effExt * 0.4;

      // SE Cast shadow
      ctx.fillStyle = 'rgba(0,0,0,0.50)';
      ctx.fillRect(bx + 10, by + 12, s.w, s.h + effExt * 0.35);

      // South-facing extruded front facade
      ctx.fillStyle = stage >= 2 ? '#141922' : '#1b2330';
      ctx.fillRect(bx, by + s.h - 6, s.w, effExt);
      ctx.strokeStyle = '#52627a';
      ctx.lineWidth = 2;
      ctx.strokeRect(bx, by + s.h - 6, s.w, effExt);

      // Illuminated armored slit windows (darkened/shattered as damage rises or during blackout)
      const blackout = sim.blackoutTimer > 0 && s.sub !== 'transformer';
      const winColor = s.tag ? '#ffd23f' : (s.sub === 'transformer' ? '#38bdf8' : '#4cc3f5');
      let wIdx = 0;
      for (let wx = bx + 14; wx < bx + s.w - 18; wx += 26) {
        const shattered = (stage >= 1 && (wIdx + s.id) % 3 === 0) || (stage >= 2 && (wIdx + s.id) % 2 === 0);
        ctx.fillStyle = (shattered || blackout) ? '#090d14' : winColor;
        ctx.fillRect(wx, by + s.h + 1, 14, 5);
        wIdx++;
      }

      // Rooftop base color (darkens subtly per damage stage)
      let baseColor = s.sub === 'radar' ? '#1a2a44'
        : s.sub === 'factory' ? '#3b1b21'
        : s.sub === 'hq' ? '#2c2c30'
        : s.sub === 'transformer' ? '#12263a'
        : '#2b3748';
      if (stage === 1) baseColor = s.sub === 'factory' ? '#30171c' : '#232d3b';
      if (stage >= 2) baseColor = '#1c222d';

      ctx.fillStyle = baseColor;
      ctx.fillRect(bx, ry, s.w, s.h);

      // NW rim highlight (Stage 0-1)
      if (stage < 2) {
        ctx.fillStyle = s.sub === 'transformer' ? '#38bdf8' : '#3a485c';
        ctx.fillRect(bx, ry, s.w, 3);
        ctx.fillRect(bx, ry, 3, s.h);
      }

      // Parapet inner shadow
      ctx.fillStyle = '#1d2531';
      ctx.fillRect(bx + 7, ry + 7, s.w - 14, s.h - 14);
      ctx.fillStyle = baseColor;
      ctx.fillRect(bx + 10, ry + 10, s.w - 20, s.h - 20);

      // Outer outline (gold for tagged objective, cyan for transformer)
      ctx.strokeStyle = s.tag ? '#ffd23f' : (s.sub === 'transformer' ? '#38bdf8' : '#05080d');
      ctx.lineWidth = s.tag ? 3.5 : 2.5;
      ctx.strokeRect(bx, ry, s.w, s.h);

      const cx = bx + s.w * 0.5, cy = ry + s.h * 0.5;

      // Special building rooftop details
      if (s.sub === 'transformer') {
        // M3 Power Transformer coils + electric arc sparks
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(bx + 10, ry + 10, s.w - 20, s.h - 20);
        const pulse = 0.65 + Math.sin(sim.time * 12 + s.id) * 0.35;
        ctx.fillStyle = 'rgba(56, 189, 248, ' + pulse.toFixed(2) + ')';
        ctx.beginPath();
        ctx.arc(cx - 10, cy, 7, 0, Math.PI * 2);
        ctx.arc(cx + 10, cy, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#e0f2fe'; ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx - 10, cy);
        ctx.lineTo(cx, cy + Math.sin(sim.time * 40 + s.id) * 6);
        ctx.lineTo(cx + 10, cy);
        ctx.stroke();
      } else if (s.sub === 'radar') {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(sim.time * (stage >= 2 ? 0.5 : 2.5));
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(0, 0, Math.min(26, s.w * 0.34), -0.9, 0.9); ctx.stroke();
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath(); ctx.arc(0, 0, 6, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      } else if (s.sub === 'factory') {
        ctx.fillStyle = '#0f172a';
        ctx.beginPath(); ctx.arc(bx + 28, ry + 26, 11, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(bx + s.w - 28, ry + 26, 11, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#f97316';
        ctx.beginPath(); ctx.arc(bx + 28, ry + 26, 5.5, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(bx + s.w - 28, ry + 26, 5.5, 0, Math.PI * 2); ctx.fill();
      }

      // STAGE 1: Scorched corners & jagged diagonal cracks
      if (stage >= 1) {
        ctx.fillStyle = 'rgba(8, 10, 14, 0.45)';
        ctx.beginPath(); ctx.arc(bx + 14, ry + 14, 14, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#070a0f';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(bx + s.w * 0.18, ry + 4);
        ctx.lineTo(bx + s.w * 0.42, ry + s.h * 0.45);
        ctx.lineTo(bx + s.w * 0.30, ry + s.h * 0.78);
        ctx.moveTo(bx + s.w * 0.72, ry + s.h - 4);
        ctx.lineTo(bx + s.w * 0.58, ry + s.h * 0.55);
        ctx.stroke();
      }

      // STAGE 2: Roof breach crater, exposed steel rebar, active fire & wall gap
      if (stage >= 2) {
        const brR = Math.min(s.w, s.h) * 0.26;
        // Dark interior hole
        ctx.fillStyle = '#080b10';
        ctx.beginPath(); ctx.arc(cx, cy, brR, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#334155'; ctx.lineWidth = 2.5; ctx.stroke();
        // Exposed crossed steel rebar
        ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(cx - brR * 0.9, cy - brR * 0.3); ctx.lineTo(cx + brR * 0.8, cy + brR * 0.4);
        ctx.moveTo(cx - brR * 0.4, cy + brR * 0.85); ctx.lineTo(cx + brR * 0.5, cy - brR * 0.8);
        ctx.stroke();
        // Flickering fire core inside breach
        const flick = Math.sin(sim.time * 18 + s.id) * 3.5;
        ctx.fillStyle = 'rgba(249, 115, 22, 0.88)';
        ctx.beginPath(); ctx.arc(cx + flick * 0.6, cy - 2, brR * 0.58, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(254, 240, 138, 0.9)';
        ctx.beginPath(); ctx.arc(cx - flick * 0.4, cy - 3, brR * 0.28, 0, Math.PI * 2); ctx.fill();

        // Breached wall gap marker if s.gap is set
        if (s.gap) {
          ctx.fillStyle = '#090d14';
          if (s.gap.side === 'S') ctx.fillRect(s.gap.at - 16, by + s.h - 8, 32, effExt + 8);
          else if (s.gap.side === 'N') ctx.fillRect(s.gap.at - 16, ry - 2, 32, 14);
          else if (s.gap.side === 'E') ctx.fillRect(bx + s.w - 10, s.gap.at - 16, 14, 32);
          else if (s.gap.side === 'W') ctx.fillRect(bx - 2, s.gap.at - 16, 14, 32);
        }
      }

      // Crisp 14px outlined building label
      if (s.label) {
        ctx.font = '900 13px system-ui, sans-serif';
        ctx.textAlign = 'center';
        const ly = cy + (s.sub === 'factory' ? 18 : 5);
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#05080d';
        ctx.strokeText(s.label, cx, ly);
        ctx.fillStyle = s.tag ? '#ffd23f' : '#f1f5f9';
        ctx.fillText(s.label, cx, ly);
      }

      if (hpRatio < 1 || s.tag) {
        this._drawHpBar(ctx, cx, ry - 10, Math.min(110, s.w * 0.8), hpRatio, s.tag ? '#facc15' : '#fb923c');
      }
    }
  }

  _drawPickups(ctx, sim) {
    for (const pk of sim.pickups) {
      const def = POWERUPS[pk.type] || POWERUPS.repair;
      const bobY = Math.sin(pk.bob) * 4;
      ctx.save();
      ctx.translate(pk.x, pk.y + bobY);

      const pulseR = 26 + Math.sin(pk.bob * 1.6) * 3;
      this._blitGlow(ctx, this._pickGlow(def.color), 0, 0, pulseR, 0.42);

      ctx.fillStyle = '#090d14';
      ctx.strokeStyle = def.color;
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.roundRect(-16, -16, 32, 32, 6); ctx.fill(); ctx.stroke();

      ctx.fillStyle = def.color;
      ctx.font = '900 17px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(def.icon, 0, 6);

      ctx.font = '900 12px system-ui, sans-serif';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#05080d';
      ctx.strokeText(def.label, 0, 30);
      ctx.fillStyle = def.color;
      ctx.fillText(def.label, 0, 30);
      ctx.restore();
    }
  }

  // ===== CO-OP SHAPE-CODED MARKERS =====
  _drawSlotMarker(ctx, slot, color, r, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    const drawShape = () => {
      ctx.beginPath();
      if (slot === 0) {
        ctx.arc(0, 0, r, 0, Math.PI * 2);
      } else if (slot === 1) {
        ctx.moveTo(0, -r * 1.15); ctx.lineTo(r * 1.15, 0); ctx.lineTo(0, r * 1.15); ctx.lineTo(-r * 1.15, 0); ctx.closePath();
      } else if (slot === 2) {
        ctx.moveTo(0, -r * 1.2); ctx.lineTo(r * 1.1, r * 0.85); ctx.lineTo(-r * 1.1, r * 0.85); ctx.closePath();
      } else {
        ctx.rect(-r * 0.92, -r * 0.92, r * 1.84, r * 1.84);
      }
    };
    // 1.5px dark outer outline + 3px colored stroke
    drawShape();
    ctx.strokeStyle = '#05080d';
    ctx.lineWidth = 5.5;
    ctx.stroke();
    drawShape();
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
  }

  // ===== SHARED VEHICLE SPRITE DRAWER (used in-game AND for 2x menu previews!) =====
  _drawVehicleSprite(ctx, vehicleId, opts) {
    const {
      bodyAngle = -Math.PI * 0.5,
      turretAngle = -Math.PI * 0.5,
      rotorAngle = 0,
      time = 0,
      hitFlash = false,
      boostTimer = 0,
      treadPhase = 0,
      walkPhase = 0,
      recoil = 0,
      siegeMode = 0,
      siegeTimer = 0,
      heat = 0,
      overheatTimer = 0,
      jumpZ = 0,
      mods = {},
      isShadow = false,
    } = opts || {};

    const fill = (col) => (isShadow ? '#05080d' : (hitFlash ? '#ffffff' : col));
    const strokeOutline = (w = 2) => {
      if (isShadow) return;
      ctx.strokeStyle = hitFlash ? '#ffffff' : '#05080d';
      ctx.lineWidth = w;
      ctx.stroke();
    };

    if (vehicleId === 'heli') {
      ctx.save();
      ctx.rotate(turretAngle);
      // Tail boom (30x6 tapering to 4) + vertical fin
      ctx.fillStyle = fill('#0b3654');
      ctx.beginPath();
      ctx.moveTo(-16, -4); ctx.lineTo(-46, -2.5); ctx.lineTo(-46, 2.5); ctx.lineTo(-16, 4);
      ctx.closePath(); ctx.fill(); strokeOutline(2);

      // Tail vertical fin + spinning tail rotor
      ctx.fillStyle = fill('#2e8fc4');
      ctx.fillRect(-48, -12, 7, 24);
      if (!isShadow) {
        ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2; ctx.strokeRect(-48, -12, 7, 24);
        ctx.save();
        ctx.translate(-45, 0);
        ctx.rotate(rotorAngle * 2.2);
        ctx.strokeStyle = 'rgba(226, 242, 255, 0.85)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(-7, 0); ctx.lineTo(7, 0); ctx.stroke();
        ctx.restore();
      }

      // Stub wings (18x7 each side) + dual missile pods with orange tips
      ctx.fillStyle = fill('#14608f');
      ctx.fillRect(-6, -24, 15, 48);
      if (!isShadow) { ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2; ctx.strokeRect(-6, -24, 15, 48); }
      ctx.fillStyle = fill('#0b3654');
      ctx.fillRect(-2, -26, 10, 6); ctx.fillRect(-2, 20, 10, 6);
      if (!isShadow) {
        ctx.fillStyle = '#fb923c';
        ctx.fillRect(6, -25, 3, 4); ctx.fillRect(6, 21, 3, 4);
      }

      // Chin gun turret under nose
      ctx.fillStyle = fill('#334155');
      ctx.fillRect(18, -2, 12, 4);

      // Main fuselage (40x26 rounded)
      ctx.fillStyle = fill('#14608f');
      ctx.beginPath(); ctx.roundRect(-20, -13, 42, 26, 10); ctx.fill(); strokeOutline(2.2);

      if (!isShadow) {
        // NW rim highlight
        ctx.fillStyle = '#2e8fc4';
        ctx.fillRect(-14, -11, 28, 3);
        // Side armor plate lines
        ctx.strokeStyle = '#0b3654'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(-12, -6); ctx.lineTo(8, -6); ctx.moveTo(-12, 6); ctx.lineTo(8, 6); ctx.stroke();
        // Stepped cyan canopy + white glint
        ctx.fillStyle = '#4fd1ff';
        ctx.beginPath(); ctx.roundRect(6, -8, 13, 16, 4); ctx.fill();
        ctx.strokeStyle = '#05080d'; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(9, -6, 4, 3);
      }

      // Main rotor disc & 4-blade cross
      if (!isShadow) {
        const fast = boostTimer > 0;
        ctx.fillStyle = fast ? 'rgba(186, 230, 253, 0.16)' : 'rgba(255, 255, 255, 0.10)';
        ctx.beginPath(); ctx.ellipse(0, 0, 38, 34, 0, 0, Math.PI * 2); ctx.fill();
        ctx.rotate(rotorAngle * (fast ? 1.8 : 1.0));
        ctx.strokeStyle = 'rgba(226, 242, 255, 0.88)';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(-36, 0); ctx.lineTo(36, 0);
        ctx.moveTo(0, -36); ctx.lineTo(0, 36);
        ctx.stroke();
        ctx.fillStyle = '#4fd1ff';
        ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#05080d'; ctx.lineWidth = 1.5; ctx.stroke();
      }
      ctx.restore();
      return;
    }

    if (vehicleId === 'vtol') {
      ctx.save();
      ctx.rotate(turretAngle);
      // Swept delta wings (60x58) with notched trailing edges
      ctx.fillStyle = fill('#3d3794');
      ctx.beginPath();
      ctx.moveTo(32, 0);
      ctx.lineTo(6, -12);
      ctx.lineTo(-14, -30);
      ctx.lineTo(-26, -26);
      ctx.lineTo(-18, -12);
      ctx.lineTo(-26, -8);
      ctx.lineTo(-26, 8);
      ctx.lineTo(-18, 12);
      ctx.lineTo(-26, 26);
      ctx.lineTo(-14, 30);
      ctx.lineTo(6, 12);
      ctx.closePath();
      ctx.fill(); strokeOutline(2.2);

      // Twin rear engine pods
      ctx.fillStyle = fill('#241f5c');
      ctx.fillRect(-29, -15, 14, 9);
      ctx.fillRect(-29, 6, 14, 9);
      if (!isShadow) {
        ctx.strokeStyle = '#05080d'; ctx.lineWidth = 1.8;
        ctx.strokeRect(-29, -15, 14, 9); ctx.strokeRect(-29, 6, 14, 9);
        // NW plate highlight & panel lines
        ctx.strokeStyle = '#635bd1'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(26, -1); ctx.lineTo(-12, -26); ctx.stroke();
        // Wing-root missile rails
        ctx.fillStyle = '#090d14';
        ctx.fillRect(-4, -18, 8, 3); ctx.fillRect(-4, 15, 8, 3);
        // Canopy
        ctx.fillStyle = '#7fe7ff';
        ctx.beginPath(); ctx.roundRect(6, -4.5, 15, 9, 3); ctx.fill();
        ctx.strokeStyle = '#05080d'; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.fillStyle = '#ffffff'; ctx.fillRect(10, -3, 5, 2);

        // Twin afterburner exhaust cones
        const flameLen = boostTimer > 0 ? 38 + Math.sin(time * 50) * 6 : 14 + Math.sin(time * 24) * 3;
        for (const ey of [-10.5, 10.5]) {
          ctx.fillStyle = '#a78bfa';
          ctx.beginPath(); ctx.moveTo(-29, ey - 4); ctx.lineTo(-29 - flameLen, ey); ctx.lineTo(-29, ey + 4); ctx.closePath(); ctx.fill();
          ctx.fillStyle = '#7fe7ff';
          ctx.beginPath(); ctx.moveTo(-29, ey - 2.5); ctx.lineTo(-29 - flameLen * 0.68, ey); ctx.lineTo(-29, ey + 2.5); ctx.closePath(); ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath(); ctx.moveTo(-29, ey - 1.2); ctx.lineTo(-29 - flameLen * 0.35, ey); ctx.lineTo(-29, ey + 1.2); ctx.closePath(); ctx.fill();
        }
      }
      ctx.restore();
      return;
    }

    if (vehicleId === 'tank') {
      ctx.save();
      ctx.rotate(bodyAngle);

      // Siege Mode hydraulic anchor outriggers
      if (siegeMode > 0 && !isShadow) {
        const ext = siegeMode === 2 ? 1 : clamp(1 - siegeTimer / 0.7, 0.2, 1);
        const reach = 12 * ext;
        ctx.fillStyle = '#475569';
        ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2;
        for (const [ox, oy] of [[-22, -22], [22, -22], [-22, 22], [22, 22]]) {
          ctx.fillRect(ox - 5, oy + (oy < 0 ? -reach : 0), 10, reach + 4);
          ctx.strokeRect(ox - 5, oy + (oy < 0 ? -reach : 0), 10, reach + 4);
        }
      }

      // Wide treads (56x11 each side) with scrolling links
      ctx.fillStyle = fill('#0b1017');
      ctx.beginPath(); ctx.roundRect(-29, -24, 58, 12, 3); ctx.fill(); strokeOutline(2);
      ctx.beginPath(); ctx.roundRect(-29, 12, 58, 12, 3); ctx.fill(); strokeOutline(2);
      if (!isShadow) {
        const off = ((treadPhase % 8) + 8) % 8;
        ctx.fillStyle = '#334155';
        for (let tx = -26 + off; tx < 26; tx += 8) {
          ctx.fillRect(tx, -23, 3, 10);
          ctx.fillRect(tx, 13, 3, 10);
        }
      }

      // Main armored hull (52x34)
      ctx.fillStyle = fill('#1f7a45');
      ctx.beginPath(); ctx.roundRect(-26, -17, 52, 34, 5); ctx.fill(); strokeOutline(2.2);

      if (!isShadow) {
        // Sloped front glacis highlight
        ctx.fillStyle = '#35a866';
        ctx.beginPath();
        ctx.moveTo(12, -15); ctx.lineTo(25, -12); ctx.lineTo(25, 12); ctx.lineTo(12, 15);
        ctx.closePath(); ctx.fill();
        // NW plate rim
        ctx.fillStyle = '#6ee7a0';
        ctx.fillRect(-23, -15, 36, 2.5);
        // Rear exhaust grilles
        ctx.fillStyle = '#0b1017';
        ctx.fillRect(-23, -11, 6, 5); ctx.fillRect(-23, -2.5, 6, 5); ctx.fillRect(-23, 6, 6, 5);
        // Front headlights
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(23, -12, 3, 4); ctx.fillRect(23, 8, 3, 4);
        // Dozer blade mod
        if (mods && mods.dozer) {
          ctx.fillStyle = '#facc15';
          ctx.fillRect(27, -20, 6, 40);
          ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2; ctx.strokeRect(27, -20, 6, 40);
        }
      }
      ctx.restore();

      // Independent 360° chamfered hexagonal turret + recoiling barrel
      ctx.save();
      ctx.rotate(turretAngle);
      const kick = recoil * 6;
      const bLen = siegeMode === 2 ? 42 : 34;

      if (mods && mods.twin_barrel) {
        ctx.fillStyle = fill('#114a29');
        ctx.fillRect(4 - kick, -8, bLen, 6);
        ctx.fillRect(4 - kick, 2, bLen, 6);
        if (!isShadow) {
          ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2;
          ctx.strokeRect(4 - kick, -8, bLen, 6); ctx.strokeRect(4 - kick, 2, bLen, 6);
          ctx.fillStyle = siegeMode === 2 ? '#fb923c' : '#f59e0b';
          ctx.fillRect(4 + bLen - 5 - kick, -9, 6, 8);
          ctx.fillRect(4 + bLen - 5 - kick, 1, 6, 8);
        }
      } else {
        ctx.fillStyle = fill('#114a29');
        ctx.fillRect(4 - kick, -4, bLen, 8);
        if (!isShadow) {
          ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2; ctx.strokeRect(4 - kick, -4, bLen, 8);
          ctx.fillStyle = siegeMode === 2 ? '#fb923c' : '#f59e0b';
          ctx.fillRect(4 + bLen - 5 - kick, -5.5, 6, 11);
          ctx.strokeRect(4 + bLen - 5 - kick, -5.5, 6, 11);
        }
      }

      // Hexagonal turret body (30x26)
      ctx.fillStyle = fill('#1f7a45');
      ctx.beginPath();
      ctx.moveTo(15, -8); ctx.lineTo(15, 8); ctx.lineTo(7, 13);
      ctx.lineTo(-15, 13); ctx.lineTo(-17, 7); ctx.lineTo(-17, -7);
      ctx.lineTo(-15, -13); ctx.lineTo(7, -13);
      ctx.closePath(); ctx.fill(); strokeOutline(2.2);

      if (!isShadow) {
        ctx.fillStyle = '#35a866';
        ctx.fillRect(-13, -11, 20, 3);
        // Commander hatch
        ctx.fillStyle = '#114a29';
        ctx.beginPath(); ctx.arc(-4, -2, 4.5, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#6ee7a0'; ctx.lineWidth = 1.5; ctx.stroke();
      }
      ctx.restore();
      return;
    }

    // TITAN MECH (WALKER)
    ctx.save();
    ctx.rotate(turretAngle);
    const stride = Math.sin(walkPhase) * 9;
    const kick = recoil * 4;

    // Striding mechanical feet
    ctx.fillStyle = fill('#475569');
    ctx.beginPath(); ctx.roundRect(-10 + stride, -22, 20, 10, 3); ctx.fill(); strokeOutline(2);
    ctx.beginPath(); ctx.roundRect(-10 - stride, 12, 20, 10, 3); ctx.fill(); strokeOutline(2);

    // Wide shoulder rocket pods
    ctx.fillStyle = fill('#7a4306');
    ctx.beginPath(); ctx.roundRect(-14, -27, 22, 11, 3); ctx.fill(); strokeOutline(2);
    ctx.beginPath(); ctx.roundRect(-14, 16, 22, 11, 3); ctx.fill(); strokeOutline(2);
    if (!isShadow) {
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(4, -25, 4, 3); ctx.fillRect(4, -20, 4, 3);
      ctx.fillRect(4, 18, 4, 3); ctx.fillRect(4, 23, 4, 3);
    }

    // Twin arm autocannons
    ctx.fillStyle = fill('#334155');
    ctx.fillRect(8 - kick, -23, 22, 6);
    ctx.fillRect(8 - kick, 17, 22, 6);
    if (!isShadow) {
      ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2;
      ctx.strokeRect(8 - kick, -23, 22, 6); ctx.strokeRect(8 - kick, 17, 22, 6);
      ctx.fillStyle = '#ffd23f';
      ctx.fillRect(26 - kick, -23, 4, 6); ctx.fillRect(26 - kick, 17, 4, 6);
    }

    // Boxy armored torso (34x32)
    ctx.fillStyle = fill('#c2700c');
    ctx.beginPath(); ctx.roundRect(-17, -16, 34, 32, 6); ctx.fill(); strokeOutline(2.2);

    if (!isShadow) {
      // NW highlight plate
      ctx.fillStyle = '#f0a12b';
      ctx.fillRect(-14, -14, 26, 4);
      // Glowing heat vents when hot (>=70%) or overheated
      if (heat >= 70 || overheatTimer > 0) {
        const hotPulse = 0.65 + Math.sin(time * 22) * 0.35;
        ctx.fillStyle = overheatTimer > 0 ? 'rgba(239, 68, 68, ' + hotPulse.toFixed(2) + ')' : 'rgba(251, 146, 60, ' + hotPulse.toFixed(2) + ')';
        ctx.fillRect(-13, -10, 6, 8);
        ctx.fillRect(-13, 2, 6, 8);
      } else {
        ctx.fillStyle = '#431407';
        ctx.fillRect(-13, -10, 5, 7); ctx.fillRect(-13, 3, 5, 7);
      }
      // Bright cyan visor
      ctx.fillStyle = '#4fd1ff';
      ctx.beginPath(); ctx.roundRect(7, -8, 8, 16, 2); ctx.fill();
      ctx.strokeStyle = '#05080d'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.fillStyle = '#ffffff'; ctx.fillRect(9, -6, 3, 4);

      // Jump-jet thruster plumes
      if (jumpZ > 0.05) {
        ctx.fillStyle = '#fb923c';
        ctx.beginPath(); ctx.moveTo(-17, -9); ctx.lineTo(-34 - jumpZ * 18, -5); ctx.lineTo(-17, -1); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.moveTo(-17, 1); ctx.lineTo(-34 - jumpZ * 18, 5); ctx.lineTo(-17, 9); ctx.closePath(); ctx.fill();
      }
    }
    ctx.restore();
  }

  // Public helper for crisp 2x vehicle silhouette previews in Title / Mission Clear menus
  drawVehiclePreview(canvasEl, vehicleId) {
    if (!canvasEl) return;
    const g = canvasEl.getContext('2d');
    const w = canvasEl.width, h = canvasEl.height;
    g.clearRect(0, 0, w, h);
    g.save();
    g.translate(w * 0.5, h * 0.52);
    g.scale(0.88, 0.88);
    this._drawVehicleSprite(g, vehicleId, {
      bodyAngle: -Math.PI * 0.35,
      turretAngle: -Math.PI * 0.35,
      rotorAngle: 0.45,
      time: 1.2,
    });
    g.restore();
  }

  _drawPlayer(ctx, p, sim) {
    const v = VEHICLES[p.vehicle];
    const time = sim.time;
    let anim = this._pAnim.get(p.slot);
    if (!anim) {
      anim = { lastX: p.x, lastY: p.y, treadPhase: 0, walkPhase: 0, recoil: 0, lastFireCd: 0, afterimages: [] };
      this._pAnim.set(p.slot, anim);
    }
    const moveDist = Math.hypot(p.x - anim.lastX, p.y - anim.lastY);
    if (moveDist < 80) {
      anim.treadPhase += moveDist * 0.45;
      anim.walkPhase += moveDist * 0.14;
    }
    anim.lastX = p.x; anim.lastY = p.y;
    if (p.fireCd > anim.lastFireCd + 0.02) anim.recoil = 1;
    anim.lastFireCd = p.fireCd || 0;
    anim.recoil = Math.max(0, anim.recoil - 0.14);

    // VTOL afterburner afterimages
    if (p.vehicle === 'vtol' && p.boostTimer > 0 && sim.tick % 3 === 0) {
      anim.afterimages.push({ x: p.x, y: p.y, ang: p.aimAngle, life: 0.22 });
      if (anim.afterimages.length > 3) anim.afterimages.shift();
    }
    for (let i = anim.afterimages.length - 1; i >= 0; i--) {
      anim.afterimages[i].life -= 0.016;
      if (anim.afterimages[i].life <= 0) anim.afterimages.splice(i, 1);
    }

    const slotColor = PLAYER_COLORS[p.slot] || p.color || '#38bdf8';
    const isCoop = sim.players.length > 1;

    ctx.save();
    // 1. Ground-level shape-coded co-op marker (drawn at p.x, p.y before altitude lift!)
    ctx.save();
    ctx.translate(p.x, p.y);
    this._drawSlotMarker(ctx, p.slot, slotColor, v.radius + 11, isCoop ? 0.92 : 0.65);

    // Diegetic Tank Siege Mode tactical ring
    if (p.vehicle === 'tank' && p.siegeMode > 0) {
      const locked = p.siegeMode === 2;
      ctx.strokeStyle = locked ? 'rgba(251, 146, 60, 0.85)' : 'rgba(250, 204, 21, 0.65)';
      ctx.lineWidth = locked ? 4 : 3;
      ctx.setLineDash(locked ? [16, 6] : [8, 8]);
      ctx.beginPath(); ctx.arc(0, 0, 48, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      if (locked) {
        ctx.fillStyle = '#fb923c';
        ctx.font = '900 11px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('SIEGE', 0, 61);
      }
    }

    // Tank & Mech front directional armor arc (+/- 55 deg)
    if ((p.vehicle === 'tank' || p.vehicle === 'mech') && p.shield > 0) {
      const arcAng = p.vehicle === 'tank' ? p.hullAngle : p.aimAngle;
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.50)';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 0, v.radius + 16, arcAng - 0.92, arcAng + 0.92); ctx.stroke();
    }

    // VTOL hover downwash glow on ground
    if (p.vehicle === 'vtol') {
      const dwR = 22 + Math.sin(time * 12) * 4;
      this._blitGlow(ctx, this.lights.cyan, 0, 0, dwR, 0.25);
    }
    ctx.restore();

    // 2. Altitude-offset silhouette drop shadow
    const alt = v.isAir ? 1.0 : clamp(p.jumpZ || 0, 0, 1);
    const sOff = 10 + alt * 22;
    const sScale = 1 + alt * 0.16;
    const sAlpha = 0.48 - alt * 0.16;
    ctx.save();
    ctx.translate(p.x + sOff, p.y + sOff);
    ctx.scale(sScale, sScale);
    ctx.globalAlpha = sAlpha;
    this._drawVehicleSprite(ctx, p.vehicle, {
      bodyAngle: p.hullAngle,
      turretAngle: p.aimAngle,
      rotorAngle: p.rotorAngle,
      walkPhase: anim.walkPhase,
      isShadow: true,
    });
    ctx.restore();

    // VTOL afterburner afterimages
    for (const ai of anim.afterimages) {
      ctx.save();
      ctx.translate(ai.x, ai.y);
      ctx.globalAlpha = clamp(ai.life / 0.22, 0, 1) * 0.35;
      this._drawVehicleSprite(ctx, 'vtol', { turretAngle: ai.ang, time, boostTimer: 0.2 });
      ctx.restore();
    }

    // 3. Main vehicle sprite (lifted visually on jumpZ)
    const liftY = (p.jumpZ || 0) * 32;
    const jumpScale = 1 + (p.jumpZ || 0) * 0.28;
    ctx.save();
    ctx.translate(p.x, p.y - liftY);
    ctx.scale(jumpScale, jumpScale);

    // Shield bubble rim if shield > 0
    if (p.shield > 0) {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.42)';
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(0, 0, v.radius + 7, 0, Math.PI * 2); ctx.stroke();
    }

    this._drawVehicleSprite(ctx, p.vehicle, {
      bodyAngle: p.hullAngle,
      turretAngle: p.aimAngle,
      rotorAngle: p.rotorAngle,
      time,
      hitFlash: p.hitFlash > 0,
      boostTimer: p.boostTimer,
      treadPhase: anim.treadPhase,
      walkPhase: anim.walkPhase,
      recoil: anim.recoil,
      siegeMode: p.siegeMode,
      siegeTimer: p.siegeTimer,
      heat: p.heat,
      overheatTimer: p.overheatTimer,
      jumpZ: p.jumpZ,
      mods: p.mods,
    });

    // Low armor flickering amber warning light (<30% HP)
    if (p.hp / p.maxHp < 0.30 && Math.sin(time * 18) > 0) {
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath(); ctx.arc(0, -v.radius - 2, 4, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();

    // 4. Heli Wingmen drones (with outline & tail rotor)
    if (p.vehicle === 'heli' && p.wingmen > 0) {
      for (let w = 0; w < p.wingmen; w++) {
        const side = w === 0 ? -1 : 1;
        const wx = p.x + side * 46;
        const wy = p.y + 22 + Math.sin(time * 4 + w) * 6;
        ctx.save();
        ctx.translate(wx, wy);
        ctx.scale(0.48, 0.48);
        this._drawVehicleSprite(ctx, 'heli', { turretAngle: p.aimAngle, rotorAngle: p.rotorAngle * 1.4, time });
        ctx.restore();
      }
    }

    // 5. Diegetic Mech Heat Gauge (beside mech)
    if (p.vehicle === 'mech' && (p.heat > 1 || p.overheatTimer > 0)) {
      const bx = p.x + 36, by = p.y - 26 - liftY, bh = 48;
      ctx.fillStyle = 'rgba(5, 8, 13, 0.88)';
      ctx.fillRect(bx - 1, by - 1, 10, bh + 2);
      ctx.strokeStyle = p.overheatTimer > 0 ? '#ef4444' : '#475569';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(bx - 1, by - 1, 10, bh + 2);
      const ratio = clamp(p.heat / 100, 0, 1);
      const fillH = Math.round(ratio * bh);
      ctx.fillStyle = p.overheatTimer > 0 ? '#ef4444' : (p.heat >= 70 ? '#fb923c' : '#facc15');
      ctx.fillRect(bx + 1, by + bh - fillH, 6, fillH);
      // 70% Hot threshold tick
      const hotY = by + bh * 0.30;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(bx - 2, hotY, 12, 2);
      if (p.overheatTimer > 0) {
        ctx.font = '900 11px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ef4444';
        ctx.fillText('OVERHEAT!', p.x, p.y - 44 - liftY);
      }
    }

    // 6. Valkyrie Lock-On count badge
    if (p.vehicle === 'vtol' && p.locks && p.locks.length > 0) {
      ctx.font = '900 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3; ctx.strokeStyle = '#05080d';
      const txt = '×' + p.locks.length + ' LOCKED';
      ctx.strokeText(txt, p.x, p.y + v.radius + 26);
      ctx.fillStyle = '#f43f5e';
      ctx.fillText(txt, p.x, p.y + v.radius + 26);
    }

    // 7. Co-op P-slot chevron pip above vehicle
    if (isCoop || p.slot > 0) {
      ctx.font = '900 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      const py = p.y - v.radius - 16 - liftY;
      ctx.lineWidth = 3; ctx.strokeStyle = '#05080d';
      ctx.strokeText(PLAYER_NAMES[p.slot] || ('P' + (p.slot + 1)), p.x, py);
      ctx.fillStyle = slotColor;
      ctx.fillText(PLAYER_NAMES[p.slot] || ('P' + (p.slot + 1)), p.x, py);
    }

    ctx.restore();
  }

  // ===== PRE-FIRE ENEMY TELEGRAPHS =====
  _drawTelegraphs(ctx, sim, ox, oy, W, H) {
    for (const e of sim.enemies) {
      if (!e.telegraph) continue;
      if (e.x < ox - 320 || e.x > ox + W + 320 || e.y < oy - 320 || e.y > oy + H + 320) continue;
      const tg = e.telegraph;
      const prog = clamp(1 - tg.t / Math.max(0.05, tg.dur), 0, 1);
      const danger = tg.t <= 0.16;
      const col = danger ? '#f43f5e' : '#fbbf24';

      ctx.save();
      ctx.translate(e.x, e.y);
      if (e.isBoss) {
        // Boss spread cone wedge + charging core
        const spread = e.type === 'boss_dreadnought' ? 0.42 : 0.30;
        const len = 340;
        ctx.fillStyle = danger ? 'rgba(244, 63, 94, 0.24)' : 'rgba(251, 191, 36, 0.14)';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, len, tg.ang - spread, tg.ang + spread);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = col;
        ctx.lineWidth = danger ? 2.5 : 1.5;
        ctx.beginPath();
        ctx.moveTo(0, 0); ctx.lineTo(Math.cos(tg.ang - spread) * len, Math.sin(tg.ang - spread) * len);
        ctx.moveTo(0, 0); ctx.lineTo(Math.cos(tg.ang + spread) * len, Math.sin(tg.ang + spread) * len);
        ctx.stroke();
      } else {
        const len = e.type === 'bunker' || e.type === 'tank' ? 240 : 170;
        ctx.strokeStyle = col;
        ctx.globalAlpha = 0.35 + prog * 0.55;
        ctx.lineWidth = danger ? 2.5 : 1.8;
        ctx.setLineDash([8, 6]);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(tg.ang) * len, Math.sin(tg.ang) * len);
        ctx.stroke();
        ctx.setLineDash([]);
        if (e.type === 'bunker' || e.type === 'tank') {
          const tx = Math.cos(tg.ang) * len, ty = Math.sin(tg.ang) * len;
          ctx.beginPath(); ctx.arc(tx, ty, 18 + (1 - prog) * 14, 0, Math.PI * 2); ctx.stroke();
        }
      }
      ctx.restore();
    }
  }

  // ===== DISTINCT ENEMY & BOSS SILHOUETTES =====
  // Bosses: no full-hull pure-white flash (strobes under rapid fire). Instead a short warm rim pulse,
  // rate-limited per boss so sustained hits read as a glow, not a strobe.
  _bossHitPulse(e, time) {
    if (!this._bossFlashState) this._bossFlashState = new WeakMap();
    let st = this._bossFlashState.get(e);
    if (!st) { st = { prev: 0, start: -10, last: -10 }; this._bossFlashState.set(e, st); }
    const hf = e.hitFlash || 0;
    if (hf > st.prev + 0.001 && time - st.last >= 0.22) { st.start = time; st.last = time; }
    st.prev = hf;
    const age = time - st.start;
    return age >= 0 && age < 0.14 ? 1 - age / 0.14 : 0;
  }

  _drawEnemy(ctx, e, time) {
    const t = ENEMY_TYPES[e.type] || ENEMY_TYPES.jeep;
    let hit = e.hitFlash > 0;
    let bossPulse = 0;
    if (e.isBoss) {
      bossPulse = this._bossHitPulse(e, time);
      hit = false; // keep crimson-steel hull + yellow trim readable while taking fire
    }
    ctx.save();
    ctx.translate(e.x, e.y);

    if (e.isBoss) {
      // Soft boss ground core glow for high contrast (especially M3 Dreadnought!)
      this._blitGlow(ctx, this.lights.red, 0, 0, e.radius * 1.65, 0.30);

      if (e.type === 'boss_harbor') {
        // M1 Harbor Command Gunship (AIR)
        ctx.fillStyle = 'rgba(0,0,0,0.38)';
        ctx.beginPath(); ctx.ellipse(28, 30, 56, 32, e.turretAngle, 0, Math.PI * 2); ctx.fill();

        ctx.save();
        ctx.rotate(e.turretAngle);
        // Twin tail booms
        ctx.fillStyle = hit ? '#fff' : '#6e1319';
        ctx.fillRect(-58, -18, 28, 8); ctx.fillRect(-58, 10, 28, 8);
        ctx.fillRect(-60, -22, 8, 44);
        // Heavy armored gunship fuselage
        ctx.fillStyle = hit ? '#fff' : '#b4232c';
        ctx.beginPath(); ctx.roundRect(-42, -26, 88, 52, 14); ctx.fill();
        ctx.strokeStyle = '#facc15'; ctx.lineWidth = 3; ctx.stroke();
        // NW plate highlight
        if (!hit) { ctx.fillStyle = '#e0525a'; ctx.fillRect(-34, -22, 60, 5); }
        // Dual stub-wing rocket pods
        ctx.fillStyle = '#fb923c';
        ctx.fillRect(6, -38, 30, 12); ctx.fillRect(6, 26, 30, 12);
        ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2;
        ctx.strokeRect(6, -38, 30, 12); ctx.strokeRect(6, 26, 30, 12);
        // Twin-stage rotor
        ctx.rotate(e.rotorAngle);
        ctx.strokeStyle = 'rgba(254, 205, 211, 0.88)'; ctx.lineWidth = 4.5;
        ctx.beginPath(); ctx.moveTo(-62, 0); ctx.lineTo(62, 0); ctx.moveTo(0, -62); ctx.lineTo(0, 62); ctx.stroke();
        ctx.restore();
      } else {
        // M2 Siege Goliath Tank / M3 Outpost X Dreadnought (brighter crimson-steel + bold yellow trim!)
        const isDread = e.type === 'boss_dreadnought';
        ctx.save();
        ctx.rotate(e.angle);
        // Heavy shadow
        ctx.fillStyle = 'rgba(0,0,0,0.48)';
        ctx.fillRect(-e.radius + 8, -e.radius * 0.82 + 10, e.radius * 2, e.radius * 1.64);
        // Wide dual treads
        ctx.fillStyle = '#090d12';
        ctx.fillRect(-e.radius - 5, -e.radius * 0.88, (e.radius + 5) * 2, 16);
        ctx.fillRect(-e.radius - 5, e.radius * 0.88 - 16, (e.radius + 5) * 2, 16);
        ctx.strokeStyle = '#475569'; ctx.lineWidth = 1.5;
        ctx.strokeRect(-e.radius - 5, -e.radius * 0.88, (e.radius + 5) * 2, 16);
        ctx.strokeRect(-e.radius - 5, e.radius * 0.88 - 16, (e.radius + 5) * 2, 16);

        // Main hull (brighter crimson on M3 Dreadnought so it pops on dark Citadel floor)
        ctx.fillStyle = hit ? '#ffffff' : (isDread ? '#c82333' : '#9a3412');
        ctx.beginPath(); ctx.roundRect(-e.radius, -e.radius * 0.74, e.radius * 2, e.radius * 1.48, 12); ctx.fill();
        ctx.strokeStyle = '#facc15'; ctx.lineWidth = isDread ? 4 : 3.5; ctx.stroke();

        if (!hit) {
          // NW armor highlight & hazard chevrons
          ctx.fillStyle = isDread ? '#ef4444' : '#ea580c';
          ctx.fillRect(-e.radius + 8, -e.radius * 0.68, e.radius * 1.6, 8);
          if (isDread) {
            // Glowing orange reactor slits on Dreadnought flanks
            ctx.fillStyle = '#fb923c';
            ctx.fillRect(-e.radius + 14, -14, 16, 6);
            ctx.fillRect(-e.radius + 14, 8, 16, 6);
          }
        }
        ctx.restore();

        // Main boss turret
        ctx.save();
        ctx.rotate(e.turretAngle);
        ctx.fillStyle = hit ? '#fff' : (isDread ? '#dc2626' : '#c2410c');
        ctx.beginPath(); ctx.arc(0, 0, e.radius * 0.44, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#facc15'; ctx.lineWidth = 2.5; ctx.stroke();
        ctx.fillStyle = '#fde68a';
        ctx.fillRect(10, -15, e.radius * 0.82, 9);
        ctx.fillRect(10, 6, e.radius * 0.82, 9);
        ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2;
        ctx.strokeRect(10, -15, e.radius * 0.82, 9);
        ctx.strokeRect(10, 6, e.radius * 0.82, 9);
        ctx.restore();
      }

      // Boss Subsystems (e.subsystems[])
      if (e.subsystems) {
        for (const sb of e.subsystems) {
          if (sb.destroyed) {
            // Charred smoking socket
            ctx.fillStyle = '#090d12';
            ctx.beginPath(); ctx.arc(sb.ox, sb.oy, 9, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = '#475569'; ctx.lineWidth = 2; ctx.stroke();
          } else {
            // Armored glowing subsystem target pod
            ctx.fillStyle = '#7f1d1d';
            ctx.beginPath(); ctx.arc(sb.ox, sb.oy, 10, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = '#facc15'; ctx.lineWidth = 2.5; ctx.stroke();
            ctx.fillStyle = '#fb923c';
            ctx.beginPath(); ctx.arc(sb.ox, sb.oy, 4.5, 0, Math.PI * 2); ctx.fill();
            if (sb.hp < sb.maxHp) {
              this._drawHpBar(ctx, sb.ox, sb.oy - 16, 26, sb.hp / sb.maxHp, '#facc15');
            }
          }
        }
      }

      // Exposed x2.5 Reactor Vent!
      if (e.ventOpen) {
        const vp = 0.72 + Math.sin(time * 24) * 0.28;
        this._blitGlow(ctx, this.lights.orange, 0, 0, e.radius * 0.95, 0.85 * vp);
        ctx.fillStyle = '#ffedd5';
        ctx.beginPath(); ctx.arc(0, 0, e.radius * 0.26, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#f97316'; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(0, 0, e.radius * 0.42 + Math.sin(time * 20) * 4, 0, Math.PI * 2); ctx.stroke();
        ctx.font = '900 13px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.lineWidth = 3; ctx.strokeStyle = '#05080d';
        ctx.strokeText('VENT ×2.5', 0, e.radius + 18);
        ctx.fillStyle = '#fb923c';
        ctx.fillText('VENT ×2.5', 0, e.radius + 18);
      }

      // Segmented 140x8 Boss HP bar overhead
      this._drawHpBar(ctx, 0, -e.radius - 16, 140, e.hp / e.maxHp, '#f43f5e', true);

    } else if (e.type === 'convoy') {
      // 6-wheel gold-trimmed supply truck
      ctx.rotate(e.angle);
      ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.fillRect(-24, -11, 52, 28);
      ctx.fillStyle = '#090d12';
      ctx.fillRect(-22, -16, 10, 32); ctx.fillRect(-4, -16, 10, 32); ctx.fillRect(14, -16, 10, 32);
      ctx.fillStyle = hit ? '#fff' : '#ca8a04';
      ctx.beginPath(); ctx.roundRect(-26, -14, 52, 28, 4); ctx.fill();
      ctx.strokeStyle = '#fef08a'; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.fillStyle = '#0f172a'; ctx.fillRect(14, -10, 8, 20);
      ctx.fillStyle = '#0f172a'; ctx.font = '900 11px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('LOOT', -4, 4);
      ctx.rotate(-e.angle);
      this._drawHpBar(ctx, 0, -24, 46, e.hp / e.maxHp, '#facc15');

    } else if (e.type === 'gunship' || e.isAir) {
      // Enemy Gunship (distinct silhouette + altitude shadow)
      ctx.fillStyle = 'rgba(0,0,0,0.38)';
      ctx.beginPath(); ctx.ellipse(20, 20, 22, 12, e.turretAngle, 0, Math.PI * 2); ctx.fill();
      ctx.rotate(e.turretAngle);
      ctx.fillStyle = hit ? '#fff' : '#6e1319';
      ctx.fillRect(-30, -2.5, 16, 5);
      ctx.fillRect(-32, -8, 4, 16);
      ctx.fillStyle = hit ? '#fff' : '#be123c';
      ctx.fillRect(-4, -17, 10, 34);
      ctx.beginPath(); ctx.roundRect(-16, -9, 34, 18, 6); ctx.fill();
      ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2; ctx.stroke();
      if (!hit) { ctx.fillStyle = '#fda4af'; ctx.fillRect(6, -5, 7, 10); }
      ctx.rotate(e.rotorAngle);
      ctx.strokeStyle = 'rgba(255,255,255,0.82)'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(-25, 0); ctx.lineTo(25, 0); ctx.moveTo(0, -25); ctx.lineTo(0, 25); ctx.stroke();
      ctx.rotate(-e.rotorAngle - e.turretAngle);
      this._drawHpBar(ctx, 0, -28, 38, e.hp / e.maxHp, '#f43f5e');

    } else if (e.type === 'aa') {
      // Octagonal AA Flak Turret
      ctx.fillStyle = 'rgba(0,0,0,0.42)';
      ctx.beginPath(); ctx.arc(4, 5, 21, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#334155';
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + 0.39;
        if (i === 0) ctx.moveTo(Math.cos(a) * 21, Math.sin(a) * 21);
        else ctx.lineTo(Math.cos(a) * 21, Math.sin(a) * 21);
      }
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2; ctx.stroke();
      ctx.rotate(e.turretAngle);
      ctx.fillStyle = hit ? '#fff' : '#ea580c';
      ctx.beginPath(); ctx.arc(0, 0, 12, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fed7aa';
      ctx.fillRect(4, -7, 22, 4.5); ctx.fillRect(4, 2.5, 22, 4.5);
      ctx.strokeRect(4, -7, 22, 4.5); ctx.strokeRect(4, 2.5, 22, 4.5);
      ctx.rotate(-e.turretAngle);
      this._drawHpBar(ctx, 0, -28, 38, e.hp / e.maxHp, '#fb923c');

    } else if (e.type === 'bunker') {
      // Reinforced Hexagonal Rocket Bunker
      ctx.fillStyle = 'rgba(0,0,0,0.48)';
      ctx.beginPath(); ctx.arc(6, 7, 26, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = hit ? '#fff' : '#3f3f46';
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        if (i === 0) ctx.moveTo(Math.cos(a) * 26, Math.sin(a) * 26);
        else ctx.lineTo(Math.cos(a) * 26, Math.sin(a) * 26);
      }
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.fillStyle = '#090d12';
      ctx.fillRect(-16, 12, 32, 5);
      ctx.rotate(e.turretAngle);
      ctx.fillStyle = hit ? '#fff' : '#b91c1c';
      ctx.fillRect(-10, -11, 22, 22);
      ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2; ctx.strokeRect(-10, -11, 22, 22);
      ctx.fillStyle = '#facc15';
      ctx.fillRect(10, -8, 6, 5); ctx.fillRect(10, 3, 6, 5);
      ctx.rotate(-e.turretAngle);
      this._drawHpBar(ctx, 0, -32, 44, e.hp / e.maxHp, '#ef4444');

    } else if (e.type === 'walker') {
      // Bipedal Crimson-Orange Siege Walker
      ctx.rotate(e.turretAngle);
      const st = Math.sin(time * 7 + e.id) * 7;
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(-8 + st, -24, 16, 8); ctx.fillRect(-8 - st, 16, 16, 8);
      ctx.fillStyle = hit ? '#fff' : '#c2410c';
      ctx.beginPath(); ctx.roundRect(-18, -16, 36, 32, 7); ctx.fill();
      ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2.2; ctx.stroke();
      if (!hit) { ctx.fillStyle = '#fb923c'; ctx.fillRect(-14, -13, 24, 4); }
      ctx.fillStyle = '#fecaca';
      ctx.fillRect(10, -21, 20, 6); ctx.fillRect(10, 15, 20, 6);
      ctx.strokeRect(10, -21, 20, 6); ctx.strokeRect(10, 15, 20, 6);
      ctx.rotate(-e.turretAngle);
      this._drawHpBar(ctx, 0, -32, 44, e.hp / e.maxHp, '#f97316');

    } else if (e.type === 'tank') {
      // Heavy Crimson Patrol Tank
      ctx.rotate(e.angle);
      ctx.fillStyle = '#090d12';
      ctx.fillRect(-25, -20, 50, 9); ctx.fillRect(-25, 11, 50, 9);
      ctx.fillStyle = hit ? '#fff' : '#b4232c';
      ctx.beginPath(); ctx.roundRect(-22, -14, 44, 28, 4); ctx.fill();
      ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2.2; ctx.stroke();
      if (!hit) { ctx.fillStyle = '#e0525a'; ctx.fillRect(-18, -12, 30, 3); }
      ctx.rotate(-e.angle + e.turretAngle);
      ctx.fillStyle = hit ? '#fff' : '#991b1b';
      ctx.beginPath(); ctx.arc(0, 0, 11, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fecaca';
      ctx.fillRect(4, -3.5, 26, 7); ctx.strokeRect(4, -3.5, 26, 7);
      ctx.rotate(-e.turretAngle);
      this._drawHpBar(ctx, 0, -30, 42, e.hp / e.maxHp, '#ef4444');

    } else {
      // Gunner Jeep (open-top 4-wheel buggy)
      ctx.rotate(e.angle);
      ctx.fillStyle = '#090d12';
      ctx.fillRect(-14, -15, 9, 5); ctx.fillRect(6, -15, 9, 5);
      ctx.fillRect(-14, 10, 9, 5); ctx.fillRect(6, 10, 9, 5);
      ctx.fillStyle = hit ? '#fff' : '#dc2626';
      ctx.beginPath(); ctx.roundRect(-18, -11, 36, 22, 4); ctx.fill();
      ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2; ctx.stroke();
      if (!hit) { ctx.fillStyle = '#7dd3fc'; ctx.fillRect(6, -8, 5, 16); }
      ctx.rotate(-e.angle + e.turretAngle);
      ctx.fillStyle = '#fecaca';
      ctx.fillRect(0, -2.5, 20, 5);
      ctx.rotate(-e.turretAngle);
      this._drawHpBar(ctx, 0, -24, 34, e.hp / e.maxHp, '#ef4444');
    }

    if (e.isBoss && bossPulse > 0) {
      // Soft warm hit rim (never fills the hull)
      ctx.save();
      ctx.globalAlpha = 0.55 * bossPulse;
      ctx.strokeStyle = '#fed7aa';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 0, e.radius + 5, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }

    if (e.stunTimer > 0) {
      ctx.strokeStyle = '#60a5fa'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 0, e.radius + 7, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
  }

  // ===== LOCK-ON DIAMONDS & PAINT RETICLES =====
  _drawCombatMarkers(ctx, sim) {
    // Valkyrie Lock-On brackets
    for (const p of sim.players) {
      if (!p.alive || p.vehicle !== 'vtol' || !p.locks || !p.locks.length) continue;
      for (const id of p.locks) {
        const e = sim.enemies.find(en => en.id === id);
        if (!e) continue;
        const r = e.radius + 8;
        ctx.save();
        ctx.translate(e.x, e.y);
        ctx.rotate(sim.time * 2.2);
        ctx.strokeStyle = '#f43f5e';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(0, -r); ctx.lineTo(r, 0); ctx.lineTo(0, r); ctx.lineTo(-r, 0);
        ctx.closePath(); ctx.stroke();
        ctx.restore();
      }
    }

    // Painted enemy markers (e.paintTimer > 0)
    for (const e of sim.enemies) {
      if (!(e.paintTimer > 0)) continue;
      const py = e.y - e.radius - 22;
      ctx.save();
      ctx.translate(e.x, py);
      ctx.rotate(sim.time * 4.5);
      ctx.fillStyle = 'rgba(244, 63, 94, 0.32)';
      ctx.strokeStyle = '#f43f5e';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(0, -10); ctx.lineTo(10, 0); ctx.lineTo(0, 10); ctx.lineTo(-10, 0);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
  }

  _drawSmoke(ctx, sim, ox, oy, W, H) {
    for (const sm of sim.smoke) {
      if (sm.x < ox - 80 || sm.x > ox + W + 80 || sm.y < oy - 80 || sm.y > oy + H + 80) continue;
      const a = clamp(sm.life / sm.maxLife, 0, 1) * 0.45;
      ctx.fillStyle = sm.dark ? ('rgba(15, 19, 26, ' + a.toFixed(2) + ')') : ('rgba(100, 116, 139, ' + a.toFixed(2) + ')');
      ctx.beginPath(); ctx.arc(sm.x, sm.y, sm.r, 0, Math.PI * 2); ctx.fill();
    }
  }

  // ===== HIGH-CONTRAST PROJECTILES (Round Red-Haloed Enemy Orbs vs Crisp Player Streaks) =====
  _drawProjectiles(ctx, sim) {
    for (const pr of sim.projectiles) {
      // Minimal Phase 1 placeholder for arcing Siege mortar (Cid upgrades to pixel-art in Phase 2)
      if (pr.isMortar || pr.kind === 'mortar') {
        const u = clamp(pr.arcT != null ? pr.arcT : (pr.u || 0), 0, 1);
        const z = pr.z || (4 * (pr.peakH || 95) * u * (1 - u));
        const peak = Math.max(1, pr.peakH || 95);
        const tx = pr.targetX != null ? pr.targetX : pr.tx;
        const ty = pr.targetY != null ? pr.targetY : pr.ty;
        const sr = pr.splashR || pr.splash || 120;
        const pCol = PLAYER_COLORS[(pr.ownerSlot || 0) % PLAYER_COLORS.length] || '#fb923c';
        // 1. Target landing reticle on ground plane
        ctx.save();
        ctx.translate(tx, ty);
        ctx.strokeStyle = pCol;
        ctx.globalAlpha = 0.45 + 0.35 * u;
        ctx.lineWidth = 2;
        ctx.setLineDash([8, 6]);
        ctx.beginPath(); ctx.arc(0, 0, sr, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = u > 0.75 ? '#fef08a' : '#fb923c';
        ctx.beginPath(); ctx.arc(0, 0, Math.max(8, sr * (1 - u)), 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
        // 2. Ground shadow at true (x, y)
        ctx.save();
        ctx.translate(pr.x, pr.y);
        const shScale = Math.max(0.45, 1 - 0.35 * (z / peak));
        ctx.fillStyle = 'rgba(0, 0, 0, ' + (0.42 - 0.2 * (z / peak)).toFixed(2) + ')';
        ctx.beginPath(); ctx.ellipse(0, 0, 11 * shScale, 7 * shScale, 0, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        // 3. Elevated mortar shell at (x, y - z)
        ctx.save();
        ctx.translate(pr.x, pr.y - z);
        const sScale = 1 + 0.55 * (z / peak);
        ctx.scale(sScale, sScale);
        ctx.fillStyle = '#fb923c';
        ctx.beginPath(); ctx.arc(0, 0, 6, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fef08a';
        ctx.beginPath(); ctx.arc(0, 0, 3, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        continue;
      }

      const ang = Math.atan2(pr.vy, pr.vx);
      ctx.save();
      ctx.translate(pr.x, pr.y);

      if (!pr.fromPlayer) {
        // Enemy projectile: unmistakable round red-haloed orb (or finned rocket if splash/missile)
        if (pr.kind === 'missile' || pr.splash > 20) {
          ctx.rotate(ang);
          ctx.fillStyle = '#05080d';
          ctx.fillRect(-10, -4.5, 18, 9);
          ctx.fillStyle = '#ff3b5c';
          ctx.fillRect(-8, -3, 15, 6);
          ctx.fillStyle = '#fef08a';
          ctx.fillRect(5, -2, 3, 4);
        } else {
          const orbR = Math.max(5.5, pr.radius * 0.95);
          this._blitGlow(ctx, this.lights.red, 0, 0, orbR * 2.2, 0.50);
          ctx.fillStyle = '#05080d';
          ctx.beginPath(); ctx.arc(0, 0, orbR + 2, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#ff4d6d';
          ctx.beginPath(); ctx.arc(0, 0, orbR, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#fff5f5';
          ctx.beginPath(); ctx.arc(-1, -1, orbR * 0.45, 0, Math.PI * 2); ctx.fill();
        }
      } else {
        // Player projectile: crisp bright directional streak/capsule
        ctx.rotate(ang);
        const col = pr.color || '#fde047';
        if (pr.kind === 'siege_shell') {
          this._blitGlow(ctx, this.lights.orange, 0, 0, 18, 0.55);
          ctx.fillStyle = '#fb923c';
          ctx.beginPath(); ctx.roundRect(-14, -4, 24, 8, 4); ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath(); ctx.roundRect(-8, -2, 16, 4, 2); ctx.fill();
        } else if (pr.kind === 'missile' || pr.homing) {
          ctx.fillStyle = col;
          ctx.beginPath(); ctx.moveTo(10, 0); ctx.lineTo(-8, -4.5); ctx.lineTo(-5, 0); ctx.lineTo(-8, 4.5); ctx.closePath(); ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(-3, -1.5, 9, 3);
        } else {
          const len = Math.max(12, pr.radius * 2.6);
          const thick = Math.max(3, pr.radius * 0.85);
          ctx.fillStyle = col;
          ctx.beginPath(); ctx.roundRect(-len * 0.8, -thick * 0.6, len, thick * 1.2, thick * 0.6); ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath(); ctx.roundRect(-len * 0.5, -thick * 0.3, len * 0.75, thick * 0.6, thick * 0.3); ctx.fill();
        }
      }
      ctx.restore();
    }
  }

  // ===== ONE-SHOT VFX FROM sim.drainFxEvents() (4-step fireballs, blackout, coolant vent, etc.) =====
  _drawFxEvents(ctx, sim) {
    for (const ev of this._fxList) {
      const p = clamp(ev.age / ev.dur, 0, 1);
      ctx.save();
      ctx.translate(ev.x, ev.y);
      if (ev.kind === 'boom') {
        const maxR = (ev.r || 42) * 0.75;
        if (p < 0.25) {
          // Step 1: Crisp bright core
          ctx.fillStyle = '#ffffff';
          ctx.globalAlpha = 0.85;
          ctx.beginPath(); ctx.arc(0, 0, maxR * (0.35 + p * 1.5), 0, Math.PI * 2); ctx.fill();
        } else if (p < 0.60) {
          // Step 2: Expanding orange-yellow fireball
          const k = (p - 0.25) / 0.35;
          ctx.fillStyle = '#f97316';
          ctx.globalAlpha = 0.78 * (1 - k * 0.3);
          ctx.beginPath(); ctx.arc(0, 0, maxR * (0.65 + k * 0.45), 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#fde047';
          ctx.beginPath(); ctx.arc(0, 0, maxR * (0.42 + k * 0.2), 0, Math.PI * 2); ctx.fill();
        } else {
          // Step 3-4: Dark-rimmed fading smoke ring
          const k = (p - 0.60) / 0.40;
          ctx.strokeStyle = 'rgba(249, 115, 22, ' + ((1 - k) * 0.55).toFixed(2) + ')';
          ctx.lineWidth = 4 * (1 - k) + 1;
          ctx.beginPath(); ctx.arc(0, 0, maxR * (0.95 + k * 0.35), 0, Math.PI * 2); ctx.stroke();
        }
      } else if (ev.kind === 'blackout') {
        const r = (ev.r || 420) * (0.15 + p * 0.85);
        ctx.strokeStyle = '#38bdf8';
        ctx.globalAlpha = (1 - p) * 0.85;
        ctx.lineWidth = 5 * (1 - p) + 1.5;
        ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
      } else if (ev.kind === 'coolant_vent') {
        const r = 24 + p * 54;
        ctx.strokeStyle = '#bae6fd';
        ctx.globalAlpha = (1 - p) * 0.75;
        ctx.lineWidth = 5 * (1 - p) + 1;
        ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
      } else if (ev.kind === 'paint_det' || ev.kind === 'part_break') {
        const r = 18 + p * 56;
        ctx.strokeStyle = ev.kind === 'paint_det' ? '#f43f5e' : '#facc15';
        ctx.globalAlpha = (1 - p) * 0.9;
        ctx.lineWidth = 4 * (1 - p) + 1;
        ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
      } else if (ev.kind === 'siege_toggle' || ev.kind === 'alpha_strike') {
        const r = 20 + p * 44;
        ctx.strokeStyle = '#fb923c';
        ctx.globalAlpha = (1 - p) * 0.8;
        ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    }
  }

  // ===== CACHED PRE-BAKED ADDITIVE LIGHTING (ZERO per-frame createRadialGradient!) =====
  _drawAdditiveLighting(ctx, sim, ox, oy, W, H) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // 1. Dynamic Vehicle Headlights (blitted from cached cone sprite)
    const hl = this.lights.headlight;
    for (const p of sim.players) {
      if (!p.alive) continue;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.aimAngle);
      ctx.drawImage(hl.canvas, -hl.ox, -hl.oy);
      ctx.restore();
    }

    // 2. Sweeping Tactical Searchlight Cones (blitted from cached cone sprites)
    for (const sl of sim.searchlights) {
      if (sl.y < oy - 500 || sl.y > oy + H + 500) continue;
      if (sl.disabledTimer > 0) {
        // Sparking disabled searchlight during M3 transformer blackout
        if (Math.sin(sim.time * 28 + sl.x) > 0.6) {
          this._blitGlow(ctx, this.lights.cyan, sl.x, sl.y, 16, 0.5);
        }
        continue;
      }
      const ang = sl.baseAngle + Math.sin(sim.time * sl.speed + sl.x) * sl.sweepRange;
      const cone = this._pickSearchCone(sl.color);
      const scale = (sl.len || 360) / cone.len;
      ctx.save();
      ctx.translate(sl.x, sl.y);
      ctx.rotate(ang);
      ctx.scale(scale, scale);
      ctx.drawImage(cone.canvas, -cone.ox, -cone.oy);
      ctx.restore();
      this._blitGlow(ctx, this._pickGlow(sl.color), sl.x, sl.y, 14, 0.7);
    }

    // 3. Toned-down Explosion & Muzzle Ground Illumination Flashes (cached glow sprites, alpha <= 0.30)
    for (const fl of sim.flashes) {
      const a = clamp(fl.life / fl.maxLife, 0, 1) * 0.28;
      this._blitGlow(ctx, this._pickGlow(fl.color), fl.x, fl.y, fl.r, a);
    }

    // 4. Railgun & Jagged Arc-Tesla Beams
    for (const bm of sim.beams) {
      ctx.globalAlpha = clamp(bm.life / bm.maxLife, 0, 1);
      ctx.strokeStyle = bm.color;
      ctx.lineWidth = bm.width * 1.4;
      ctx.beginPath();
      ctx.moveTo(bm.x1, bm.y1);
      if (bm.jagged) {
        const segs = 5;
        for (let k = 1; k < segs; k++) {
          const t = k / segs;
          const jx = bm.x1 + (bm.x2 - bm.x1) * t + (Math.random() - 0.5) * 24;
          const jy = bm.y1 + (bm.y2 - bm.y1) * t + (Math.random() - 0.5) * 24;
          ctx.lineTo(jx, jy);
        }
      }
      ctx.lineTo(bm.x2, bm.y2);
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = bm.width * 0.45;
      ctx.stroke();
    }

    // 5. Shockwave & EMP Rings
    for (const rg of sim.rings) {
      ctx.globalAlpha = clamp(rg.life / rg.maxLife, 0, 1);
      ctx.strokeStyle = rg.color;
      ctx.lineWidth = rg.lineW;
      ctx.beginPath(); ctx.arc(rg.x, rg.y, rg.r, 0, Math.PI * 2); ctx.stroke();
    }

    // 6. Glowing Sparks & Embers
    for (const pt of sim.particles) {
      ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1);
      ctx.fillStyle = pt.color;
      ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2); ctx.fill();
    }

    ctx.restore();
  }

  // ===== DEDUPLICATED, PLAYER-CLEARING, CLEANLY STACKED POPUPS =====
  _drawPopups(ctx, sim, focus) {
    if (!sim.popups || !sim.popups.length) return;
    const merged = [];
    for (const pp of sim.popups) {
      let dup = null;
      for (const m of merged) {
        if (m.text === pp.text && Math.hypot(m.x - pp.x, m.y - pp.y) < 180) {
          dup = m; break;
        }
      }
      if (dup) {
        dup.count++;
        if (pp.life > dup.life) { dup.life = pp.life; dup.maxLife = pp.maxLife; }
      } else {
        merged.push({ text: pp.text, x: pp.x, y: pp.y, life: pp.life, maxLife: pp.maxLife, color: pp.color, scale: pp.scale || 1, count: 1 });
      }
    }

    // Nudge popups away from the local player so they never obscure the vehicle, and enforce 24px vertical spacing
    const placed = [];
    ctx.textAlign = 'center';
    for (const m of merged) {
      let px = m.x, py = m.y;
      if (focus && Math.hypot(px - focus.x, py - focus.y) < 52) {
        py = focus.y - 54;
      }
      for (const pl of placed) {
        if (Math.abs(px - pl.x) < 120 && Math.abs(py - pl.y) < 24) {
          py = pl.y - 24;
        }
      }
      placed.push({ x: px, y: py });

      ctx.save();
      ctx.globalAlpha = clamp(m.life / m.maxLife, 0, 1);
      const sz = Math.round(15 * m.scale);
      ctx.font = '900 ' + sz + 'px system-ui, sans-serif';
      const label = m.count > 1 ? (m.text + ' ×' + m.count) : m.text;
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = '#05080d';
      ctx.strokeText(label, px, py);
      ctx.fillStyle = m.color;
      ctx.fillText(label, px, py);
      ctx.restore();
    }
  }

  _drawObjectiveArrows(ctx, sim, ox, oy, W, H, focusSlot = 0) {
    const targets = sim.getObjectiveTargets().slice();
    const allyMarkers = [];
    for (const pl of sim.players) {
      if (!pl.alive || pl.slot === focusSlot) continue;
      if (pl.x < ox || pl.x > ox + W || pl.y < oy || pl.y > oy + H) {
        const m = { x: pl.x, y: pl.y, label: pl.name || ('P' + (pl.slot + 1)), color: pl.color || PLAYER_COLORS[pl.slot % 4], isAlly: true, slot: pl.slot };
        allyMarkers.push(m);
        targets.push(m);
      }
    }
    this.lastAllyMarkers = allyMarkers;
    if (!targets.length) return;
    const cx = this.viewW * 0.5, cy = this.viewH * 0.5, pad = 46;
    const off = targets.filter(t => t.x < ox || t.x > ox + W || t.y < oy || t.y > oy + H).slice(0, 5);
    for (const t of off) {
      const ang = Math.atan2(t.y - (oy + cy), t.x - (ox + cx));
      const rx = cx - pad, ry = cy - pad;
      const cos = Math.cos(ang), sin = Math.sin(ang);
      const k = Math.min(Math.abs(rx / (cos || 0.0001)), Math.abs(ry / (sin || 0.0001)));
      const ax = cx + cos * k, ay = cy + sin * k;
      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(ang);
      ctx.fillStyle = t.color; ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(16, 0); ctx.lineTo(-10, -11); ctx.lineTo(-5, 0); ctx.lineTo(-10, 11); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.restore();
    }
  }

  _drawHpBar(ctx, cx, y, w, ratio, color, segmented = false) {
    const r = clamp(ratio, 0, 1);
    const h = segmented ? 8 : 5;
    ctx.fillStyle = 'rgba(5, 8, 13, 0.90)';
    ctx.fillRect(cx - w * 0.5 - 1, y - 1, w + 2, h + 2);
    ctx.fillStyle = color;
    ctx.fillRect(cx - w * 0.5, y, w * r, h);
    if (segmented) {
      ctx.fillStyle = 'rgba(5, 8, 13, 0.65)';
      for (let k = 1; k < 10; k++) {
        ctx.fillRect(cx - w * 0.5 + (w * k) / 10, y, 1.5, h);
      }
      // Phase ticks at 33% and 66%
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(cx - w * 0.5 + w * 0.33, y - 1, 2, h + 2);
      ctx.fillRect(cx - w * 0.5 + w * 0.66, y - 1, 2, h + 2);
    }
  }

  _drawMinimap(sim, focusSlot) {
    const ctx = this.mmCtx;
    const W = this.mmCanvas.width, H = this.mmCanvas.height;
    const sx = W / WORLD_W, sy = H / WORLD_H;

    ctx.fillStyle = '#090d14';
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = '#26303d';
    for (const r of sim.roads) ctx.fillRect(r.x * sx, r.y * sy, r.w * sx, r.h * sy);

    ctx.fillStyle = '#0c4a6e';
    for (const w of sim.waterZones) ctx.fillRect(w.x * sx, w.y * sy, w.w * sx, Math.max(2, w.h * sy));

    for (const s of sim.structures) {
      if (s.destroyed || s.kind === 'crushable') continue;
      if (s.tag) ctx.fillStyle = '#facc15';
      else if (s.kind === 'drive_through') ctx.fillStyle = '#38bdf8';
      else if (s.kind === 'explosive') ctx.fillStyle = '#ef4444';
      else if (s.sub === 'transformer') ctx.fillStyle = '#38bdf8';
      else ctx.fillStyle = '#64748b';
      ctx.fillRect(s.x * sx, s.y * sy, Math.max(2, s.w * sx), Math.max(2, s.h * sy));
    }

    for (const p of sim.pads) {
      ctx.fillStyle = p.isExtract ? (sim.extractActive ? '#4ade80' : '#64748b') : '#22c55e';
      ctx.beginPath(); ctx.arc(p.x * sx, p.y * sy, p.isExtract ? 4 : 3, 0, Math.PI * 2); ctx.fill();
    }

    for (const e of sim.enemies) {
      ctx.fillStyle = e.isBoss ? '#f43f5e' : (e.type === 'convoy' ? '#facc15' : '#ef4444');
      ctx.beginPath(); ctx.arc(e.x * sx, e.y * sy, e.isBoss ? 5 : 2.2, 0, Math.PI * 2); ctx.fill();
    }

    for (const p of sim.players) {
      if (!p.alive) continue;
      ctx.fillStyle = PLAYER_COLORS[p.slot] || p.color;
      ctx.beginPath(); ctx.arc(p.x * sx, p.y * sy, p.slot === focusSlot ? 4.5 : 3.5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
    }
  }
}
