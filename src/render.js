'use strict';

class OutpostRenderer {
  constructor(canvas, minimapCanvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.mmCanvas = minimapCanvas;
    this.mmCtx = minimapCanvas ? minimapCanvas.getContext('2d') : null;
    this.camX = 520;
    this.camY = 2640;
    this.viewW = 1280;
    this.viewH = 800;
  }

  resize(w, h) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.viewW = w;
    this.viewH = h;
    this.canvas.width = Math.max(1, Math.floor(w * dpr));
    this.canvas.height = Math.max(1, Math.floor(h * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  screenToWorld(sx, sy) {
    return {
      x: this.camX - this.viewW * 0.5 + sx,
      y: this.camY - this.viewH * 0.5 + sy,
    };
  }

  render(sim, focusSlot = 0) {
    const ctx = this.ctx;
    const W = this.viewW, H = this.viewH;
    const focus = sim.players.find(p => p.slot === focusSlot) || sim.players[0];

    if (focus) {
      const tx = clamp(focus.x, W * 0.5, WORLD_W - W * 0.5);
      const ty = clamp(focus.y, H * 0.5, WORLD_H - H * 0.5);
      this.camX += (tx - this.camX) * 0.16;
      this.camY += (ty - this.camY) * 0.16;
    }

    const shakeX = sim.shake > 0.2 ? (Math.random() - 0.5) * sim.shake * 1.4 : 0;
    const shakeY = sim.shake > 0.2 ? (Math.random() - 0.5) * sim.shake * 1.4 : 0;
    const ox = Math.round(this.camX - W * 0.5 + shakeX);
    const oy = Math.round(this.camY - H * 0.5 + shakeY);

    ctx.save();
    ctx.fillStyle = '#252f28';
    ctx.fillRect(0, 0, W, H);
    ctx.translate(-ox, -oy);

    this._drawTerrain(ctx, sim, ox, oy, W, H);
    this._drawDecals(ctx, sim, ox, oy, W, H);
    this._drawPads(ctx, sim);
    this._drawDriveThroughInteriors(ctx, sim, ox, oy, W, H);
    this._drawStructuresBase(ctx, sim, ox, oy, W, H);
    this._drawPickups(ctx, sim);

    // Ground entities
    for (const e of sim.enemies) if (!e.isAir) this._drawEnemy(ctx, e, sim.time);
    for (const p of sim.players) if (p.alive && !VEHICLES[p.vehicle].isAir && p.jumpZ <= 0.05) this._drawPlayer(ctx, p, sim.time);

    // Drive-through roofs (drawn OVER ground players inside, with smooth cutaway alpha!)
    this._drawDriveThroughRoofs(ctx, sim, ox, oy, W, H);

    // Air entities & Jumping Mechs (drawn OVER buildings & roofs!)
    for (const e of sim.enemies) if (e.isAir) this._drawEnemy(ctx, e, sim.time);
    for (const p of sim.players) if (p.alive && (VEHICLES[p.vehicle].isAir || p.jumpZ > 0.05)) this._drawPlayer(ctx, p, sim.time);

    this._drawProjectiles(ctx, sim);
    this._drawEffects(ctx, sim);
    this._drawPopups(ctx, sim);

    ctx.restore();

    // Screen-space objective edge arrows
    this._drawObjectiveArrows(ctx, sim, ox, oy, W, H);

    // Minimap
    if (this.mmCtx) this._drawMinimap(sim, focusSlot);
  }

  _drawTerrain(ctx, sim, ox, oy, W, H) {
    const tile = 160;
    const x0 = Math.max(0, Math.floor(ox / tile) * tile);
    const y0 = Math.max(0, Math.floor(oy / tile) * tile);
    const x1 = Math.min(WORLD_W, ox + W + tile);
    const y1 = Math.min(WORLD_H, oy + H + tile);

    for (let y = y0; y < y1; y += tile) {
      for (let x = x0; x < x1; x += tile) {
        const alt = ((x / tile + y / tile) & 1) === 0;
        ctx.fillStyle = alt ? '#2b362d' : '#263128';
        ctx.fillRect(x, y, tile, tile);
      }
    }

    ctx.strokeStyle = 'rgba(255,255,255,0.04)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = x0; x <= x1; x += tile) { ctx.moveTo(x, y0); ctx.lineTo(x, y1); }
    for (let y = y0; y <= y1; y += tile) { ctx.moveTo(x0, y); ctx.lineTo(x1, y); }
    ctx.stroke();

    // Allied Base concrete apron
    ctx.fillStyle = '#334155';
    ctx.fillRect(360, 2500, 320, 300);
    ctx.strokeStyle = '#22c55e';
    ctx.lineWidth = 3;
    ctx.strokeRect(364, 2504, 312, 292);

    // Central Citadel concrete courtyard
    ctx.fillStyle = '#3b424c';
    ctx.fillRect(1240, 1240, 728, 728);

    // Roads
    for (const r of sim.roads) {
      ctx.fillStyle = '#333942';
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.strokeStyle = '#4b5563';
      ctx.lineWidth = 3;
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      ctx.strokeStyle = '#eab308';
      ctx.lineWidth = 3;
      ctx.setLineDash([22, 18]);
      ctx.beginPath();
      if (r.dir === 'h') {
        ctx.moveTo(r.x, r.y + r.h * 0.5);
        ctx.lineTo(r.x + r.w, r.y + r.h * 0.5);
      } else {
        ctx.moveTo(r.x + r.w * 0.5, r.y);
        ctx.lineTo(r.x + r.w * 0.5, r.y + r.h);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Water canals & bridges
    for (const w of sim.waterZones) {
      ctx.fillStyle = '#0c4a6e';
      ctx.fillRect(w.x, w.y, w.w, w.h);
      ctx.fillStyle = '#0369a1';
      ctx.fillRect(w.x, w.y + 10, w.w, w.h - 20);
      ctx.fillStyle = '#475569';
      ctx.fillRect(w.bridgeX, w.y - 6, w.bridgeW, w.h + 12);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 3;
      ctx.strokeRect(w.bridgeX, w.y - 6, w.bridgeW, w.h + 12);
    }

    // Landmark stenciled ground labels
    ctx.font = '800 22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    for (const lm of sim.landmarks) {
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillText(lm.name, lm.x, lm.y + 6);
    }

    ctx.strokeStyle = '#ef4444';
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
        ctx.fillStyle = '#111827';
        ctx.fillRect(-5, -13, 10, 5);
        ctx.fillRect(-5, 8, 10, 5);
      } else if (d.kind === 'crater' || d.kind === 'scorch') {
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(0, 0, d.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#1e293b';
        ctx.beginPath();
        ctx.arc(0, 0, d.size * 0.55, 0, Math.PI * 2);
        ctx.fill();
      } else if (d.kind === 'rubble') {
        ctx.fillStyle = '#475569';
        ctx.fillRect(-d.size * 0.7, -d.size * 0.55, d.size * 1.4, d.size * 1.1);
        ctx.fillStyle = '#64748b';
        ctx.fillRect(-d.size * 0.4, -d.size * 0.3, d.size * 0.5, d.size * 0.4);
        ctx.fillRect(d.size * 0.1, d.size * 0.05, d.size * 0.4, d.size * 0.35);
      }
      ctx.restore();
    }
  }

  _drawPads(ctx, sim) {
    const pulse = (0.65 + 0.35 * Math.sin(sim.time * 4)).toFixed(2);
    for (const pad of sim.pads) {
      ctx.save();
      ctx.translate(pad.x, pad.y);
      ctx.fillStyle = 'rgba(22, 163, 74, 0.22)';
      ctx.beginPath();
      ctx.arc(0, 0, pad.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(74, 222, 128, ' + pulse + ')';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, pad.r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#4ade80';
      ctx.font = '900 18px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('SWAP [E]', 0, -4);
      ctx.font = '700 12px system-ui, sans-serif';
      ctx.fillStyle = '#bbf7d0';
      ctx.fillText('REPAIR PAD', 0, 14);
      ctx.restore();
    }
  }

  _drawDriveThroughInteriors(ctx, sim, ox, oy, W, H) {
    for (const s of sim.structures) {
      if (s.destroyed || s.kind !== 'drive_through') continue;
      if (s.x + s.w < ox - 40 || s.x > ox + W + 40 || s.y + s.h < oy - 40 || s.y > oy + H + 40) continue;

      ctx.fillStyle = '#1e293b';
      ctx.fillRect(s.x, s.y, s.w, s.h);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 3;
      ctx.setLineDash([12, 10]);
      ctx.strokeRect(s.x + 8, s.y + 8, s.w - 16, s.h - 16);
      ctx.setLineDash([]);

      ctx.fillStyle = 'rgba(250, 204, 21, 0.14)';
      ctx.fillRect(s.x + 12, s.y + s.h * 0.35, s.w - 24, s.h * 0.3);

      for (const ip of s.interiorProps) {
        if (ip.destroyed) continue;
        if (ip.kind === 'barrel') {
          ctx.fillStyle = '#dc2626';
          ctx.beginPath();
          ctx.arc(ip.x, ip.y, 11, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#fef08a';
          ctx.lineWidth = 2;
          ctx.stroke();
        } else {
          ctx.fillStyle = '#b45309';
          ctx.fillRect(ip.x - 12, ip.y - 12, 24, 24);
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 2;
          ctx.strokeRect(ip.x - 12, ip.y - 12, 24, 24);
        }
      }
    }
  }

  _drawDriveThroughRoofs(ctx, sim, ox, oy, W, H) {
    for (const s of sim.structures) {
      if (s.destroyed || s.kind !== 'drive_through') continue;
      if (s.x + s.w < ox - 40 || s.x > ox + W + 40 || s.y + s.h < oy - 40 || s.y > oy + H + 40) continue;

      ctx.save();
      ctx.globalAlpha = s.roofAlpha;

      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(s.x + 8, s.y + 8, s.w, s.h);

      ctx.fillStyle = s.sub === 'hangar' ? '#3b5268' : '#475569';
      ctx.fillRect(s.x, s.y, s.w, s.h);
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 4;
      ctx.strokeRect(s.x, s.y, s.w, s.h);

      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 2;
      for (let rx = s.x + 24; rx < s.x + s.w - 10; rx += 24) {
        ctx.beginPath();
        ctx.moveTo(rx, s.y + 4);
        ctx.lineTo(rx, s.y + s.h - 4);
        ctx.stroke();
      }

      ctx.fillStyle = '#facc15';
      ctx.fillRect(s.x - 3, s.y + s.h * 0.3, 8, s.h * 0.4);
      ctx.fillRect(s.x + s.w - 5, s.y + s.h * 0.3, 8, s.h * 0.4);

      ctx.fillStyle = '#f8fafc';
      ctx.font = '800 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('DRIVE-THRU', s.x + s.w * 0.5, s.y + s.h * 0.5 + 5);

      ctx.restore();

      for (const br of s.breaches) {
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(br.x, br.y, br.r * 0.72, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      if (s.hp < s.maxHp) this._drawHpBar(ctx, s.x + s.w * 0.5, s.y - 10, s.w * 0.7, s.hp / s.maxHp, '#38bdf8');
    }
  }

  _drawStructuresBase(ctx, sim, ox, oy, W, H) {
    for (const s of sim.structures) {
      if (s.destroyed || s.kind === 'drive_through') continue;
      if (s.x + s.w < ox - 40 || s.x > ox + W + 40 || s.y + s.h < oy - 40 || s.y > oy + H + 40) continue;

      const hpRatio = s.hp / s.maxHp;

      if (s.kind === 'crushable') {
        if (s.sub === 'sandbag') {
          ctx.fillStyle = '#a89060';
          ctx.fillRect(s.x, s.y, s.w, s.h);
          ctx.strokeStyle = '#5c4d32';
          ctx.lineWidth = 2;
          ctx.strokeRect(s.x, s.y, s.w, s.h);
        } else if (s.sub === 'fence') {
          ctx.fillStyle = '#94a3b8';
          ctx.fillRect(s.x, s.y, s.w, s.h);
          ctx.strokeStyle = '#334155';
          ctx.lineWidth = 2;
          ctx.strokeRect(s.x, s.y, s.w, s.h);
        } else if (s.sub === 'crate') {
          ctx.fillStyle = '#b45309';
          ctx.fillRect(s.x, s.y, s.w, s.h);
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 2;
          ctx.strokeRect(s.x, s.y, s.w, s.h);
        } else {
          ctx.fillStyle = '#9a3412';
          ctx.fillRect(s.x, s.y, s.w, s.h);
          ctx.strokeStyle = '#431407';
          ctx.lineWidth = 2;
          ctx.strokeRect(s.x, s.y, s.w, s.h);
        }
        continue;
      }

      if (s.kind === 'explosive') {
        const cx = s.x + s.w * 0.5, cy = s.y + s.h * 0.5;
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.beginPath();
        ctx.arc(cx + 4, cy + 4, s.w * 0.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = s.sub === 'silo' ? '#dc2626' : '#ef4444';
        ctx.beginPath();
        ctx.arc(cx, cy, s.w * 0.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = s.sub === 'silo' ? 4 : 2;
        ctx.stroke();

        if (s.sub === 'silo') {
          ctx.fillStyle = '#fef08a';
          ctx.font = '900 12px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('FUEL', cx, cy + 4);
        }
        if (hpRatio < 1) this._drawHpBar(ctx, cx, s.y - 8, s.w, hpRatio, '#ef4444');
        continue;
      }

      if (s.kind === 'wall') {
        ctx.fillStyle = 'rgba(0,0,0,0.32)';
        ctx.fillRect(s.x + 4, s.y + 4, s.w, s.h);
        ctx.fillStyle = hpRatio > 0.6 ? '#64748b' : (hpRatio > 0.3 ? '#52525b' : '#44403c');
        ctx.fillRect(s.x, s.y, s.w, s.h);
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 2;
        ctx.strokeRect(s.x, s.y, s.w, s.h);
        if (hpRatio <= 0.65) {
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(s.x + s.w * 0.25, s.y + 2);
          ctx.lineTo(s.x + s.w * 0.55, s.y + s.h * 0.5);
          ctx.lineTo(s.x + s.w * 0.4, s.y + s.h - 2);
          ctx.stroke();
        }
        continue;
      }

      ctx.fillStyle = 'rgba(0,0,0,0.38)';
      ctx.fillRect(s.x + 8, s.y + 8, s.w, s.h);

      const baseColor = s.sub === 'radar' ? '#1e3a5f'
        : s.sub === 'factory' ? '#4c1d24'
        : s.sub === 'hq' ? '#3f3f46'
        : '#334155';
      ctx.fillStyle = baseColor;
      ctx.fillRect(s.x, s.y, s.w, s.h);
      ctx.strokeStyle = s.tag ? '#facc15' : '#94a3b8';
      ctx.lineWidth = s.tag ? 3.5 : 2.5;
      ctx.strokeRect(s.x, s.y, s.w, s.h);

      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(s.x + 10, s.y + 10, s.w - 20, s.h - 20);

      const cx = s.x + s.w * 0.5, cy = s.y + s.h * 0.5;
      if (s.sub === 'radar') {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(sim.time * 2.2);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(0, 0, 26, -0.9, 0.9);
        ctx.stroke();
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.arc(0, 0, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (s.label) {
        ctx.fillStyle = s.tag ? '#fde047' : '#e2e8f0';
        ctx.font = '800 13px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(s.label, cx, cy + 5);
      }

      if (hpRatio < 0.65) {
        const flicker = Math.sin(sim.time * 16 + s.id) * 4;
        ctx.fillStyle = hpRatio < 0.35 ? 'rgba(249, 115, 22, 0.72)' : 'rgba(100, 116, 139, 0.55)';
        ctx.beginPath();
        ctx.arc(cx + flicker, cy - 6, 14 + (1 - hpRatio) * 14, 0, Math.PI * 2);
        ctx.fill();
      }

      if (hpRatio < 1 || s.tag) {
        this._drawHpBar(ctx, cx, s.y - 10, Math.min(110, s.w * 0.8), hpRatio, s.tag ? '#facc15' : '#fb923c');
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
      ctx.beginPath();
      ctx.arc(0, 0, 24 + Math.sin(pk.bob * 1.5) * 3, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = def.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(-15, -15, 30, 30, 6);
      ctx.fill();
      ctx.stroke();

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
    const altOff = v.isAir ? 20 : (p.jumpZ * 26);
    const scale = 1 + (p.jumpZ * 0.28);

    ctx.save();
    ctx.translate(p.x, p.y);

    ctx.strokeStyle = p.color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, v.radius + 7, 0, Math.PI * 2);
    ctx.stroke();

    if (p.shield > 0) {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, v.radius + 12, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(0,0,0,0.38)';
    ctx.beginPath();
    ctx.ellipse(altOff, altOff, v.radius * 0.9, v.radius * 0.65, p.aimAngle, 0, Math.PI * 2);
    ctx.fill();

    if (p.vehicle === 'heli' && p.wingmen > 0) {
      const cos = Math.cos(p.aimAngle), sin = Math.sin(p.aimAngle);
      const perpX = -sin, perpY = cos;
      for (let w = 0; w < p.wingmen; w++) {
        const side = w === 0 ? -1 : 1;
        const wx = perpX * (side * 44) - cos * 12;
        const wy = perpY * (side * 44) - sin * 12;
        ctx.save();
        ctx.translate(wx, wy);
        ctx.rotate(p.aimAngle);
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(-10, -5, 20, 10);
        ctx.fillStyle = '#facc15';
        ctx.fillRect(4, -3, 6, 6);
        ctx.rotate(p.rotorAngle * 1.3);
        ctx.strokeStyle = 'rgba(255,255,255,0.75)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-13, 0); ctx.lineTo(13, 0);
        ctx.moveTo(0, -13); ctx.lineTo(0, 13);
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.scale(scale, scale);

    if (p.vehicle === 'heli') {
      ctx.save();
      ctx.rotate(p.aimAngle);
      ctx.fillStyle = p.hitFlash > 0 ? '#fff' : '#0284c7';
      ctx.fillRect(-30, -3, 20, 6);
      ctx.fillRect(-32, -9, 5, 18);
      ctx.fillStyle = p.hitFlash > 0 ? '#fff' : '#38bdf8';
      ctx.beginPath();
      ctx.roundRect(-14, -10, 32, 20, 8);
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#facc15';
      ctx.fillRect(-4, -16, 16, 5);
      ctx.fillRect(-4, 11, 16, 5);
      ctx.fillStyle = '#e0f2fe';
      ctx.beginPath();
      ctx.ellipse(8, 0, 8, 6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.rotate(p.rotorAngle);
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.85)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-28, 0); ctx.lineTo(28, 0);
      ctx.moveTo(0, -28); ctx.lineTo(0, 28);
      ctx.stroke();
      ctx.restore();
    } else if (p.vehicle === 'vtol') {
      ctx.save();
      ctx.rotate(p.aimAngle);
      const flameLen = p.boostTimer > 0 ? 30 : 12;
      ctx.fillStyle = p.boostTimer > 0 ? '#67e8f9' : '#f97316';
      ctx.beginPath();
      ctx.moveTo(-18, -7); ctx.lineTo(-18 - flameLen, -4); ctx.lineTo(-18, -1);
      ctx.moveTo(-18, 1); ctx.lineTo(-18 - flameLen, 4); ctx.lineTo(-18, 7);
      ctx.fill();
      ctx.fillStyle = p.hitFlash > 0 ? '#fff' : '#8b5cf6';
      ctx.beginPath();
      ctx.moveTo(26, 0);
      ctx.lineTo(-12, -24);
      ctx.lineTo(-20, -14);
      ctx.lineTo(-14, 0);
      ctx.lineTo(-20, 14);
      ctx.lineTo(-12, 24);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#67e8f9';
      ctx.beginPath();
      ctx.ellipse(8, 0, 9, 4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (p.vehicle === 'tank') {
      ctx.save();
      ctx.rotate(p.hullAngle);
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(-24, -20, 48, 9);
      ctx.fillRect(-24, 11, 48, 9);
      ctx.fillStyle = p.hitFlash > 0 ? '#fff' : '#22c55e';
      ctx.beginPath();
      ctx.roundRect(-22, -14, 44, 28, 5);
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      if (p.mods.dozer) {
        ctx.fillStyle = '#facc15';
        ctx.fillRect(22, -20, 8, 40);
        ctx.strokeStyle = '#0f172a';
        ctx.strokeRect(22, -20, 8, 40);
      }
      ctx.restore();

      ctx.save();
      ctx.rotate(p.aimAngle);
      ctx.fillStyle = '#15803d';
      ctx.beginPath();
      ctx.roundRect(-12, -11, 24, 22, 5);
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#fb923c';
      if (p.mods.twin_barrel) {
        ctx.fillRect(8, -8, 26, 5);
        ctx.fillRect(8, 3, 26, 5);
      } else {
        ctx.fillRect(8, -4, 28, 8);
      }
      ctx.restore();
    } else if (p.vehicle === 'mech') {
      const stride = Math.sin(p.walkPhase) * 8;
      ctx.save();
      ctx.rotate(p.hullAngle);
      ctx.fillStyle = '#475569';
      ctx.fillRect(-6 + stride, -18, 14, 8);
      ctx.fillRect(-6 - stride, 10, 14, 8);
      ctx.restore();

      ctx.save();
      ctx.rotate(p.aimAngle);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(-2, -23, 24, 8);
      ctx.fillRect(-2, 15, 24, 8);
      ctx.fillStyle = p.hitFlash > 0 ? '#fff' : '#fbbf24';
      ctx.beginPath();
      ctx.roundRect(-14, -15, 28, 30, 7);
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(6, -8, 7, 16);
      ctx.restore();
    }

    ctx.scale(1 / scale, 1 / scale);
    ctx.font = '900 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#000';
    ctx.fillText(p.name, 1, -v.radius - 13);
    ctx.fillStyle = p.color;
    ctx.fillText(p.name, 0, -v.radius - 14);
    this._drawHpBar(ctx, 0, v.radius + 14, 46, p.hp / p.maxHp, '#4ade80');

    ctx.restore();
  }

  _drawEnemy(ctx, e, time) {
    const t = ENEMY_TYPES[e.type] || ENEMY_TYPES.jeep;
    ctx.save();
    ctx.translate(e.x, e.y);

    if (e.type === 'boss') {
      ctx.rotate(e.angle);
      ctx.fillStyle = e.hitFlash > 0 ? '#fff' : '#7f1d1d';
      ctx.beginPath();
      ctx.roundRect(-62, -46, 124, 92, 12);
      ctx.fill();
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.fillStyle = '#111827';
      ctx.fillRect(-66, -52, 132, 12);
      ctx.fillRect(-66, 40, 132, 12);
      ctx.rotate(-e.angle + e.turretAngle);
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.arc(0, 0, 26, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fca5a5';
      ctx.fillRect(10, -12, 46, 8);
      ctx.fillRect(10, 4, 46, 8);
      ctx.rotate(-e.turretAngle);
      this._drawHpBar(ctx, 0, -64, 120, e.hp / e.maxHp, '#ef4444');
    } else if (e.type === 'convoy') {
      ctx.rotate(e.angle);
      ctx.fillStyle = '#eab308';
      ctx.fillRect(-26, -14, 52, 28);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(-26, -14, 52, 28);
      ctx.fillStyle = '#0f172a';
      ctx.font = '900 11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('LOOT', 0, 4);
      ctx.rotate(-e.angle);
      this._drawHpBar(ctx, 0, -24, 44, e.hp / e.maxHp, '#facc15');
    } else if (e.isAir) {
      ctx.fillStyle = 'rgba(0,0,0,0.32)';
      ctx.beginPath();
      ctx.ellipse(16, 16, 18, 12, e.turretAngle, 0, Math.PI * 2);
      ctx.fill();
      ctx.rotate(e.turretAngle);
      ctx.fillStyle = e.hitFlash > 0 ? '#fff' : '#f43f5e';
      ctx.beginPath();
      ctx.roundRect(-16, -9, 32, 18, 6);
      ctx.fill();
      ctx.rotate(e.rotorAngle);
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(-22, 0); ctx.lineTo(22, 0);
      ctx.moveTo(0, -22); ctx.lineTo(0, 22);
      ctx.stroke();
      ctx.rotate(-e.rotorAngle - e.turretAngle);
      this._drawHpBar(ctx, 0, -26, 36, e.hp / e.maxHp, '#f43f5e');
    } else {
      ctx.rotate(e.angle);
      ctx.fillStyle = e.hitFlash > 0 ? '#fff' : t.color;
      ctx.beginPath();
      ctx.roundRect(-e.radius, -e.radius * 0.78, e.radius * 2, e.radius * 1.56, 5);
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.rotate(-e.angle + e.turretAngle);
      ctx.fillStyle = '#fecaca';
      ctx.fillRect(0, -3.5, e.radius + 8, 7);
      ctx.rotate(-e.turretAngle);
      this._drawHpBar(ctx, 0, -e.radius - 10, 36, e.hp / e.maxHp, '#ef4444');
    }

    if (e.stunTimer > 0) {
      ctx.strokeStyle = '#60a5fa';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, e.radius + 6, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }

  _drawProjectiles(ctx, sim) {
    for (const pr of sim.projectiles) {
      ctx.save();
      ctx.fillStyle = pr.color || '#fde047';
      ctx.beginPath();
      ctx.arc(pr.x, pr.y, pr.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = pr.color || '#fde047';
      ctx.lineWidth = Math.max(2, pr.radius * 0.85);
      ctx.beginPath();
      ctx.moveTo(pr.x, pr.y);
      ctx.lineTo(pr.x - pr.vx * 0.025, pr.y - pr.vy * 0.025);
      ctx.stroke();
      ctx.restore();
    }
  }

  _drawEffects(ctx, sim) {
    for (const bm of sim.beams) {
      ctx.save();
      ctx.globalAlpha = clamp(bm.life / bm.maxLife, 0, 1);
      ctx.strokeStyle = bm.color;
      ctx.lineWidth = bm.width;
      ctx.beginPath();
      ctx.moveTo(bm.x1, bm.y1);
      ctx.lineTo(bm.x2, bm.y2);
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = bm.width * 0.4;
      ctx.stroke();
      ctx.restore();
    }
    for (const rg of sim.rings) {
      ctx.save();
      ctx.globalAlpha = clamp(rg.life / rg.maxLife, 0, 1);
      ctx.strokeStyle = rg.color;
      ctx.lineWidth = rg.lineW;
      ctx.beginPath();
      ctx.arc(rg.x, rg.y, rg.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    for (const pt of sim.particles) {
      ctx.save();
      ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  _drawPopups(ctx, sim) {
    ctx.textAlign = 'center';
    for (const pp of sim.popups) {
      ctx.save();
      ctx.globalAlpha = clamp(pp.life / pp.maxLife, 0, 1);
      const sz = Math.round(16 * (pp.scale || 1));
      ctx.font = '900 ' + sz + 'px system-ui, sans-serif';
      ctx.fillStyle = '#000';
      ctx.fillText(pp.text, pp.x + 2, pp.y + 2);
      ctx.fillStyle = pp.color;
      ctx.fillText(pp.text, pp.x, pp.y);
      ctx.restore();
    }
  }

  _drawObjectiveArrows(ctx, sim, ox, oy, W, H) {
    const targets = sim.getObjectiveTargets();
    if (!targets.length) return;
    const cx = W * 0.5, cy = H * 0.5;
    const pad = 46;

    const off = targets.filter(t => t.x < ox || t.x > ox + W || t.y < oy || t.y > oy + H).slice(0, 3);
    for (const t of off) {
      const ang = Math.atan2(t.y - (oy + cy), t.x - (ox + cx));
      const rx = cx - pad, ry = cy - pad;
      const cos = Math.cos(ang), sin = Math.sin(ang);
      const k = Math.min(Math.abs(rx / (cos || 0.0001)), Math.abs(ry / (sin || 0.0001)));
      const ax = cx + cos * k;
      const ay = cy + sin * k;

      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(ang);
      ctx.fillStyle = t.color;
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(16, 0);
      ctx.lineTo(-10, -11);
      ctx.lineTo(-5, 0);
      ctx.lineTo(-10, 11);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  _drawHpBar(ctx, cx, y, w, ratio, color) {
    const r = clamp(ratio, 0, 1);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(cx - w * 0.5 - 1, y - 1, w + 2, 7);
    ctx.fillStyle = color;
    ctx.fillRect(cx - w * 0.5, y, w * r, 5);
  }

  _drawMinimap(sim, focusSlot) {
    const ctx = this.mmCtx;
    const W = this.mmCanvas.width, H = this.mmCanvas.height;
    const sx = W / WORLD_W, sy = H / WORLD_H;

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = '#334155';
    for (const r of sim.roads) ctx.fillRect(r.x * sx, r.y * sy, r.w * sx, r.h * sy);

    ctx.fillStyle = '#0369a1';
    for (const w of sim.waterZones) ctx.fillRect(w.x * sx, w.y * sy, w.w * sx, w.h * sy);

    for (const s of sim.structures) {
      if (s.destroyed || s.kind === 'crushable') continue;
      if (s.tag) ctx.fillStyle = '#facc15';
      else if (s.kind === 'drive_through') ctx.fillStyle = '#38bdf8';
      else if (s.kind === 'explosive') ctx.fillStyle = '#ef4444';
      else ctx.fillStyle = '#64748b';
      ctx.fillRect(s.x * sx, s.y * sy, Math.max(2, s.w * sx), Math.max(2, s.h * sy));
    }

    ctx.fillStyle = '#4ade80';
    for (const p of sim.pads) {
      ctx.beginPath();
      ctx.arc(p.x * sx, p.y * sy, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const e of sim.enemies) {
      ctx.fillStyle = e.type === 'boss' ? '#f43f5e' : (e.type === 'convoy' ? '#facc15' : '#ef4444');
      ctx.beginPath();
      ctx.arc(e.x * sx, e.y * sy, e.type === 'boss' ? 5 : 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const p of sim.players) {
      if (!p.alive) continue;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x * sx, p.y * sy, p.slot === focusSlot ? 4.5 : 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
}
