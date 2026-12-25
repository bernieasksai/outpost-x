'use strict';

// =============================================================================
// Outpost X v0.4.0 — Hi-Bit Pixel-Art Sprite & Tileset Baker (src/sprites.js)
// Pre-baked indexed-palette pixel-grid sprites, 5-7 tone military hex ramps,
// Bayer 4x4 dithering, NW specular bevels, rivets, and 32-angle crisp strips.
// Zero per-frame canvas allocations; boot bake target < 35 ms.
// =============================================================================

const PIXEL_BAYER4 = [
   0,  8,  2, 10,
  12,  4, 14,  6,
   3, 11,  1,  9,
  15,  7, 13,  5,
];

function _hexToU32(hex) {
  if (typeof hex === 'number') return hex >>> 0;
  const h = hex.charCodeAt(0) === 35 ? hex.slice(1) : hex;
  const n = parseInt(h, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

function _rgbaToU32(r, g, b, a) {
  return (((a & 255) << 24) | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255)) >>> 0;
}

function _ramp(hexArr) {
  return hexArr.map(_hexToU32);
}

// Unified 7-tone hue-shifted military pixel-art ramps (darkest outline -> hot glint)
const PIXEL_RAMPS = {
  olive:      _ramp(['#0c120e', '#1a2b1d', '#2b442e', '#436442', '#648857', '#90b476', '#c8e0ac']),
  gunmetal:   _ramp(['#0b1017', '#192230', '#2d3b50', '#485b76', '#6c82a1', '#9ab1d0', '#d8e8fa']),
  ochre:      _ramp(['#1b1008', '#38200d', '#633814', '#98591c', '#cc862a', '#f2b84a', '#fde48c']),
  crimson:    _ramp(['#19070c', '#391019', '#611924', '#8e2632', '#bc3e46', '#e26a6a', '#f9ada5']),
  naval:      _ramp(['#08101c', '#13243b', '#1e3c60', '#2e5986', '#4a7eb0', '#79add9', '#bce0f7']),
  violet:     _ramp(['#120c22', '#261a44', '#412c70', '#6344a0', '#8b68cc', '#b698f0', '#e0d2fc']),
  concrete:   _ramp(['#0e1217', '#212730', '#353e4a', '#4d5866', '#697585', '#8b98a8', '#b7c4d2']),
  asphalt:    _ramp(['#090c11', '#141921', '#1f2631', '#2c3543', '#3c4758', '#526074', '#728298']),
  rust:       _ramp(['#170d09', '#2e1a12', '#4c2b1c', '#6e3f28', '#965838', '#c0784e', '#e4a474']),
  foliage:    _ramp(['#07120c', '#0e2418', '#173a25', '#245435', '#377348', '#569660', '#84bd80']),
  scrub:      _ramp(['#12100a', '#242014', '#39331f', '#52492d', '#70643d', '#948654', '#bdaf74']),
  fire:       _ramp(['#1c0806', '#4f120b', '#992212', '#d94814', '#f97316', '#facc15', '#fffde0']),
  gold:       _ramp(['#261504', '#573208', '#8f550d', '#c78016', '#eab308', '#fde047', '#fffce0']),
  cyan:       _ramp(['#061824', '#0c334a', '#145578', '#1e7eab', '#38bdf8', '#7dd3fc', '#e0f7ff']),
  purple:     _ramp(['#180926', '#33144f', '#542180', '#7e36b8', '#a855f7', '#d8b4fe', '#f5e8ff']),
  smoke:      _ramp(['#080a0e', '#141820', '#232934', '#363f4e', '#4f5a6d', '#6f7c91', '#97a4b8']),
  waterC:     _ramp(['#071828', '#0c2740', '#123a5c', '#1a527a', '#2a729c', '#5ca6c8', '#c8ecfa']),
  waterR:     _ramp(['#120e0c', '#1f1713', '#30221a', '#483121', '#704524', '#b8682c', '#f5a64c']),
  waterM:     _ramp(['#080d16', '#101b2b', '#192b42', '#263f5e', '#3a5a7f', '#5c82aa', '#9cc0e0']),
  sand:       _ramp(['#1c1812', '#322b20', '#4c4232', '#6a5d46', '#8a7a5c', '#ad9c78', '#d2c39e']),
  shadow:     _rgbaToU32(6, 9, 14, 155),
  shadowSoft: _rgbaToU32(6, 9, 14, 95),
  white:      _hexToU32('#ffffff'),
  black:      _hexToU32('#06080c'),
  redHot:     _hexToU32('#ff3b5c'),
  yellowHot:  _hexToU32('#fde047'),
  orangeHot:  _hexToU32('#fb923c'),
};

// =============================================================================
// PixelSurface — Fast Uint32Array Integer Pixel Grid
// =============================================================================
class PixelSurface {
  constructor(w, h) {
    this.w = w | 0;
    this.h = h | 0;
    this.buf = new Uint32Array(this.w * this.h);
  }

  px(x, y, col) {
    x = x | 0; y = y | 0;
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    this.buf[y * this.w + x] = col;
  }

  getPx(x, y) {
    x = x | 0; y = y | 0;
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return 0;
    return this.buf[y * this.w + x];
  }

  rect(x, y, w, h, col) {
    const x0 = Math.max(0, x | 0);
    const y0 = Math.max(0, y | 0);
    const x1 = Math.min(this.w, (x + w) | 0);
    const y1 = Math.min(this.h, (y + h) | 0);
    for (let yy = y0; yy < y1; yy++) {
      const row = yy * this.w;
      for (let xx = x0; xx < x1; xx++) this.buf[row + xx] = col;
    }
  }

  ditherRect(x, y, w, h, colA, colB, ratio = 0.5) {
    const thresh = Math.round(ratio * 16);
    const x0 = Math.max(0, x | 0);
    const y0 = Math.max(0, y | 0);
    const x1 = Math.min(this.w, (x + w) | 0);
    const y1 = Math.min(this.h, (y + h) | 0);
    for (let yy = y0; yy < y1; yy++) {
      const row = yy * this.w;
      const by = (yy & 3) << 2;
      for (let xx = x0; xx < x1; xx++) {
        this.buf[row + xx] = PIXEL_BAYER4[by | (xx & 3)] < thresh ? colB : colA;
      }
    }
  }

  bevelRect(x, y, w, h, ramp, opts) {
    const o = opts || {};
    const fill = o.fill != null ? o.fill : ramp[3];
    const hi   = o.hi   != null ? o.hi   : ramp[5];
    const lo   = o.lo   != null ? o.lo   : ramp[1];
    const out  = o.out  != null ? o.out  : ramp[0];
    this.rect(x, y, w, h, fill);
    if (w > 2 && h > 2) {
      this.rect(x + 1, y + 1, w - 2, 1, hi);
      this.rect(x + 1, y + 1, 1, h - 2, hi);
      this.rect(x + 1, y + h - 2, w - 2, 1, lo);
      this.rect(x + w - 2, y + 1, 1, h - 2, lo);
    }
    if (!o.noBorder) {
      this.rect(x, y, w, 1, out);
      this.rect(x, y + h - 1, w, 1, out);
      this.rect(x, y, 1, h, out);
      this.rect(x + w - 1, y, 1, h, out);
    }
  }

  circle(cx, cy, r, col) {
    const r2 = r * r;
    const x0 = Math.max(0, Math.floor(cx - r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + r));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + r));
    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      const row = y * this.w;
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        if (dx * dx + dy * dy <= r2) this.buf[row + x] = col;
      }
    }
  }

  ditherCircle(cx, cy, r, colA, colB, ratio = 0.5) {
    const thresh = Math.round(ratio * 16);
    const r2 = r * r;
    const x0 = Math.max(0, Math.floor(cx - r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + r));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + r));
    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      const row = y * this.w;
      const by = (y & 3) << 2;
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        if (dx * dx + dy * dy <= r2) {
          const c = PIXEL_BAYER4[by | (x & 3)] < thresh ? colB : colA;
          if (c !== 0) this.buf[row + x] = c;
        }
      }
    }
  }

  ellipse(cx, cy, rx, ry, col, ditherRatio = 1) {
    const thresh = Math.round(ditherRatio * 16);
    const x0 = Math.max(0, Math.floor(cx - rx));
    const y0 = Math.max(0, Math.floor(cy - ry));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + rx));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + ry));
    for (let y = y0; y <= y1; y++) {
      const ny = (y - cy) / ry;
      const row = y * this.w;
      const by = (y & 3) << 2;
      for (let x = x0; x <= x1; x++) {
        const nx = (x - cx) / rx;
        if (nx * nx + ny * ny <= 1) {
          if (ditherRatio >= 1 || PIXEL_BAYER4[by | (x & 3)] < thresh) {
            this.buf[row + x] = col;
          }
        }
      }
    }
  }

  line(x0, y0, x1, y1, col) {
    x0 = Math.round(x0); y0 = Math.round(y0);
    x1 = Math.round(x1); y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
    const dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (let guard = 0; guard < 512; guard++) {
      this.px(x0, y0, col);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  poly(pts, col) {
    if (pts.length < 3) return;
    let minY = this.h, maxY = 0;
    for (const p of pts) {
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
    }
    minY = Math.max(0, Math.floor(minY));
    maxY = Math.min(this.h - 1, Math.ceil(maxY));
    const xs = [];
    for (let y = minY; y <= maxY; y++) {
      xs.length = 0;
      const fy = y + 0.5;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const yi = pts[i][1], yj = pts[j][1];
        if ((yi <= fy && yj > fy) || (yj <= fy && yi > fy)) {
          const xi = pts[i][0], xj = pts[j][0];
          xs.push(xi + (fy - yi) * (xj - xi) / (yj - yi));
        }
      }
      xs.sort((a, b) => a - b);
      const row = y * this.w;
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const x0 = Math.max(0, Math.floor(xs[k]));
        const x1 = Math.min(this.w - 1, Math.floor(xs[k + 1]));
        for (let x = x0; x <= x1; x++) this.buf[row + x] = col;
      }
    }
  }

  rivets(x, y, w, h, step, colDark, colLight) {
    for (let xx = x; xx < x + w; xx += step) {
      this.px(xx, y, colDark);
      if (colLight) this.px(xx, y - 1, colLight);
      this.px(xx, y + h - 1, colDark);
    }
  }

  outline(col) {
    const w = this.w, h = this.h;
    const src = new Uint32Array(this.buf);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        if ((src[row + x] >>> 24) !== 0) continue;
        if (
          (x > 0     && (src[row + x - 1] >>> 24) > 128) ||
          (x < w - 1 && (src[row + x + 1] >>> 24) > 128) ||
          (y > 0     && (src[row - w + x] >>> 24) > 128) ||
          (y < h - 1 && (src[row + w + x] >>> 24) > 128)
        ) {
          this.buf[row + x] = col;
        }
      }
    }
  }

  toCanvas() {
    const c = document.createElement('canvas');
    c.width = this.w;
    c.height = this.h;
    const g = c.getContext('2d');
    const img = g.createImageData(this.w, this.h);
    new Uint32Array(img.data.buffer).set(this.buf);
    g.putImageData(img, 0, 0);
    return c;
  }
}

// =============================================================================
// PixelAtlas — Pre-Bakes All Sprites, 32-Angle Strips, Tilesets & VFX Once
// =============================================================================
class PixelAtlas {
  constructor(ctx) {
    const t0 = (typeof performance !== 'undefined') ? performance.now() : Date.now();
    this.ctx = ctx;
    this.tiles = {};
    this.patterns = {};
    this.strips = {};
    this.sprites = {};
    this.fireballs = [];
    this.muzzles = {};
    this.craters = [];

    this._bakeTilesets();
    this._bakeTrees();
    this._bakePlayerSprites();
    this._bakeEnemySprites();
    this._bakeMiniBossSprites();
    this._bakeBossSprites();
    this._bakePickupsAndMedals();
    this._bakeProjectilesAndVfx();
    this._bakeBuildingProps();

    const t1 = (typeof performance !== 'undefined') ? performance.now() : Date.now();
    this.bakeMs = +(t1 - t0).toFixed(2);
  }

  // Bake a 32-angle horizontal sprite strip using crisp nearest-neighbor canvas blit
  _bakeStrip32(baseCanvas, pad = 4) {
    const frameW = Math.ceil(Math.hypot(baseCanvas.width, baseCanvas.height)) + pad;
    const S = (frameW & 1) ? frameW + 1 : frameW;
    const strip = document.createElement('canvas');
    strip.width = S * 32;
    strip.height = S;
    const g = strip.getContext('2d');
    g.imageSmoothingEnabled = false;
    const hw = baseCanvas.width * 0.5;
    const hh = baseCanvas.height * 0.5;
    const step = (Math.PI * 2) / 32;
    for (let i = 0; i < 32; i++) {
      g.save();
      g.translate(i * S + S * 0.5, S * 0.5);
      g.rotate(i * step);
      g.drawImage(baseCanvas, -Math.round(hw), -Math.round(hh));
      g.restore();
    }
    return { canvas: strip, frameW: S, frameH: S };
  }

  drawStrip32(ctx, strip, wx, wy, angle, scale = 2) {
    if (!strip) return;
    const idx = (((Math.round(angle * 32 / (Math.PI * 2))) & 31) + 32) & 31;
    const dw = strip.frameW * scale;
    const dh = strip.frameH * scale;
    ctx.drawImage(
      strip.canvas,
      idx * strip.frameW, 0, strip.frameW, strip.frameH,
      Math.round(wx - dw * 0.5), Math.round(wy - dh * 0.5), dw, dh
    );
  }

  // ---------------------------------------------------------------------------
  // 1. AUTHORED 32x32 / 48x48 PIXEL TERRAIN TILESETS
  // ---------------------------------------------------------------------------
  _makePatternFromSurface(surf, scale = 2) {
    const base = surf.toCanvas();
    const out = document.createElement('canvas');
    out.width = surf.w * scale;
    out.height = surf.h * scale;
    const g = out.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.drawImage(base, 0, 0, out.width, out.height);
    return { canvas: out, pattern: this.ctx.createPattern(out, 'repeat') };
  }

  _bakeTilesets() {
    const R = PIXEL_RAMPS;

    // 1. M1 Coastal — seamless 64x64 mottled olive-slate turf, micro-gravel & grass tufts (zero polka-dots!)
    {
      const s = new PixelSurface(64, 64);
      const rng = makeRng(4101);
      s.rect(0, 0, 64, 64, R.olive[1]);
      // Fine organic mottled pixel clusters (2x2..4x3)
      for (let i = 0; i < 340; i++) {
        const x = (rng() * 64) | 0, y = (rng() * 64) | 0;
        const t = rng();
        const col = t < 0.28 ? R.olive[0] : (t < 0.72 ? R.olive[2] : (t < 0.90 ? R.sand[1] : R.olive[3]));
        const pw = 1 + ((rng() * 3) | 0), ph = 1 + ((rng() * 2) | 0);
        for (let dy = 0; dy < ph; dy++)
          for (let dx = 0; dx < pw; dx++)
            s.px((x + dx) & 63, (y + dy) & 63, col);
      }
      // Subtle scattered pixel grass tufts & tiny pebbles
      for (let i = 0; i < 14; i++) {
        const x = (rng() * 64) | 0, y = (rng() * 64) | 0;
        s.px(x, y, R.foliage[3]);
        s.px((x + 63) & 63, (y + 63) & 63, R.foliage[4]);
        s.px((x + 1) & 63, (y + 63) & 63, R.foliage[2]);
      }
      const res = this._makePatternFromSurface(s, 2);
      this.tiles.coastal = res.canvas;
      this.patterns.coastal = res.pattern;
    }

    // 2. M2 Scorched Refinery — seamless 64x64 scorched rust-ochre earth, ash streaks & cracked dirt
    {
      const s = new PixelSurface(64, 64);
      const rng = makeRng(4202);
      s.rect(0, 0, 64, 64, R.rust[1]);
      for (let i = 0; i < 360; i++) {
        const x = (rng() * 64) | 0, y = (rng() * 64) | 0;
        const t = rng();
        const col = t < 0.26 ? R.rust[0] : (t < 0.68 ? R.rust[2] : (t < 0.88 ? R.sand[2] : R.sand[3]));
        const pw = 1 + ((rng() * 3) | 0), ph = 1 + ((rng() * 2) | 0);
        for (let dy = 0; dy < ph; dy++)
          for (let dx = 0; dx < pw; dx++)
            s.px((x + dx) & 63, (y + dy) & 63, col);
      }
      // Subtle jagged dry-earth fissure cracks
      s.line(8, 12, 16, 15, R.rust[0]); s.line(16, 15, 22, 13, R.rust[0]);
      s.line(38, 42, 46, 46, R.rust[0]); s.line(46, 46, 51, 44, R.rust[0]);
      const res = this._makePatternFromSurface(s, 2);
      this.tiles.refinery = res.canvas;
      this.patterns.refinery = res.pattern;
    }

    // 3. M3 Iron Citadel — dark fortified steel decking & concrete plates with rivets
    {
      const s = new PixelSurface(48, 48);
      const rng = makeRng(4303);
      s.rect(0, 0, 48, 48, R.gunmetal[1]);
      for (let ty = 0; ty < 48; ty += 24) {
        for (let tx = 0; tx < 48; tx += 24) {
          s.bevelRect(tx, ty, 24, 24, R.gunmetal, { fill: R.gunmetal[1], hi: R.gunmetal[2], lo: R.gunmetal[0], out: R.gunmetal[0] });
          s.px(tx + 3, ty + 3, R.gunmetal[3]);
          s.px(tx + 20, ty + 3, R.gunmetal[3]);
          s.px(tx + 3, ty + 20, R.gunmetal[0]);
          s.px(tx + 20, ty + 20, R.gunmetal[0]);
        }
      }
      for (let gx = 6; gx < 18; gx += 3) s.rect(gx, 8, 1, 8, R.gunmetal[0]);
      for (let i = 0; i < 65; i++) {
        const x = (rng() * 48) | 0, y = (rng() * 48) | 0;
        if (rng() < 0.5) s.px(x, y, R.gunmetal[2]);
      }
      const res = this._makePatternFromSurface(s, 2);
      this.tiles.citadel = res.canvas;
      this.patterns.citadel = res.pattern;
    }

    // 4. Industrial Concrete Plaza (32x32 tiled slabs with expansion joints & bolts)
    {
      const s = new PixelSurface(32, 32);
      const rng = makeRng(4404);
      s.bevelRect(0, 0, 16, 16, R.concrete, { fill: R.concrete[2], hi: R.concrete[3], lo: R.concrete[1], out: R.concrete[0] });
      s.bevelRect(16, 0, 16, 16, R.concrete, { fill: R.concrete[2], hi: R.concrete[3], lo: R.concrete[1], out: R.concrete[0] });
      s.bevelRect(0, 16, 16, 16, R.concrete, { fill: R.concrete[2], hi: R.concrete[3], lo: R.concrete[1], out: R.concrete[0] });
      s.bevelRect(16, 16, 16, 16, R.concrete, { fill: R.concrete[2], hi: R.concrete[3], lo: R.concrete[1], out: R.concrete[0] });
      for (let i = 0; i < 60; i++) {
        const x = (rng() * 32) | 0, y = (rng() * 32) | 0;
        s.px(x, y, rng() < 0.5 ? R.concrete[1] : R.concrete[3]);
      }
      const res = this._makePatternFromSurface(s, 2);
      this.tiles.concrete = res.canvas;
      this.patterns.concrete = res.pattern;
    }

    // 5. Weathered Asphalt Highway (32x32 aggregate + tar cracks)
    {
      const s = new PixelSurface(32, 32);
      const rng = makeRng(4505);
      s.rect(0, 0, 32, 32, R.asphalt[2]);
      for (let i = 0; i < 120; i++) {
        const x = (rng() * 32) | 0, y = (rng() * 32) | 0;
        const t = rng();
        s.px(x, y, t < 0.4 ? R.asphalt[1] : (t < 0.85 ? R.asphalt[3] : R.asphalt[4]));
      }
      s.line(4, 5, 10, 9, R.asphalt[0]);
      s.line(10, 9, 13, 14, R.asphalt[0]);
      const res = this._makePatternFromSurface(s, 2);
      this.tiles.asphalt = res.canvas;
      this.patterns.asphalt = res.pattern;
    }

    // 6. Rubble / Stage-3 Foundation Tile (32x32 crushed stone, rebar, soot)
    {
      const s = new PixelSurface(32, 32);
      const rng = makeRng(4606);
      s.rect(0, 0, 32, 32, R.concrete[0]);
      s.ditherRect(0, 0, 32, 32, R.concrete[0], R.concrete[1], 0.5);
      for (let i = 0; i < 42; i++) {
        const x = (rng() * 29) | 0, y = (rng() * 29) | 0;
        const rw = 2 + ((rng() * 4) | 0), rh = 2 + ((rng() * 3) | 0);
        const ci = 1 + ((rng() * 4) | 0);
        s.rect(x, y, rw, rh, R.concrete[ci]);
        s.px(x, y, R.concrete[Math.min(6, ci + 1)]);
      }
      s.line(4, 22, 12, 16, R.rust[4]);
      s.line(18, 6, 26, 11, R.rust[3]);
      const res = this._makePatternFromSurface(s, 2);
      this.tiles.rubble = res.canvas;
      this.patterns.rubble = res.pattern;
    }

    // 7. Animated 3-frame Horizontal Ocean Wave Pixel Water (Raptor / Raiden style!)
    const bakeWater = (key, ramp) => {
      this.patterns[key] = [];
      for (let f = 0; f < 3; f++) {
        const s = new PixelSurface(48, 32);
        s.rect(0, 0, 48, 32, ramp[1]);
        const shift = f * 16;
        for (let y = 0; y < 32; y++) {
          const swell = Math.sin((y / 32) * Math.PI * 4);
          for (let x = 0; x < 48; x++) {
            const wx = (x + shift) % 48;
            const ripple = Math.sin((wx / 48) * Math.PI * 2 + Math.sin(y * 0.4) * 1.1) + swell * 0.7;
            const b = PIXEL_BAYER4[((y & 3) << 2) | (x & 3)];
            if (ripple < -0.65 && b < 11) s.px(x, y, ramp[0]);
            else if (ripple > 0.55 && b < 9) s.px(x, y, ramp[3]);
            else if (b < 7) s.px(x, y, ramp[2]);
          }
        }
        // Crisp horizontal pixel wave glints
        for (const [gx, gy, gl] of [[4, 5, 7], [26, 13, 9], [12, 22, 8], [34, 28, 6]]) {
          const xx = (gx + shift) % 48;
          for (let k = 0; k < gl; k++) s.px((xx + k) % 48, gy, (k > 1 && k < gl - 2) ? ramp[5] : ramp[4]);
        }
        this.patterns[key].push(this._makePatternFromSurface(s, 2).pattern);
      }
    };
    bakeWater('waterCoastal', R.waterC);
    bakeWater('waterRefinery', R.waterR);
    bakeWater('waterCitadel', R.waterM);
  }

  // ---------------------------------------------------------------------------
  // 2. PIXEL-ART TREES (Fixes _drawTrees so coastal pines & scrub visibly pop!)
  // ---------------------------------------------------------------------------
  _bakeTrees() {
    const R = PIXEL_RAMPS;
    const makeTree = (ramp, seed) => {
      const s = new PixelSurface(26, 26);
      const rng = makeRng(seed);
      // Drop shadow offset SE
      s.ellipse(15, 16, 9, 8, R.shadow, 0.75);
      // Trunk peeking slightly on SE
      s.rect(12, 13, 3, 5, R.rust[1]);
      // Layered pixel pine/canopy fronds (bottom dark -> mid -> sunlit NW crown)
      s.circle(12, 13, 9, ramp[1]);
      s.circle(12, 12, 8, ramp[2]);
      s.ditherCircle(11, 11, 7, ramp[2], ramp[3], 0.65);
      s.circle(10, 10, 5.5, ramp[3]);
      s.ditherCircle(9, 9, 4, ramp[4], ramp[5], 0.55);
      // Jagged pine needle clusters around rim
      for (let a = 0; a < 10; a++) {
        const ang = (a / 10) * Math.PI * 2 + rng() * 0.25;
        const bx = Math.round(12 + Math.cos(ang) * 8.5);
        const by = Math.round(12 + Math.sin(ang) * 8.5);
        s.px(bx, by, ang > Math.PI * 0.75 && ang < Math.PI * 1.75 ? ramp[4] : ramp[1]);
      }
      // Crisp sunlit crown highlight
      s.px(9, 8, ramp[6]);
      s.px(10, 8, ramp[5]);
      s.px(8, 9, ramp[5]);
      s.outline(ramp[0]);
      return s.toCanvas();
    };
    this.sprites.treeCoastal = makeTree(R.foliage, 5101);
    this.sprites.treeRefinery = makeTree(R.scrub, 5102);
    this.sprites.treeCitadel = makeTree(R.foliage, 5103);

    // Crushed tree stump & splintered trunk
    {
      const s = new PixelSurface(20, 20);
      s.ellipse(10, 11, 6, 4, R.shadowSoft, 0.75);
      s.line(4, 14, 15, 7, R.rust[2]);
      s.line(5, 15, 16, 8, R.rust[1]);
      s.circle(10, 10, 3, R.rust[3]);
      s.circle(10, 10, 1.5, R.sand[4]);
      s.px(6, 13, R.foliage[1]); s.px(14, 6, R.foliage[2]);
      s.outline(R.black);
      this.sprites.treeCrushed = s.toCanvas();
    }
  }

  // ---------------------------------------------------------------------------
  // 3. PLAYER VEHICLE PIXEL SPRITES (32-Angle Pre-Baked Strips, Facing +X East)
  // ---------------------------------------------------------------------------
  _bakePlayerSprites() {
    const R = PIXEL_RAMPS;

    // --- A. BLITZ TANK: Independent Hull (4 scrolling tread frames) + Outriggers + Turret ---
    this.strips.tankHull = [];
    for (let f = 0; f < 4; f++) {
      const s = new PixelSurface(34, 30);
      // Top & bottom caterpillar tracks (y: 2..8 and y: 21..27, x: 3..30)
      for (const ty of [2, 22]) {
        s.rect(3, ty, 28, 6, R.asphalt[1]);
        s.rect(3, ty, 28, 1, R.asphalt[0]);
        s.rect(3, ty + 5, 28, 1, R.asphalt[0]);
        // Scrolling tread cleats (4-frame phase!)
        for (let tx = 4 + f; tx < 30; tx += 4) {
          s.rect(tx, ty + 1, 2, 4, R.asphalt[4]);
          s.px(tx, ty + 1, R.asphalt[5]);
        }
        // Track fenders
        s.rect(5, ty === 2 ? 7 : 21, 24, 1, R.olive[2]);
      }
      // Armored olive-steel main chassis (x: 5..29, y: 7..23)
      s.bevelRect(5, 7, 24, 16, R.olive, { fill: R.olive[3], hi: R.olive[5], lo: R.olive[1], out: R.olive[0] });
      // Sloped front glacis plate (right side = front +X)
      s.ditherRect(22, 8, 6, 14, R.olive[4], R.olive[5], 0.55);
      s.rect(28, 9, 1, 12, R.olive[6]);
      // Front headlights
      s.rect(28, 9, 1, 2, R.gold[6]);
      s.rect(28, 19, 1, 2, R.gold[6]);
      // Rear engine deck louvers & twin exhausts (left side = rear -X)
      for (let ly = 10; ly <= 18; ly += 2) {
        s.rect(7, ly, 5, 1, R.olive[0]);
        s.rect(7, ly + 1, 5, 1, R.olive[2]);
      }
      s.rect(4, 10, 2, 2, R.rust[4]);
      s.rect(4, 18, 2, 2, R.rust[4]);
      // Rivets along side skirts
      s.rivets(8, 8, 18, 14, 4, R.olive[0], R.olive[6]);
      // Recessed turret ring
      s.circle(17, 15, 6, R.olive[1]);
      s.circle(17, 15, 5, R.olive[2]);
      s.outline(R.olive[0]);
      this.strips.tankHull.push(this._bakeStrip32(s.toCanvas(), 4));
    }

    // Tank Siege Mode Outrigger Stabilizers (drawn beneath hull when siegeMode > 0)
    {
      const s = new PixelSurface(44, 44);
      const drawLeg = (x0, y0, x1, y1) => {
        s.line(x0, y0, x1, y1, R.ochre[3]);
        s.line(x0, y0 - 1, x1, y1 - 1, R.ochre[5]);
        s.bevelRect(x1 - 3, y1 - 3, 6, 6, R.ochre, { fill: R.ochre[4], hi: R.ochre[6], lo: R.ochre[1], out: R.ochre[0] });
      };
      drawLeg(14, 14, 5, 5);
      drawLeg(30, 14, 39, 5);
      drawLeg(14, 30, 5, 39);
      drawLeg(30, 30, 39, 39);
      s.outline(R.black);
      this.strips.tankOutriggers = this._bakeStrip32(s.toCanvas(), 4);
    }

    // Tank Dozer Blade attachment (front +X)
    {
      const s = new PixelSurface(38, 30);
      s.bevelRect(31, 4, 5, 22, R.ochre, { fill: R.ochre[4], hi: R.ochre[6], lo: R.ochre[2], out: R.ochre[0] });
      // Hazard stripes
      for (let y = 6; y < 24; y += 4) s.rect(32, y, 3, 2, R.black);
      s.outline(R.black);
      this.strips.tankDozer = this._bakeStrip32(s.toCanvas(), 4);
    }

    // Tank Independent Turret (Single heavy cannon & Twin Barrel mod)
    const bakeTankTurret = (twin) => {
      const s = new PixelSurface(40, 22);
      // Barrel(s) extending toward +X from center (18, 11)
      if (twin) {
        for (const by of [7, 13]) {
          s.rect(20, by, 17, 3, R.olive[2]);
          s.rect(20, by, 17, 1, R.olive[5]);
          s.rect(20, by + 2, 17, 1, R.olive[0]);
          s.rect(35, by - 1, 3, 5, R.gunmetal[4]);
          s.px(36, by - 1, R.gunmetal[6]);
        }
      } else {
        s.rect(20, 9, 17, 4, R.olive[2]);
        s.rect(20, 9, 17, 1, R.olive[5]);
        s.rect(20, 12, 17, 1, R.olive[0]);
        // Muzzle brake
        s.rect(35, 8, 4, 6, R.gunmetal[4]);
        s.rect(35, 8, 4, 1, R.gunmetal[6]);
        s.rect(36, 10, 2, 2, R.gunmetal[1]);
      }
      // Gun mantlet
      s.bevelRect(19, 6, 4, 10, R.gunmetal, { fill: R.gunmetal[3], hi: R.gunmetal[5], lo: R.gunmetal[1], out: R.gunmetal[0] });
      // Hexagonal armored turret housing centered around (14, 11)
      s.bevelRect(8, 5, 13, 12, R.olive, { fill: R.olive[4], hi: R.olive[6], lo: R.olive[2], out: R.olive[0] });
      s.ditherRect(10, 7, 9, 8, R.olive[4], R.olive[5], 0.45);
      // Commander cupola hatch + glint
      s.circle(13, 9, 3, R.olive[2]);
      s.circle(13, 9, 2, R.olive[5]);
      s.px(12, 8, R.olive[6]);
      // Rear stowage rack
      s.rect(6, 7, 2, 8, R.olive[1]);
      s.px(7, 8, R.ochre[5]);
      s.outline(R.olive[0]);
      return this._bakeStrip32(s.toCanvas(), 4);
    };
    this.strips.tankTurret = bakeTankTurret(false);
    this.strips.tankTurretTwin = bakeTankTurret(true);

    // --- B. TIGER HELI (Apache/Tiger-Heli fuselage + separate 4-frame pixel rotor) ---
    {
      const s = new PixelSurface(38, 28);
      // Tail boom (rear -X)
      s.rect(3, 12, 13, 4, R.gunmetal[3]);
      s.rect(3, 12, 13, 1, R.gunmetal[5]);
      s.rect(3, 15, 13, 1, R.gunmetal[1]);
      // Tail fin & stabilizer
      s.rect(2, 8, 3, 12, R.gunmetal[4]);
      s.px(3, 8, R.gunmetal[6]);
      s.rect(1, 11, 2, 6, R.cyan[4]);
      // Stub weapon wings & rocket pods
      s.bevelRect(16, 3, 7, 22, R.gunmetal, { fill: R.gunmetal[3], hi: R.gunmetal[5], lo: R.gunmetal[1], out: R.gunmetal[0] });
      // Rocket pod tips
      s.rect(22, 4, 3, 4, R.ochre[4]); s.px(24, 5, R.redHot);
      s.rect(22, 20, 3, 4, R.ochre[4]); s.px(24, 21, R.redHot);
      // Main armored fuselage
      s.bevelRect(13, 9, 17, 10, R.gunmetal, { fill: R.gunmetal[4], hi: R.gunmetal[6], lo: R.gunmetal[2], out: R.gunmetal[0] });
      // Tapered nose & chin turret
      s.poly([[29, 9], [36, 12], [36, 16], [29, 19]], R.gunmetal[4]);
      s.line(29, 9, 36, 12, R.gunmetal[6]);
      s.rect(34, 13, 3, 2, R.asphalt[4]);
      // Tinted cyan armored cockpit canopy
      s.rect(23, 11, 8, 6, R.cyan[2]);
      s.rect(24, 11, 6, 3, R.cyan[4]);
      s.rect(26, 11, 3, 2, R.cyan[6]);
      // Twin turbine pods
      s.rect(15, 8, 7, 2, R.gunmetal[5]);
      s.rect(15, 18, 7, 2, R.gunmetal[2]);
      // Rotor mast hub
      s.circle(20, 14, 2.5, R.asphalt[5]);
      s.outline(R.gunmetal[0]);
      this.strips.heliBody = this._bakeStrip32(s.toCanvas(), 4);
    }
    // 4-frame spinning pixel rotor
    this.sprites.heliRotor = [];
    for (let f = 0; f < 4; f++) {
      const s = new PixelSurface(38, 38);
      const a0 = (f / 4) * (Math.PI * 0.5);
      // Faint dithered rotor blur disc
      s.ditherCircle(19, 19, 16, 0, _rgbaToU32(180, 210, 240, 55), 0.25);
      for (let b = 0; b < 4; b++) {
        const a = a0 + b * (Math.PI * 0.5);
        const x1 = Math.round(19 + Math.cos(a) * 17);
        const y1 = Math.round(19 + Math.sin(a) * 17);
        s.line(19, 19, x1, y1, R.asphalt[5]);
        s.px(x1, y1, R.gold[5]);
      }
      s.circle(19, 19, 2, R.gunmetal[6]);
      this.sprites.heliRotor.push(s.toCanvas());
    }

    // --- C. VALKYRIE VTOL (Raiden-inspired swept-wing strike jet) ---
    {
      const s = new PixelSurface(36, 34);
      // Swept main wings
      s.poly([[23, 17], [8, 2], [4, 5], [10, 17], [4, 29], [8, 32]], R.violet[3]);
      // Lit wing leading edges
      s.line(23, 16, 8, 2, R.violet[5]);
      s.line(22, 16, 8, 3, R.gunmetal[5]);
      s.line(23, 18, 8, 32, R.violet[1]);
      // Wingtip laser pods
      s.rect(7, 2, 7, 3, R.cyan[4]); s.px(13, 3, R.cyan[6]);
      s.rect(7, 29, 7, 3, R.cyan[4]); s.px(13, 30, R.cyan[6]);
      // Twin tail stabilizers
      s.poly([[11, 12], [3, 9], [3, 14], [11, 15]], R.gunmetal[4]);
      s.poly([[11, 22], [3, 25], [3, 20], [11, 19]], R.gunmetal[2]);
      // Sleek fuselage needle
      s.poly([[6, 13], [28, 14], [35, 17], [28, 20], [6, 21]], R.gunmetal[4]);
      s.line(8, 14, 34, 17, R.gunmetal[6]);
      // Glowing cyan canopy
      s.rect(19, 15, 8, 4, R.cyan[3]);
      s.rect(21, 15, 5, 2, R.cyan[6]);
      // Twin vector thruster nozzles
      s.rect(4, 13, 3, 3, R.asphalt[4]);
      s.rect(4, 18, 3, 3, R.asphalt[4]);
      s.px(4, 14, R.cyan[5]); s.px(4, 19, R.cyan[5]);
      s.outline(R.violet[0]);
      this.strips.vtolBody = this._bakeStrip32(s.toCanvas(), 4);
    }

    // --- D. TITAN MECH: Striding Pixel Legs (4 frames) + Rotating Armored Torso ---
    this.strips.mechLegs = [];
    const strides = [-4, 0, 4, 0];
    for (let f = 0; f < 4; f++) {
      const s = new PixelSurface(28, 28);
      const st = strides[f];
      // Left & right armored mech feet striding forward/back along X
      s.bevelRect(11 + st, 4, 8, 6, R.asphalt, { fill: R.asphalt[3], hi: R.asphalt[5], lo: R.asphalt[1], out: R.black });
      s.bevelRect(11 - st, 18, 8, 6, R.asphalt, { fill: R.asphalt[3], hi: R.asphalt[5], lo: R.asphalt[1], out: R.black });
      // Hydraulic knee struts
      s.rect(12, 9, 4, 10, R.gunmetal[2]);
      s.outline(R.black);
      this.strips.mechLegs.push(this._bakeStrip32(s.toCanvas(), 4));
    }
    const bakeMechTorso = (hot) => {
      const s = new PixelSurface(34, 34);
      // Twin autocannon weapon arms (top & bottom, extending +X)
      for (const ay of [3, 25]) {
        s.bevelRect(12, ay, 12, 6, R.gunmetal, { fill: R.gunmetal[3], hi: R.gunmetal[5], lo: R.gunmetal[1], out: R.gunmetal[0] });
        // Twin vulcan barrels
        s.rect(24, ay + 1, 9, 2, R.asphalt[5]);
        s.rect(24, ay + 4, 9, 2, R.asphalt[4]);
        s.px(32, ay + 1, R.ochre[6]);
      }
      // Broad armored ochre shoulders & missile racks
      s.bevelRect(7, 6, 16, 22, R.ochre, { fill: R.ochre[4], hi: R.ochre[6], lo: R.ochre[2], out: R.ochre[0] });
      // Shoulder rocket pod tips
      s.rect(19, 8, 3, 4, R.crimson[4]); s.px(21, 9, R.gold[6]);
      s.rect(19, 22, 3, 4, R.crimson[4]); s.px(21, 23, R.gold[6]);
      // Central cockpit head & glowing visor
      s.bevelRect(12, 12, 10, 10, R.ochre, { fill: R.ochre[5], hi: R.ochre[6], lo: R.ochre[2], out: R.ochre[0] });
      s.rect(20, 14, 2, 6, R.cyan[5]);
      s.px(21, 15, R.cyan[6]);
      // Rear reactor heat vents (glow red-orange when hot!)
      const vc = hot ? R.fire[5] : R.asphalt[1];
      const vh = hot ? R.fire[6] : R.rust[3];
      s.rect(8, 12, 3, 4, vc); s.px(9, 13, vh);
      s.rect(8, 18, 3, 4, vc); s.px(9, 19, vh);
      s.outline(R.ochre[0]);
      return this._bakeStrip32(s.toCanvas(), 4);
    };
    this.strips.mechTorso = bakeMechTorso(false);
    this.strips.mechTorsoHot = bakeMechTorso(true);
  }

  // ---------------------------------------------------------------------------
  // 4. ENEMY PIXEL SPRITES (32-Angle Pre-Baked Strips)
  // ---------------------------------------------------------------------------
  _bakeEnemySprites() {
    const R = PIXEL_RAMPS;

    // 1. Gunner Jeep
    {
      const s = new PixelSurface(24, 18);
      // 4 rugged tires
      for (const [tx, ty] of [[4, 1], [15, 1], [4, 14], [15, 14]]) s.rect(tx, ty, 5, 3, R.asphalt[1]);
      // Armored chassis
      s.bevelRect(3, 3, 18, 12, R.crimson, { fill: R.crimson[3], hi: R.crimson[5], lo: R.crimson[1], out: R.crimson[0] });
      // Windshield
      s.rect(14, 5, 3, 8, R.cyan[3]); s.px(15, 6, R.cyan[6]);
      // Roof gun mount
      s.rect(8, 7, 4, 4, R.gunmetal[4]);
      s.rect(12, 8, 9, 2, R.gunmetal[5]);
      s.outline(R.crimson[0]);
      this.strips.enemyJeep = this._bakeStrip32(s.toCanvas(), 2);
    }

    // 2. Enemy Patrol Tank (Independent Hull + Turret!)
    {
      const s = new PixelSurface(30, 26);
      for (const ty of [2, 19]) {
        s.rect(3, ty, 24, 5, R.asphalt[1]);
        for (let tx = 4; tx < 26; tx += 4) s.rect(tx, ty + 1, 2, 3, R.asphalt[4]);
      }
      s.bevelRect(5, 6, 20, 14, R.crimson, { fill: R.crimson[3], hi: R.crimson[5], lo: R.crimson[1], out: R.crimson[0] });
      s.rect(24, 8, 1, 10, R.crimson[6]);
      s.rect(7, 9, 4, 8, R.crimson[1]);
      s.circle(15, 13, 5, R.crimson[2]);
      s.outline(R.crimson[0]);
      this.strips.enemyTankHull = this._bakeStrip32(s.toCanvas(), 3);
    }
    {
      const s = new PixelSurface(34, 18);
      s.rect(17, 7, 15, 4, R.crimson[2]);
      s.rect(17, 7, 15, 1, R.crimson[5]);
      s.rect(30, 6, 3, 6, R.gunmetal[5]);
      s.bevelRect(7, 4, 11, 10, R.crimson, { fill: R.crimson[4], hi: R.crimson[6], lo: R.crimson[2], out: R.crimson[0] });
      s.circle(12, 9, 2, R.crimson[5]);
      s.outline(R.crimson[0]);
      this.strips.enemyTankTurret = this._bakeStrip32(s.toCanvas(), 3);
    }

    // 3. AA Flak Turret (Static octagonal base + rotating twin-barrel flak turret)
    {
      const s = new PixelSurface(24, 24);
      s.circle(12, 12, 10, R.concrete[2]);
      s.bevelRect(4, 4, 16, 16, R.concrete, { fill: R.concrete[3], hi: R.concrete[5], lo: R.concrete[1], out: R.concrete[0] });
      s.circle(12, 12, 6, R.asphalt[2]);
      s.outline(R.black);
      this.sprites.enemyAaBase = s.toCanvas();
    }
    {
      const s = new PixelSurface(28, 18);
      s.rect(14, 5, 12, 2, R.ochre[5]);
      s.rect(14, 11, 12, 2, R.ochre[5]);
      s.bevelRect(6, 4, 10, 10, R.ochre, { fill: R.ochre[4], hi: R.ochre[6], lo: R.ochre[1], out: R.ochre[0] });
      s.rect(8, 7, 4, 4, R.crimson[5]);
      s.outline(R.black);
      this.strips.enemyAaTurret = this._bakeStrip32(s.toCanvas(), 2);
    }

    // 4. Rocket Bunker (Heavy beveled concrete pillbox + rotating missile pod)
    {
      const s = new PixelSurface(28, 28);
      s.bevelRect(2, 2, 24, 24, R.concrete, { fill: R.concrete[3], hi: R.concrete[5], lo: R.concrete[1], out: R.concrete[0] });
      s.bevelRect(6, 6, 16, 16, R.concrete, { fill: R.concrete[2], hi: R.concrete[4], lo: R.concrete[0], out: R.concrete[0] });
      s.rivets(4, 4, 20, 20, 5, R.concrete[0], R.concrete[6]);
      s.outline(R.black);
      this.sprites.enemyBunkerBase = s.toCanvas();
    }
    {
      const s = new PixelSurface(24, 18);
      s.bevelRect(5, 3, 13, 12, R.crimson, { fill: R.crimson[4], hi: R.crimson[6], lo: R.crimson[1], out: R.crimson[0] });
      for (const py of [5, 8, 11]) { s.rect(16, py, 4, 2, R.gold[5]); s.px(19, py, R.redHot); }
      s.outline(R.black);
      this.strips.enemyBunkerPod = this._bakeStrip32(s.toCanvas(), 2);
    }

    // 5. Enemy Gunship (Crimson-steel attack helicopter)
    {
      const s = new PixelSurface(34, 26);
      s.rect(2, 11, 11, 4, R.crimson[3]);
      s.rect(1, 7, 3, 12, R.crimson[4]);
      s.bevelRect(14, 3, 6, 20, R.crimson, { fill: R.crimson[3], hi: R.crimson[5], lo: R.crimson[1], out: R.crimson[0] });
      s.bevelRect(11, 8, 16, 10, R.crimson, { fill: R.crimson[4], hi: R.crimson[6], lo: R.crimson[2], out: R.crimson[0] });
      s.poly([[27, 9], [33, 12], [33, 14], [27, 17]], R.crimson[4]);
      s.rect(21, 10, 7, 6, R.gold[4]); s.rect(23, 10, 4, 3, R.gold[6]);
      s.outline(R.crimson[0]);
      this.strips.enemyGunship = this._bakeStrip32(s.toCanvas(), 3);
    }

    // 6. Enemy Siege Walker (Crimson-ochre bipedal mech)
    {
      const s = new PixelSurface(32, 32);
      for (const ay of [3, 23]) {
        s.bevelRect(11, ay, 11, 6, R.crimson, { fill: R.crimson[3], hi: R.crimson[5], lo: R.crimson[1], out: R.crimson[0] });
        s.rect(22, ay + 2, 8, 2, R.asphalt[5]);
      }
      s.bevelRect(7, 7, 15, 18, R.crimson, { fill: R.crimson[4], hi: R.crimson[6], lo: R.crimson[2], out: R.crimson[0] });
      s.rect(18, 13, 3, 6, R.gold[6]);
      s.rect(9, 11, 4, 10, R.ochre[4]);
      s.outline(R.crimson[0]);
      this.strips.enemyWalker = this._bakeStrip32(s.toCanvas(), 3);
    }

    // 7. Armored Supply Convoy Truck (High-value gold/hazard cargo truck)
    {
      const s = new PixelSurface(38, 20);
      // 6 heavy wheels
      for (const wx of [5, 15, 28]) { s.rect(wx, 1, 5, 2, R.asphalt[1]); s.rect(wx, 17, 5, 2, R.asphalt[1]); }
      // Cargo bed (rear)
      s.bevelRect(2, 3, 23, 14, R.ochre, { fill: R.ochre[3], hi: R.ochre[5], lo: R.ochre[1], out: R.ochre[0] });
      // Canvas ribs & gold supply stripe
      for (let rx = 6; rx <= 20; rx += 5) s.rect(rx, 4, 1, 12, R.ochre[2]);
      s.rect(5, 8, 17, 4, R.gold[5]);
      s.rect(7, 9, 13, 2, R.gold[6]);
      // Armored cab (front +X)
      s.bevelRect(26, 4, 10, 12, R.gunmetal, { fill: R.gunmetal[4], hi: R.gunmetal[6], lo: R.gunmetal[2], out: R.gunmetal[0] });
      s.rect(31, 6, 3, 8, R.cyan[4]);
      s.px(35, 5, R.gold[6]); s.px(35, 14, R.gold[6]);
      s.outline(R.black);
      this.strips.enemyConvoy = this._bakeStrip32(s.toCanvas(), 3);
    }
  }

  // ---------------------------------------------------------------------------
  // 5. MINI-BOSS PIXEL SPRITES (M1 Gunboat, M2 Siege Crawler, M3 Twin Heavy Mech)
  // ---------------------------------------------------------------------------
  _bakeMiniBossSprites() {
    const R = PIXEL_RAMPS;

    // M1 Amphibious Gunboat (Naval steel & blue armored hull)
    {
      const s = new PixelSurface(52, 42);
      // Twin side sponsons
      s.bevelRect(6, 3, 34, 7, R.naval, { fill: R.naval[3], hi: R.naval[5], lo: R.naval[1], out: R.naval[0] });
      s.bevelRect(6, 32, 34, 7, R.naval, { fill: R.naval[3], hi: R.naval[5], lo: R.naval[1], out: R.naval[0] });
      // Main armored hull with pointed bow (+X)
      s.poly([[4, 9], [40, 9], [50, 17], [50, 25], [40, 33], [4, 33]], R.naval[4]);
      s.line(6, 10, 40, 10, R.naval[6]);
      s.line(40, 10, 49, 17, R.naval[6]);
      s.bevelRect(12, 13, 24, 16, R.gunmetal, { fill: R.gunmetal[3], hi: R.gunmetal[5], lo: R.gunmetal[1], out: R.gunmetal[0] });
      // Armored bridge & cyan radar glass
      s.bevelRect(18, 16, 10, 10, R.naval, { fill: R.naval[5], hi: R.naval[6], lo: R.naval[2], out: R.naval[0] });
      s.rect(25, 18, 2, 6, R.cyan[5]);
      // Hazard stripes on deck
      for (let y = 14; y < 28; y += 4) s.rect(37, y, 3, 2, R.gold[5]);
      s.outline(R.naval[0]);
      this.strips.mbGunboat = this._bakeStrip32(s.toCanvas(), 4);
    }

    // M2 Heavy Siege Crawler (Industrial orange/steel multi-tread juggernaut)
    {
      const s = new PixelSurface(54, 48);
      for (const ty of [2, 38]) {
        s.rect(4, ty, 46, 8, R.asphalt[1]);
        for (let tx = 6; tx < 48; tx += 5) s.rect(tx, ty + 1, 3, 6, R.asphalt[4]);
      }
      s.bevelRect(6, 10, 42, 28, R.ochre, { fill: R.ochre[3], hi: R.ochre[5], lo: R.ochre[1], out: R.ochre[0] });
      s.ditherRect(10, 13, 34, 22, R.ochre[3], R.ochre[4], 0.5);
      // Armored boiler & vents
      s.bevelRect(12, 16, 16, 16, R.gunmetal, { fill: R.gunmetal[3], hi: R.gunmetal[5], lo: R.gunmetal[1], out: R.gunmetal[0] });
      s.rect(32, 15, 12, 18, R.crimson[4]);
      s.rivets(8, 11, 38, 26, 6, R.ochre[0], R.ochre[6]);
      s.outline(R.black);
      this.strips.mbCrawler = this._bakeStrip32(s.toCanvas(), 4);
    }

    // M3 Twin Heavy Mech (Elite Crimson-Gold Assault Mech)
    {
      const s = new PixelSurface(44, 44);
      for (const ay of [3, 33]) {
        s.bevelRect(14, ay, 16, 8, R.crimson, { fill: R.crimson[3], hi: R.crimson[5], lo: R.crimson[1], out: R.crimson[0] });
        s.rect(30, ay + 2, 11, 4, R.gunmetal[5]);
        s.px(40, ay + 2, R.gold[6]);
      }
      s.bevelRect(8, 9, 22, 26, R.crimson, { fill: R.crimson[4], hi: R.crimson[6], lo: R.crimson[2], out: R.crimson[0] });
      // Gold elite trim
      s.rect(10, 10, 18, 2, R.gold[5]);
      s.rect(10, 32, 18, 2, R.gold[5]);
      s.bevelRect(15, 16, 12, 12, R.gunmetal, { fill: R.gunmetal[4], hi: R.gunmetal[6], lo: R.gunmetal[1], out: R.gunmetal[0] });
      s.rect(24, 18, 3, 8, R.gold[6]);
      s.outline(R.crimson[0]);
      this.strips.mbTwinMech = this._bakeStrip32(s.toCanvas(), 4);
    }
  }

  // ---------------------------------------------------------------------------
  // 6. FINAL BOSS PIXEL SPRITES (M1 Harbor, M2 Goliath, M3 Dreadnought + Subsystems)
  // ---------------------------------------------------------------------------
  _bakeBossSprites() {
    const R = PIXEL_RAMPS;

    // M1 Boss: HARBOR COMMAND GUNSHIP (Massive crimson-steel twin-wing aerial fortress)
    {
      const s = new PixelSurface(68, 60);
      // Tail boom & rear stabilizer
      s.bevelRect(3, 25, 18, 10, R.crimson, { fill: R.crimson[3], hi: R.crimson[5], lo: R.crimson[1], out: R.crimson[0] });
      s.bevelRect(2, 15, 6, 30, R.gunmetal, { fill: R.gunmetal[3], hi: R.gunmetal[5], lo: R.gunmetal[1], out: R.gunmetal[0] });
      // Huge swept weapon wings
      s.poly([[22, 28], [32, 3], [44, 6], [42, 28], [44, 54], [32, 57]], R.crimson[3]);
      s.line(32, 3, 44, 6, R.crimson[6]);
      s.line(22, 27, 32, 4, R.crimson[5]);
      // Gold squadron stripes on wings
      s.rect(34, 9, 7, 3, R.gold[5]);
      s.rect(34, 48, 7, 3, R.gold[5]);
      // Main armored command hull
      s.bevelRect(18, 17, 36, 26, R.crimson, { fill: R.crimson[4], hi: R.crimson[6], lo: R.crimson[2], out: R.crimson[0] });
      s.poly([[54, 18], [65, 24], [65, 36], [54, 42]], R.crimson[4]);
      // Multi-pane command canopy
      s.rect(46, 22, 11, 16, R.cyan[2]);
      s.rect(48, 23, 8, 6, R.cyan[5]);
      s.rect(50, 23, 4, 3, R.cyan[6]);
      // Heavy twin rotor hubs
      s.circle(32, 22, 4, R.asphalt[5]);
      s.circle(32, 38, 4, R.asphalt[5]);
      s.rivets(20, 19, 32, 22, 6, R.crimson[0], R.crimson[6]);
      s.outline(R.crimson[0]);
      this.sprites.bossHarbor = s.toCanvas();
    }

    // M2 Boss: SIEGE GOLIATH HEAVY TANK (Colossal dual-tread land battleship)
    {
      const s = new PixelSurface(70, 68);
      // Giant dual tracks left & right (boss faces South +Y toward player, we draw canonical facing +Y or rotate)
      // Note: Bosses in render.js orient with e.angle or upright; we bake canonical facing +X for strip32 OR upright.
      // Let's bake facing +X and also provide 32-angle strip so it rotates smoothly!
      for (const ty of [3, 53]) {
        s.rect(4, ty, 62, 12, R.asphalt[1]);
        for (let tx = 6; tx < 64; tx += 6) {
          s.rect(tx, ty + 1, 4, 10, R.asphalt[4]);
          s.rect(tx, ty + 1, 4, 2, R.asphalt[5]);
        }
      }
      // Massive sloped crimson-ochre fortress hull
      s.bevelRect(7, 14, 56, 40, R.crimson, { fill: R.crimson[3], hi: R.crimson[5], lo: R.crimson[1], out: R.crimson[0] });
      s.ditherRect(10, 17, 50, 34, R.crimson[3], R.crimson[4], 0.45);
      // Heavy yellow-ochre reactive armor skirts
      s.bevelRect(12, 15, 44, 5, R.ochre, { fill: R.ochre[4], hi: R.ochre[6], lo: R.ochre[2], out: R.ochre[0] });
      s.bevelRect(12, 48, 44, 5, R.ochre, { fill: R.ochre[4], hi: R.ochre[6], lo: R.ochre[2], out: R.ochre[0] });
      // Central super-heavy siege turret
      s.bevelRect(20, 22, 26, 24, R.crimson, { fill: R.crimson[4], hi: R.crimson[6], lo: R.crimson[2], out: R.crimson[0] });
      // Twin massive siege cannon barrels (+X)
      for (const by of [26, 37]) {
        s.rect(46, by, 21, 5, R.gunmetal[3]);
        s.rect(46, by, 21, 1, R.gunmetal[6]);
        s.rect(63, by - 1, 5, 7, R.gunmetal[5]);
      }
      s.rivets(10, 21, 48, 26, 6, R.crimson[0], R.gold[5]);
      s.outline(R.black);
      this.sprites.bossGoliath = s.toCanvas();
    }

    // M3 Boss: OUTPOST X DREADNOUGHT (Bright crimson-steel fortress with vivid yellow/gold trim!)
    {
      const s = new PixelSurface(76, 74);
      // Quad heavy armored sponsons
      for (const ty of [3, 61]) {
        s.rect(6, ty, 64, 10, R.asphalt[2]);
        for (let tx = 8; tx < 68; tx += 6) s.rect(tx, ty + 1, 4, 8, R.asphalt[5]);
      }
      // Main crimson-steel citadel hull
      s.bevelRect(8, 12, 60, 50, R.crimson, { fill: R.crimson[4], hi: R.crimson[6], lo: R.crimson[2], out: R.crimson[0] });
      // Bright yellow/gold tactical trim (high contrast against dark M3 Citadel!)
      s.rect(10, 14, 56, 3, R.gold[5]);
      s.rect(10, 57, 56, 3, R.gold[5]);
      s.rect(63, 14, 3, 46, R.gold[5]);
      // Inner armored deck & gunmetal superstructure
      s.bevelRect(16, 20, 42, 34, R.gunmetal, { fill: R.gunmetal[3], hi: R.gunmetal[5], lo: R.gunmetal[1], out: R.gunmetal[0] });
      // Core reactor housing (center-left)
      s.bevelRect(24, 28, 18, 18, R.crimson, { fill: R.crimson[5], hi: R.crimson[6], lo: R.crimson[2], out: R.crimson[0] });
      s.circle(33, 37, 5, R.gold[5]);
      s.circle(33, 37, 3, R.gold[6]);
      // Triple forward dreadnought cannons (+X)
      for (const by of [24, 35, 46]) {
        s.rect(56, by, 17, 4, R.gunmetal[4]);
        s.rect(56, by, 17, 1, R.gunmetal[6]);
        s.px(72, by + 1, R.gold[6]);
      }
      s.rivets(12, 18, 50, 38, 6, R.crimson[0], R.gold[6]);
      s.outline(R.black);
      this.sprites.bossDreadnought = s.toCanvas();
    }

    // Destructible Boss Subsystem Pod (intact vs destroyed)
    {
      const s = new PixelSurface(16, 16);
      s.bevelRect(2, 2, 12, 12, R.ochre, { fill: R.ochre[4], hi: R.ochre[6], lo: R.ochre[1], out: R.ochre[0] });
      s.circle(8, 8, 3, R.crimson[5]);
      s.px(7, 7, R.gold[6]);
      s.outline(R.black);
      this.sprites.subIntact = s.toCanvas();
    }
    {
      const s = new PixelSurface(16, 16);
      s.bevelRect(2, 2, 12, 12, R.asphalt, { fill: R.asphalt[1], hi: R.asphalt[2], lo: R.asphalt[0], out: R.black });
      s.line(4, 4, 12, 12, R.rust[4]);
      s.line(12, 4, 4, 12, R.rust[3]);
      s.px(8, 8, R.fire[4]);
      this.sprites.subBroken = s.toCanvas();
    }
  }

  // ---------------------------------------------------------------------------
  // 7. PIXEL-ART MEDALS & SUPPLY CRATE PICKUPS
  // ---------------------------------------------------------------------------
  _bakePickupsAndMedals() {
    const R = PIXEL_RAMPS;

    // Gold Medal (Raiden-style beveled star medallion)
    {
      const s = new PixelSurface(16, 16);
      s.circle(8, 8, 6.5, R.gold[2]);
      s.circle(8, 8, 5.5, R.gold[4]);
      s.circle(7, 7, 4, R.gold[5]);
      // Crisp pixel star
      s.rect(7, 4, 2, 8, R.gold[6]);
      s.rect(4, 7, 8, 2, R.gold[6]);
      s.px(7, 7, R.white);
      s.outline(R.gold[0]);
      this.sprites.medal_gold = s.toCanvas();
    }
    // Blue Medal (Sapphire diamond medal)
    {
      const s = new PixelSurface(16, 16);
      s.poly([[8, 1], [15, 8], [8, 15], [1, 8]], R.cyan[4]);
      s.poly([[8, 3], [13, 8], [8, 13], [3, 8]], R.cyan[5]);
      s.rect(6, 6, 3, 3, R.cyan[6]);
      s.px(6, 5, R.white);
      s.outline(R.cyan[0]);
      this.sprites.medal_blue = s.toCanvas();
    }
    // Rare Miclus Medal (Magenta/Gold winged pixel emblem!)
    {
      const s = new PixelSurface(18, 18);
      // Wings
      s.poly([[2, 6], [7, 8], [5, 13], [1, 10]], R.purple[5]);
      s.poly([[16, 6], [11, 8], [13, 13], [17, 10]], R.purple[5]);
      // Golden core
      s.circle(9, 9, 5, R.gold[5]);
      s.circle(9, 9, 3, R.purple[4]);
      s.px(8, 7, R.white); s.px(9, 8, R.gold[6]);
      s.outline(R.purple[0]);
      this.sprites.medal_miclus = s.toCanvas();
    }

    // Military Supply Crate Base (tinted/badged at draw time)
    {
      const s = new PixelSurface(16, 16);
      s.bevelRect(1, 1, 14, 14, R.gunmetal, { fill: R.gunmetal[2], hi: R.gunmetal[5], lo: R.gunmetal[0], out: R.black });
      s.rect(3, 3, 10, 10, R.gunmetal[1]);
      s.px(2, 2, R.gold[5]); s.px(13, 2, R.gold[5]);
      s.px(2, 13, R.gold[5]); s.px(13, 13, R.gold[5]);
      this.sprites.crateBase = s.toCanvas();
    }
  }

  // ---------------------------------------------------------------------------
  // 8. PIXEL PROJECTILES, MORTAR SHELL, 6-FRAME FIREBALLS & CRATER STAMPS
  // ---------------------------------------------------------------------------
  _bakeProjectilesAndVfx() {
    const R = PIXEL_RAMPS;

    // Enemy Red-Haloed Pixel Plasma Orbs (2 pulse frames)
    this.sprites.enemyOrb = [];
    for (let f = 0; f < 2; f++) {
      const s = new PixelSurface(12, 12);
      s.ditherCircle(6, 6, 5.5, 0, R.crimson[4], f ? 0.55 : 0.4);
      s.circle(6, 6, 4, R.black);
      s.circle(6, 6, 3, R.redHot);
      s.rect(4, 4, 2, 2, R.white);
      this.sprites.enemyOrb.push(s.toCanvas());
    }

    // Enemy Finned Pixel Rocket (32-angle strip)
    {
      const s = new PixelSurface(14, 8);
      s.rect(2, 2, 9, 4, R.crimson[4]);
      s.rect(2, 2, 9, 1, R.crimson[6]);
      s.rect(11, 3, 2, 2, R.gold[6]);
      s.rect(1, 1, 3, 6, R.asphalt[4]);
      s.outline(R.black);
      this.strips.enemyRocket = this._bakeStrip32(s.toCanvas(), 2);
    }

    // Player Raiden Weapon Archetype Projectile Strips (spread / pierce / chain)
    const bakeBolt = (ramp, len, thick) => {
      const s = new PixelSurface(len + 4, thick + 4);
      const y0 = 2;
      s.rect(2, y0, len, thick, ramp[4]);
      if (thick >= 3) s.rect(4, y0 + 1, len - 3, thick - 2, ramp[6]);
      s.px(len + 1, y0 + (thick >> 1), R.white);
      s.outline(ramp[0]);
      return this._bakeStrip32(s.toCanvas(), 2);
    };
    this.strips.projSpread = bakeBolt(R.gold, 10, 4);
    this.strips.projPierce = bakeBolt(R.cyan, 16, 3);
    this.strips.projChain  = bakeBolt(R.purple, 12, 4);
    this.strips.projSiege  = bakeBolt(R.fire, 14, 6);

    // Player Homing Missile (32-angle strip)
    {
      const s = new PixelSurface(14, 9);
      s.rect(3, 3, 8, 3, R.gunmetal[5]);
      s.rect(11, 3, 2, 3, R.fire[5]);
      s.rect(1, 1, 3, 7, R.cyan[4]);
      s.px(1, 4, R.fire[6]);
      s.outline(R.black);
      this.strips.playerMissile = this._bakeStrip32(s.toCanvas(), 2);
    }

    // Airborne Siege Mortar Shell (finned brass/olive artillery shell with glowing fuse)
    {
      const s = new PixelSurface(14, 14);
      // Stabilizer fins
      s.rect(2, 9, 4, 3, R.gunmetal[4]);
      s.rect(8, 9, 4, 3, R.gunmetal[4]);
      // Shell body
      s.bevelRect(4, 3, 6, 9, R.olive, { fill: R.olive[4], hi: R.olive[6], lo: R.olive[1], out: R.black });
      // Brass warhead nose & glowing fuse
      s.rect(5, 2, 4, 3, R.gold[5]);
      s.rect(6, 1, 2, 2, R.fire[6]);
      s.outline(R.black);
      this.sprites.mortarShell = s.toCanvas();
    }

    // Bayer-Dithered Oval Ground Shadow (for mortar & airborne units)
    {
      const s = new PixelSurface(20, 14);
      s.ellipse(10, 7, 9, 6, R.shadow, 0.72);
      s.ellipse(10, 7, 6, 4, R.shadow, 1.0);
      this.sprites.ditherShadow = s.toCanvas();
    }

    // 6-Frame Layered Dithered Pixel Fireballs (Zero smooth circles!)
    const fbSizes = [18, 26, 34, 38, 40, 40];
    for (let f = 0; f < 6; f++) {
      const sz = fbSizes[f];
      const s = new PixelSurface(sz, sz);
      const c = sz * 0.5;
      const rng = makeRng(6100 + f * 37);
      if (f === 0) {
        // Frame 0: White-hot blinding spark core
        s.ditherCircle(c, c, 7, 0, R.fire[5], 0.75);
        s.circle(c, c, 5, R.fire[6]);
        s.circle(c, c, 3, R.white);
      } else if (f === 1) {
        // Frame 1: Expanding orange-yellow fireball
        s.ditherCircle(c, c, 11, R.fire[2], R.fire[3], 0.65);
        s.circle(c, c, 8, R.fire[4]);
        s.circle(c - 1, c - 1, 5.5, R.fire[5]);
        s.circle(c - 1, c - 1, 3, R.fire[6]);
      } else if (f === 2) {
        // Frame 2: Peak billowing fiery lobes
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * Math.PI * 2 + 0.3;
          const lx = c + Math.cos(a) * 6.5, ly = c + Math.sin(a) * 6.5;
          s.ditherCircle(lx, ly, 7.5, R.fire[1], R.fire[3], 0.65);
          s.circle(lx, ly, 5.5, R.fire[4]);
        }
        s.circle(c, c, 8, R.fire[5]);
        s.circle(c - 1, c - 1, 4.5, R.fire[6]);
      } else if (f === 3) {
        // Frame 3: Crimson outer rim + charcoal smoke puffs
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2 + 0.6;
          const lx = c + Math.cos(a) * 8.5, ly = c + Math.sin(a) * 8.5;
          s.ditherCircle(lx, ly, 7.5, R.smoke[1], R.fire[2], 0.55);
          s.ditherCircle(lx, ly, 5, R.fire[3], R.fire[4], 0.6);
        }
        s.ditherCircle(c, c, 6, R.fire[4], R.fire[5], 0.65);
      } else if (f === 4) {
        // Frame 4: Darkening dithered smoke ring + glowing ember specks
        for (let k = 0; k < 7; k++) {
          const a = (k / 7) * Math.PI * 2;
          const lx = c + Math.cos(a) * 10, ly = c + Math.sin(a) * 10;
          s.ditherCircle(lx, ly, 7, 0, R.smoke[2], 0.6);
          s.ditherCircle(lx, ly, 4.5, R.smoke[1], R.fire[2], 0.4);
        }
        for (let e = 0; e < 12; e++) {
          s.px(c + (rng() - 0.5) * 26, c + (rng() - 0.5) * 26, R.fire[5]);
        }
      } else {
        // Frame 5: Dissipating dithered charcoal smoke wisps
        for (let k = 0; k < 7; k++) {
          const a = (k / 7) * Math.PI * 2 + 0.4;
          const lx = c + Math.cos(a) * 12, ly = c + Math.sin(a) * 12;
          s.ditherCircle(lx, ly, 6, 0, R.smoke[2], 0.35);
        }
      }
      this.fireballs.push(s.toCanvas());
    }

    // Archetype-tinted Pixel Muzzle Flashes
    const bakeMuzzle = (ramp) => {
      const s = new PixelSurface(14, 14);
      s.rect(6, 1, 2, 12, ramp[5]);
      s.rect(1, 6, 12, 2, ramp[5]);
      s.line(3, 3, 10, 10, ramp[4]);
      s.line(10, 3, 3, 10, ramp[4]);
      s.circle(7, 7, 3, ramp[6]);
      s.px(7, 7, R.white);
      return s.toCanvas();
    };
    this.muzzles.spread = bakeMuzzle(R.gold);
    this.muzzles.pierce = bakeMuzzle(R.cyan);
    this.muzzles.chain  = bakeMuzzle(R.purple);
    this.muzzles.heavy  = bakeMuzzle(R.fire);

    // Raised-Rim Pixel Crater Stamps (for persistent 0.5x scar chunks!)
    for (let v = 0; v < 2; v++) {
      const s = new PixelSurface(28, 28);
      const rng = makeRng(6500 + v * 99);
      // Outer scorch ring
      s.ditherCircle(14, 14, 13, 0, R.smoke[0], 0.45);
      // Raised dirt/concrete rim (sunlit NW, dark SE)
      s.circle(13, 13, 10, R.concrete[3]);
      s.circle(15, 15, 9.5, R.concrete[1]);
      // Deep inner blast pit
      s.circle(14, 14, 7.5, R.smoke[0]);
      s.ditherCircle(14, 14, 6, R.black, R.smoke[1], 0.45);
      // Radial blast streaks
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + rng() * 0.3;
        s.line(14 + Math.cos(a) * 8, 14 + Math.sin(a) * 8, 14 + Math.cos(a) * 13, 14 + Math.sin(a) * 13, R.smoke[0]);
      }
      this.craters.push(s.toCanvas());
    }
  }

  // ---------------------------------------------------------------------------
  // 9. PIXEL BUILDING ROOF PROPS (AC Units, Fans, Fuel Silo Domes, Transformers)
  // ---------------------------------------------------------------------------
  _bakeBuildingProps() {
    const R = PIXEL_RAMPS;

    // Rooftop AC / Vent Unit (12x10)
    {
      const s = new PixelSurface(12, 10);
      s.bevelRect(0, 0, 12, 10, R.gunmetal, { fill: R.gunmetal[3], hi: R.gunmetal[5], lo: R.gunmetal[1], out: R.black });
      for (let y = 2; y <= 7; y += 2) s.rect(2, y, 8, 1, R.gunmetal[0]);
      this.sprites.roofAc = s.toCanvas();
    }
    // Rooftop Exhaust Fan (12x12)
    {
      const s = new PixelSurface(12, 12);
      s.bevelRect(0, 0, 12, 12, R.concrete, { fill: R.concrete[2], hi: R.concrete[4], lo: R.concrete[0], out: R.black });
      s.circle(6, 6, 4.5, R.asphalt[0]);
      s.line(3, 6, 9, 6, R.concrete[4]);
      s.line(6, 3, 6, 9, R.concrete[4]);
      s.px(6, 6, R.concrete[6]);
      this.sprites.roofFan = s.toCanvas();
    }
    // Explosive Fuel Silo Dome (28x28)
    {
      const s = new PixelSurface(28, 28);
      s.ellipse(15, 16, 12, 11, R.shadow, 0.75);
      s.circle(14, 14, 12, R.crimson[1]);
      s.circle(14, 14, 11, R.crimson[3]);
      s.ditherCircle(13, 13, 9.5, R.crimson[3], R.crimson[4], 0.65);
      s.circle(12, 12, 6.5, R.crimson[5]);
      // Hazard ring
      s.circle(14, 14, 4, R.gold[5]);
      s.circle(14, 14, 2.5, R.crimson[2]);
      s.px(11, 10, R.crimson[6]);
      s.outline(R.black);
      this.sprites.fuelSilo = s.toCanvas();
    }
    // M3 Power Transformer Coils (24x24)
    {
      const s = new PixelSurface(24, 24);
      s.bevelRect(1, 1, 22, 22, R.gunmetal, { fill: R.gunmetal[2], hi: R.gunmetal[4], lo: R.gunmetal[0], out: R.black });
      for (const [cx, cy] of [[7, 7], [17, 7], [7, 17], [17, 17]]) {
        s.circle(cx, cy, 3.5, R.cyan[3]);
        s.circle(cx, cy, 2, R.cyan[5]);
        s.px(cx - 1, cy - 1, R.cyan[6]);
      }
      s.rect(9, 10, 6, 4, R.gold[5]);
      this.sprites.transformer = s.toCanvas();
    }
  }
}
