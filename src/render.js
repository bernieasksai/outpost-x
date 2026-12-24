'use strict';

class OutpostRenderer {
  constructor(canvas, minimapCanvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.mmCanvas = minimapCanvas;
    this.mmCtx = minimapCanvas ? minimapCanvas.getContext('2d') : null;
    this.camX = 800;
    this.camY = 5150;
    this.viewW = 1280;
    this.viewH = 800;
    this.dpr = 1;
    this.camZoom = 1;
    this.patterns = {};
    this._buildPatterns();
  }

  _makeTile(size, drawFn) {
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const g = c.getContext('2d');
    drawFn(g, size);
    return this.ctx.createPattern(c, 'repeat');
  }

  _buildPatterns() {
    // 1. Coastal night-ops gritty slate/mud/gravel
    this.patterns.coastal = this._makeTile(128, (g, s) => {
      g.fillStyle = '#18201e';
      g.fillRect(0, 0, s, s);
      const rng = makeRng(701);
      for (let i = 0; i < 240; i++) {
        g.fillStyle = rng() < 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.22)';
        g.fillRect(Math.floor(rng() * s), Math.floor(rng() * s), 2 + Math.floor(rng() * 4), 2 + Math.floor(rng() * 3));
      }
      g.strokeStyle = 'rgba(0,0,0,0.22)';
      g.lineWidth = 1;
      g.strokeRect(0.5, 0.5, s - 1, s - 1);
    });

    // 2. Scorched Refinery ash/rust/gravel
    this.patterns.refinery = this._makeTile(128, (g, s) => {
      g.fillStyle = '#201b18';
      g.fillRect(0, 0, s, s);
      const rng = makeRng(702);
      for (let i = 0; i < 260; i++) {
        const r = rng();
        g.fillStyle = r < 0.4 ? 'rgba(180,83,9,0.07)' : (r < 0.7 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.26)');
        g.fillRect(Math.floor(rng() * s), Math.floor(rng() * s), 2 + Math.floor(rng() * 5), 2 + Math.floor(rng() * 4));
      }
      // Subtle scorch crack
      g.strokeStyle = 'rgba(0,0,0,0.35)';
      g.beginPath();
      g.moveTo(18, 22); g.lineTo(54, 48); g.lineTo(86, 40);
      g.stroke();
    });

    // 3. Iron Citadel blackout tactical concrete/steel
    this.patterns.citadel = this._makeTile(128, (g, s) => {
      g.fillStyle = '#151922';
      g.fillRect(0, 0, s, s);
      g.strokeStyle = 'rgba(56,189,248,0.06)';
      g.lineWidth = 1;
      g.strokeRect(0.5, 0.5, s - 1, s - 1);
      g.strokeRect(64.5, 0.5, 63, 63);
      g.strokeRect(0.5, 64.5, 63, 63);
      const rng = makeRng(703);
      for (let i = 0; i < 160; i++) {
        g.fillStyle = rng() < 0.5 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.25)';
        g.fillRect(Math.floor(rng() * s), Math.floor(rng() * s), 2, 2);
      }
    });

    // 4. Weathered Dark Asphalt with cracks & oil stains
    this.patterns.asphalt = this._makeTile(128, (g, s) => {
      g.fillStyle = '#1e232b';
      g.fillRect(0, 0, s, s);
      const rng = makeRng(704);
      for (let i = 0; i < 280; i++) {
        g.fillStyle = rng() < 0.5 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.24)';
        g.fillRect(Math.floor(rng() * s), Math.floor(rng() * s), 2, 2);
      }
      // Oil stain
      g.fillStyle = 'rgba(6, 10, 16, 0.35)';
      g.beginPath(); g.ellipse(42, 74, 16, 10, 0.4, 0, Math.PI * 2); g.fill();
      // Asphalt crack
      g.strokeStyle = 'rgba(5, 8, 12, 0.6)';
      g.lineWidth = 1.2;
      g.beginPath(); g.moveTo(80, 12); g.lineTo(94, 42); g.lineTo(86, 68); g.stroke();
    });

    // 5. Industrial Steel-Reinforced Concrete
    this.patterns.concrete = this._makeTile(96, (g, s) => {
      g.fillStyle = '#262d38';
      g.fillRect(0, 0, s, s);
      g.strokeStyle = 'rgba(15,23,42,0.75)';
      g.lineWidth = 2;
      g.strokeRect(1, 1, s - 2, s - 2);
      g.fillStyle = 'rgba(148,163,184,0.12)';
      g.fillRect(6, 6, 4, 4); g.fillRect(s - 10, 6, 4, 4);
      g.fillRect(6, s - 10, 4, 4); g.fillRect(s - 10, s - 10, 4, 4);
    });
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

  worldToScreen(wx, wy) {
    const z = this.camZoom || 1;
    const effW = this.viewW / z;
    const effH = this.viewH / z;
    return {
      x: (wx - (this.camX - effW * 0.5)) * z,
      y: (wy - (this.camY - effH * 0.5)) * z,
    };
  }

  render(sim, focusSlot = 0) {
    const ctx = this.ctx;
    const W = this.viewW, H = this.viewH;
    const focus = sim.players.find(p => p.slot === focusSlot) || sim.players[0];
    const boss = sim.enemies.find(e => e.isBoss);

    // Smart camera zoom: keep >= ~780 world px vertical visibility on short landscape screens (e.g. Pixel 915x412)
    let targetZoom = H < 740 ? clamp(H / 780, 0.50, 1.0) : 1.0;
    if (boss && focus) {
      const spanY = Math.abs(focus.y - boss.y) + 260;
      if (spanY > H / targetZoom) {
        targetZoom = clamp(H / spanY, 0.45, targetZoom);
      }
    }
    this.camZoom += (targetZoom - this.camZoom) * 0.15;
    const z = this.camZoom;
    const effW = W / z;
    const effH = H / z;

    if (focus) {
      const halfW = effW * 0.5;
      const halfH = effH * 0.5;
      let tx = effW >= WORLD_W ? WORLD_W * 0.5 : clamp(focus.x, halfW, WORLD_W - halfW);
      let ty = clamp(focus.y - Math.min(90, effH * 0.1), halfH, WORLD_H - halfH);
      if (boss) {
        // Keep boss cleanly framed on-screen alongside player
        const midY = (focus.y * 0.55 + boss.y * 0.45);
        ty = clamp(midY, halfH, WORLD_H - halfH);
        const minBossY = boss.y - 90;
        if (ty - halfH > minBossY) ty = clamp(minBossY + halfH, halfH, WORLD_H - halfH);
      }
      this.camX += (tx - this.camX) * 0.22;
      this.camY += (ty - this.camY) * 0.22;
    }

    const shakeX = sim.shake > 0.2 ? (Math.random() - 0.5) * sim.shake * 1.45 : 0;
    const shakeY = sim.shake > 0.2 ? (Math.random() - 0.5) * sim.shake * 1.45 : 0;
    const ox = Math.round(this.camX - effW * 0.5 + shakeX);
    const oy = Math.round(this.camY - effH * 0.5 + shakeY);

    ctx.save();
    ctx.fillStyle = '#0d1117';
    ctx.fillRect(0, 0, W, H);
    ctx.scale(z, z);
    ctx.translate(-ox, -oy);

    this._drawTerrain(ctx, sim, ox, oy, effW, effH);
    this._drawDecals(ctx, sim, ox, oy, effW, effH);
    this._drawPads(ctx, sim);
    this._drawDriveThroughInteriors(ctx, sim, ox, oy, effW, effH);
    this._drawStructuresBase(ctx, sim, ox, oy, effW, effH);
    this._drawTrees(ctx, sim, ox, oy, effW, effH);
    this._drawPickups(ctx, sim);
    this._drawV3Hooks(ctx, sim);

    // Ground entities
    for (const e of sim.enemies) if (!e.isAir) this._drawEnemy(ctx, e, sim.time);
    for (const p of sim.players) if (p.alive && !VEHICLES[p.vehicle].isAir && p.jumpZ <= 0.05) this._drawPlayer(ctx, p, sim.time);

    // Drive-Through 2.5D roofs (cutaway alpha when ground vehicle inside!)
    this._drawDriveThroughRoofs(ctx, sim, ox, oy, effW, effH);

    // Air entities & Jumping Mechs
    for (const e of sim.enemies) if (e.isAir) this._drawEnemy(ctx, e, sim.time);
    for (const p of sim.players) if (p.alive && (VEHICLES[p.vehicle].isAir || p.jumpZ > 0.05)) this._drawPlayer(ctx, p, sim.time);

    // Heavy lingering dark smoke layer
    this._drawSmoke(ctx, sim, ox, oy, effW, effH);

    // Projectiles & Additive Neon/Glow Lighting Layer
    this._drawProjectiles(ctx, sim);
    this._drawAdditiveLighting(ctx, sim, ox, oy, effW, effH);
    this._drawPopups(ctx, sim);

    ctx.restore();

    // Atmospheric tactical vignette
    this._drawVignette(ctx, W, H, sim.mission.ambientDark || 0.22);

    // Objective edge arrows
    this._drawObjectiveArrows(ctx, sim, ox, oy, effW, effH);

    // Vertical corridor minimap
    if (this.mmCtx) this._drawMinimap(sim, focusSlot);
  }

  _drawTerrain(ctx, sim, ox, oy, W, H) {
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
      // Curbs
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 4;
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      // Faded tactical road dashes
      ctx.strokeStyle = 'rgba(234, 179, 8, 0.55)';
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

    // Dark churning water canals, coastal surf & steel bridges
    for (const w of sim.waterZones) {
      if (w.y + w.h < oy - 40 || w.y > oy + H + 40) continue;
      ctx.fillStyle = theme === 'refinery' ? '#1c1917' : '#082032';
      ctx.fillRect(w.x, w.y, w.w, w.h);
      ctx.fillStyle = theme === 'refinery' ? 'rgba(234, 88, 12, 0.18)' : 'rgba(14, 116, 144, 0.28)';
      ctx.fillRect(w.x, w.y + 8, w.w, w.h - 16);

      // Animated dark surf / foam ripples
      const waveOff = (sim.time * 28) % 64;
      ctx.strokeStyle = theme === 'refinery' ? 'rgba(251, 146, 60, 0.35)' : 'rgba(125, 211, 252, 0.26)';
      ctx.lineWidth = 2;
      for (let wy = w.y + 18; wy < w.y + w.h - 10; wy += 24) {
        ctx.beginPath();
        for (let wx = Math.max(0, ox - 64) + waveOff; wx < Math.min(WORLD_W, ox + W + 64); wx += 64) {
          ctx.moveTo(wx, wy);
          ctx.lineTo(wx + 24, wy + Math.sin(sim.time * 3 + wx * 0.05) * 3);
        }
        ctx.stroke();
      }
      // Shoreline foam edge
      ctx.strokeStyle = theme === 'refinery' ? '#fb923c' : 'rgba(186, 230, 253, 0.48)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(w.x, w.y + 2); ctx.lineTo(w.x + w.w, w.y + 2);
      if (!w.surfSouth) { ctx.moveTo(w.x, w.y + w.h - 2); ctx.lineTo(w.x + w.w, w.y + w.h - 2); }
      ctx.stroke();

      // Heavy steel girder bridges (or collapsed 0.55x shallow fords)
      for (const br of (w.bridges || [])) {
        if (br.state === 'ford') {
          ctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
          ctx.fillRect(br.x + 4, w.y, br.w - 8, w.h);
          ctx.strokeStyle = 'rgba(186, 230, 253, 0.45)';
          ctx.lineWidth = 2;
          ctx.setLineDash([10, 8]);
          ctx.strokeRect(br.x + 6, w.y + 4, br.w - 12, w.h - 8);
          ctx.setLineDash([]);
        } else {
          ctx.fillStyle = '#334155';
          ctx.fillRect(br.x, w.y - 8, br.w, w.h + 16);
          ctx.fillStyle = '#1e293b';
          ctx.fillRect(br.x + 8, w.y - 4, br.w - 16, w.h + 8);
          ctx.fillStyle = br.spine ? '#eab308' : '#94a3b8';
          ctx.fillRect(br.x, w.y - 8, 6, w.h + 16);
          ctx.fillRect(br.x + br.w - 6, w.y - 8, 6, w.h + 16);
        }
      }
    }

    // Stenciled tactical sector labels
    ctx.font = '900 22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    for (const lm of sim.landmarks) {
      if (lm.y < oy - 60 || lm.y > oy + H + 60) continue;
      ctx.fillStyle = 'rgba(226, 232, 240, 0.14)';
      ctx.fillText(lm.name, lm.x, lm.y);
    }

    // Corridor flank hazard boundary
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.7)';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, WORLD_W - 8, WORLD_H - 8);
  }

  _drawDecals(ctx, sim, ox, oy, W, H) {
    for (const d of sim.decals) {
      if (d.x < ox - 120 || d.x > ox + W + 120 || d.y < oy - 120 || d.y > oy + H + 120) continue;
      ctx.save();
      ctx.translate(d.x, d.y);
      ctx.rotate(d.angle);
      ctx.globalAlpha = d.alpha;
      if (d.kind === 'tread') {
        ctx.fillStyle = '#090d12';
        ctx.fillRect(-5, -14, 10, 5);
        ctx.fillRect(-5, 9, 10, 5);
      } else if (d.kind === 'crater' || d.kind === 'scorch') {
        ctx.fillStyle = '#05080d';
        ctx.beginPath(); ctx.arc(0, 0, d.size, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#141923';
        ctx.beginPath(); ctx.arc(0, 0, d.size * 0.55, 0, Math.PI * 2); ctx.fill();
      } else if (d.kind === 'rubble') {
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(-d.size * 0.7, -d.size * 0.55, d.size * 1.4, d.size * 1.1);
        ctx.fillStyle = '#475569';
        ctx.fillRect(-d.size * 0.45, -d.size * 0.3, d.size * 0.45, d.size * 0.38);
        ctx.fillRect(d.size * 0.08, d.size * 0.05, d.size * 0.4, d.size * 0.35);
      }
      ctx.restore();
    }
  }

  _drawPads(ctx, sim) {
    const pulse = (0.62 + 0.38 * Math.sin(sim.time * 4.5)).toFixed(2);
    for (const pad of sim.pads) {
      ctx.save();
      ctx.translate(pad.x, pad.y);
      if (pad.isExtract) {
        const active = sim.extractActive;
        ctx.fillStyle = active ? 'rgba(34, 197, 94, 0.28)' : 'rgba(71, 85, 105, 0.2)';
        ctx.beginPath(); ctx.arc(0, 0, pad.r, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = active ? ('rgba(74, 222, 128, ' + pulse + ')') : '#475569';
        ctx.lineWidth = active ? 5 : 3;
        ctx.beginPath(); ctx.arc(0, 0, pad.r, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = active ? '#4ade80' : '#94a3b8';
        ctx.font = '900 16px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(active ? 'EXTRACT!' : 'LOCKED', 0, -4);
        ctx.font = '800 11px system-ui, sans-serif';
        ctx.fillText(active ? 'MISSION CLEAR' : 'DEFEAT BOSS', 0, 14);
      } else {
        ctx.fillStyle = 'rgba(16, 185, 129, 0.2)';
        ctx.beginPath(); ctx.arc(0, 0, pad.r, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(74, 222, 128, ' + pulse + ')';
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(0, 0, pad.r, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#4ade80';
        ctx.font = '900 16px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('SWAP [E]', 0, -4);
        ctx.font = '800 11px system-ui, sans-serif';
        ctx.fillStyle = '#bbf7d0';
        ctx.fillText(pad.name, 0, 14);
      }
      ctx.restore();
    }
  }

  _drawTrees(ctx, sim, ox, oy, W, H) {
    for (const tr of sim.trees) {
      if (tr.x < ox - 40 || tr.x > ox + W + 40 || tr.y < oy - 40 || tr.y > oy + H + 40) continue;
      ctx.save();
      ctx.translate(tr.x, tr.y);
      if (tr.crushed) {
        // Flattened splintered pine trunk
        ctx.fillStyle = '#292524';
        ctx.fillRect(-tr.r * 0.8, -4, tr.r * 1.6, 8);
        ctx.fillStyle = '#3f2e1d';
        ctx.beginPath(); ctx.arc(0, 0, 6, 0, Math.PI * 2); ctx.fill();
      } else {
        const sway = Math.sin(sim.time * 2.2 + tr.phase) * 2.2;
        // Shadow
        ctx.fillStyle = 'rgba(0,0,0,0.42)';
        ctx.beginPath(); ctx.arc(7, 9, tr.r, 0, Math.PI * 2); ctx.fill();
        // Layered dark tactical pine needles
        ctx.fillStyle = '#14331d';
        ctx.beginPath(); ctx.arc(sway * 0.4, 0, tr.r, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#1b4326';
        ctx.beginPath(); ctx.arc(sway * 0.8, -2, tr.r * 0.72, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#255c34';
        ctx.beginPath(); ctx.arc(sway, -4, tr.r * 0.4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }
  }

  _drawDriveThroughInteriors(ctx, sim, ox, oy, W, H) {
    for (const s of sim.structures) {
      if (s.destroyed || s.kind !== 'drive_through') continue;
      if (s.x + s.w < ox - 50 || s.x > ox + W + 50 || s.y + s.h < oy - 50 || s.y > oy + H + 50) continue;

      ctx.fillStyle = '#111827';
      ctx.fillRect(s.x, s.y, s.w, s.h);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 3;
      ctx.setLineDash([12, 10]);
      ctx.strokeRect(s.x + 8, s.y + 8, s.w - 16, s.h - 16);
      ctx.setLineDash([]);

      // Interior drive bay lane markings
      ctx.fillStyle = 'rgba(250, 204, 21, 0.14)';
      ctx.fillRect(s.x + 12, s.y + s.h * 0.34, s.w - 24, s.h * 0.32);

      for (const ip of s.interiorProps) {
        if (ip.destroyed) continue;
        if (ip.kind === 'barrel') {
          ctx.fillStyle = '#dc2626';
          ctx.beginPath(); ctx.arc(ip.x, ip.y, 11, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = '#fef08a'; ctx.lineWidth = 2; ctx.stroke();
        } else {
          ctx.fillStyle = '#78350f';
          ctx.fillRect(ip.x - 12, ip.y - 12, 24, 24);
          ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 2; ctx.strokeRect(ip.x - 12, ip.y - 12, 24, 24);
        }
      }
    }
  }

  _drawDriveThroughRoofs(ctx, sim, ox, oy, W, H) {
    for (const s of sim.structures) {
      if (s.destroyed || s.kind !== 'drive_through') continue;
      if (s.x + s.w < ox - 50 || s.x > ox + W + 50 || s.y + s.h < oy - 50 || s.y > oy + H + 50) continue;

      const ext = s.extH || 26;
      ctx.save();
      ctx.globalAlpha = s.roofAlpha;

      // Angled directional shadow
      ctx.fillStyle = 'rgba(0,0,0,0.48)';
      ctx.fillRect(s.x + 12, s.y + 14, s.w, s.h + ext * 0.5);

      // 2.5D South-facing extruded front facade
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(s.x, s.y + s.h - ext * 0.3, s.w, ext);
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 2;
      ctx.strokeRect(s.x, s.y + s.h - ext * 0.3, s.w, ext);
      // Illuminated facade pillars & warning lights
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(s.x + 16, s.y + s.h, s.w - 32, ext * 0.5);
      ctx.fillStyle = s.neonColor || '#38bdf8';
      ctx.fillRect(s.x + 10, s.y + s.h + 2, 12, 4);
      ctx.fillRect(s.x + s.w - 22, s.y + s.h + 2, 12, 4);

      // Corrugated steel roof (shifted slightly up for 2.5D depth)
      const ry = s.y - ext * 0.35;
      ctx.fillStyle = s.sub === 'hangar' ? '#2c3d4f' : '#334155';
      ctx.fillRect(s.x, ry, s.w, s.h);
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 3.5;
      ctx.strokeRect(s.x, ry, s.w, s.h);

      // Steel roof ribs + HVAC units
      ctx.strokeStyle = 'rgba(255,255,255,0.09)';
      ctx.lineWidth = 2;
      for (let rx = s.x + 22; rx < s.x + s.w - 10; rx += 22) {
        ctx.beginPath(); ctx.moveTo(rx, ry + 4); ctx.lineTo(rx, ry + s.h - 4); ctx.stroke();
      }
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(s.x + 18, ry + 14, 28, 22);
      ctx.fillRect(s.x + s.w - 46, ry + 14, 28, 22);

      // Glowing amber/cyan Drive-Thru Bay Chevrons on East/West entrances!
      ctx.fillStyle = '#facc15';
      ctx.fillRect(s.x - 4, ry + s.h * 0.28, 9, s.h * 0.44);
      ctx.fillRect(s.x + s.w - 5, ry + s.h * 0.28, 9, s.h * 0.44);
      ctx.fillStyle = '#0f172a';
      for (let cy = ry + s.h * 0.32; cy < ry + s.h * 0.68; cy += 12) {
        ctx.fillRect(s.x - 4, cy, 9, 5);
        ctx.fillRect(s.x + s.w - 5, cy, 9, 5);
      }

      ctx.fillStyle = '#f8fafc';
      ctx.font = '900 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(s.label || 'DRIVE-THRU', s.x + s.w * 0.5, ry + s.h * 0.52);
      ctx.fillStyle = '#facc15';
      ctx.font = '800 10px system-ui, sans-serif';
      ctx.fillText('▶ DRIVE-THRU BAY ◀', s.x + s.w * 0.5, ry + s.h * 0.52 + 16);

      ctx.restore();

      // Permanent jagged breach craters (always visible!)
      for (const br of s.breaches) {
        ctx.fillStyle = '#05080d';
        ctx.beginPath(); ctx.arc(br.x, br.y, br.r * 0.78, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }

      if (s.hp < s.maxHp) this._drawHpBar(ctx, s.x + s.w * 0.5, s.y - 18, s.w * 0.7, s.hp / s.maxHp, '#38bdf8');
    }
  }

  _drawStructuresBase(ctx, sim, ox, oy, W, H) {
    for (const s of sim.structures) {
      if (s.destroyed || s.kind === 'drive_through') continue;
      if (s.x + s.w < ox - 50 || s.x > ox + W + 50 || s.y + s.h < oy - 50 || s.y > oy + H + 50) continue;

      const hpRatio = s.hp / s.maxHp;

      if (s.kind === 'crushable') {
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.fillRect(s.x + 3, s.y + 4, s.w, s.h);
        if (s.sub === 'sandbag') {
          ctx.fillStyle = '#786848'; ctx.fillRect(s.x, s.y, s.w, s.h);
          ctx.strokeStyle = '#3f3624'; ctx.lineWidth = 2; ctx.strokeRect(s.x, s.y, s.w, s.h);
        } else if (s.sub === 'fence') {
          ctx.fillStyle = '#64748b'; ctx.fillRect(s.x, s.y, s.w, s.h);
          ctx.strokeStyle = '#1e293b'; ctx.lineWidth = 2; ctx.strokeRect(s.x, s.y, s.w, s.h);
        } else if (s.sub === 'crate') {
          ctx.fillStyle = '#92400e'; ctx.fillRect(s.x, s.y, s.w, s.h);
          ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 2; ctx.strokeRect(s.x, s.y, s.w, s.h);
        } else {
          ctx.fillStyle = '#7c2d12'; ctx.fillRect(s.x, s.y, s.w, s.h);
          ctx.strokeStyle = '#431407'; ctx.lineWidth = 2; ctx.strokeRect(s.x, s.y, s.w, s.h);
        }
        continue;
      }

      if (s.kind === 'explosive') {
        const cx = s.x + s.w * 0.5, cy = s.y + s.h * 0.5;
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        ctx.beginPath(); ctx.arc(cx + 6, cy + 8, s.w * 0.5, 0, Math.PI * 2); ctx.fill();
        if (s.sub === 'silo') {
          // 2.5D cylindrical fuel tank
          ctx.fillStyle = '#7f1d1d';
          ctx.beginPath(); ctx.arc(cx, cy + 6, s.w * 0.5, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = s.sub === 'silo' ? '#dc2626' : '#ef4444';
        ctx.beginPath(); ctx.arc(cx, cy, s.w * 0.5, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = s.sub === 'silo' ? 3.5 : 2;
        ctx.stroke();
        if (s.sub === 'silo') {
          ctx.fillStyle = '#fef08a';
          ctx.font = '900 12px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('FUEL', cx, cy + 4);
        }
        if (hpRatio < 1) this._drawHpBar(ctx, cx, s.y - 10, s.w, hpRatio, '#ef4444');
        continue;
      }

      if (s.kind === 'wall') {
        const ext = s.extH || 18;
        ctx.fillStyle = 'rgba(0,0,0,0.42)';
        ctx.fillRect(s.x + 6, s.y + 8, s.w, s.h + 4);
        // 2.5D concrete front face
        ctx.fillStyle = '#27303d';
        ctx.fillRect(s.x, s.y + s.h - 4, s.w, ext * 0.55);
        // Top cap
        ctx.fillStyle = hpRatio > 0.6 ? '#475569' : (hpRatio > 0.3 ? '#3f3f46' : '#292524');
        ctx.fillRect(s.x, s.y - 5, s.w, s.h);
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 2;
        ctx.strokeRect(s.x, s.y - 5, s.w, s.h);
        if (hpRatio <= 0.65) {
          ctx.strokeStyle = '#090d12';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(s.x + s.w * 0.2, s.y - 3);
          ctx.lineTo(s.x + s.w * 0.55, s.y + s.h * 0.45);
          ctx.lineTo(s.x + s.w * 0.35, s.y + s.h - 6);
          ctx.stroke();
        }
        continue;
      }

      // 2.5D-Extruded Solid Military Building
      const ext = s.extH || 22;
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(s.x + 11, s.y + 13, s.w, s.h + ext * 0.4);

      // South-facing extruded front facade with concrete pillars & slit windows
      ctx.fillStyle = '#18202c';
      ctx.fillRect(s.x, s.y + s.h - 6, s.w, ext);
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 2;
      ctx.strokeRect(s.x, s.y + s.h - 6, s.w, ext);
      // Illuminated armored slit windows
      ctx.fillStyle = s.tag ? '#facc15' : '#38bdf8';
      for (let wx = s.x + 14; wx < s.x + s.w - 18; wx += 26) {
        ctx.fillRect(wx, s.y + s.h + 1, 14, 5);
      }

      // Rooftop (shifted up for 2.5D height!)
      const ry = s.y - ext * 0.4;
      const baseColor = s.sub === 'radar' ? '#17253b'
        : s.sub === 'factory' ? '#36181e'
        : s.sub === 'hq' ? '#27272a'
        : '#232e3d';
      ctx.fillStyle = baseColor;
      ctx.fillRect(s.x, ry, s.w, s.h);
      ctx.strokeStyle = s.tag ? '#facc15' : '#64748b';
      ctx.lineWidth = s.tag ? 3.5 : 2.5;
      ctx.strokeRect(s.x, ry, s.w, s.h);

      // Roof inset parapet & details
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fillRect(s.x + 8, ry + 8, s.w - 16, s.h - 16);

      const cx = s.x + s.w * 0.5, cy = ry + s.h * 0.5;
      if (s.sub === 'radar') {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(sim.time * 2.5);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(0, 0, 26, -0.9, 0.9); ctx.stroke();
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath(); ctx.arc(0, 0, 7, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      } else if (s.sub === 'factory') {
        // Cooling stacks with glowing furnace vents
        ctx.fillStyle = '#0f172a';
        ctx.beginPath(); ctx.arc(s.x + 30, ry + 28, 12, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(s.x + s.w - 30, ry + 28, 12, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#f97316';
        ctx.beginPath(); ctx.arc(s.x + 30, ry + 28, 6, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(s.x + s.w - 30, ry + 28, 6, 0, Math.PI * 2); ctx.fill();
      }
      if (s.label) {
        ctx.fillStyle = s.tag ? '#fde047' : '#e2e8f0';
        ctx.font = '900 12px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(s.label, cx, cy + (s.sub === 'factory' ? 18 : 5));
      }

      // Glowing fire core on heavily damaged buildings
      if (hpRatio < 0.45) {
        const flick = Math.sin(sim.time * 18 + s.id) * 4;
        ctx.fillStyle = 'rgba(249, 115, 22, 0.8)';
        ctx.beginPath(); ctx.arc(cx + flick, cy - 6, 12 + (1 - hpRatio) * 14, 0, Math.PI * 2); ctx.fill();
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

      ctx.fillStyle = def.color + '33';
      ctx.beginPath(); ctx.arc(0, 0, 24 + Math.sin(pk.bob * 1.5) * 3, 0, Math.PI * 2); ctx.fill();

      ctx.fillStyle = '#090d14';
      ctx.strokeStyle = def.color;
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.roundRect(-15, -15, 30, 30, 6); ctx.fill(); ctx.stroke();

      ctx.fillStyle = def.color;
      ctx.font = '900 16px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(def.icon, 0, 6);

      ctx.font = '900 12px system-ui, sans-serif';
      ctx.fillStyle = '#000';
      ctx.fillText(def.label, 1, 29);
      ctx.fillStyle = def.color;
      ctx.fillText(def.label, 0, 28);
      ctx.restore();
    }
  }

  _drawPlayer(ctx, p, time) {
    const v = VEHICLES[p.vehicle];
    const altOff = v.isAir ? 22 : (p.jumpZ * 28);
    const scale = 1 + (p.jumpZ * 0.28);

    ctx.save();
    ctx.translate(p.x, p.y);

    // High-contrast tactical team ring
    ctx.strokeStyle = p.color;
    ctx.lineWidth = 2.8;
    ctx.beginPath(); ctx.arc(0, 0, v.radius + 8, 0, Math.PI * 2); ctx.stroke();

    if (p.shield > 0) {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 0, v.radius + 13, 0, Math.PI * 2); ctx.stroke();
    }

    // Ground shadow
    ctx.fillStyle = 'rgba(0,0,0,0.46)';
    ctx.beginPath(); ctx.ellipse(altOff, altOff, v.radius * 0.95, v.radius * 0.68, p.aimAngle, 0, Math.PI * 2); ctx.fill();

    // Tiger Heli Wingman Mini-Helis
    if (p.vehicle === 'heli' && p.wingmen > 0) {
      const cos = Math.cos(p.aimAngle), sin = Math.sin(p.aimAngle);
      const perpX = -sin, perpY = cos;
      for (let w = 0; w < p.wingmen; w++) {
        const side = w === 0 ? -1 : 1;
        const wx = perpX * (side * 46) - cos * 12;
        const wy = perpY * (side * 46) - sin * 12;
        ctx.save();
        ctx.translate(wx, wy);
        ctx.rotate(p.aimAngle);
        ctx.fillStyle = '#0284c7'; ctx.fillRect(-11, -5, 22, 10);
        ctx.fillStyle = '#38bdf8'; ctx.fillRect(3, -3.5, 7, 7);
        ctx.rotate(p.rotorAngle * 1.4);
        ctx.strokeStyle = 'rgba(224,242,254,0.85)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(-14, 0); ctx.lineTo(14, 0); ctx.moveTo(0, -14); ctx.lineTo(0, 14); ctx.stroke();
        ctx.restore();
      }
    }

    ctx.scale(scale, scale);

    if (p.vehicle === 'heli') {
      ctx.save();
      ctx.rotate(p.aimAngle);
      // Tail boom & stabilizer
      ctx.fillStyle = '#1e293b'; ctx.fillRect(-32, -3.5, 22, 7);
      ctx.fillStyle = '#0284c7'; ctx.fillRect(-34, -10, 5, 20);
      // Twin weapon pylons with visible orange bombs
      ctx.fillStyle = '#334155'; ctx.fillRect(-6, -18, 16, 6); ctx.fillRect(-6, 12, 16, 6);
      ctx.fillStyle = '#fb923c'; ctx.fillRect(4, -17, 7, 4); ctx.fillRect(4, 13, 7, 4);
      // Armored fuselage with bevel
      ctx.fillStyle = p.hitFlash > 0 ? '#fff' : '#0f4c75';
      ctx.beginPath(); ctx.roundRect(-15, -11, 34, 22, 8); ctx.fill();
      ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2; ctx.stroke();
      // Glowing cyan sensor cockpit
      ctx.fillStyle = '#7dd3fc';
      ctx.beginPath(); ctx.ellipse(9, 0, 9, 6, 0, 0, Math.PI * 2); ctx.fill();
      // Translucent rotor blur disc + spinning blades
      ctx.fillStyle = 'rgba(226, 232, 240, 0.12)';
      ctx.beginPath(); ctx.arc(0, 0, 30, 0, Math.PI * 2); ctx.fill();
      ctx.rotate(p.rotorAngle);
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.9)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(-30, 0); ctx.lineTo(30, 0); ctx.moveTo(0, -30); ctx.lineTo(0, 30); ctx.stroke();
      ctx.restore();
    } else if (p.vehicle === 'vtol') {
      ctx.save();
      ctx.rotate(p.aimAngle);
      const flameLen = p.boostTimer > 0 ? 36 : 14;
      ctx.fillStyle = p.boostTimer > 0 ? '#67e8f9' : '#38bdf8';
      ctx.beginPath();
      ctx.moveTo(-18, -8); ctx.lineTo(-18 - flameLen, -4.5); ctx.lineTo(-18, -1);
      ctx.moveTo(-18, 1); ctx.lineTo(-18 - flameLen, 4.5); ctx.lineTo(-18, 8);
      ctx.fill();
      ctx.fillStyle = p.hitFlash > 0 ? '#fff' : '#312e81';
      ctx.beginPath();
      ctx.moveTo(28, 0); ctx.lineTo(-12, -25); ctx.lineTo(-22, -15);
      ctx.lineTo(-14, 0); ctx.lineTo(-22, 15); ctx.lineTo(-12, 25);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#a78bfa'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = '#67e8f9';
      ctx.beginPath(); ctx.ellipse(9, 0, 10, 4.5, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    } else if (p.vehicle === 'tank') {
      ctx.save();
      ctx.rotate(p.hullAngle);
      // Articulated dark treads
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(-25, -21, 50, 10); ctx.fillRect(-25, 11, 50, 10);
      ctx.fillStyle = '#334155';
      for (let tx = -21; tx <= 18; tx += 8) {
        ctx.fillRect(tx, -20, 4, 8); ctx.fillRect(tx, 12, 4, 8);
      }
      // Sloped heavy armored hull
      ctx.fillStyle = p.hitFlash > 0 ? '#fff' : '#166534';
      ctx.beginPath(); ctx.roundRect(-22, -14, 44, 28, 5); ctx.fill();
      ctx.strokeStyle = '#4ade80'; ctx.lineWidth = 2; ctx.stroke();
      // Dozer Ram Blade with yellow-black hazard stripes!
      if (p.mods.dozer) {
        ctx.fillStyle = '#facc15'; ctx.fillRect(22, -21, 9, 42);
        ctx.fillStyle = '#0f172a';
        for (let dy = -18; dy < 18; dy += 10) ctx.fillRect(22, dy, 9, 4);
      }
      ctx.restore();

      // Independent 360° Sloped Turret
      ctx.save();
      ctx.rotate(p.aimAngle);
      ctx.fillStyle = '#14532d';
      ctx.beginPath(); ctx.roundRect(-13, -12, 26, 24, 6); ctx.fill();
      ctx.strokeStyle = '#86efac'; ctx.lineWidth = 1.8; ctx.stroke();
      ctx.fillStyle = '#fb923c';
      if (p.mods.twin_barrel) {
        ctx.fillRect(8, -8, 28, 5); ctx.fillRect(8, 3, 28, 5);
      } else {
        ctx.fillRect(8, -4.5, 30, 9);
        ctx.fillStyle = '#facc15'; ctx.fillRect(34, -5.5, 5, 11);
      }
      ctx.restore();
    } else if (p.vehicle === 'mech') {
      const stride = Math.sin(p.walkPhase) * 9;
      ctx.save();
      ctx.rotate(p.hullAngle);
      ctx.fillStyle = '#334155';
      ctx.fillRect(-7 + stride, -19, 15, 9); ctx.fillRect(-7 - stride, 10, 15, 9);
      ctx.restore();

      ctx.save();
      ctx.rotate(p.aimAngle);
      // Heavy arm weapon pods
      ctx.fillStyle = '#991b1b';
      ctx.fillRect(-2, -24, 26, 9); ctx.fillRect(-2, 15, 26, 9);
      ctx.fillStyle = '#facc15'; ctx.fillRect(20, -23, 5, 7); ctx.fillRect(20, 16, 5, 7);
      // Armored mech chassis
      ctx.fillStyle = p.hitFlash > 0 ? '#fff' : '#b45309';
      ctx.beginPath(); ctx.roundRect(-15, -16, 30, 32, 7); ctx.fill();
      ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 2.2; ctx.stroke();
      // Glowing cyan visor & Tesla coils
      ctx.fillStyle = '#38bdf8'; ctx.fillRect(6, -8, 7, 16);
      if (p.mods.tesla) {
        ctx.strokeStyle = '#67e8f9'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(-6, -16, 5, 0, Math.PI * 2); ctx.arc(-6, 16, 5, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    }

    ctx.scale(1 / scale, 1 / scale);
    ctx.font = '900 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#000'; ctx.fillText(p.name, 1, -v.radius - 13);
    ctx.fillStyle = p.color; ctx.fillText(p.name, 0, -v.radius - 14);
    this._drawHpBar(ctx, 0, v.radius + 14, 48, p.hp / p.maxHp, '#4ade80');
    ctx.restore();
  }

  _drawEnemy(ctx, e, time) {
    const t = ENEMY_TYPES[e.type] || ENEMY_TYPES.jeep;
    ctx.save();
    ctx.translate(e.x, e.y);

    if (e.isBoss) {
      if (e.isAir) {
        // Boss Harbor Command Gunship
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        ctx.beginPath(); ctx.ellipse(26, 28, 48, 30, e.turretAngle, 0, Math.PI * 2); ctx.fill();
        ctx.rotate(e.turretAngle);
        ctx.fillStyle = e.hitFlash > 0 ? '#fff' : '#881337';
        ctx.beginPath(); ctx.roundRect(-48, -26, 96, 52, 14); ctx.fill();
        ctx.strokeStyle = '#f43f5e'; ctx.lineWidth = 3.5; ctx.stroke();
        ctx.fillStyle = '#fb923c'; ctx.fillRect(10, -34, 28, 10); ctx.fillRect(10, 24, 28, 10);
        ctx.rotate(e.rotorAngle);
        ctx.strokeStyle = 'rgba(254,205,211,0.85)'; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(-58, 0); ctx.lineTo(58, 0); ctx.moveTo(0, -58); ctx.lineTo(0, 58); ctx.stroke();
        ctx.rotate(-e.rotorAngle - e.turretAngle);
      } else {
        // Siege Goliath Tank / Outpost X Dreadnought
        ctx.rotate(e.angle);
        ctx.fillStyle = '#090d12';
        ctx.fillRect(-e.radius - 4, -e.radius * 0.85, (e.radius + 4) * 2, 14);
        ctx.fillRect(-e.radius - 4, e.radius * 0.85 - 14, (e.radius + 4) * 2, 14);
        ctx.fillStyle = e.hitFlash > 0 ? '#fff' : (e.type === 'boss_goliath' ? '#7c2d12' : '#7f1d1d');
        ctx.beginPath(); ctx.roundRect(-e.radius, -e.radius * 0.72, e.radius * 2, e.radius * 1.44, 12); ctx.fill();
        ctx.strokeStyle = '#facc15'; ctx.lineWidth = 4; ctx.stroke();
        ctx.rotate(-e.angle + e.turretAngle);
        ctx.fillStyle = '#dc2626';
        ctx.beginPath(); ctx.arc(0, 0, e.radius * 0.42, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fca5a5';
        ctx.fillRect(10, -14, e.radius * 0.8, 9);
        ctx.fillRect(10, 5, e.radius * 0.8, 9);
        ctx.rotate(-e.turretAngle);
      }
      this._drawHpBar(ctx, 0, -e.radius - 14, 130, e.hp / e.maxHp, '#f43f5e');
    } else if (e.type === 'convoy') {
      ctx.rotate(e.angle);
      ctx.fillStyle = '#ca8a04'; ctx.fillRect(-26, -14, 52, 28);
      ctx.strokeStyle = '#fef08a'; ctx.lineWidth = 2.5; ctx.strokeRect(-26, -14, 52, 28);
      ctx.fillStyle = '#0f172a'; ctx.font = '900 11px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('LOOT', 0, 4);
      ctx.rotate(-e.angle);
      this._drawHpBar(ctx, 0, -24, 44, e.hp / e.maxHp, '#facc15');
    } else if (e.isAir) {
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.beginPath(); ctx.ellipse(18, 18, 18, 12, e.turretAngle, 0, Math.PI * 2); ctx.fill();
      ctx.rotate(e.turretAngle);
      ctx.fillStyle = e.hitFlash > 0 ? '#fff' : '#be123c';
      ctx.beginPath(); ctx.roundRect(-16, -9, 32, 18, 6); ctx.fill();
      ctx.strokeStyle = '#fb7185'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.rotate(e.rotorAngle);
      ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(-22, 0); ctx.lineTo(22, 0); ctx.moveTo(0, -22); ctx.lineTo(0, 22); ctx.stroke();
      ctx.rotate(-e.rotorAngle - e.turretAngle);
      this._drawHpBar(ctx, 0, -26, 36, e.hp / e.maxHp, '#f43f5e');
    } else {
      ctx.rotate(e.angle);
      ctx.fillStyle = e.hitFlash > 0 ? '#fff' : t.color;
      ctx.beginPath(); ctx.roundRect(-e.radius, -e.radius * 0.78, e.radius * 2, e.radius * 1.56, 5); ctx.fill();
      ctx.strokeStyle = '#090d12'; ctx.lineWidth = 2.2; ctx.stroke();
      ctx.rotate(-e.angle + e.turretAngle);
      ctx.fillStyle = '#fecaca';
      ctx.fillRect(0, -3.5, e.radius + 9, 7);
      ctx.rotate(-e.turretAngle);
      this._drawHpBar(ctx, 0, -e.radius - 10, 36, e.hp / e.maxHp, '#ef4444');
    }

    if (e.stunTimer > 0) {
      ctx.strokeStyle = '#60a5fa'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 0, e.radius + 6, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
  }

  _drawSmoke(ctx, sim, ox, oy, W, H) {
    for (const sm of sim.smoke) {
      if (sm.x < ox - 80 || sm.x > ox + W + 80 || sm.y < oy - 80 || sm.y > oy + H + 80) continue;
      const a = clamp(sm.life / sm.maxLife, 0, 1) * 0.48;
      ctx.fillStyle = sm.dark ? ('rgba(15, 19, 26, ' + a.toFixed(2) + ')') : ('rgba(100, 116, 139, ' + a.toFixed(2) + ')');
      ctx.beginPath(); ctx.arc(sm.x, sm.y, sm.r, 0, Math.PI * 2); ctx.fill();
    }
  }

  _drawProjectiles(ctx, sim) {
    for (const pr of sim.projectiles) {
      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(pr.x, pr.y, pr.radius * 0.65, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = pr.color || '#fde047';
      ctx.lineWidth = Math.max(2.5, pr.radius * 0.95);
      ctx.beginPath();
      ctx.moveTo(pr.x, pr.y);
      ctx.lineTo(pr.x - pr.vx * 0.032, pr.y - pr.vy * 0.032);
      ctx.stroke();
      ctx.restore();
    }
  }

  _drawAdditiveLighting(ctx, sim, ox, oy, W, H) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // 1. Dynamic Vehicle Headlights
    for (const p of sim.players) {
      if (!p.alive) continue;
      const ang = p.aimAngle;
      const grad = ctx.createRadialGradient(p.x, p.y, 12, p.x + Math.cos(ang) * 120, p.y + Math.sin(ang) * 120, 180);
      grad.addColorStop(0, 'rgba(186, 230, 253, 0.22)');
      grad.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.arc(p.x, p.y, 210, ang - 0.32, ang + 0.32);
      ctx.closePath();
      ctx.fill();
    }

    // 2. Sweeping Tactical Searchlight Cones!
    for (const sl of sim.searchlights) {
      if (sl.disabledTimer > 0) continue;
      if (sl.y < oy - 500 || sl.y > oy + H + 500) continue;
      const ang = sl.baseAngle + Math.sin(sim.time * sl.speed + sl.x) * sl.sweepRange;
      const grad = ctx.createRadialGradient(sl.x, sl.y, 8, sl.x, sl.y, sl.len);
      grad.addColorStop(0, sl.color + '44');
      grad.addColorStop(0.6, sl.color + '1c');
      grad.addColorStop(1, sl.color + '00');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(sl.x, sl.y);
      ctx.arc(sl.x, sl.y, sl.len, ang - 0.22, ang + 0.22);
      ctx.closePath();
      ctx.fill();
      // Searchlight tower emitter glow
      ctx.fillStyle = sl.color;
      ctx.beginPath(); ctx.arc(sl.x, sl.y, 6, 0, Math.PI * 2); ctx.fill();
    }

    // 3. Explosion & Muzzle Ground Illumination Flashes
    for (const fl of sim.flashes) {
      const a = clamp(fl.life / fl.maxLife, 0, 1) * 0.45;
      const grad = ctx.createRadialGradient(fl.x, fl.y, 4, fl.x, fl.y, fl.r);
      grad.addColorStop(0, fl.color + '88');
      grad.addColorStop(1, fl.color + '00');
      ctx.globalAlpha = a;
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.arc(fl.x, fl.y, fl.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;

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

  _drawVignette(ctx, W, H, strength) {
    const grad = ctx.createRadialGradient(W * 0.5, H * 0.5, Math.min(W, H) * 0.34, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(3, 6, 12, ' + (strength + 0.25).toFixed(2) + ')');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  }

  _drawPopups(ctx, sim) {
    ctx.textAlign = 'center';
    for (const pp of sim.popups) {
      ctx.save();
      ctx.globalAlpha = clamp(pp.life / pp.maxLife, 0, 1);
      const sz = Math.round(16 * (pp.scale || 1));
      ctx.font = '900 ' + sz + 'px system-ui, sans-serif';
      ctx.fillStyle = '#000'; ctx.fillText(pp.text, pp.x + 2, pp.y + 2);
      ctx.fillStyle = pp.color; ctx.fillText(pp.text, pp.x, pp.y);
      ctx.restore();
    }
  }

  _drawObjectiveArrows(ctx, sim, ox, oy, W, H) {
    const targets = sim.getObjectiveTargets();
    if (!targets.length) return;
    const cx = W * 0.5, cy = H * 0.5, pad = 46;
    const off = targets.filter(t => t.x < ox || t.x > ox + W || t.y < oy || t.y > oy + H).slice(0, 2);
    for (const t of off) {
      const ang = Math.atan2(t.y - (oy + cy), t.x - (ox + cx));
      const rx = cx - pad, ry = cy - pad;
      const cos = Math.cos(ang), sin = Math.sin(ang);
      const k = Math.min(Math.abs(rx / (cos || 0.0001)), Math.abs(ry / (sin || 0.0001)));
      const ax = cx + cos * k, ay = cy + sin * k;
      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(ang);
      ctx.fillStyle = t.color; ctx.strokeStyle = '#090d14'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(16, 0); ctx.lineTo(-10, -11); ctx.lineTo(-5, 0); ctx.lineTo(-10, 11); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.restore();
    }
  }

  _drawHpBar(ctx, cx, y, w, ratio, color) {
    const r = clamp(ratio, 0, 1);
    ctx.fillStyle = 'rgba(9, 13, 20, 0.88)';
    ctx.fillRect(cx - w * 0.5 - 1, y - 1, w + 2, 7);
    ctx.fillStyle = color;
    ctx.fillRect(cx - w * 0.5, y, w * r, 5);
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
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x * sx, p.y * sy, p.slot === focusSlot ? 4.5 : 3.5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
    }
  }

  // Minimal v0.3.0 placeholder hooks for Cid's Phase 2 visual overhaul
  _drawV3Hooks(ctx, sim) {
    // 1. Spider Mines
    for (const m of (sim.mines || [])) {
      ctx.fillStyle = '#1e293b';
      ctx.beginPath(); ctx.arc(m.x, m.y, 7, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = m.armed && Math.sin(sim.time * 16) > 0 ? '#ef4444' : '#7f1d1d';
      ctx.beginPath(); ctx.arc(m.x, m.y, 3, 0, Math.PI * 2); ctx.fill();
    }
    // 2. Tank Siege Mode lock ring & Mech Heat gauge
    for (const p of sim.players) {
      if (!p.alive) continue;
      if (p.vehicle === 'tank' && p.siegeMode > 0) {
        ctx.strokeStyle = p.siegeMode === 2 ? 'rgba(251, 146, 60, 0.7)' : 'rgba(250, 204, 21, 0.5)';
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(p.x, p.y, 44, 0, Math.PI * 2); ctx.stroke();
      }
      if (p.vehicle === 'mech' && p.heat > 1) {
        const bx = p.x + 32, by = p.y - 22, bh = 44;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.75)';
        ctx.fillRect(bx, by, 7, bh);
        const fillH = Math.round((clamp(p.heat, 0, 100) / 100) * bh);
        ctx.fillStyle = p.overheatTimer > 0 ? '#ef4444' : (p.heat >= 70 ? '#fb923c' : '#facc15');
        ctx.fillRect(bx + 1, by + bh - fillH, 5, fillH);
      }
      if (p.vehicle === 'vtol' && p.locks && p.locks.length) {
        ctx.strokeStyle = '#f43f5e';
        ctx.lineWidth = 2.5;
        for (const id of p.locks) {
          const e = sim.enemies.find(en => en.id === id);
          if (e) ctx.strokeRect(e.x - e.radius - 4, e.y - e.radius - 4, (e.radius + 4) * 2, (e.radius + 4) * 2);
        }
      }
    }
    // 3. Painted enemies & Boss subsystems / Reactor Vent
    for (const e of sim.enemies) {
      if (e.paintTimer > 0) {
        ctx.strokeStyle = '#f43f5e';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(e.x, e.y - e.radius - 14);
        ctx.lineTo(e.x + 8, e.y - e.radius - 6);
        ctx.lineTo(e.x, e.y - e.radius + 2);
        ctx.lineTo(e.x - 8, e.y - e.radius - 6);
        ctx.closePath();
        ctx.stroke();
      }
      if (e.isBoss && e.subsystems) {
        for (const sb of e.subsystems) {
          if (sb.destroyed) continue;
          ctx.fillStyle = '#facc15';
          ctx.beginPath(); ctx.arc(e.x + sb.ox, e.y + sb.oy, 7, 0, Math.PI * 2); ctx.fill();
        }
        if (e.ventOpen) {
          ctx.strokeStyle = '#f97316';
          ctx.lineWidth = 4;
          ctx.beginPath(); ctx.arc(e.x, e.y, e.radius * 0.5, 0, Math.PI * 2); ctx.stroke();
        }
      }
    }
  }
}
