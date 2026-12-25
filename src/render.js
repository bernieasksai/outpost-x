'use strict';

// =============================================================================
// Outpost X v0.4.0 — Hi-Bit Pixel-Art World Renderer (src/render.js)
// Renders the entire battlefield into a crisp 2x world pixel buffer using
// pre-baked indexed-palette PixelAtlas sprites & 32-angle strips
// (imageSmoothingEnabled = false), while keeping HUD, popups & tactical markers
// razor-sharp at native DPR.
// =============================================================================

class OutpostRenderer {
  constructor(canvas, minimapCanvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.mmCanvas = minimapCanvas;
    this.mmCtx = minimapCanvas ? minimapCanvas.getContext('2d') : null;

    // 2D H+V Camera state (preserved for tests/verify.js invariants)
    this.camX = WORLD_W * 0.5;
    this.camY = WORLD_H - 450;
    this.camFocusX = this.camX;
    this.camLeadX = 0;
    this._camInitMissionKey = '';
    this.lastAllyMarkers = [];
    this.lastBossMarkers = [];

    this.viewW = 1280;
    this.viewH = 800;
    this.dpr = 1;
    this.camZoom = 1;

    // Crisp 2x world pixel buffer (1 pixel-art texel = 2x2 CSS world units)
    this.pixelScale = 2;
    this.worldBuf = document.createElement('canvas');
    this.worldBuf.width = 640;
    this.worldBuf.height = 400;
    this.worldCtx = this.worldBuf.getContext('2d');
    this.worldCtx.imageSmoothingEnabled = false;

    // Pre-baked PixelAtlas (indexed-palette sprites, 32-angle strips, tilesets)
    this.atlas = new PixelAtlas(this.worldCtx);
    this.bakeMs = this.atlas.bakeMs;
    this.patterns = this.atlas.patterns;

    // Cached additive light sprites & vignette (zero per-frame gradient allocs!)
    this.lights = {};
    this.vignetteCache = null;
    this.vignetteKey = '';
    this._buildLightSprites();

    // Persistent half-res sliding-window scar chunks (512x512 world @ 0.5x = 256x256 px)
    this.scarChunkSize = 512;
    this.scarScale = 0.5;
    this.scarChunks = new Map();
    this.scarMaxChunks = 20;
    this._scarVisibleKeys = new Set();
    this._scarMissionKey = '';
    this._lastTick = -1;

    // Transient one-shot VFX from sim.drainFxEvents()
    this._fxList = [];
    // Deferred crisp native-DPR HUD overlays (unit HP bars, boss vent badges)
    this._hudBars = [];

    this._pAnim = new Map();
    this.missionBakeMs = 0;
    this._v05HudState = {};
    this._lastSim = null;
    this._bindV05HudButtons();
  }

  _bindV05HudButtons() {
    if (typeof document === 'undefined') return;
    const fireToggle = () => {
      try {
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', bubbles: true }));
      } catch (_) {}
    };
    const btn1 = document.getElementById('tankLoadoutBtn');
    const btn2 = document.getElementById('tankLoadoutChip');
    if (btn1) btn1.addEventListener('click', (e) => { e.stopPropagation(); fireToggle(); });
    if (btn2) btn2.addEventListener('click', (e) => { e.stopPropagation(); fireToggle(); });

    const setSpecific = (targetId) => {
      const sim = this._lastSim;
      if (!sim) { fireToggle(); return; }
      const fs = this._focusSlot || 0;
      const p = sim.players && (sim.players.find(pl => pl.slot === fs) || sim.players[fs] || sim.players[0]);
      if (!p || p.vehicle !== 'tank') return;
      const cur = p.tankLoadout || 'tank_mortar';
      if (cur !== targetId) fireToggle();
    };
    const pm = document.getElementById('pauseLoadoutMortar');
    const pa = document.getElementById('pauseLoadoutAa');
    if (pm) pm.addEventListener('click', (e) => { e.stopPropagation(); setSpecific('tank_mortar'); });
    if (pa) pa.addEventListener('click', (e) => { e.stopPropagation(); setSpecific('tank_aa'); });
  }

  // ===== PRE-BAKED LIGHT SPRITES (ZERO per-frame createRadialGradient) =====
  _makeGlowSprite(size, innerRgba, midRgba, outerRgba) {
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const g = c.getContext('2d');
    const h = size * 0.5;
    const gr = g.createRadialGradient(h, h, 0, h, h, h);
    gr.addColorStop(0, innerRgba);
    gr.addColorStop(0.45, midRgba);
    gr.addColorStop(1, outerRgba);
    g.fillStyle = gr;
    g.fillRect(0, 0, size, size);
    return c;
  }

  _makeConeSprite(len, halfAngle, innerRgba, midRgba, outerRgba) {
    const h = Math.ceil(len * Math.sin(halfAngle) * 2) + 8;
    const c = document.createElement('canvas');
    c.width = len + 4; c.height = h;
    const g = c.getContext('2d');
    const cy = h * 0.5;
    const gr = g.createLinearGradient(0, cy, len, cy);
    gr.addColorStop(0, innerRgba);
    gr.addColorStop(0.55, midRgba);
    gr.addColorStop(1, outerRgba);
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(0, cy);
    g.lineTo(len, cy - Math.sin(halfAngle) * len);
    g.lineTo(len, cy + Math.sin(halfAngle) * len);
    g.closePath();
    g.fill();
    return c;
  }

  _buildLightSprites() {
    this.lights.warm   = this._makeGlowSprite(64, 'rgba(255,244,196,0.9)', 'rgba(251,146,60,0.42)', 'rgba(251,146,60,0)');
    this.lights.orange = this._makeGlowSprite(64, 'rgba(254,240,138,0.9)', 'rgba(249,115,22,0.45)', 'rgba(249,115,22,0)');
    this.lights.cyan   = this._makeGlowSprite(64, 'rgba(224,242,254,0.85)', 'rgba(56,189,248,0.38)', 'rgba(56,189,248,0)');
    this.lights.green  = this._makeGlowSprite(64, 'rgba(220,252,231,0.85)', 'rgba(74,222,128,0.36)', 'rgba(74,222,128,0)');
    this.lights.red    = this._makeGlowSprite(64, 'rgba(255,228,230,0.88)', 'rgba(244,63,94,0.45)', 'rgba(244,63,94,0)');
    this.lights.violet = this._makeGlowSprite(64, 'rgba(243,232,255,0.85)', 'rgba(167,139,250,0.40)', 'rgba(167,139,250,0)');
    this.lights.gold   = this._makeGlowSprite(64, 'rgba(254,249,195,0.9)', 'rgba(250,204,21,0.42)', 'rgba(250,204,21,0)');
    this.lights.coneWhite = this._makeConeSprite(340, 0.24, 'rgba(248,250,252,0.26)', 'rgba(226,232,240,0.12)', 'rgba(226,232,240,0)');
    this.lights.coneAlert = this._makeConeSprite(340, 0.24, 'rgba(244,63,94,0.36)', 'rgba(244,63,94,0.16)', 'rgba(244,63,94,0)');
  }

  _pickGlow(color) {
    if (!color) return this.lights.warm;
    const c = color.toLowerCase();
    if (c.includes('38bd') || c.includes('0ea5') || c.includes('67e8') || c.includes('06b6')) return this.lights.cyan;
    if (c.includes('4ade') || c.includes('22c5') || c.includes('34d3')) return this.lights.green;
    if (c.includes('f43f') || c.includes('ef44') || c.includes('dc26') || c.includes('e11d') || c.includes('ff3b')) return this.lights.red;
    if (c.includes('a78b') || c.includes('c084') || c.includes('e879') || c.includes('f472')) return this.lights.violet;
    if (c.includes('facc') || c.includes('fbbf') || c.includes('fde0')) return this.lights.gold;
    return this.lights.orange;
  }

  _blitGlow(ctx, sprite, x, y, r, alpha = 1) {
    if (!sprite || r <= 1 || alpha <= 0.01) return;
    ctx.globalAlpha = alpha;
    ctx.drawImage(sprite, Math.round(x - r), Math.round(y - r), Math.round(r * 2), Math.round(r * 2));
  }

  _getVignette(W, H, strength) {
    const key = W + 'x' + H + ':' + strength.toFixed(2);
    if (this.vignetteCache && this.vignetteKey === key) return this.vignetteCache;
    const c = document.createElement('canvas');
    c.width = Math.max(1, W);
    c.height = Math.max(1, H);
    const g = c.getContext('2d');
    const rad = Math.max(W, H) * 0.72;
    const gr = g.createRadialGradient(W * 0.5, H * 0.5, rad * 0.38, W * 0.5, H * 0.5, rad);
    gr.addColorStop(0, 'rgba(0,0,0,0)');
    gr.addColorStop(1, 'rgba(3, 6, 12, ' + (strength + 0.14).toFixed(2) + ')');
    g.fillStyle = gr;
    g.fillRect(0, 0, W, H);
    this.vignetteCache = c;
    this.vignetteKey = key;
    return c;
  }

  resize(w, h) {
    const maxDpr = (w <= 960 || h <= 500) ? 1.5 : 2;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    this.dpr = dpr;
    this.viewW = w;
    this.viewH = h;
    this.canvas.width = Math.max(1, Math.floor(w * dpr));
    this.canvas.height = Math.max(1, Math.floor(h * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.imageSmoothingEnabled = false;

    // Crisp 2x pixel world buffer (1.5x on short phone landscape so boss zoom stays sharp)
    this.pixelScale = h < 460 ? 1.5 : 2;
    this.worldBuf.width = Math.max(1, Math.ceil(w / this.pixelScale));
    this.worldBuf.height = Math.max(1, Math.ceil(h / this.pixelScale));
    this.worldCtx.imageSmoothingEnabled = false;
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

  worldToScreen(wx, wy) {
    const z = this.camZoom || 1;
    const effW = this.viewW / z;
    const effH = this.viewH / z;
    return {
      x: (wx - (this.camX - effW * 0.5)) * z,
      y: (wy - (this.camY - effH * 0.5)) * z,
    };
  }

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

  _visibleRect(sel) {
    if (typeof document === 'undefined') return null;
    const el = document.querySelector(sel);
    if (!el) return null;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return null;
    const layer = el.closest('#touchLayer');
    if (layer && !layer.classList.contains('active')) return null;
    const rc = el.getBoundingClientRect();
    return rc.width > 0 && rc.height > 0 ? rc : null;
  }

  _placeSouthMarker(ax, halfW, halfH, isTouch, sim, focusSlot) {
    const H = this.viewH, W = this.viewW;
    let x = ax;
    let y = H - 36;
    const overlapsX = (rc, xx) => rc && (xx + halfW + 4 > rc.left) && (xx - halfW - 4 < rc.right);
    const controls = [];
    if (!isTouch) {
      const hb = this._visibleRect('.hud-bottom');
      if (hb && hb.top > H * 0.5) y = Math.min(y, hb.top - halfH - 6);
    } else {
      for (const s of ['#moveStick', '#aimStick', '#tSwapBtn', '#tBoostBtn', '#tSpecialBtn']) {
        const rc = this._visibleRect(s);
        if (rc && rc.top > H * 0.35) controls.push(rc);
      }
    }
    // Focus player screen box (marker must never cover the player's own vehicle)
    let pb = null;
    const fp = sim && sim.players ? (sim.players.find(pl => pl.slot === focusSlot) || sim.players[0]) : null;
    if (fp) {
      const ps = this.worldToScreen(fp.x, fp.y);
      const pr = 34 * (this.camZoom || 1) + 6;
      pb = { left: ps.x - pr, right: ps.x + pr, top: ps.y - pr, bottom: ps.y + pr };
    }
    const hitsControl = (xx, yy) => controls.some(rc => overlapsX(rc, xx) && (yy + halfH + 2 > rc.top) && (yy - halfH - 2 < rc.bottom));
    const hitsPlayer = (xx, yy) => pb && overlapsX(pb, xx) && (yy + halfH + 2 > pb.top) && (yy - halfH - 2 < pb.bottom);
    const fits = (xx, yy) => xx - halfW >= 4 && xx + halfW <= W - 4 && yy + halfH <= H - 2 && !hitsControl(xx, yy) && !hitsPlayer(xx, yy);
    if (fits(x, y)) return { x, y };
    // 1) Prefer dropping lower toward the bottom edge (below the player) in the same column
    for (let yy = y + 6; yy + halfH <= H - 2; yy += 6) if (fits(x, yy)) return { x, y: yy };
    if (fits(x, H - 2 - halfH)) return { x, y: H - 2 - halfH };
    // 2) Slide horizontally along the bottom strip into open space beside the player / controls
    const yLow = Math.max(y, H - 2 - halfH);
    for (let d = 12; d <= W * 0.5; d += 12) {
      for (const xx of [x - d, x + d]) {
        if (fits(xx, y)) return { x: xx, y };
        if (fits(xx, yLow)) return { x: xx, y: yLow };
      }
    }
    // 3) Portrait: the gap between the sticks is too narrow for the marker, and the player sits low.
    //    Park the marker just above a side stick, slid to that side, clear of the player and buttons.
    const sideYs = [];
    for (const rc of controls) sideYs.push(rc.top - halfH - 6);
    sideYs.sort((a, b) => b - a);
    for (const yy of sideYs) {
      if (yy < H * 0.45) continue;
      for (let d = 0; d <= W * 0.5; d += 8) {
        for (const xx of [x - d, x + d]) {
          if (fits(xx, yy)) return { x: xx, y: yy };
        }
      }
    }
    // 4) Lift above the overlapped control(s) if that clears the player
    let top = H;
    for (const rc of controls) if (overlapsX(rc, x)) top = Math.min(top, rc.top);
    const yUp = top - halfH - 6;
    if (yUp < y && !hitsPlayer(x, yUp)) return { x, y: yUp };
    return { x, y };
  }

  _isPhoneViewport(W, H) {
    return H <= 500 || (W <= 480 && H > 500);
  }

  // World-px distance from boss center to the top of its drawn sprite (+ floating HP bar allowance)
  _bossTopExtentWorld(boss) {
    if (!this._bossTopCache) this._bossTopCache = {};
    const key = boss.type || 'boss';
    if (this._bossTopCache[key] != null) return this._bossTopCache[key];
    const k = { boss_harbor: 'bossHarborPhases', boss_goliath: 'bossGoliathPhases', boss_dreadnought: 'bossDreadnoughtPhases' }[key];
    const spr = k && this.atlas.sprites[k] ? this.atlas.sprites[k][0] : null;
    let top = (boss.radius || 60) + 10;
    if (spr) {
      top = spr.height; // drawn at 2x, upright: half drawn height = spr.height world px
      if (key === 'boss_harbor') top += 6; // rotor discs
    }
    this._bossTopCache[key] = top;
    return top;
  }

  _bottomControlsTop(H) {
    // Highest top edge of bottom touch controls / desktop ability pills
    let top = H;
    if (typeof document === 'undefined') return top;
    for (const sel of ['#moveStick', '#aimStick', '#tBoostBtn', '#tSpecialBtn', '#tSwapBtn', '.hud-bottom']) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const par = el.closest('#touchLayer');
      if (par && !par.classList.contains('active')) continue;
      const rc = el.getBoundingClientRect();
      if (rc.height > 0 && rc.top > H * 0.45) top = Math.min(top, rc.top);
    }
    return top;
  }

  // Returns extra world-px to add to gy (positive = camera further north = player lower on screen)
  _phoneBossAnchorShift(boss, focus, W, H, z, gy) {
    const hudB = this._topHudSafeBottom();
    const zz = Math.max(0.3, z);
    const defaultPy = (focus.y - gy) * zz + H * 0.5;
    const bossTopWorld = this._bossTopExtentWorld(boss) + 16 / zz; // + floating HP bar
    const sep = 420;
    const needPy = hudB + 16 + (sep + bossTopWorld) * zz;
    const portrait = W <= 480 && H > 500;
    const controlsTop = this._bottomControlsTop(H);
    const playerHalf = 30 * zz;
    // Landscape: sticks/buttons sit at the sides/right, so allow the player into the lower band
    // but keep the sprite above the very bottom edge. Portrait: stay above the stick tops.
    // Bottom touch controls sit at the sides (landscape) or leave the center column open between
    // the sticks (portrait), so the centered player may sit low; keep its sprite above the bottom edge.
    const touch = typeof document !== 'undefined' && document.body && document.body.classList.contains('is-touch');
    // Desktop ability pills sit in the bottom center, so keep the player above them.
    // Touch sticks/buttons sit at the sides (or leave the portrait center gap open).
    const maxPy = touch ? (H - playerHalf - 12) : (controlsTop - playerHalf - 10);
    const wantPy = Math.min(Math.max(defaultPy, needPy), Math.max(defaultPy, maxPy));
    if (wantPy <= defaultPy + 0.5) return 0;
    return (wantPy - defaultPy) / zz;
  }

  _shortBossFrame(boss, focus, H, z) {
    const topPx = Math.max(this._topHudSafeBottom(), H * 0.25) + 12;
    const botPx = H - this._bossBottomSafePx(H);
    const bossR = (boss.radius || 55) + 16;
    const focusR = 32;
    const availPx = Math.max(60, botPx - topPx);
    const worldSpan = Math.max(120, Math.abs(focus.y - boss.y) + bossR + focusR);
    const fitZoom = clamp(availPx / worldSpan, 0.30, z);
    const effZ = Math.min(z, fitZoom);
    const minTop = boss.y - bossR - topPx / effZ;
    const maxTop = focus.y + focusR - botPx / effZ;
    const top = Math.min(minTop, maxTop);
    return { ty: top + (H / effZ) * 0.5, zoom: fitZoom };
  }

  _bossBottomSafePx(H) {
    const touchActive = typeof document !== 'undefined' && !!document.querySelector('#touchLayer.active');
    return touchActive ? Math.min(82, H * 0.20) : 24;
  }

  // World-space extents of the drawn boss sprite (final bosses are baked facing +X and drawn
  // rotated +90deg at 2x, so the sprite's local X axis becomes screen Y). Cached per boss type.
  _bossSpriteExtents(boss) {
    if (!this._bossExtentCache) this._bossExtentCache = {};
    const key = boss.type || 'boss';
    if (this._bossExtentCache[key]) return this._bossExtentCache[key];
    const sprKey = { boss_harbor: 'bossHarbor', boss_goliath: 'bossGoliath', boss_dreadnought: 'bossDreadnought' }[key];
    const spr = sprKey && this.atlas && this.atlas.sprites ? this.atlas.sprites[sprKey] : null;
    const r = boss.radius || 55;
    let ext = { top: r + 16, bottom: r + 16, halfW: r + 16 };
    if (spr) {
      try {
        const c = document.createElement('canvas');
        c.width = spr.width; c.height = spr.height;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(spr, 0, 0);
        const d = g.getImageData(0, 0, spr.width, spr.height).data;
        let minx = spr.width, miny = spr.height, maxx = -1, maxy = -1;
        for (let y = 0; y < spr.height; y++) {
          for (let x = 0; x < spr.width; x++) {
            if (d[(y * spr.width + x) * 4 + 3] > 24) {
              if (x < minx) minx = x; if (x > maxx) maxx = x;
              if (y < miny) miny = y; if (y > maxy) maxy = y;
            }
          }
        }
        if (maxx >= 0) {
          // local (lx, ly) in [-w..w] x [-h..h]; rotated +90deg -> (-ly, lx)
          const lx0 = 2 * minx - spr.width, lx1 = 2 * (maxx + 1) - spr.width;
          const ly0 = 2 * miny - spr.height, ly1 = 2 * (maxy + 1) - spr.height;
          ext = {
            top: Math.max(0, -lx0) + 14,      // + room for the floating boss HP bar
            bottom: Math.max(0, lx1),
            halfW: Math.max(Math.abs(-ly1), Math.abs(-ly0)),
          };
          if (key === 'boss_harbor') ext.top = Math.max(ext.top, 40 + 14); // rotor discs
        }
      } catch (err) { /* fall back to radius-based extents */ }
    }
    this._bossExtentCache[key] = ext;
    return ext;
  }

  // HUD-aware boss framing for EVERY viewport height: keep the boss sprite top below the live
  // rendered top-HUD bottom (+ padding) while keeping the focus player above the bottom safe band.
  _bossHudFrame(boss, focus, H, z) {
    const ext = this._bossSpriteExtents(boss);
    const hudB = this._topHudSafeBottom();
    const topPx = Math.max(hudB > 0 ? hudB : H * 0.25, H * 0.12) + 14;
    const botPx = H - this._bossBottomSafePx(H);
    const focusR = 34;
    const availPx = Math.max(60, botPx - topPx);
    const worldSpan = Math.max(120, Math.abs(focus.y - boss.y) + ext.top + ext.bottom + focusR);
    const fitZoom = clamp(availPx / worldSpan, 0.30, z);
    const effZ = Math.min(z, fitZoom);
    const minTop = boss.y - ext.top - topPx / effZ;          // view top that puts boss top at topPx
    const maxTop = focus.y + focusR - botPx / effZ;          // view top that keeps player above botPx
    const top = Math.min(minTop, maxTop);
    return { ty: top + (H / effZ) * 0.5, zoom: fitZoom };
  }

  // ===== HALF-RES SLIDING-WINDOW PIXEL SCAR CHUNKS (0.5x = 256x256, cap 20) =====
  _resetScars(key) {
    this.scarChunks.clear();
    this._scarMissionKey = key;
  }

  _scarBounds(ev) {
    const r = (ev.r || Math.max(ev.w || 32, ev.h || 32)) + 28;
    const cx = ev.x != null ? ev.x : ((ev.x0 || 0) + (ev.w || 0) * 0.5);
    const cy = ev.y != null ? ev.y : ((ev.y0 || 0) + (ev.h || 0) * 0.5);
    return { x1: cx - r, y1: cy - r, x2: cx + r, y2: cy + r };
  }

  _getOrCreateScarChunk(cx, cy, sim) {
    const key = cx + ',' + cy;
    let entry = this.scarChunks.get(key);
    if (entry) {
      entry.used = sim.tick;
      return entry;
    }
    const sz = this.scarChunkSize;
    const sc = this.scarScale;
    const c = document.createElement('canvas');
    c.width = Math.round(sz * sc);
    c.height = Math.round(sz * sc);
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.setTransform(sc, 0, 0, sc, 0, 0);
    entry = { canvas: c, ctx: g, used: sim.tick, lastSeq: 0, cx, cy };
    this.scarChunks.set(key, entry);

    const wx0 = cx * sz, wy0 = cy * sz;
    const wx1 = wx0 + sz, wy1 = wy0 + sz;
    const logs = [sim.scarLog, sim.treadLog];
    for (const log of logs) {
      if (!log || !log.length) continue;
      for (const ev of log) {
        const b = this._scarBounds(ev);
        if (b.x2 < wx0 || b.x1 > wx1 || b.y2 < wy0 || b.y1 > wy1) continue;
        this._stampScarToChunk(g, ev, wx0, wy0);
        if (ev.seq && ev.seq > entry.lastSeq) entry.lastSeq = ev.seq;
      }
    }

    const cap = Math.min(24, Math.max(this.scarMaxChunks, this._scarVisibleKeys.size + 4));
    while (this.scarChunks.size > cap) {
      let oldestKey = null, oldestTick = Infinity;
      for (const [k, v] of this.scarChunks) {
        if (this._scarVisibleKeys.has(k)) continue;
        if (v.used < oldestTick) { oldestTick = v.used; oldestKey = k; }
      }
      if (!oldestKey) break;
      this.scarChunks.delete(oldestKey);
    }
    return entry;
  }

  _stampScarToChunk(g, ev, wx0, wy0) {
    g.save();
    g.imageSmoothingEnabled = false;
    if (ev.kind === 'debris') {
      const lx = Math.round(ev.x - wx0), ly = Math.round(ev.y - wy0);
      const props = this.atlas.sprites.debrisProps;
      const vIdx = Math.abs(Math.round((ev.x || 0) * 3 + (ev.y || 0) * 7)) & 3;
      const spr = props && props[vIdx];
      g.translate(lx, ly);
      g.rotate(ev.angle || 0);
      if (spr) {
        const sz = Math.max(10, Math.round((ev.r || 7) * 2.4));
        g.drawImage(spr, -(sz >> 1), -(sz >> 1), sz, sz);
      } else {
        const r = Math.max(3, Math.round(ev.r || 6));
        g.fillStyle = 'rgba(34, 38, 44, 0.78)';
        g.fillRect(-r, -Math.round(r * 0.6), r * 2, Math.max(3, Math.round(r * 1.2)));
      }
    } else if (ev.kind === 'oil_slick') {
      const lx = Math.round(ev.x - wx0), ly = Math.round(ev.y - wy0);
      const spr = this.atlas.sprites.oilSlick;
      if (spr) {
        const sz = Math.max(24, Math.round((ev.r || 28) * 1.6));
        g.drawImage(spr, lx - (sz >> 1), ly - Math.round(sz * 0.38), sz, Math.round(sz * 0.75));
      }
    } else if (ev.kind === 'tread') {
      const lx = Math.round(ev.x - wx0), ly = Math.round(ev.y - wy0);
      g.translate(lx, ly);
      g.rotate(ev.angle || 0);
      const off = ev.offset || 13;
      g.fillStyle = 'rgba(8, 10, 14, 0.36)';
      g.fillRect(-6, -off - 2, 12, 4);
      g.fillRect(-6, off - 2, 12, 4);
      g.fillStyle = 'rgba(42, 48, 58, 0.30)';
      g.fillRect(-4, -off - 1, 2, 2);
      g.fillRect(2, -off - 1, 2, 2);
      g.fillRect(-4, off - 1, 2, 2);
      g.fillRect(2, off - 1, 2, 2);
    } else if (ev.kind === 'scorch' || ev.kind === 'crater') {
      const lx = Math.round(ev.x - wx0), ly = Math.round(ev.y - wy0);
      const r = Math.max(12, ev.r || 24);
      const stamp = this.atlas.craters[(ev.seq || 0) & 1];
      if (stamp) {
        g.drawImage(stamp, Math.round(lx - r), Math.round(ly - r), Math.round(r * 2), Math.round(r * 2));
      } else {
        g.fillStyle = 'rgba(8, 10, 14, 0.65)';
        g.fillRect(lx - r * 0.6, ly - r * 0.6, r * 1.2, r * 1.2);
      }
    } else if (ev.kind === 'rubble') {
      const lx = Math.round(ev.x - wx0), ly = Math.round(ev.y - wy0);
      const w = ev.w || 64, h = ev.h || 64;
      g.fillStyle = 'rgba(10, 12, 16, 0.55)';
      g.fillRect(lx - 4, ly - 4, w + 8, h + 8);
      if (this.atlas.tiles.rubble) {
        g.drawImage(this.atlas.tiles.rubble, lx, ly, w, h);
      }
    } else if (ev.kind === 'topple') {
      const lx = Math.round(ev.x - wx0), ly = Math.round(ev.y - wy0);
      const w = ev.w || 56, h = ev.h || 84;
      g.fillStyle = 'rgba(8, 10, 14, 0.62)';
      g.fillRect(lx - 4, ly - 4, w + 8, h + 8);
      if (this.atlas.tiles.rubble) {
        g.drawImage(this.atlas.tiles.rubble, lx, ly, w, h);
      }
      g.fillStyle = '#475569';
      for (let i = 0; i < 6; i++) {
        g.fillRect(lx + 4 + ((i * 11) % Math.max(8, w - 12)), ly + 4 + ((i * 17) % Math.max(8, h - 12)), 8, 6);
      }
    } else if (ev.kind === 'breach') {
      const lx = Math.round(ev.x - wx0), ly = Math.round(ev.y - wy0);
      const w = ev.w || 36, h = ev.h || 20;
      g.fillStyle = 'rgba(12, 16, 22, 0.72)';
      g.fillRect(lx - w * 0.5, ly - h * 0.5, w, h);
      g.fillStyle = '#64748b';
      g.fillRect(lx - w * 0.4, ly - 3, 6, 4);
      g.fillRect(lx + w * 0.15, ly + 2, 8, 4);
    } else if (ev.kind === 'tree') {
      const lx = Math.round(ev.x - wx0), ly = Math.round(ev.y - wy0);
      if (this.atlas.sprites.treeCrushed) {
        g.drawImage(this.atlas.sprites.treeCrushed, lx - 16, ly - 16, 32, 32);
      }
    } else if (ev.kind === 'bridge_ford') {
      const lx = Math.round(ev.x - wx0), ly = Math.round(ev.y - wy0);
      g.fillStyle = 'rgba(30, 41, 59, 0.55)';
      g.fillRect(lx, ly, ev.w || 80, ev.h || 90);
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

    if (typeof sim.drainFxEvents === 'function') {
      const fxEvs = sim.drainFxEvents();
      for (const ev of fxEvs) {
        let dur = 0.42;
        if (ev.kind === 'muzzle') dur = 0.08;
        else if (ev.kind === 'ricochet') dur = 0.28;
        else if (ev.kind === 'medal_collect') dur = 0.48;
        else if (ev.kind === 'mortar_impact') dur = 0.68;
        else if (ev.kind === 'boom') dur = 0.48;
        else if (ev.kind === 'collapse') dur = 0.65;
        else if (ev.kind === 'blackout') dur = 0.85;
        else if (ev.kind === 'part_break' || ev.kind === 'paint_det') dur = 0.55;
        else if (ev.kind === 'coolant_vent' || ev.kind === 'alpha_strike') dur = 0.50;
        this._fxList.push(Object.assign({ age: 0, dur }, ev));
      }
      if (this._fxList.length > 80) this._fxList.splice(0, this._fxList.length - 80);
    }
  }

  _drawScars(ctx, sim, ox, oy, W, H) {
    const sz = this.scarChunkSize;
    const cx0 = Math.max(0, Math.floor(ox / sz));
    const cx1 = Math.min(Math.floor(WORLD_W / sz), Math.floor((ox + W) / sz));
    const cy0 = Math.max(0, Math.floor(oy / sz));
    const cy1 = Math.min(Math.floor(WORLD_H / sz), Math.floor((oy + H) / sz));
    this._scarVisibleKeys.clear();
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        this._scarVisibleKeys.add(cx + ',' + cy);
      }
    }
    for (const [k, v] of this.scarChunks) {
      if (v.cy < cy0 - 2 || v.cy > cy1 + 2) this.scarChunks.delete(k);
    }
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const entry = this._getOrCreateScarChunk(cx, cy, sim);
        ctx.drawImage(entry.canvas, cx * sz, cy * sz, sz, sz);
      }
    }
  }

  // ===========================================================================
  // MAIN FRAME RENDER (2x Crisp World Pixel Buffer + Native-DPR Tactical HUD)
  // ===========================================================================
  render(sim, focusSlot = 0) {
    this._ingestEvents(sim);
    const dt = sim.paused ? 0 : FIXED_DT;
    for (let i = this._fxList.length - 1; i >= 0; i--) {
      this._fxList[i].age += dt || 0.016;
      if (this._fxList[i].age >= this._fxList[i].dur) this._fxList.splice(i, 1);
    }
    this._hudBars.length = 0;

    const ctx = this.ctx;
    const W = this.viewW, H = this.viewH;
    this._focusSlot = focusSlot;
    const focus = sim.players.find(p => p.slot === focusSlot) || sim.players[0];
    const boss = sim.enemies.find(e => e.isBoss);

    // Snap camera cleanly on mission reset
    this._lastSim = sim;
    const mBake = this.atlas.prepareMission(sim.missionIdx);
    if (mBake > 0) this.missionBakeMs = mBake;
    const camMKey = sim.missionIdx + ':' + (sim.resetId || 0);
    if (camMKey !== this._camInitMissionKey && focus) {
      this._camInitMissionKey = camMKey;
      this.camX = focus.x;
      this.camY = focus.y;
      this.camFocusX = focus.x;
      this.camLeadX = 0;
    }

    const baseZoom = H < 740 ? clamp(H / 780, 0.50, 1.0) : 1.0;
    const bossZoomMult = typeof BOSS_CAM_ZOOM_MULT !== 'undefined' ? BOSS_CAM_ZOOM_MULT : 0.85;
    let targetZoom = (boss && focus) ? Math.max(0.45, baseZoom * bossZoomMult) : baseZoom;
    this.camZoom += (targetZoom - this.camZoom) * 0.15;
    const z = this.camZoom;
    const effW = W / z;
    const effH = H / z;

    if (focus) {
      const halfW = effW * 0.5;
      const halfH = effH * 0.5;
      const deadX = typeof CAM_DEADZONE_X !== 'undefined' ? CAM_DEADZONE_X : 56;
      const dxFocus = focus.x - this.camFocusX;
      if (Math.abs(dxFocus) > deadX) {
        this.camFocusX += dxFocus - Math.sign(dxFocus) * deadX;
      }

      const wantLeadX = clamp((focus.vx || 0) * 0.30, -110, 110);
      this.camLeadX += (wantLeadX - this.camLeadX) * 0.08;
      const velLeadY = clamp(-(focus.vy || 0) * 0.25, -40, 110);

      let gx = this.camFocusX + this.camLeadX;
      let gy = focus.y - Math.min(90, effH * 0.1) + velLeadY * 0.35;
      // v0.5.0 QA P1-1: on phone viewports during boss fights, anchor the player low inside the
      // unobstructed band below the (compacted) live top HUD so bosses up to ~420px north stay
      // visible below the HUD. Zoom is untouched (still baseZoom * BOSS_CAM_ZOOM_MULT).
      if (boss && this._isPhoneViewport(W, H)) {
        gy -= this._phoneBossAnchorShift(boss, focus, W, H, z, gy);
      }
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
      const stepDt = dt || FIXED_DT;
      const ax = 1 - Math.exp(-6 * stepDt);
      const ay = 1 - Math.exp(-9 * stepDt);
      this.camX += (tx - this.camX) * ax;
      this.camY += (ty - this.camY) * ay;
      this.camX = effW >= WORLD_W ? WORLD_W * 0.5 : clamp(this.camX, halfW, WORLD_W - halfW);
      this.camY = clamp(this.camY, halfH, WORLD_H - halfH);
    }

    const shakeX = sim.shake > 0.2 ? (Math.random() - 0.5) * sim.shake * 1.4 : 0;
    const shakeY = sim.shake > 0.2 ? (Math.random() - 0.5) * sim.shake * 1.4 : 0;
    let ox = Math.round(this.camX - effW * 0.5 + shakeX);
    let oy = Math.round(this.camY - effH * 0.5 + shakeY);
    if (effW < WORLD_W) ox = clamp(ox, 0, Math.max(0, Math.round(WORLD_W - effW)));
    oy = clamp(oy, 0, Math.max(0, Math.round(WORLD_H - effH)));

    // --- 1. RENDER WORLD INTO CRISP 2x PIXEL BUFFER ---
    const wCtx = this.worldCtx;
    const ps = this.pixelScale;
    wCtx.save();
    wCtx.imageSmoothingEnabled = false;
    wCtx.setTransform(1, 0, 0, 1, 0, 0);
    wCtx.fillStyle = '#0d1117';
    wCtx.fillRect(0, 0, this.worldBuf.width, this.worldBuf.height);
    wCtx.scale(z / ps, z / ps);
    wCtx.translate(-ox, -oy);

    this._drawTerrain(wCtx, sim, ox, oy, effW, effH, boss);
    this._drawScars(wCtx, sim, ox, oy, effW, effH);
    this._drawRubbleEmbers(wCtx, sim, ox, oy, effW, effH);
    this._drawPads(wCtx, sim);
    this._drawRailBridges(wCtx, sim, ox, oy, effW, effH);
    this._drawTrains(wCtx, sim, ox, oy, effW, effH);
    this._drawClutterCasings(wCtx, sim, ox, oy, effW, effH);
    this._drawMines(wCtx, sim, ox, oy, effW, effH);
    this._drawDriveThroughInteriors(wCtx, sim, ox, oy, effW, effH);
    this._drawStructuresBase(wCtx, sim, ox, oy, effW, effH);
    this._drawTrees(wCtx, sim, ox, oy, effW, effH);
    this._drawPickups(wCtx, sim);

    // Mortar ground reticles & ground shadows (drawn on ground plane below units)
    this._drawMortarGroundLayer(wCtx, sim);

    // Ground entities (Enemy tanks, bunkers, convoys, mini-bosses, bosses, Tank/Mech)
    for (const e of sim.enemies) if (!e.isAir) this._drawEnemy(wCtx, e, sim.time);
    for (const p of sim.players) if (p.alive && !VEHICLES[p.vehicle].isAir && p.jumpZ <= 0.05) this._drawPlayer(wCtx, p, sim);

    // Ground-plane mortar_impact fireballs (strictly beneath air shadows!)
    this._drawFxEvents(wCtx, sim, true);

    // Drive-Thru Hangar roofs (fade cleanly when a player is inside)
    this._drawDriveThroughRoofs(wCtx, sim, ox, oy, effW, effH);

    // Air entities & Jumping Mechs
    for (const e of sim.enemies) if (e.isAir) this._drawEnemy(wCtx, e, sim.time);
    for (const p of sim.players) if (p.alive && (VEHICLES[p.vehicle].isAir || p.jumpZ > 0.05)) this._drawPlayer(wCtx, p, sim);

    // Telegraphs & Lock-On/Paint markers
    this._drawTelegraphs(wCtx, sim, ox, oy, effW, effH);
    this._drawCombatMarkers(wCtx, sim);

    // Lingering pixel smoke
    this._drawSmoke(wCtx, sim, ox, oy, effW, effH);

    // Spiraling crashing planes (air layer)
    this._drawClutterCrashes(wCtx, sim, ox, oy, effW, effH);

    // Projectiles (including airborne mortar shells, cluster bombs, AA missiles), Plasma Beams & main FX events
    this._drawProjectiles(wCtx, sim);
    this._drawActiveBeams(wCtx, sim);
    this._drawFxEvents(wCtx, sim, false);
    this._drawAdditiveLighting(wCtx, sim, ox, oy, effW, effH);

    wCtx.restore();

    // --- 2. CRISP NEAREST-NEIGHBOR BLIT TO MAIN CANVAS ---
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.worldBuf, 0, 0, this.worldBuf.width, this.worldBuf.height, 0, 0, W, H);

    // --- 3. NATIVE-DPR TACTICAL OVERLAYS (HP bars, vent badges, popups, arrows) ---
    ctx.save();
    ctx.scale(z, z);
    ctx.translate(-ox, -oy);
    this._drawDeferredHudBars(ctx);
    this._drawPopups(ctx, sim, focus);
    ctx.restore();

    // M3 Power Transformer Blackout atmospheric overlay
    if (sim.blackoutTimer > 0) {
      const ba = clamp(sim.blackoutTimer / 1.5, 0.25, 1) * 0.26;
      ctx.fillStyle = 'rgba(4, 14, 30, ' + ba.toFixed(2) + ')';
      ctx.fillRect(0, 0, W, H);
    }

    // Cached tactical vignette
    const vig = this._getVignette(W, H, sim.mission.ambientDark || 0.22);
    ctx.drawImage(vig, 0, 0, W, H);

    // Objective & off-screen co-op ally edge arrows
    this._drawObjectiveArrows(ctx, sim, ox, oy, effW, effH, focusSlot);
    ctx.restore();

    if (this.mmCtx) this._drawMinimap(sim, focusSlot);
    this._syncV05Hud(sim, focus);
  }

  // ===========================================================================
  // 1. PIXEL-ART TERRAIN, SECTORS, HIGHWAYS, ANIMATED WATER & BRIDGES
  // ===========================================================================
  _drawTerrain(ctx, sim, ox, oy, W, H, boss) {
    const theme = sim.mission.theme || 'coastal';
    ctx.fillStyle = this.patterns[theme] || this.patterns.coastal;
    // Fill the whole visible view (including any margin past the world edge during boss framing)
    // with the mission ground pattern so no dark void bands show beside/above the battlefield.
    ctx.fillRect(ox - 24, oy - 24, W + 48, H + 48);

    // Subtle per-sector atmospheric ground tint for 6 named sectors
    if (sim.sectors && sim.sectors.length) {
      for (let i = 0; i < sim.sectors.length; i++) {
        const sec = sim.sectors[i];
        if (sec.y1 < oy - 20 || sec.y0 > oy + H + 20) continue;
        if (i & 1) {
          ctx.fillStyle = theme === 'refinery' ? 'rgba(180, 83, 9, 0.05)' : (theme === 'citadel' ? 'rgba(30, 58, 138, 0.06)' : 'rgba(15, 118, 110, 0.05)');
          ctx.fillRect(Math.max(0, ox - 20), Math.max(sec.y0, oy - 20), Math.min(WORLD_W, W + 40), Math.min(sec.y1, oy + H + 20) - Math.max(sec.y0, oy - 20));
        }
        // Sector dividing road-marker stripe
        if (sec.y0 > 200 && sec.y0 < WORLD_H - 200) {
          ctx.fillStyle = 'rgba(255,255,255,0.06)';
          ctx.fillRect(Math.max(0, ox - 10), sec.y0, Math.min(WORLD_W, W + 20), 4);
        }
      }
    }

    // Industrial pixel concrete staging plazas
    ctx.fillStyle = this.patterns.concrete;
    for (const cz of sim.concreteZones) {
      if (cz.y + cz.h < oy - 40 || cz.y > oy + H + 40) continue;
      ctx.fillRect(cz.x, cz.y, cz.w, cz.h);
      // Beveled pixel curb
      ctx.fillStyle = '#8b98a8';
      ctx.fillRect(cz.x, cz.y, cz.w, 4);
      ctx.fillRect(cz.x, cz.y, 4, cz.h);
      ctx.fillStyle = '#141921';
      ctx.fillRect(cz.x, cz.y + cz.h - 4, cz.w, 4);
      ctx.fillRect(cz.x + cz.w - 4, cz.y, 4, cz.h);
      ctx.fillStyle = this.patterns.concrete;
    }

    // Weathered Asphalt Spine & Flank Highways with pixel curbs & dashed yellow centerlines
    for (const r of sim.roads) {
      if (r.y + r.h < oy - 40 || r.y > oy + H + 40) continue;
      ctx.fillStyle = this.patterns.asphalt;
      ctx.fillRect(r.x, r.y, r.w, r.h);

      // Beveled concrete roadside curbs
      if (r.dir === 'h') {
        ctx.fillStyle = '#4d5866';
        ctx.fillRect(r.x, r.y, r.w, 6);
        ctx.fillRect(r.x, r.y + r.h - 6, r.w, 6);
        ctx.fillStyle = '#141921';
        ctx.fillRect(r.x, r.y + 6, r.w, 2);
        ctx.fillRect(r.x, r.y + r.h - 8, r.w, 2);
        // Dashed pixel yellow centerline
        ctx.fillStyle = '#d9a521';
        const my = Math.round(r.y + r.h * 0.5) - 2;
        for (let rx = Math.max(r.x + 8, Math.floor(ox / 44) * 44); rx < Math.min(r.x + r.w - 8, ox + W + 44); rx += 44) {
          ctx.fillRect(rx, my, 22, 4);
        }
      } else {
        ctx.fillStyle = '#697585';
        ctx.fillRect(r.x, r.y, 6, r.h);
        ctx.fillStyle = '#353e4a';
        ctx.fillRect(r.x + r.w - 6, r.y, 6, r.h);
        ctx.fillStyle = '#0e1217';
        ctx.fillRect(r.x + 6, r.y, 2, r.h);
        ctx.fillRect(r.x + r.w - 8, r.y, 2, r.h);
        // Dashed pixel yellow centerline
        ctx.fillStyle = '#d9a521';
        const mx = Math.round(r.x + r.w * 0.5) - 2;
        for (let ry = Math.max(r.y + 8, Math.floor(oy / 44) * 44); ry < Math.min(r.y + r.h - 8, oy + H + 44); ry += 44) {
          ctx.fillRect(mx, ry, 4, 22);
        }
      }
    }

    // 3-Frame Animated Dithered Pixel Water Canals, Surf & Bridges/Fords
    const wf = Math.floor(sim.time * 4.5) % 3;
    const waterKey = theme === 'refinery' ? 'waterRefinery' : (theme === 'citadel' ? 'waterCitadel' : 'waterCoastal');
    const waterPat = this.patterns[waterKey] ? this.patterns[waterKey][wf] : '#0c2740';

    for (const w of sim.waterZones) {
      if (w.y + w.h < oy - 40 || w.y > oy + H + 40) continue;
      ctx.fillStyle = waterPat;
      ctx.fillRect(w.x, w.y, w.w, w.h);

      // Dithered pixel shoreline banks & foam
      ctx.fillStyle = theme === 'refinery' ? '#b8682c' : '#5ca6c8';
      ctx.fillRect(w.x, w.y, w.w, 6);
      ctx.fillStyle = theme === 'refinery' ? '#f5a64c' : '#c8ecfa';
      for (let fx = Math.max(w.x, Math.floor(ox / 16) * 16); fx < Math.min(w.x + w.w, ox + W + 16); fx += 16) {
        ctx.fillRect(fx + ((wf * 4) & 7), w.y + 2, 8, 2);
      }
      if (!w.surfSouth) {
        ctx.fillStyle = theme === 'refinery' ? '#b8682c' : '#5ca6c8';
        ctx.fillRect(w.x, w.y + w.h - 6, w.w, 6);
      }

      // v0.5.0 M1 West-Flank Coastal Ocean Strip + Riveted Concrete/Stone Seawall
      if (w.isCoast) {
        const wallX = w.x + w.w - 4;
        const y0 = Math.max(w.y, Math.floor(oy / 32) * 32);
        const y1 = Math.min(w.y + w.h, oy + H + 32);
        ctx.fillStyle = '#5ca6c8';
        ctx.fillRect(wallX - 14, y0, 14, y1 - y0);
        ctx.fillStyle = '#c8ecfa';
        for (let sy = y0; sy < y1; sy += 20) {
          const shift = ((wf * 4 + (sy >> 3)) & 7);
          ctx.fillRect(wallX - 10 + (shift & 3), sy, 6, 10);
          ctx.fillRect(wallX - 18 + shift, sy + 8, 4, 6);
        }
        ctx.fillStyle = '#090c11';
        ctx.fillRect(wallX - 2, y0, 22, y1 - y0);
        ctx.fillStyle = '#475569';
        ctx.fillRect(wallX, y0, 18, y1 - y0);
        ctx.fillStyle = '#94a3b8';
        ctx.fillRect(wallX, y0, 4, y1 - y0);
        ctx.fillStyle = '#2d3748';
        ctx.fillRect(wallX + 14, y0, 4, y1 - y0);
        for (let sy = y0; sy < y1; sy += 32) {
          ctx.fillStyle = '#1e293b';
          ctx.fillRect(wallX, sy, 18, 2);
          if ((sy & 63) === 0) {
            ctx.fillStyle = '#090c11';
            ctx.fillRect(wallX + 5, sy + 10, 8, 8);
            ctx.fillStyle = '#cbd5e1';
            ctx.fillRect(wallX + 6, sy + 11, 5, 5);
            ctx.fillStyle = '#facc15';
            ctx.fillRect(wallX + 7, sy + 12, 2, 2);
          }
        }
      }

      // Steel girder spine bridges & destructible flank bridges / shallow fords
      for (const br of (w.bridges || [])) {
        if (br.state === 'ford') {
          // Collapsed flank bridge -> shallow pixel rubble ford (0.55x speed)
          ctx.fillStyle = 'rgba(105, 117, 133, 0.48)';
          ctx.fillRect(br.x + 6, w.y + 4, br.w - 12, w.h - 8);
          // Broken steel girder stubs at north & south banks
          ctx.fillStyle = '#2d3b50';
          ctx.fillRect(br.x, w.y - 4, br.w, 14);
          ctx.fillRect(br.x, w.y + w.h - 10, br.w, 14);
          ctx.fillStyle = '#0b1017';
          ctx.fillRect(br.x, w.y + 10, br.w, 2);
          ctx.fillRect(br.x, w.y + w.h - 12, br.w, 2);
          // Pixel rubble stones & foam ripples in ford
          ctx.fillStyle = '#c8ecfa';
          for (let ry = w.y + 18; ry < w.y + w.h - 16; ry += 18) {
            ctx.fillRect(br.x + 12 + ((ry + wf * 6) % 16), ry, 14, 2);
            ctx.fillRect(br.x + br.w - 30 - ((ry + wf * 4) % 12), ry + 6, 12, 2);
          }
          ctx.fillStyle = '#697585';
          ctx.fillRect(br.x + 18, w.y + w.h * 0.4, 10, 8);
          ctx.fillRect(br.x + br.w - 28, w.y + w.h * 0.55, 12, 8);
        } else {
          // Intact pixel steel girder bridge
          ctx.fillStyle = 'rgba(0,0,0,0.45)';
          ctx.fillRect(br.x + 6, w.y + 4, br.w, w.h);
          ctx.fillStyle = this.patterns.asphalt;
          ctx.fillRect(br.x, w.y - 4, br.w, w.h + 8);
          // Heavy riveted steel side trusses
          const trussCol = br.spine ? '#6c82a1' : '#cc862a';
          const trussHi  = br.spine ? '#9ab1d0' : '#f2b84a';
          ctx.fillStyle = '#0b1017';
          ctx.fillRect(br.x, w.y - 4, 10, w.h + 8);
          ctx.fillRect(br.x + br.w - 10, w.y - 4, 10, w.h + 8);
          ctx.fillStyle = trussCol;
          ctx.fillRect(br.x + 2, w.y - 2, 6, w.h + 4);
          ctx.fillRect(br.x + br.w - 8, w.y - 2, 6, w.h + 4);
          ctx.fillStyle = trussHi;
          for (let gy = w.y; gy < w.y + w.h; gy += 16) {
            ctx.fillRect(br.x + 2, gy, 6, 4);
            ctx.fillRect(br.x + br.w - 8, gy, 6, 4);
          }
          // Center yellow bridge stripes
          ctx.fillStyle = '#eab308';
          const bx = Math.round(br.x + br.w * 0.5) - 2;
          for (let gy = w.y + 4; gy < w.y + w.h - 4; gy += 20) ctx.fillRect(bx, gy, 4, 10);

          // Damage cracks on destructible flank bridges
          if (!br.spine && br.hp < br.maxHp) {
            const dmg = 1 - br.hp / Math.max(1, br.maxHp);
            ctx.fillStyle = '#090c11';
            ctx.fillRect(br.x + 16, w.y + w.h * 0.45, Math.round((br.w - 32) * dmg), 6);
            this._hudBars.push({ x: br.x + br.w * 0.5, y: w.y + w.h * 0.5 - 12, w: 56, ratio: br.hp / br.maxHp, color: '#fb923c', seg: false });
          }
        }
      }
    }

    // Boss arena tactical boundary warning stripes
    if (boss) {
      ctx.fillStyle = 'rgba(244, 63, 94, 0.25)';
      ctx.fillRect(0, sim.bossTriggerY - 4, WORLD_W, 8);
    }
  }

  _drawRubbleEmbers(ctx, sim, ox, oy, W, H) {
    const pulse = (Math.floor(sim.time * 6) & 1) ? '#facc15' : '#f97316';
    for (const s of sim.structures) {
      if (!s.destroyed || s.kind === 'crushable') continue;
      if (s.y + s.h < oy - 40 || s.y > oy + H + 40) continue;
      ctx.fillStyle = pulse;
      ctx.fillRect(Math.round(s.x + s.w * 0.25), Math.round(s.y + s.h * 0.35), 4, 4);
      ctx.fillStyle = '#d94814';
      ctx.fillRect(Math.round(s.x + s.w * 0.65), Math.round(s.y + s.h * 0.6), 4, 4);
    }
  }

  _drawPads(ctx, sim) {
    for (const pad of sim.pads) {
      const r = pad.r || 42;
      const x = Math.round(pad.x), y = Math.round(pad.y);
      const active = pad.isExtract ? sim.extractActive : !pad.claimed;
      const col = pad.isExtract ? (active ? '#4ade80' : '#64748b') : (pad.claimed ? '#22c55e' : '#38bdf8');
      // Octagonal pixel landing pad
      ctx.fillStyle = '#0e1217';
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
      ctx.fillStyle = '#2d3b50';
      ctx.fillRect(x - r + 4, y - r + 4, r * 2 - 8, r * 2 - 8);
      ctx.fillStyle = col;
      // Corner L-brackets
      const b = 12;
      ctx.fillRect(x - r + 6, y - r + 6, b, 4); ctx.fillRect(x - r + 6, y - r + 6, 4, b);
      ctx.fillRect(x + r - 6 - b, y - r + 6, b, 4); ctx.fillRect(x + r - 10, y - r + 6, 4, b);
      ctx.fillRect(x - r + 6, y + r - 10, b, 4); ctx.fillRect(x - r + 6, y + r - 6 - b, 4, b);
      ctx.fillRect(x + r - 6 - b, y + r - 10, b, 4); ctx.fillRect(x + r - 10, y + r - 6 - b, 4, b);
      // Pixel H / E emblem in center
      ctx.fillRect(x - 10, y - 12, 4, 24);
      ctx.fillRect(x + 6, y - 12, 4, 24);
      ctx.fillRect(x - 6, y - 2, 12, 4);
    }
  }

  _drawMines(ctx, sim, ox, oy, W, H) {
    if (!sim.mines || !sim.mines.length) return;
    const blink = (Math.floor(sim.time * 8) & 1) === 0;
    for (const m of sim.mines) {
      if (m.x < ox - 30 || m.x > ox + W + 30 || m.y < oy - 30 || m.y > oy + H + 30) continue;
      const mx = Math.round(m.x), my = Math.round(m.y);
      ctx.fillStyle = '#06080c';
      ctx.fillRect(mx - 8, my - 8, 16, 16);
      ctx.fillStyle = '#485b76';
      ctx.fillRect(mx - 6, my - 6, 12, 12);
      ctx.fillStyle = blink ? '#facc15' : '#ef4444';
      ctx.fillRect(mx - 2, my - 2, 4, 4);
    }
  }

  // ===========================================================================
  // 2. FIXED _drawTrees (Uses !tr.crushed instead of non-existent tr.alive!)
  // ===========================================================================
  _drawTrees(ctx, sim, ox, oy, W, H) {
    const theme = sim.mission.theme || 'coastal';
    const treeSpr = theme === 'refinery' ? this.atlas.sprites.treeRefinery
                  : (theme === 'citadel' ? this.atlas.sprites.treeCitadel : this.atlas.sprites.treeCoastal);
    const stumpSpr = this.atlas.sprites.treeCrushed;
    for (const tr of sim.trees) {
      if (tr.x < ox - 56 || tr.x > ox + W + 56 || tr.y < oy - 56 || tr.y > oy + H + 56) continue;
      const sz = Math.round((tr.r || 22) * 2.4);
      const tx = Math.round(tr.x - sz * 0.5);
      const ty = Math.round(tr.y - sz * 0.5);
      if (tr.crushed) {
        if (stumpSpr) ctx.drawImage(stumpSpr, Math.round(tr.x - 16), Math.round(tr.y - 16), 32, 32);
      } else {
        // Subtle wind sway snapped to 2px texels
        const sway = Math.round(Math.sin(sim.time * 2.2 + (tr.phase || 0))) * 2;
        if (treeSpr) ctx.drawImage(treeSpr, tx + sway, ty, sz, sz);
        if (tr.burning > 0) {
          const fb = this.atlas.fireballs[1 + (Math.floor(sim.time * 10 + tr.id) % 3)];
          if (fb) ctx.drawImage(fb, Math.round(tr.x - 18), Math.round(tr.y - 22), 36, 36);
        }
      }
    }
  }

  // ===========================================================================
  // 3. 2.5D PIXEL BUILDINGS, DRIVE-THRU HANGARS & 4-STAGE DESTRUCTION
  // ===========================================================================
  _drawDriveThroughInteriors(ctx, sim, ox, oy, W, H) {
    for (const s of sim.structures) {
      if (s.kind !== 'drive_through' || s.destroyed) continue;
      if (s.y + s.h < oy - 60 || s.y > oy + H + 60) continue;
      ctx.fillStyle = '#141921';
      ctx.fillRect(s.x, s.y, s.w, s.h);
      // Hazard floor lane guides
      ctx.fillStyle = '#eab308';
      for (let ly = s.y + 8; ly < s.y + s.h - 8; ly += 16) {
        ctx.fillRect(s.x + 8, ly, 4, 8);
        ctx.fillRect(s.x + s.w - 12, ly, 4, 8);
      }
      // Side armored pillars
      ctx.fillStyle = '#4d5866';
      ctx.fillRect(s.x, s.y, 12, s.h);
      ctx.fillRect(s.x + s.w - 12, s.y, 12, s.h);
      ctx.fillStyle = '#0e1217';
      ctx.fillRect(s.x + 12, s.y, 2, s.h);
      ctx.fillRect(s.x + s.w - 14, s.y, 2, s.h);
    }
  }

  _drawDriveThroughRoofs(ctx, sim, ox, oy, W, H) {
    for (const s of sim.structures) {
      if (s.kind !== 'drive_through' || s.destroyed) continue;
      if (s.y + s.h < oy - 60 || s.y > oy + H + 60) continue;
      const alpha = s.roofAlpha != null ? s.roofAlpha : 1;
      if (alpha < 0.06) continue;
      ctx.save();
      ctx.globalAlpha = alpha;
      this._drawPixelBuildingBox(ctx, s, sim.time, true);
      ctx.restore();
    }
  }

  _drawStructuresBase(ctx, sim, ox, oy, W, H) {
    for (const s of sim.structures) {
      if (s.kind === 'drive_through' && !s.destroyed) continue;
      if (s.x + s.w < ox - 60 || s.x > ox + W + 60 || s.y + s.h < oy - 60 || s.y > oy + H + 60) continue;

      // Stage 3: Destroyed rubble foundation
      if (s.destroyed || s.stage >= 3) {
        if (s.kind === 'crushable') continue;
        ctx.fillStyle = '#0e1217';
        ctx.fillRect(s.x - 2, s.y - 2, s.w + 4, s.h + 4);
        ctx.fillStyle = this.patterns.rubble;
        ctx.fillRect(s.x, s.y, s.w, s.h);
        // Broken foundation lip
        ctx.fillStyle = '#4d5866';
        ctx.fillRect(s.x, s.y, Math.min(20, s.w), 4);
        ctx.fillRect(s.x + s.w - Math.min(22, s.w), s.y + s.h - 4, Math.min(22, s.w), 4);
        continue;
      }

      // Crushable crates / sandbags / barrels
      if (s.kind === 'crushable') {
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        ctx.fillRect(s.x + 4, s.y + 4, s.w, s.h);
        ctx.fillStyle = '#1b1008';
        ctx.fillRect(s.x, s.y, s.w, s.h);
        ctx.fillStyle = '#98591c';
        ctx.fillRect(s.x + 2, s.y + 2, s.w - 4, s.h - 4);
        ctx.fillStyle = '#f2b84a';
        ctx.fillRect(s.x + 2, s.y + 2, s.w - 4, 2);
        ctx.fillRect(s.x + 2, s.y + 2, 2, s.h - 4);
        continue;
      }

      // Explosive Fuel Silos
      if (s.kind === 'explosive' && this.atlas.sprites.fuelSilo) {
        const sz = Math.max(s.w, s.h) + 8;
        ctx.drawImage(this.atlas.sprites.fuelSilo, Math.round(s.x + s.w * 0.5 - sz * 0.5), Math.round(s.y + s.h * 0.5 - sz * 0.5), sz, sz);
        if (s.stage >= 1) {
          const fb = this.atlas.fireballs[1 + (Math.floor(sim.time * 10 + s.id) % 2)];
          if (fb) ctx.drawImage(fb, Math.round(s.x + s.w * 0.5 - 16), Math.round(s.y + s.h * 0.5 - 16), 32, 32);
        }
        continue;
      }

      // M3 Power Transformer
      if (s.sub === 'transformer' && this.atlas.sprites.transformer) {
        ctx.fillStyle = 'rgba(0,0,0,0.48)';
        ctx.fillRect(s.x + 6, s.y + 6, s.w, s.h);
        ctx.drawImage(this.atlas.sprites.transformer, s.x, s.y, s.w, s.h);
        // Live cyan arc spark
        if ((Math.floor(sim.time * 12 + s.id) & 3) === 0) {
          ctx.fillStyle = '#7dd3fc';
          ctx.fillRect(s.x + 8, s.y + s.h * 0.5 - 2, s.w - 16, 4);
        }
        continue;
      }

      // Standard 2.5D Pixel Building / Wall / Tower (Stages 0, 1, 2)
      this._drawPixelBuildingBox(ctx, s, sim.time, false);
    }
  }

  _drawPixelBuildingBox(ctx, s, time, isHangar) {
    const ext = s.kind === 'wall' ? 10 : (s.isTower ? 28 : 18);
    const x = Math.round(s.x), y = Math.round(s.y), w = Math.round(s.w), h = Math.round(s.h);
    const st = s.stage || 0;

    // Ground drop shadow (SE)
    ctx.fillStyle = 'rgba(5, 8, 13, 0.52)';
    ctx.fillRect(x + 8, y + 8, w, h);

    // 2.5D Extruded South Front Wall Facade
    ctx.fillStyle = '#0e1217';
    ctx.fillRect(x, y + h - ext, w, ext);
    ctx.fillStyle = isHangar ? '#1e3c60' : (s.kind === 'wall' ? '#353e4a' : '#2d3b50');
    ctx.fillRect(x + 2, y + h - ext + 2, w - 4, ext - 4);
    // Illuminated pixel windows / vents along south facade
    if (ext >= 14 && w >= 40) {
      const winCol = st >= 2 ? '#141921' : (isHangar ? '#38bdf8' : '#7dd3fc');
      for (let wx = x + 8; wx < x + w - 12; wx += 12) {
        ctx.fillStyle = '#0b1017';
        ctx.fillRect(wx, y + h - ext + 5, 6, 6);
        ctx.fillStyle = winCol;
        ctx.fillRect(wx + 1, y + h - ext + 6, 4, 4);
      }
    }

    // Elevated Rooftop Plane (y .. y + h - ext)
    const rh = Math.max(12, h - ext);
    ctx.fillStyle = '#0b1017';
    ctx.fillRect(x, y, w, rh);
    // Parapet border (NW bright specular bevel, SE shadow)
    ctx.fillStyle = isHangar ? '#4a7eb0' : (s.tag ? '#cc862a' : '#697585');
    ctx.fillRect(x + 2, y + 2, w - 4, rh - 4);
    ctx.fillStyle = isHangar ? '#79add9' : (s.tag ? '#f2b84a' : '#8b98a8');
    ctx.fillRect(x + 2, y + 2, w - 4, 3);
    ctx.fillRect(x + 2, y + 2, 3, rh - 4);

    // Recessed roof deck
    const pad = 6;
    if (w > pad * 2 + 4 && rh > pad * 2 + 4) {
      ctx.fillStyle = isHangar ? '#192230' : '#353e4a';
      ctx.fillRect(x + pad, y + pad, w - pad * 2, rh - pad * 2);
      // Tiled concrete panel seams
      ctx.fillStyle = '#212730';
      for (let px = x + pad + 24; px < x + w - pad; px += 24) {
        ctx.fillRect(px, y + pad, 2, rh - pad * 2);
      }
      // Rooftop pixel props (AC units, exhaust fans, hazard stripes)
      if (w >= 64 && rh >= 32) {
        if (this.atlas.sprites.roofAc) ctx.drawImage(this.atlas.sprites.roofAc, x + pad + 4, y + pad + 4, 24, 20);
        if (this.atlas.sprites.roofFan) ctx.drawImage(this.atlas.sprites.roofFan, x + w - pad - 28, y + pad + 4, 24, 24);
      }
      // Objective / Hangar yellow-black hazard strip on roof edge
      if (isHangar || s.tag) {
        for (let hx = x + pad; hx < x + w - pad - 6; hx += 12) {
          ctx.fillStyle = '#eab308';
          ctx.fillRect(hx, y + rh - pad - 4, 6, 4);
          ctx.fillStyle = '#0b1017';
          ctx.fillRect(hx + 6, y + rh - pad - 4, 6, 4);
        }
      }
    }

    // --- 4-STAGE PIXEL DESTRUCTION OVERLAYS ---
    if (st >= 1) {
      // Stage 1: Cracks & chipped parapet concrete
      ctx.fillStyle = '#090c11';
      ctx.fillRect(x + Math.round(w * 0.25), y + Math.round(rh * 0.3), Math.round(w * 0.35), 4);
      ctx.fillRect(x + Math.round(w * 0.45), y + Math.round(rh * 0.3), 4, Math.round(rh * 0.45));
      ctx.fillStyle = '#212730';
      ctx.fillRect(x + 2, y + 2, 12, 6);
    }
    if (st >= 2) {
      // Stage 2: Breached roof hole, exposed rebar & live pixel fire!
      const bx = x + Math.round(w * 0.25), by = y + Math.round(rh * 0.22);
      const bw = Math.max(16, Math.round(w * 0.5)), bh = Math.max(12, Math.round(rh * 0.55));
      ctx.fillStyle = '#090c11';
      ctx.fillRect(bx, by, bw, bh);
      // Exposed steel rebar grid
      ctx.fillStyle = '#965838';
      for (let rx = bx + 4; rx < bx + bw; rx += 8) ctx.fillRect(rx, by, 2, bh);
      for (let ry = by + 4; ry < by + bh; ry += 8) ctx.fillRect(bx, ry, bw, 2);
      // Animated pixel fire
      const fb = this.atlas.fireballs[1 + (Math.floor(time * 10 + (s.id || 0)) % 3)];
      if (fb) ctx.drawImage(fb, Math.round(bx + bw * 0.5 - 22), Math.round(by + bh * 0.5 - 22), 44, 44);
    }

    // Wall breach gaps
    if (s.breaches && s.breaches.length) {
      ctx.fillStyle = '#0d1117';
      for (const br of s.breaches) {
        ctx.fillRect(Math.round(br.x - br.r), y - 2, Math.round(br.r * 2), h + 4);
      }
    }

    // Objective building HP bar when damaged
    if ((s.tag || s.isTower) && s.hp < s.maxHp) {
      this._hudBars.push({ x: x + w * 0.5, y: y - 10, w: Math.min(80, w), ratio: s.hp / Math.max(1, s.maxHp), color: '#facc15', seg: false });
    }
  }

  // ===========================================================================
  // 4. PIXEL-ART MEDALS & SUPPLY CRATE PICKUPS
  // ===========================================================================
  _drawPickups(ctx, sim) {
    for (const pk of sim.pickups) {
      const zOff = pk.z || 0;
      const bob = zOff > 2 ? 0 : Math.round(Math.sin(sim.time * 5 + (pk.id || 0)) * 2) * 2;
      const x = Math.round(pk.x);
      const gy = Math.round(pk.y);
      const y = Math.round(pk.y - zOff + bob);

      if (this.atlas.sprites.ditherShadow) {
        const shScale = Math.max(0.45, 1 - zOff / 180);
        const sw = Math.round((pk.type === 'scrap' ? 20 : 28) * shScale);
        const sh = Math.round((pk.type === 'scrap' ? 9 : 12) * shScale);
        ctx.drawImage(this.atlas.sprites.ditherShadow, x - (sw >> 1), gy + 4 - (sh >> 1), sw, sh);
      }

      if (pk.type === 'scrap') {
        const arr = this.atlas.sprites.scrapNugget;
        const spr = arr && arr[(pk.id || 0) % arr.length];
        if (spr) {
          const sz = (pk.value || 15) >= 40 ? 28 : 22;
          ctx.drawImage(spr, x - (sz >> 1), y - (sz >> 1), sz, sz);
        } else {
          ctx.fillStyle = '#facc15';
          ctx.fillRect(x - 6, y - 6, 12, 12);
        }
        if (((Math.floor(sim.time * 10) + (pk.id || 0)) & 3) === 0) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(x - 6, y - 8, 4, 4);
        }
        continue;
      }

      if (pk.type === 'super_resupply' && this.atlas.sprites.superResupply) {
        ctx.drawImage(this.atlas.sprites.superResupply, x - 16, y - 16, 32, 32);
        if (((Math.floor(sim.time * 8) + (pk.id || 0)) & 3) === 0) {
          ctx.fillStyle = '#fef08a';
          ctx.fillRect(x - 10, y - 12, 4, 4);
        }
        continue;
      }

      const def = POWERUPS[pk.type];
      if (!def) continue;

      if (def.isMedal && this.atlas.sprites[pk.type]) {
        const spr = this.atlas.sprites[pk.type];
        const sz = pk.type === 'medal_miclus' ? 36 : 32;
        ctx.drawImage(spr, x - (sz >> 1), y - (sz >> 1), sz, sz);
        if (((Math.floor(sim.time * 8) + pk.id) & 3) === 0) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(x - 8, y - 10, 4, 4);
        }
      } else {
        if (this.atlas.sprites.crateBase) {
          ctx.drawImage(this.atlas.sprites.crateBase, x - 16, y - 16, 32, 32);
        }
        ctx.fillStyle = def.color || '#facc15';
        ctx.fillRect(x - 8, y - 8, 16, 16);
        ctx.fillStyle = '#06080c';
        ctx.fillRect(x - 6, y - 6, 12, 12);
        ctx.fillStyle = def.color || '#facc15';
        ctx.fillRect(x - 2, y - 5, 4, 10);
        ctx.fillRect(x - 5, y - 2, 10, 4);
      }
    }
  }

  // ===========================================================================
  // 5. PLAYERS — INDEPENDENT HULL/TURRET, TREADS, RECOIL, SIEGE & CO-OP MARKERS
  // ===========================================================================
  _drawSlotMarker(ctx, slot, color, r, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    if (slot === 0) {
      // P1: Circle
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
    } else if (slot === 1) {
      // P2: Diamond
      ctx.beginPath(); ctx.moveTo(0, -r); ctx.lineTo(r, 0); ctx.lineTo(0, r); ctx.lineTo(-r, 0); ctx.closePath(); ctx.stroke();
    } else if (slot === 2) {
      // P3: Triangle
      ctx.beginPath(); ctx.moveTo(0, -r); ctx.lineTo(r * 0.92, r * 0.78); ctx.lineTo(-r * 0.92, r * 0.78); ctx.closePath(); ctx.stroke();
    } else {
      // P4: Square
      ctx.strokeRect(-r * 0.8, -r * 0.8, r * 1.6, r * 1.6);
    }
    ctx.restore();
  }

  // Title-screen crisp pixel-art vehicle preview
  drawVehiclePreview(canvasEl, vehicleId) {
    if (!canvasEl) return;
    const g = canvasEl.getContext('2d');
    const w = canvasEl.width, h = canvasEl.height;
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#0c121a';
    g.fillRect(0, 0, w, h);
    const cx = Math.round(w * 0.5), cy = Math.round(h * 0.52);
    const ang = -Math.PI * 0.5; // Facing North
    if (vehicleId === 'tank') {
      this.atlas.drawStrip32(g, this.atlas.strips.tankHull[0], cx, cy, ang, 1);
      this.atlas.drawStrip32(g, this.atlas.strips.tankTurret, cx, cy, ang + 0.25, 1);
    } else if (vehicleId === 'heli') {
      this.atlas.drawStrip32(g, this.atlas.strips.heliBody, cx, cy, ang, 1);
      g.drawImage(this.atlas.sprites.heliRotor[0], cx - 19, cy - 19, 38, 38);
    } else if (vehicleId === 'vtol') {
      this.atlas.drawStrip32(g, this.atlas.strips.vtolBody, cx, cy, ang, 1);
    } else if (vehicleId === 'mech') {
      this.atlas.drawStrip32(g, this.atlas.strips.mechLegs[0], cx, cy, ang, 1);
      this.atlas.drawStrip32(g, this.atlas.strips.mechTorso, cx, cy, ang, 1);
    }
  }

  _drawPlayer(ctx, p, sim) {
    const v = VEHICLES[p.vehicle];
    const x = Math.round(p.x);
    const jumpOff = p.jumpZ > 0 ? Math.round(p.jumpZ * 56) : 0;
    const y = Math.round(p.y - jumpOff);
    const hullAng = p.hullAngle != null ? p.hullAngle : -Math.PI * 0.5;
    const turAng = p.turretAngle != null ? p.turretAngle : (p.aimAngle != null ? p.aimAngle : hullAng);
    const recoil = p.recoilOffset || 0;
    const pCol = PLAYER_COLORS[p.slot % 4] || p.color || '#38bdf8';

    // 1. Crisp pixel drop shadow (elevated offset for Air / Jumping Mech)
    const shOffX = v.isAir ? 14 : (6 + Math.round(jumpOff * 0.35));
    const shOffY = v.isAir ? 18 : (8 + Math.round(jumpOff * 0.45));
    if (this.atlas.sprites.ditherShadow) {
      const sw = v.isAir ? 54 : 56;
      const sh = v.isAir ? 36 : 44;
      ctx.drawImage(this.atlas.sprites.ditherShadow, Math.round(p.x + shOffX - sw * 0.5), Math.round(p.y + shOffY - sh * 0.5), sw, sh);
    }

    // 2. Shape-coded Co-op Slot Marker beneath player
    ctx.save();
    ctx.translate(x, Math.round(p.y));
    this._drawSlotMarker(ctx, p.slot || 0, pCol, v.radius + 9, 0.55);
    ctx.restore();

    // 3. Tank Siege Mode diegetic ground ring & outriggers
    if (p.vehicle === 'tank' && p.siegeMode > 0) {
      const locked = p.siegeMode === 2;
      ctx.save();
      ctx.translate(x, y);
      const isAa = (p.tankLoadout === 'tank_aa');
      ctx.strokeStyle = locked ? (isAa ? '#38bdf8' : '#fb923c') : '#fde047';
      ctx.lineWidth = 3;
      ctx.setLineDash(locked ? [10, 6] : [6, 6]);
      ctx.beginPath();
      ctx.arc(0, 0, locked ? 42 : 36, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
      // Pixel outrigger stabilizers rotated to locked hullAngle
      this.atlas.drawStrip32(ctx, this.atlas.strips.tankOutriggers, x, y, hullAng, 2);
    }

    // 4. Tank/Mech directional front-armor arc cue
    if ((p.vehicle === 'tank' || p.vehicle === 'mech') && p.invuln <= 0) {
      ctx.save();
      ctx.translate(x, y);
      ctx.strokeStyle = 'rgba(74, 222, 128, 0.35)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, v.radius + 5, hullAng - 0.85, hullAng + 0.85);
      ctx.stroke();
      ctx.restore();
    }

    // 5. Vehicle Pixel-Art Sprite Layers (32-angle crisp strips!)
    if (p.vehicle === 'tank') {
      const treadIdx = (((Math.floor((p.trackPhase || 0) / 5)) & 3) + 4) & 3;
      this.atlas.drawStrip32(ctx, this.atlas.strips.tankHull[treadIdx], x, y, hullAng, 2);
      if (p.mods && p.mods.dozer) {
        this.atlas.drawStrip32(ctx, this.atlas.strips.tankDozer, x, y, hullAng, 2);
      }
      // Independent rotating turret + barrel recoil along -turretAngle!
      const rx = Math.round(-Math.cos(turAng) * recoil * 7);
      const ry = Math.round(-Math.sin(turAng) * recoil * 7);
      const turStrip = (p.mods && p.mods.twin_barrel) ? this.atlas.strips.tankTurretTwin : this.atlas.strips.tankTurret;
      this.atlas.drawStrip32(ctx, turStrip, x + rx, y + ry, turAng, 2);
    } else if (p.vehicle === 'heli') {
      this.atlas.drawStrip32(ctx, this.atlas.strips.heliBody, x, y, turAng, 2);
      // Spinning 4-blade pixel rotor
      const rf = Math.floor(sim.time * 24) & 3;
      const rot = this.atlas.sprites.heliRotor[rf];
      if (rot) ctx.drawImage(rot, x - 38, y - 38, 76, 76);
      // Wingman mini-heli drones if unlocked
      if (p.mods && p.mods.wingman) {
        for (const side of [-1, 1]) {
          const wx = x + side * 40, wy = y + 14;
          this.atlas.drawStrip32(ctx, this.atlas.strips.heliBody, wx, wy, turAng, 1);
        }
      }
    } else if (p.vehicle === 'vtol') {
      // Afterburner pixel flame when boosting
      if (p.boostTimer > 0) {
        const fx = Math.round(x - Math.cos(turAng) * 26);
        const fy = Math.round(y - Math.sin(turAng) * 26);
        const fb = this.atlas.fireballs[Math.floor(sim.time * 20) & 1];
        if (fb) ctx.drawImage(fb, fx - 14, fy - 14, 28, 28);
      }
      this.atlas.drawStrip32(ctx, this.atlas.strips.vtolBody, x, y, turAng, 2);
    } else if (p.vehicle === 'mech') {
      const strideIdx = (((Math.floor((p.trackPhase || 0) / 10)) & 3) + 4) & 3;
      this.atlas.drawStrip32(ctx, this.atlas.strips.mechLegs[strideIdx], x, y, hullAng, 2);
      const rx = Math.round(-Math.cos(turAng) * recoil * 5);
      const ry = Math.round(-Math.sin(turAng) * recoil * 5);
      const hot = (p.heat || 0) >= 55 || (p.overheatTimer || 0) > 0;
      this.atlas.drawStrip32(ctx, hot ? this.atlas.strips.mechTorsoHot : this.atlas.strips.mechTorso, x + rx, y + ry, turAng, 2);
    }

    // 6. Overcharge Shield & v0.5.0 Salvage Supply Pad Upgrades (Phase Shield, Auto-Turret Pod, A2G Missile Pod)
    const ups = p.upgrades || {};
    if (p.shield > 0 || (ups.phase_shield || 0) > 0) {
      ctx.save();
      const psLv = ups.phase_shield || 0;
      ctx.strokeStyle = psLv > 0 ? '#67e8f9' : '#38bdf8';
      ctx.globalAlpha = psLv > 0 ? 0.72 : 0.55;
      ctx.lineWidth = psLv > 0 ? 3.5 : 3;
      if (psLv > 0) ctx.setLineDash([12, 5]);
      ctx.beginPath();
      ctx.arc(x, y, v.radius + (psLv > 0 ? 10 : 7), 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
    if ((ups.turret_pod || 0) > 0 && this.atlas.sprites.turretPodOrb) {
      const cnt = Math.min(2, ups.turret_pod);
      for (let i = 0; i < cnt; i++) {
        const a = sim.time * 2.4 + i * Math.PI;
        const ox = Math.round(x + Math.cos(a) * (v.radius + 16));
        const oy = Math.round(y + Math.sin(a) * (v.radius + 16));
        ctx.drawImage(this.atlas.sprites.turretPodOrb, ox - 10, oy - 10, 20, 20);
      }
    }
    if ((ups.missile_pod || 0) > 0 && this.atlas.sprites.missilePodOrb) {
      const cnt = Math.min(2, ups.missile_pod);
      const perp = hullAng + Math.PI * 0.5;
      for (let i = 0; i < cnt; i++) {
        const side = i === 0 ? 1 : -1;
        const ox = Math.round(x + Math.cos(perp) * side * (v.radius + 12));
        const oy = Math.round(y + Math.sin(perp) * side * (v.radius + 12));
        ctx.drawImage(this.atlas.sprites.missilePodOrb, ox - 10, oy - 10, 20, 20);
      }
    }

    // 7. Invulnerability blink & Mech heat gauge deferred to crisp native-DPR pass
    if (p.vehicle === 'mech' && (p.heat > 5 || p.overheatTimer > 0)) {
      this._hudBars.push({
        x: x, y: y + v.radius + 12, w: 46,
        ratio: clamp((p.heat || 0) / 100, 0, 1),
        color: p.overheatTimer > 0 ? '#ef4444' : '#fb923c',
        seg: false
      });
    }
  }

  // ===========================================================================
  // 6. ENEMIES, CONVOY, MINI-BOSSES & FINAL BOSSES (+ SUBSYSTEMS & VENT x2.5)
  // ===========================================================================
  _bossHitPulse(e, time) {
    if (!e.hitFlash || e.hitFlash <= 0) return 0;
    // Throttled warm hit-flash so bosses keep their crimson/gold readability under rapid fire
    return (Math.floor(time * 14) & 1) ? 0.32 : 0.12;
  }

  _drawEnemy(ctx, e, time) {
    const x = Math.round(e.x), y = Math.round(e.y);
    const hullAng = e.hullAngle != null ? e.hullAngle : (e.angle != null ? e.angle : Math.PI * 0.5);
    const turAng = e.turretAngle != null ? e.turretAngle : (e.angle != null ? e.angle : Math.PI * 0.5);
    const recoil = e.recoilOffset || 0;

    if (this.atlas.sprites.ditherShadow && e.domain !== 'water') {
      const sw = Math.round(e.radius * (e.isBoss ? 2.45 : 2.2));
      const sh = Math.round(e.radius * (e.isBoss ? 1.85 : 1.6));
      const off = e.isAir ? (e.isBoss ? 24 : 16) : (e.isBoss ? 10 : 6);
      ctx.drawImage(this.atlas.sprites.ditherShadow, Math.round(x + off - sw * 0.5), Math.round(y + off + 2 - sh * 0.5), sw, sh);
    }

    let rimSpr = null;

    if (e.type === 'jeep') {
      this.atlas.drawStrip32(ctx, this.atlas.strips.enemyJeep, x, y, hullAng, 2);
    } else if (e.type === 'tank') {
      this.atlas.drawStrip32(ctx, this.atlas.strips.enemyTankHull, x, y, hullAng, 2);
      const rx = Math.round(-Math.cos(turAng) * recoil * 5);
      const ry = Math.round(-Math.sin(turAng) * recoil * 5);
      this.atlas.drawStrip32(ctx, this.atlas.strips.enemyTankTurret, x + rx, y + ry, turAng, 2);
    } else if (e.type === 'aa') {
      ctx.drawImage(this.atlas.sprites.enemyAaBase, x - 24, y - 24, 48, 48);
      this.atlas.drawStrip32(ctx, this.atlas.strips.enemyAaTurret, x, y, turAng, 2);
    } else if (e.type === 'bunker') {
      ctx.drawImage(this.atlas.sprites.enemyBunkerBase, x - 28, y - 28, 56, 56);
      this.atlas.drawStrip32(ctx, this.atlas.strips.enemyBunkerPod, x, y, turAng, 2);
    } else if (e.type === 'gunship') {
      this.atlas.drawStrip32(ctx, this.atlas.strips.enemyGunship, x, y, turAng, 2);
      const rf = Math.floor(time * 22) & 3;
      ctx.drawImage(this.atlas.sprites.heliRotor[rf], x - 34, y - 34, 68, 68);
    } else if (e.type === 'walker') {
      this.atlas.drawStrip32(ctx, this.atlas.strips.enemyWalker, x, y, turAng, 2);
    } else if (e.type === 'convoy') {
      this.atlas.drawStrip32(ctx, this.atlas.strips.enemyConvoy, x, y, hullAng, 2);
    } else if (e.type === 'gunboat_patrol' || e.type === 'gunboat_heavy') {
      if (!this.atlas.strips.gunboatPatrol) this.atlas._bakeCoastalShips();
      const isFrig = e.type === 'gunboat_heavy';
      const bob = Math.round(Math.sin((e.wavePhase || 0) + time * 4) * 2);
      const wakeArr = this.atlas.sprites.wakeFrames;
      if (wakeArr && wakeArr.length) {
        const wf = Math.floor(time * 6 + (e.wavePhase || 0)) % 3;
        const wake = wakeArr[wf];
        ctx.save();
        ctx.translate(x, y + bob);
        ctx.rotate(hullAng);
        const wOff = isFrig ? -44 : -26;
        const wScale = isFrig ? 2.6 : 1.8;
        const dw = Math.round(wake.width * wScale), dh = Math.round(wake.height * wScale);
        ctx.globalAlpha = 0.85;
        ctx.drawImage(wake, Math.round(wOff - dw * 0.5), Math.round(-dh * 0.5), dw, dh);
        ctx.restore();
      }
      const strip = isFrig ? this.atlas.strips.gunboatHeavy : this.atlas.strips.gunboatPatrol;
      this.atlas.drawStripN(ctx, strip, x, y + bob, hullAng, 2);
      if (e.hp < e.maxHp * 0.45) {
        const pf = Math.floor(time * 8) & 3;
        ctx.fillStyle = '#334155';
        ctx.fillRect(x - 6 + pf * 2, y - 14 - pf * 3, 8, 8);
      }
    } else if (e.type === 'miniboss_gunboat') {
      this.atlas.drawStrip32(ctx, this.atlas.strips.mbGunboat, x, y, hullAng, 2);
    } else if (e.type === 'miniboss_crawler') {
      this.atlas.drawStrip32(ctx, this.atlas.strips.mbCrawler, x, y, hullAng, 2);
    } else if (e.type === 'miniboss_twinmech') {
      this.atlas.drawStrip32(ctx, this.atlas.strips.mbTwinMech, x, y, turAng, 2);
    } else if (e.type === 'boss_harbor' || e.type === 'boss_goliath' || e.type === 'boss_dreadnought') {
      const phIdx = clamp((e.phase || 1) - 1, 0, 2);
      let phases = null;
      if (e.type === 'boss_harbor') {
        if (!this.atlas.sprites.bossHarborPhases) this.atlas._bakeBossHarbor();
        phases = this.atlas.sprites.bossHarborPhases;
        rimSpr = this.atlas.sprites.bossHarborRim;
      } else if (e.type === 'boss_goliath') {
        if (!this.atlas.sprites.bossGoliathPhases) this.atlas._bakeBossGoliath();
        phases = this.atlas.sprites.bossGoliathPhases;
        rimSpr = this.atlas.sprites.bossGoliathRim;
      } else {
        if (!this.atlas.sprites.bossDreadnoughtPhases) this.atlas._bakeBossDreadnought();
        phases = this.atlas.sprites.bossDreadnoughtPhases;
        rimSpr = this.atlas.sprites.bossDreadnoughtRim;
      }
      const spr = phases ? phases[phIdx] : null;
      if (spr) {
        const dw = spr.width * 2, dh = spr.height * 2;
        ctx.drawImage(spr, Math.round(x - dw * 0.5), Math.round(y - dh * 0.5), dw, dh);
      }
      if (e.type === 'boss_harbor') {
        const rf = Math.floor(time * 24) & 3;
        ctx.drawImage(this.atlas.sprites.heliRotor[rf], x - 86, y - 48, 88, 88);
        ctx.drawImage(this.atlas.sprites.heliRotor[(rf + 2) & 3], x - 2, y - 48, 88, 88);
      }
      if ((e.phase || 1) >= 2) {
        if ((Math.floor(time * 12) & 1) === 0) {
          ctx.fillStyle = (e.phase || 1) >= 3 ? '#67e8f9' : '#fb923c';
          ctx.fillRect(x - 36, y - 10, 6, 4);
          ctx.fillRect(x + 30, y - 10, 6, 4);
        }
      }
      if ((e.phaseTransitionTimer || 0) > 0) {
        const pulse = 0.5 + 0.5 * Math.sin(time * 24);
        ctx.save();
        ctx.strokeStyle = '#fde047';
        ctx.globalAlpha = 0.55 + 0.35 * pulse;
        ctx.lineWidth = 5;
        ctx.setLineDash([14, 6]);
        ctx.beginPath();
        ctx.arc(x, y, e.radius + 14 + Math.round(pulse * 6), 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
        this._hudBars.push({ x, y: y - e.radius - 38, badge: 'PHASE ' + (e.phase || 2) + '!', color: '#fde047' });
      }
    }

    if (e.hitFlash > 0) {
      const alpha = (e.isBoss || e.isMiniBoss) ? this._bossHitPulse(e, time) : 0.42;
      if (alpha > 0) {
        ctx.save();
        ctx.globalAlpha = Math.min(0.85, alpha * 2.1);
        if (rimSpr) {
          const dw = rimSpr.width * 2, dh = rimSpr.height * 2;
          ctx.drawImage(rimSpr, Math.round(x - dw * 0.5), Math.round(y - dh * 0.5), dw, dh);
        } else {
          ctx.fillStyle = (e.isBoss || e.isMiniBoss) ? '#fde047' : '#ffffff';
          ctx.fillRect(x - e.radius * 0.55, y - e.radius * 0.55, e.radius * 1.1, e.radius * 1.1);
        }
        ctx.restore();
      }
    }

    if (e.subsystems && e.subsystems.length) {
      for (const sub of e.subsystems) {
        const sx = Math.round(e.x + sub.ox), sy = Math.round(e.y + sub.oy);
        const broken = sub.destroyed || sub.hp <= 0;
        if (broken) {
          const sock = this.atlas.sprites.subSocketBroken || this.atlas.sprites.subBroken;
          if (sock) ctx.drawImage(sock, sx - 18, sy - 18, 36, 36);
          const sf = Math.floor(time * 7 + sx) & 3;
          ctx.fillStyle = sf < 2 ? '#334155' : '#1e293b';
          ctx.fillRect(sx - 4 + (sf & 1) * 3, sy - 8 - sf * 5, 8, 8);
          if ((sf & 1) === 0) {
            ctx.fillStyle = '#fb923c';
            ctx.fillRect(sx - 2, sy - 2, 4, 4);
          }
        } else {
          const damaged = sub.hp < (sub.maxHp || 1) * 0.55;
          const strip = damaged ? this.atlas.strips.subTurretDamaged : this.atlas.strips.subTurretIntact;
          const sAng = sub.turretAngle != null ? sub.turretAngle : Math.PI * 0.5;
          if (strip) {
            this.atlas.drawStripN(ctx, strip, sx, sy, sAng, 2);
          } else if (this.atlas.sprites.subIntact) {
            ctx.drawImage(this.atlas.sprites.subIntact, sx - 18, sy - 18, 36, 36);
          }
          if (damaged && ((Math.floor(time * 10 + sx) & 1) === 0)) {
            ctx.fillStyle = '#fde047';
            ctx.fillRect(sx - 4, sy - 6, 4, 4);
          }
          if (sub.hp < sub.maxHp) {
            this._hudBars.push({ x: sx, y: sy - 22, w: 32, ratio: sub.hp / Math.max(1, sub.maxHp), color: '#fb923c', seg: false });
          }
        }
      }
      if (e.ventOpen) {
        const pulse = (Math.floor(time * 12) & 1);
        ctx.fillStyle = pulse ? '#ffffff' : '#fde047';
        ctx.fillRect(x - 14, y - 14, 28, 28);
        ctx.fillStyle = '#f43f5e';
        ctx.fillRect(x - 8, y - 8, 16, 16);
        this._hudBars.push({ x, y: y - e.radius - 22, badge: 'VENT x2.5', color: '#fde047' });
      }
    }

    if (e.stunTimer > 0) {
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(x - 12, y - e.radius - 6, 24, 4);
    }

    if (e.hp < e.maxHp || e.isBoss || e.isMiniBoss || e.type === 'convoy' || e.type === 'gunboat_heavy') {
      const bw = e.isBoss ? 124 : (e.isMiniBoss || e.type === 'gunboat_heavy' ? 86 : (e.type === 'convoy' ? 56 : 38));
      const col = e.isBoss ? '#f43f5e' : (e.isMiniBoss ? '#fb923c' : (e.type === 'gunboat_heavy' ? '#38bdf8' : (e.type === 'convoy' ? '#facc15' : '#ef4444')));
      this._hudBars.push({ x, y: y - e.radius - 12, w: bw, ratio: e.hp / Math.max(1, e.maxHp), color: col, seg: e.isBoss || e.isMiniBoss });
    }
  }

  _drawTelegraphs(ctx, sim, ox, oy, W, H) {
    for (const e of sim.enemies) {
      if (!e.telegraph || e.telegraph <= 0) continue;
      if (e.x < ox - 80 || e.x > ox + W + 80 || e.y < oy - 80 || e.y > oy + H + 80) continue;
      const pulse = (Math.floor(sim.time * 16) & 1);
      ctx.save();
      ctx.strokeStyle = pulse ? '#fde047' : '#ff3b5c';
      ctx.lineWidth = 3;
      const r = e.radius + 8 + pulse * 4;
      ctx.strokeRect(Math.round(e.x - r), Math.round(e.y - r), r * 2, r * 2);
      ctx.restore();
    }
  }

  _drawCombatMarkers(ctx, sim) {
    // Valkyrie VTOL Lock-On diamonds
    for (const p of sim.players) {
      if (!p.alive || !p.locks || !p.locks.length) continue;
      const col = PLAYER_COLORS[p.slot % 4] || '#38bdf8';
      ctx.strokeStyle = col;
      ctx.lineWidth = 3;
      for (const lid of p.locks) {
        const t = sim.enemies.find(e => e.id === lid);
        if (!t) continue;
        const r = t.radius + 10;
        const tx = Math.round(t.x), ty = Math.round(t.y);
        ctx.beginPath();
        ctx.moveTo(tx, ty - r); ctx.lineTo(tx + r, ty); ctx.lineTo(tx, ty + r); ctx.lineTo(tx - r, ty);
        ctx.closePath(); ctx.stroke();
      }
    }
    // Co-op Paint markers (+60% team damage)
    for (const e of sim.enemies) {
      if (!e.paintTimer || e.paintTimer <= 0) continue;
      const tx = Math.round(e.x), ty = Math.round(e.y), r = e.radius + 14;
      ctx.fillStyle = '#f43f5e';
      ctx.fillRect(tx - r, ty - 2, 8, 4);
      ctx.fillRect(tx + r - 8, ty - 2, 8, 4);
      ctx.fillRect(tx - 2, ty - r, 4, 8);
      ctx.fillRect(tx - 2, ty + r - 8, 4, 8);
    }
    // v0.5.0 Blitz Tank Siege Loadout Reticle (Orange Crosshair for MORTAR vs Cyan Diamond Brackets for AA MISSILE)
    for (const p of sim.players) {
      if (!p.alive || p.vehicle !== 'tank') continue;
      const isAa = p.tankLoadout === 'tank_aa';
      if (p.siegeMode > 0 || isAa) {
        const dist = p.siegeMode === 2 ? 240 : 170;
        const rx = Math.round(p.x + Math.cos(p.aimAngle || -Math.PI * 0.5) * dist);
        const ry = Math.round(p.y + Math.sin(p.aimAngle || -Math.PI * 0.5) * dist);
        ctx.save();
        ctx.translate(rx, ry);
        if (isAa) {
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(0, -16); ctx.lineTo(16, 0); ctx.lineTo(0, 16); ctx.lineTo(-16, 0); ctx.closePath();
          ctx.stroke();
          ctx.fillStyle = '#bae6fd';
          ctx.fillRect(-2, -2, 4, 4);
        } else {
          ctx.strokeStyle = '#fb923c';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(0, 0, 14, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = '#fde047';
          ctx.fillRect(-10, -1, 20, 2);
          ctx.fillRect(-1, -10, 2, 20);
        }
        ctx.restore();
      }
    }
  }

    _drawSmoke(ctx, sim, ox, oy, W, H) {
    if (!sim.smoke || !sim.smoke.length) return;
    const smokeSpr = this.atlas.fireballs[5];
    for (const sm of sim.smoke) {
      if (sm.x < ox - 60 || sm.x > ox + W + 60 || sm.y < oy - 60 || sm.y > oy + H + 60) continue;
      const alpha = clamp((sm.life / Math.max(0.1, sm.maxLife || 1)) * 0.65, 0, 0.65);
      const sz = Math.round((sm.r || 18) * 2.4);
      ctx.save();
      ctx.globalAlpha = alpha;
      if (smokeSpr) ctx.drawImage(smokeSpr, Math.round(sm.x - sz * 0.5), Math.round(sm.y - sz * 0.5), sz, sz);
      ctx.restore();
    }
  }

  // ===========================================================================
  // 7. 4-LAYER PARABOLIC SIEGE MORTAR + RAIDEN WEAPON ARCHETYPE PROJECTILES
  // ===========================================================================
  _drawMortarGroundLayer(ctx, sim) {
    for (const pr of sim.projectiles) {
      const isCluster = pr.isClusterCanister || pr.kind === 'cluster_canister';
      if (!(pr.isMortar || pr.kind === 'mortar' || isCluster)) continue;
      const u = clamp(pr.arcT != null ? pr.arcT : (pr.u || 0), 0, 1);
      const peak = Math.max(1, pr.peakH || pr.peakZ || 95);
      const z = pr.z != null ? pr.z : (4 * peak * u * (1 - u));
      const tx = Math.round(pr.targetX != null ? pr.targetX : pr.tx);
      const ty = Math.round(pr.targetY != null ? pr.targetY : pr.ty);
      const sr = Math.round(pr.splashR || pr.blastR || pr.splash || 120);
      const pCol = isCluster ? '#c084fc' : (PLAYER_COLORS[(pr.ownerSlot || 0) % PLAYER_COLORS.length] || '#fb923c');

      // Layer 1: Ground Target Impact Reticle (pulsing dashed pixel ring + shrinking lock ring + crosshairs)
      ctx.save();
      ctx.translate(tx, ty);
      ctx.strokeStyle = pCol;
      ctx.globalAlpha = 0.50 + 0.42 * u;
      ctx.lineWidth = 3;
      ctx.setLineDash([12, 8]);
      ctx.beginPath(); ctx.arc(0, 0, sr, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      // Closing inner impact ring
      const innerR = Math.max(8, Math.round(sr * (1 - u)));
      ctx.strokeStyle = u > 0.72 ? '#fef08a' : '#fb923c';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 0, innerR, 0, Math.PI * 2); ctx.stroke();
      // Pixel crosshair ticks at impact center
      ctx.fillStyle = u > 0.72 ? '#ffffff' : '#fde047';
      ctx.fillRect(-10, -2, 20, 4);
      ctx.fillRect(-2, -10, 4, 20);
      ctx.restore();

      // Layer 2: Bayer-Dithered Ground Shadow at true (pr.x, pr.y), shrinking at apex
      if (this.atlas.sprites.ditherShadow) {
        const shScale = Math.max(0.42, 1 - 0.38 * (z / peak));
        const sw = Math.round(30 * shScale), sh = Math.round(18 * shScale);
        ctx.save();
        ctx.globalAlpha = clamp(0.85 - 0.35 * (z / peak), 0.35, 0.85);
        ctx.drawImage(this.atlas.sprites.ditherShadow, Math.round(pr.x - sw * 0.5), Math.round(pr.y - sh * 0.5), sw, sh);
        ctx.restore();
      }
    }
  }

  _drawProjectiles(ctx, sim) {
    const orbFrame = Math.floor(sim.time * 12) & 1;

    for (const pr of sim.projectiles) {
      // Layer 3 of Parabolic Siege Mortar: Airborne pixel shell + rising/falling arc smoke puffs
      if (pr.isMortar || pr.kind === 'mortar') {
        const u = clamp(pr.arcT != null ? pr.arcT : (pr.u || 0), 0, 1);
        const peak = Math.max(1, pr.peakH || pr.peakZ || 95);
        const z = pr.z != null ? pr.z : (4 * peak * u * (1 - u));
        const sx = pr.startX != null ? pr.startX : pr.sx;
        const sy = pr.startY != null ? pr.startY : pr.sy;
        const tx = pr.targetX != null ? pr.targetX : pr.tx;
        const ty = pr.targetY != null ? pr.targetY : pr.ty;

        // Pixel smoke trail puffs along parabolic arc behind shell
        for (let k = 1; k <= 4; k++) {
          const pu = Math.max(0, u - k * 0.045);
          if (pu <= 0.01) continue;
          const px = Math.round(sx + (tx - sx) * pu);
          const py = Math.round(sy + (ty - sy) * pu - 4 * peak * pu * (1 - pu));
          const ps = Math.max(4, 10 - k * 2);
          ctx.fillStyle = k === 1 ? '#facc15' : (k === 2 ? '#f97316' : '#4f5a6d');
          ctx.fillRect(px - (ps >> 1), py - (ps >> 1), ps, ps);
        }

        // Elevated airborne pixel mortar shell scaling with altitude
        const sScale = 1.6 + 1.1 * (z / peak);
        const spr = this.atlas.sprites.mortarShell;
        if (spr) {
          const dw = Math.round(spr.width * sScale);
          const dh = Math.round(spr.height * sScale);
          ctx.drawImage(spr, Math.round(pr.x - dw * 0.5), Math.round(pr.y - z - dh * 0.5), dw, dh);
        }
        continue;
      }

      const ang = Math.atan2(pr.vy, pr.vx);
      const x = Math.round(pr.x), y = Math.round(pr.y);

      if (!pr.fromPlayer) {
        if (pr.kind === 'missile' || pr.splash > 20) {
          this.atlas.drawStrip32(ctx, this.atlas.strips.enemyRocket, x, y, ang, 2);
        } else {
          const orb = this.atlas.sprites.enemyOrb[orbFrame];
          const sz = Math.max(18, Math.round((pr.radius || 6) * 3.0));
          ctx.drawImage(orb, Math.round(x - sz * 0.5), Math.round(y - sz * 0.5), sz, sz);
        }
      } else {
        // Player Raiden weapon archetypes (spread / pierce / chain) scaled by weaponLv (1..3)
        const lv = pr.weaponLv || 1;
        const lvScale = lv >= 3 ? 2.4 : (lv === 2 ? 2.15 : 1.9);
        if (pr.isClusterCanister || pr.kind === 'cluster_canister') {
          const u = clamp(pr.arcT != null ? pr.arcT : 0.5, 0, 1);
          const z = pr.z != null ? pr.z : (4 * 110 * u * (1 - u));
          const sc = 1.6 + 0.9 * (z / 110);
          const spr = this.atlas.sprites.clusterCanister;
          if (spr) {
            const dw = Math.round(spr.width * sc), dh = Math.round(spr.height * sc);
            ctx.drawImage(spr, Math.round(x - dw * 0.5), Math.round(y - z - dh * 0.5), dw, dh);
          }
        } else if (pr.kind === 'cluster_bomblet') {
          const z = pr.z || 0;
          const spr = this.atlas.sprites.clusterBomblet;
          if (spr) ctx.drawImage(spr, x - 9, Math.round(y - z - 9), 18, 18);
        } else if (pr.kind === 'aa_missile') {
          const bx = -Math.cos(ang), by = -Math.sin(ang);
          for (let k = 1; k <= 4; k++) {
            const ps = Math.max(4, 12 - k * 2);
            ctx.fillStyle = k === 1 ? '#67e8f9' : (k === 2 ? '#e2e8f0' : '#64748b');
            ctx.fillRect(Math.round(x + bx * k * 9 - ps * 0.5), Math.round(y + by * k * 9 - ps * 0.5), ps, ps);
          }
          this.atlas.drawStripN(ctx, this.atlas.strips.aaMissile, x, y, ang, 2.2);
        } else if (pr.kind === 'siege_shell') {
          this.atlas.drawStrip32(ctx, this.atlas.strips.projSiege, x, y, ang, 2.2);
        } else if (pr.kind === 'missile' || pr.kind === 'hellfire' || pr.homing) {
          const bx = -Math.cos(ang), by = -Math.sin(ang);
          ctx.fillStyle = '#fde047';
          ctx.fillRect(Math.round(x + bx * 10) - 2, Math.round(y + by * 10) - 2, 4, 4);
          ctx.fillStyle = '#94a3b8';
          ctx.fillRect(Math.round(x + bx * 18) - 2, Math.round(y + by * 18) - 2, 4, 4);
          this.atlas.drawStrip32(ctx, this.atlas.strips.playerMissile, x, y, ang, 2);
        } else if (pr.archetype === 'pierce') {
          this.atlas.drawStrip32(ctx, this.atlas.strips.projPierce, x, y, ang, lvScale);
        } else if (pr.archetype === 'chain') {
          this.atlas.drawStrip32(ctx, this.atlas.strips.projChain, x, y, ang, lvScale);
        } else {
          this.atlas.drawStrip32(ctx, this.atlas.strips.projSpread, x, y, ang, lvScale);
        }
      }
    }
  }

  // ===========================================================================
  // 8. PIXEL VFX EVENTS (6-Frame Fireballs, Mortar Impact, Muzzle, Ricochet, Medals)
  // ===========================================================================
  _drawFxEvents(ctx, sim, groundOnlyPass = false) {
    for (const ev of this._fxList) {
      const isGroundEv = ev.kind === 'mortar_impact';
      if (groundOnlyPass !== isGroundEv) continue;

      const p = clamp(ev.age / Math.max(0.01, ev.dur), 0, 1);
      const x = Math.round(ev.x || 0), y = Math.round(ev.y || 0);

      if (ev.kind === 'mortar_impact') {
        // Layer 4 of Parabolic Siege Mortar: ground-plane concussive shockwave + dirt fountain + 6-frame fireball
        const maxR = ev.r || 120;
        const fIdx = Math.min(5, Math.floor(p * 6));
        const fb = this.atlas.fireballs[fIdx];
        // Multi-ring pixel shockwave
        ctx.save();
        ctx.strokeStyle = p < 0.35 ? '#fef08a' : '#fb923c';
        ctx.globalAlpha = (1 - p) * 0.85;
        ctx.lineWidth = Math.max(2, Math.round(6 * (1 - p)));
        ctx.beginPath(); ctx.arc(x, y, Math.round(maxR * (0.2 + p * 0.85)), 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = '#d94814';
        ctx.globalAlpha = (1 - p) * 0.55;
        ctx.beginPath(); ctx.arc(x, y, Math.round(maxR * (0.1 + p * 0.55)), 0, Math.PI * 2); ctx.stroke();
        // Vertical pixel dirt/shrapnel fountain
        ctx.globalAlpha = 1 - p;
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2 + 0.25;
          const dist = maxR * 0.65 * p;
          const lift = Math.sin(p * Math.PI) * 34;
          ctx.fillStyle = (k & 1) ? '#facc15' : '#697585';
          ctx.fillRect(Math.round(x + Math.cos(a) * dist) - 3, Math.round(y + Math.sin(a) * dist - lift) - 3, 6, 6);
        }
        ctx.restore();
        if (fb) {
          const sz = Math.round(maxR * 1.45);
          ctx.drawImage(fb, Math.round(x - sz * 0.5), Math.round(y - sz * 0.5), sz, sz);
        }
      } else if (ev.kind === 'boom' || ev.kind === 'collapse') {
        const fIdx = Math.min(5, Math.floor(p * 6));
        const fb = this.atlas.fireballs[fIdx];
        const sz = Math.round((ev.r || 42) * 2.3);
        if (fb) ctx.drawImage(fb, Math.round(x - sz * 0.5), Math.round(y - sz * 0.5), sz, sz);
      } else if (ev.kind === 'muzzle') {
        const spr = ev.heavy ? this.atlas.muzzles.heavy : (this.atlas.muzzles[ev.archetype] || this.atlas.muzzles.spread);
        if (spr) {
          const sz = ev.heavy ? 32 : (20 + (ev.weaponLv || 1) * 3);
          ctx.drawImage(spr, Math.round(x - sz * 0.5), Math.round(y - sz * 0.5), sz, sz);
        }
      } else if (ev.kind === 'ricochet') {
        // Directional pixel deflection sparks on Tank/Mech front armor!
        const baseA = (ev.angle != null ? ev.angle : -Math.PI * 0.5) + Math.PI;
        ctx.save();
        ctx.globalAlpha = 1 - p;
        for (let k = -2; k <= 2; k++) {
          const a = baseA + k * 0.34;
          const d = 8 + p * 36;
          ctx.fillStyle = (k === 0) ? '#ffffff' : '#fde047';
          ctx.fillRect(Math.round(x + Math.cos(a) * d) - 2, Math.round(y + Math.sin(a) * d) - 2, 4, 4);
        }
        ctx.restore();
      } else if (ev.kind === 'medal_collect') {
        // Pixel sparkle burst on medal pickup
        const col = ev.medalType === 'medal_miclus' ? '#e879f9' : (ev.medalType === 'medal_blue' ? '#38bdf8' : '#fde047');
        ctx.save();
        ctx.globalAlpha = 1 - p;
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2 + p * 1.4;
          const d = 6 + p * 38;
          ctx.fillStyle = (k & 1) ? '#ffffff' : col;
          ctx.fillRect(Math.round(x + Math.cos(a) * d) - 2, Math.round(y + Math.sin(a) * d) - 2, 4, 4);
        }
        ctx.restore();
      } else if (ev.kind === 'blackout') {
        const r = Math.round((ev.r || 420) * (0.15 + p * 0.85));
        ctx.save();
        ctx.strokeStyle = '#38bdf8';
        ctx.globalAlpha = (1 - p) * 0.85;
        ctx.lineWidth = Math.max(2, Math.round(6 * (1 - p)));
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      } else if (ev.kind === 'boss_phase') {
        const r = Math.round((ev.r || 240) * (0.12 + p * 0.92));
        ctx.save();
        ctx.strokeStyle = p < 0.4 ? '#fef08a' : '#f43f5e';
        ctx.globalAlpha = (1 - p) * 0.92;
        ctx.lineWidth = Math.max(3, Math.round(10 * (1 - p)));
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
        for (let k = 0; k < 12; k++) {
          const a = (k / 12) * Math.PI * 2 + p * 1.1;
          const d = r * 0.85;
          ctx.fillStyle = (k & 1) ? '#fde047' : '#f43f5e';
          ctx.fillRect(Math.round(x + Math.cos(a) * d) - 3, Math.round(y + Math.sin(a) * d) - 3, 6, 6);
        }
        ctx.restore();
      } else if (ev.kind === 'super_cluster_split') {
        const r = Math.round((ev.r || 140) * (0.15 + p * 0.85));
        ctx.save();
        ctx.strokeStyle = '#c084fc';
        ctx.globalAlpha = (1 - p) * 0.9;
        ctx.lineWidth = Math.max(2, Math.round(7 * (1 - p)));
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
        for (let k = 0; k < 10; k++) {
          const a = (k / 10) * Math.PI * 2;
          ctx.fillStyle = (k & 1) ? '#ffffff' : '#fb923c';
          ctx.fillRect(Math.round(x + Math.cos(a) * r) - 3, Math.round(y + Math.sin(a) * r) - 3, 6, 6);
        }
        ctx.restore();
      } else if (ev.kind === 'train_chain') {
        const fIdx = Math.min(5, Math.floor(p * 6));
        const fb = this.atlas.fireballs[fIdx];
        const sz = Math.round((ev.r || 95) * 2.2);
        if (fb) ctx.drawImage(fb, Math.round(x - sz * 0.5), Math.round(y - sz * 0.5), sz, sz);
      } else if (ev.kind === 'supply_upgrade') {
        const r = Math.round(24 + p * 54);
        ctx.save();
        ctx.strokeStyle = '#67e8f9';
        ctx.globalAlpha = (1 - p) * 0.9;
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#facc15';
        ctx.fillRect(x - 10, Math.round(y - 20 - p * 26), 20, 4);
        ctx.restore();
      } else if (ev.kind === 'coolant_vent' || ev.kind === 'paint_det' || ev.kind === 'part_break' || ev.kind === 'siege_toggle' || ev.kind === 'alpha_strike') {
        const r = Math.round(20 + p * 52);
        ctx.save();
        ctx.strokeStyle = ev.kind === 'coolant_vent' ? '#bae6fd' : (ev.kind === 'paint_det' ? '#f43f5e' : '#fb923c');
        ctx.globalAlpha = (1 - p) * 0.85;
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }
    }
  }

  // ===== CACHED PRE-BAKED ADDITIVE LIGHTING (ZERO per-frame createRadialGradient) =====
  _drawAdditiveLighting(ctx, sim, ox, oy, W, H) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // M3 Sweeping Searchlights (disabled during transformer blackout!)
    if (sim.searchlights && sim.searchlights.length) {
      for (const sl of sim.searchlights) {
        if (sl.disabledTimer > 0 || sim.blackoutTimer > 0) continue;
        if (sl.y < oy - 360 || sl.y > oy + H + 360) continue;
        const cone = sl.alert > 0 ? this.lights.coneAlert : this.lights.coneWhite;
        ctx.save();
        ctx.translate(Math.round(sl.x), Math.round(sl.y));
        ctx.rotate(sl.angle || 0);
        ctx.globalAlpha = 0.72;
        ctx.drawImage(cone, 0, -cone.height * 0.5);
        ctx.restore();
      }
    }

    // Soft additive halos on explosions & players
    for (const ev of this._fxList) {
      if (ev.kind !== 'boom' && ev.kind !== 'mortar_impact') continue;
      const p = clamp(ev.age / Math.max(0.01, ev.dur), 0, 1);
      if (p < 0.65) {
        this._blitGlow(ctx, this.lights.orange, ev.x, ev.y, (ev.r || 42) * 1.4, (1 - p) * 0.42);
      }
    }
    for (const p of sim.players) {
      if (!p.alive) continue;
      this._blitGlow(ctx, this._pickGlow(PLAYER_COLORS[p.slot % 4]), p.x, p.y, 38, 0.20);
    }

    ctx.restore();
  }

  // ===========================================================================
  // 9. NATIVE-DPR TACTICAL OVERLAYS (HP BARS, POPUPS, ALLY ARROWS, MINIMAP)
  // ===========================================================================
  _drawDeferredHudBars(ctx) {
    for (const b of this._hudBars) {
      if (b.badge) {
        ctx.save();
        ctx.font = '900 12px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(5, 8, 13, 0.85)';
        ctx.fillRect(b.x - 38, b.y - 11, 76, 16);
        ctx.fillStyle = b.color || '#fde047';
        ctx.fillText(b.badge, b.x, b.y + 1);
        ctx.restore();
      } else {
        this._drawHpBar(ctx, b.x, b.y, b.w, b.ratio, b.color, b.seg);
      }
    }
  }

  _drawPopups(ctx, sim, focus) {
    if (!sim.popups || !sim.popups.length) return;
    ctx.save();
    ctx.textAlign = 'center';
    for (const pop of sim.popups) {
      const a = clamp(pop.life / Math.max(0.1, pop.maxLife || 1), 0, 1);
      ctx.globalAlpha = a;
      ctx.font = '900 ' + (pop.big ? 15 : 12) + 'px system-ui, sans-serif';
      ctx.fillStyle = '#05080d';
      ctx.fillText(pop.text, pop.x + 1.5, pop.y + 1.5);
      ctx.fillStyle = pop.color || '#fde047';
      ctx.fillText(pop.text, pop.x, pop.y);
    }
    ctx.restore();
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
    const bossMarkers = [];
    for (const en of sim.enemies) {
      if (!en.isBoss && !en.isMiniBoss) continue;
      if (en.x < ox || en.x > ox + W || en.y < oy || en.y > oy + H) {
        const dx = en.x - this.camX, dy = en.y - this.camY;
        const bm = {
          id: en.id, x: en.x, y: en.y, dx, dy,
          dist: Math.round(Math.hypot(dx, dy)),
          hpFrac: clamp(en.hp / Math.max(1, en.maxHp), 0, 1),
          phase: en.phase || 1,
          name: en.isBoss ? sim.mission.bossName : sim.mission.miniBossName,
          label: en.isBoss ? ('BOSS P' + (en.phase || 1)) : 'MINI-BOSS',
          color: '#f43f5e',
          isBoss: !!en.isBoss,
          isMiniBoss: !!en.isMiniBoss,
        };
        bossMarkers.push(bm);
        targets.push(bm);
      }
    }
    this.lastBossMarkers = bossMarkers;
    if (!targets.length) return;
    const pad = 34;
    const cx = this.viewW * 0.5, cy = this.viewH * 0.5;
    const topInset = Math.max(pad, this._topHudSafeBottom() + 26);
    const isTouch = (typeof document !== 'undefined' && document.body && document.body.classList.contains('is-touch'));
    const bottomInset = isTouch ? 156 : 74;
    const off = targets.filter(t => t.x < ox || t.x > ox + W || t.y < oy || t.y > oy + H).slice(0, 5);
    for (const t of off) {
      const ang = Math.atan2(t.y - (oy + cy), t.x - (ox + cx));
      const rx = cx - pad, ry = cy - pad;
      const cos = Math.cos(ang), sin = Math.sin(ang);
      const k = Math.min(Math.abs(rx / (cos || 0.0001)), Math.abs(ry / (sin || 0.0001)));
      let ax = clamp(cx + cos * k, pad, this.viewW - pad);
      let ay = clamp(cy + sin * k, topInset, this.viewH - bottomInset);
      if (sin < -0.2 && ay < topInset) ay = topInset;
      // v0.5.0 QA P1-2 / P2-1: south-pointing markers go to the bottom strip instead of a flat
      // 156px touch inset (which parked them on the player on short screens). On touch screens the
      // marker sits ~36px above the bottom between the sticks, and is lifted above a stick/button
      // only when its own X span overlaps that control. Desktop keeps it above the ability pills.
      if (sin > 0.2) {
        const isBossMark = !!(t.isBoss || t.isMiniBoss);
        const halfH = isBossMark ? 30 : 16;
        const halfW = isBossMark ? 72 : 18;
        const placed = this._placeSouthMarker(ax, halfW, halfH, isTouch, sim, focusSlot);
        ax = placed.x; ay = placed.y;
      }

      if (t.isBoss || t.isMiniBoss) {
        ctx.save();
        ctx.translate(ax, ay);
        ctx.save();
        ctx.rotate(ang);
        ctx.fillStyle = '#f43f5e';
        ctx.strokeStyle = '#05080d';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(22, 0); ctx.lineTo(-10, -14); ctx.lineTo(-4, 0); ctx.lineTo(-10, 14);
        ctx.closePath();
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#fde047';
        ctx.beginPath();
        ctx.moveTo(13, 0); ctx.lineTo(-3, -6); ctx.lineTo(-3, 6);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        const bx = ax < this.viewW * 0.5 ? 36 : -36;
        const by = ay < topInset + 22 ? 22 : -22;
        const pw = 66, ph = 22;
        ctx.fillStyle = 'rgba(9, 13, 20, 0.92)';
        ctx.strokeStyle = '#f43f5e';
        ctx.lineWidth = 2;
        ctx.fillRect(bx - pw * 0.5, by - ph * 0.5, pw, ph);
        ctx.strokeRect(bx - pw * 0.5, by - ph * 0.5, pw, ph);
        ctx.fillStyle = '#fde047';
        ctx.font = '900 10px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(t.isBoss ? ('BOSS P' + (t.phase || 1)) : 'MINI-BOSS', bx, by - 3);
        const hpW = pw - 10;
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(bx - hpW * 0.5, by + 4, hpW, 4);
        ctx.fillStyle = '#f43f5e';
        ctx.fillRect(bx - hpW * 0.5, by + 4, Math.round(hpW * clamp(t.hpFrac || 0, 0, 1)), 4);
        ctx.restore();
      } else {
        ctx.save();
        ctx.translate(ax, ay);
        ctx.rotate(ang);
        ctx.fillStyle = t.color; ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.moveTo(16, 0); ctx.lineTo(-10, -11); ctx.lineTo(-5, 0); ctx.lineTo(-10, 11); ctx.closePath();
        ctx.fill(); ctx.stroke();
        ctx.restore();
      }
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
      ctx.fillStyle = e.isBoss ? '#f43f5e' : (e.isMiniBoss ? '#fb923c' : (e.type === 'convoy' ? '#facc15' : '#ef4444'));
      ctx.beginPath(); ctx.arc(e.x * sx, e.y * sy, e.isBoss ? 5 : (e.isMiniBoss ? 3.5 : 2.2), 0, Math.PI * 2); ctx.fill();
    }

    for (const p of sim.players) {
      if (!p.alive) continue;
      ctx.fillStyle = PLAYER_COLORS[p.slot] || p.color;
      ctx.beginPath(); ctx.arc(p.x * sx, p.y * sy, p.slot === focusSlot ? 4.5 : 3.5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
    }
  }

  // ===========================================================================
  // v0.5.0 SET-PIECES: HORIZONTAL RAIL BRIDGES & 6-CAR ARMORED TRAINS
  // ===========================================================================
  _drawRailBridges(ctx, sim, ox, oy, W, H) {
    if (!sim.railBridges || !sim.railBridges.length) return;
    const t = sim.time || 0;
    for (const rb of sim.railBridges) {
      if (rb.y + rb.h < oy - 80 || rb.y > oy + H + 80) continue;
      const x = Math.round(rb.x), y = Math.round(rb.y), w = Math.round(rb.w), h = Math.round(rb.h);
      const railY = Math.round(rb.railY != null ? rb.railY : (y + h * 0.5));

      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(x, y + h, w, 8);
      ctx.fillStyle = '#242933';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#1b1f27';
      const xStart = Math.max(x, Math.floor(ox / 16) * 16);
      const xEnd = Math.min(x + w, ox + W + 16);
      for (let gx = xStart; gx < xEnd; gx += 16) {
        ctx.fillRect(gx + 2, y + 10, 6, 4);
        ctx.fillRect(gx + 8, y + h - 16, 6, 4);
      }

      if (rb.underpassX != null) {
        const ux = Math.round(rb.underpassX);
        const uw = Math.round(rb.underpassW || 130);
        ctx.fillStyle = this.patterns.asphalt || '#1e293b';
        ctx.fillRect(ux, y - 6, uw, h + 12);
        for (let sx = ux; sx < ux + uw; sx += 16) {
          ctx.fillStyle = ((sx >> 4) & 1) ? '#facc15' : '#0b1017';
          ctx.fillRect(sx, y - 4, 10, 6);
          ctx.fillRect(sx, y + h - 2, 10, 6);
        }
        ctx.fillStyle = 'rgba(250, 204, 21, 0.45)';
        const midX = ux + (uw >> 1);
        ctx.fillRect(midX - 3, y + 12, 6, h - 24);
      }

      ctx.fillStyle = '#3b2f26';
      for (let tx = xStart; tx < xEnd; tx += 14) {
        ctx.fillRect(tx, railY - 22, 6, 44);
        ctx.fillStyle = '#524236';
        ctx.fillRect(tx, railY - 22, 2, 44);
        ctx.fillStyle = '#3b2f26';
      }

      for (const ry of [railY - 15, railY + 11]) {
        ctx.fillStyle = '#090c11';
        ctx.fillRect(x, ry - 1, w, 6);
        ctx.fillStyle = '#64748b';
        ctx.fillRect(x, ry, w, 4);
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(x, ry, w, 2);
      }

      for (const gy of [y, y + h - 10]) {
        ctx.fillStyle = '#090c11';
        ctx.fillRect(x, gy, w, 10);
        ctx.fillStyle = '#475569';
        ctx.fillRect(x, gy + 2, w, 6);
        ctx.fillStyle = '#94a3b8';
        for (let rx = xStart; rx < xEnd; rx += 24) {
          ctx.fillRect(rx, gy + 2, 10, 2);
        }
      }

      const warn = (rb.warningTimer || 0) > 0;
      const blink = (Math.floor(t * 10 + (rb.beaconPhase || 0)) & 1) === 0;
      for (let bx = Math.max(x + 120, Math.floor(ox / 320) * 320); bx < Math.min(x + w - 80, ox + W + 160); bx += 320) {
        for (const by of [y - 12, y + h + 4]) {
          ctx.fillStyle = '#090c11';
          ctx.fillRect(bx - 6, by, 12, 10);
          ctx.fillStyle = warn ? (blink ? '#ef4444' : '#facc15') : '#475569';
          ctx.fillRect(bx - 4, by + 2, 8, 6);
          if (warn && blink) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(bx - 2, by + 3, 4, 3);
          }
        }
      }
    }
  }

  _drawTrains(ctx, sim, ox, oy, W, H) {
    if (!sim.trains || !sim.trains.length) return;
    if (!this.atlas._trainBaked) this.atlas._bakeTrainSprites();
    const carsMap = this.atlas.sprites.trainCars;
    const t = sim.time || 0;

    for (const tr of sim.trains) {
      if (!tr.active || !tr.cars) continue;
      const flip = (tr.dir || 1) < 0;

      ctx.fillStyle = '#1e293b';
      for (let i = 0; i < tr.cars.length - 1; i++) {
        const a = tr.cars[i], b = tr.cars[i + 1];
        if (a.hp <= 0 && b.hp <= 0) continue;
        const cx = Math.round((a.x + b.x) * 0.5);
        const cy = Math.round((a.y + b.y) * 0.5);
        ctx.fillRect(cx - 10, cy - 5, 20, 10);
      }

      for (const car of tr.cars) {
        if (car.x + car.w < ox - 80 || car.x - car.w > ox + W + 80) continue;
        const x = Math.round(car.x), y = Math.round(car.y);
        const breached = car.hp <= 0 || car.state === 'breached';
        const damaged = !breached && (car.state === 'damaged' || car.hp < (car.maxHp || 1) * 0.55);
        const mode = breached ? 'breached' : (damaged ? 'damaged' : 'ok');

        if (!breached) {
          ctx.fillStyle = 'rgba(0,0,0,0.45)';
          ctx.fillRect(Math.round(x - car.w * 0.5) + 4, Math.round(y - car.h * 0.5) + 6, car.w, car.h);
        }

        const entry = (carsMap && (carsMap[car.kind] || carsMap.twin)) || null;
        const spr = entry && entry[mode];
        if (spr) {
          ctx.save();
          ctx.translate(x, y);
          if (flip) ctx.scale(-1, 1);
          ctx.drawImage(spr, -Math.round(car.w * 0.5), -Math.round(car.h * 0.5), car.w, car.h);
          ctx.restore();
        } else {
          ctx.fillStyle = breached ? '#1f242c' : '#475569';
          ctx.fillRect(Math.round(x - car.w * 0.5), Math.round(y - car.h * 0.5), car.w, car.h);
        }

        if (!breached) {
          const tang = car.turretAngle != null ? car.turretAngle : Math.PI * 0.5;
          if (car.kind === 'twin' || car.kind === 'turret') {
            this.atlas.drawStripN(ctx, this.atlas.strips.trainTurretTwin, x, y, tang, 2);
          } else if (car.kind === 'flak') {
            this.atlas.drawStripN(ctx, this.atlas.strips.trainTurretFlak, x, y, tang, 2);
          } else if (car.kind === 'heavy' || car.kind === 'railgun') {
            this.atlas.drawStripN(ctx, this.atlas.strips.trainTurretRail, x, y, tang, 2);
          } else if (car.kind === 'loco') {
            const pf = Math.floor(t * 9) & 3;
            const sx = x + (flip ? -18 : 18);
            ctx.fillStyle = pf < 2 ? '#94a3b8' : '#475569';
            ctx.fillRect(sx - 5 - (flip ? -pf * 4 : pf * 4), y - 10 - pf * 3, 10 + pf * 2, 10);
          } else if (car.kind === 'supply') {
            if ((Math.floor(t * 8) & 1) === 0) {
              ctx.fillStyle = '#fde047';
              ctx.fillRect(x - 6, y - 6, 12, 12);
            }
          }

          if (car.hp < car.maxHp) {
            this._hudBars.push({
              x, y: y - Math.round(car.h * 0.5) - 10, w: 68,
              ratio: car.hp / Math.max(1, car.maxHp),
              color: car.kind === 'supply' ? '#facc15' : '#f43f5e',
              seg: false
            });
          }
        }
      }
    }
  }

  _drawActiveBeams(ctx, sim) {
    if (!sim.activeBeams || !sim.activeBeams.length) return;
    const t = sim.time || 0;
    for (const bm of sim.activeBeams) {
      const len = bm.length || 900;
      const w = bm.width || 56;
      const frac = clamp((bm.rem != null && bm.dur) ? (bm.rem / bm.dur) : 1, 0, 1);
      const pulse = 0.88 + 0.16 * Math.sin(t * 36);
      const effW = Math.max(12, Math.round(w * pulse * (frac < 0.15 ? frac / 0.15 : 1)));

      ctx.save();
      ctx.translate(Math.round(bm.x), Math.round(bm.y));
      ctx.rotate(bm.angle || -Math.PI * 0.5);

      ctx.globalAlpha = 0.42;
      ctx.fillStyle = '#0ea5e9';
      ctx.fillRect(16, -(effW >> 1) - 6, len - 16, effW + 12);

      ctx.globalAlpha = 0.85;
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(18, -(effW >> 1), len - 18, effW);

      const coreW = Math.max(6, Math.round(effW * 0.48));
      ctx.globalAlpha = 1.0;
      ctx.fillStyle = '#e0f2fe';
      ctx.fillRect(20, -(coreW >> 1), len - 20, coreW);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(20, -(coreW >> 2), len - 20, Math.max(4, coreW >> 1));

      ctx.fillStyle = '#fde047';
      const shift = Math.floor(t * 40) % 48;
      for (let bx = 36 + shift; bx < len - 24; bx += 48) {
        const side = ((bx >> 4) & 1) ? 1 : -1;
        ctx.fillRect(bx, side * ((effW >> 1) - 2), 14, 4);
        ctx.fillRect(bx + 10, side * ((effW >> 1) + 4), 8, 4);
      }

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(10, -(effW >> 1) - 4, 16, effW + 8);
      ctx.fillStyle = '#67e8f9';
      ctx.fillRect(4, -(effW >> 1) - 8, 12, effW + 16);
      ctx.restore();
    }
  }

  _drawClutterCasings(ctx, sim, ox, oy, W, H) {
    if (!sim.clutter || !sim.clutter.casings || !sim.clutter.casings.length) return;
    const frames = this.atlas.sprites.casingFrames;
    for (const c of sim.clutter.casings) {
      if (c.x < ox - 30 || c.x > ox + W + 30 || c.y < oy - 30 || c.y > oy + H + 30) continue;
      const x = Math.round(c.x), gy = Math.round(c.y);
      const y = Math.round(c.y - (c.z || 0));
      ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
      ctx.fillRect(x - 4, gy - 2, 8, 4);
      if (frames && frames.length) {
        const fIdx = Math.abs(Math.floor((c.angle || 0) * 2.5)) & 3;
        ctx.drawImage(frames[fIdx], x - 6, y - 8, 12, 15);
      } else {
        ctx.fillStyle = '#facc15';
        ctx.fillRect(x - 3, y - 5, 6, 10);
      }
    }
  }

  _drawClutterCrashes(ctx, sim, ox, oy, W, H) {
    if (!sim.clutter || !sim.clutter.crashes || !sim.clutter.crashes.length) return;
    for (const cr of sim.clutter.crashes) {
      if (cr.x < ox - 60 || cr.x > ox + W + 60 || cr.y < oy - 60 || cr.y > oy + H + 60) continue;
      const x = Math.round(cr.x), gy = Math.round(cr.y);
      const z = cr.z || 0;
      const y = Math.round(cr.y - z);
      const ang = cr.angle || 0;

      if (this.atlas.sprites.ditherShadow) {
        const sw = Math.max(16, Math.round(38 * Math.max(0.4, 1 - z / 120)));
        ctx.drawImage(this.atlas.sprites.ditherShadow, x - (sw >> 1), gy - 8, sw, 16);
      }
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(Math.round(x - Math.cos(ang) * 14) - 5, Math.round(y - Math.sin(ang) * 14) - 5, 10, 10);
      ctx.fillStyle = '#f97316';
      ctx.fillRect(Math.round(x - Math.cos(ang) * 8) - 4, Math.round(y - Math.sin(ang) * 8) - 4, 8, 8);

      const sc = Math.max(1.0, 1.8 * (0.65 + 0.35 * clamp(z / 80, 0, 1)));
      if (this.atlas.strips.enemyGunship) {
        this.atlas.drawStrip32(ctx, this.atlas.strips.enemyGunship, x, y, ang, sc);
      } else {
        ctx.fillStyle = cr.color || '#f43f5e';
        ctx.fillRect(x - 10, y - 8, 20, 16);
      }
      const wx = Math.round(x + Math.cos(ang * 2.1) * 16);
      const wy = Math.round(y + Math.sin(ang * 2.1) * 12);
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(wx - 4, wy - 2, 8, 4);
    }
  }

  _syncV05Hud(sim, focus) {
    if (typeof document === 'undefined' || !focus) return;
    const st = this._v05HudState;
    const charges = clamp(focus.specialCharges != null ? focus.specialCharges : 1, 0, 3);
    const maxC = focus.maxSpecialCharges || 3;
    const specReady = focus.specialCd <= 0 || charges > 0;

    const pipKey = charges + ':' + maxC + ':' + (specReady ? 1 : 0);
    if (st.pipKey !== pipKey) {
      st.pipKey = pipKey;
      const wrap = document.getElementById('specPillWrap');
      if (wrap) wrap.classList.toggle('ready', specReady);
      for (const id of ['specPips', 'tSpecPips']) {
        const el = document.getElementById(id);
        if (!el) continue;
        const kids = el.children;
        for (let i = 0; i < kids.length; i++) {
          kids[i].classList.toggle('filled', i < charges);
        }
      }
    }

    const isTank = focus.vehicle === 'tank';
    const loadout = focus.tankLoadout || 'tank_mortar';
    const isAa = loadout === 'tank_aa';
    const loKey = (isTank ? '1' : '0') + ':' + loadout;
    if (st.loKey !== loKey) {
      st.loKey = loKey;
      const btn = document.getElementById('tankLoadoutBtn');
      if (btn) {
        btn.style.display = isTank ? 'inline-block' : 'none';
        btn.classList.toggle('mode-aa', isAa);
        btn.textContent = isAa ? 'R: AA MISSILE [AIR]' : 'R: MORTAR [GND]';
      }
      const chip = document.getElementById('tankLoadoutChip');
      if (chip) {
        chip.classList.toggle('active', isTank);
        chip.classList.toggle('mode-aa', isAa);
        chip.textContent = isAa ? 'AA [AIR]' : 'MORTAR [GND]';
      }
      const pWrap = document.getElementById('pauseTankLoadoutWrap');
      if (pWrap) pWrap.classList.toggle('active', isTank);
      const pm = document.getElementById('pauseLoadoutMortar');
      const pa = document.getElementById('pauseLoadoutAa');
      if (pm) pm.classList.toggle('active', !isAa);
      if (pa) pa.classList.toggle('active', isAa);
    }

    const scrap = Math.floor(focus.scrap || 0);
    const ups = focus.upgrades || {};
    const ps = ups.phase_shield || 0;
    const tp = ups.turret_pod || 0;
    const mp = ups.missile_pod || 0;
    const scKey = scrap + ':' + ps + ':' + tp + ':' + mp;
    if (st.scKey !== scKey) {
      st.scKey = scKey;
      const scEl = document.getElementById('hudScrap');
      if (scEl) scEl.textContent = '⚙ SCRAP ' + scrap;
      const upEl = document.getElementById('hudUpgrades');
      if (upEl) {
        let h = '';
        if (ps > 0) h += '<span class="up-pip" style="border-color:#38bdf8;color:#38bdf8">SHD ' + ps + '</span>';
        if (tp > 0) h += '<span class="up-pip" style="border-color:#fbbf24;color:#fbbf24">TUR ' + tp + '</span>';
        if (mp > 0) h += '<span class="up-pip" style="border-color:#f97316;color:#f97316">A2G ' + mp + '</span>';
        upEl.innerHTML = h;
      }
    }
  }
}
