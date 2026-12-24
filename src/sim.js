'use strict';

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function angleDiff(a, b) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function circleRectHit(cx, cy, r, rx, ry, rw, rh) {
  const nx = clamp(cx, rx, rx + rw);
  const ny = clamp(cy, ry, ry + rh);
  const dx = cx - nx, dy = cy - ny;
  return (dx * dx + dy * dy) < (r * r);
}

function resolveCircleRect(ent, r, rx, ry, rw, rh) {
  const nx = clamp(ent.x, rx, rx + rw);
  const ny = clamp(ent.y, ry, ry + rh);
  let dx = ent.x - nx;
  let dy = ent.y - ny;
  const d2 = dx * dx + dy * dy;
  if (d2 >= r * r) return false;
  if (d2 < 0.0001) {
    const left = ent.x - rx;
    const right = (rx + rw) - ent.x;
    const top = ent.y - ry;
    const bottom = (ry + rh) - ent.y;
    const m = Math.min(left, right, top, bottom);
    if (m === left) ent.x = rx - r;
    else if (m === right) ent.x = rx + rw + r;
    else if (m === top) ent.y = ry - r;
    else ent.y = ry + rh + r;
    return true;
  }
  const d = Math.sqrt(d2);
  const push = r - d;
  ent.x += (dx / d) * push;
  ent.y += (dy / d) * push;
  return true;
}

class OutpostSim {
  constructor(missionIdx = 0, seed = null) {
    this.missionIdx = clamp(missionIdx, 0, MISSIONS.length - 1);
    this.mission = MISSIONS[this.missionIdx];
    this.seed = seed != null ? seed : this.mission.seed;
    this.rng = makeRng(this.seed);

    this.tick = 0;
    this.time = 0;
    this.score = 0;
    this.combo = 1;
    this.comboTimer = 0;
    this.progressPct = 0;
    this.furthestY = 5300;
    this.checkpointY = 5300;

    this.bossSpawned = false;
    this.bossDefeated = false;
    this.bossId = null;
    this.extractActive = false;
    this.missionCleared = false;
    this.gameOver = false;
    this.paused = false;

    this.map = generateMissionMap(this.missionIdx, this.seed);
    this.structures = this.map.structures;
    this.pads = this.map.pads;
    this.landmarks = this.map.landmarks;
    this.roads = this.map.roads;
    this.concreteZones = this.map.concreteZones;
    this.waterZones = this.map.waterZones;
    this.trees = this.map.trees;
    this.searchlights = this.map.searchlights;
    this.encounters = this.map.encounters;

    this.players = [];
    this.enemies = [];
    this.projectiles = [];
    this.pickups = [];
    this.particles = [];
    this.smoke = [];      // heavy lingering smoke plumes
    this.flashes = [];    // additive ground illumination flashes
    this.decals = [];
    this.popups = [];
    this.beams = [];
    this.rings = [];

    this.nextEntId = 1;
    this.shake = 0;
    this.smokeTick = 0;

    this.inputs = [0, 1, 2, 3].map(() => ({
      mx: 0, my: 0, aimX: 800, aimY: 5000,
      fire: false, special: false, boost: false, swap: false,
    }));
    this._prevSwap = [false, false, false, false];
    this._prevSpecial = [false, false, false, false];
    this._prevBoost = [false, false, false, false];
    this.events = [];
  }

  reset(missionIdx = 0, p1Vehicle = 'heli', activeSlots = null, keepScore = 0) {
    const fresh = new OutpostSim(missionIdx);
    Object.assign(this, fresh);
    this.score = keepScore || 0;
    const slots = activeSlots || [{ slot: 0, vehicle: p1Vehicle, name: 'P1' }];
    for (const s of slots) {
      this.addPlayer(s.slot, s.vehicle || p1Vehicle, s.name || PLAYER_NAMES[s.slot]);
    }
    // Starter powerups right ahead of the Drop Zone
    this.spawnPickup(740, 5150, 'weapon_up');
    const vPows = VEHICLES[this.players[0].vehicle].powerups;
    this.spawnPickup(860, 5150, vPows[0]);
    this.emit('toast', this.mission.code + ': ' + this.mission.name + ' — PUSH NORTH!');
  }

  addPlayer(slot, vehicleId = 'heli', name = null) {
    const existing = this.players.find(p => p.slot === slot);
    const v = VEHICLES[vehicleId] || VEHICLES.heli;
    const spawnX = 760 + (slot % 2) * 80;
    const spawnY = this.checkpointY - Math.floor(slot / 2) * 55;
    const p = {
      id: this.nextEntId++,
      slot,
      name: name || PLAYER_NAMES[slot] || ('P' + (slot + 1)),
      color: PLAYER_COLORS[slot % PLAYER_COLORS.length],
      vehicle: v.id,
      x: spawnX,
      y: spawnY,
      vx: 0,
      vy: 0,
      hullAngle: -Math.PI / 2,
      aimAngle: -Math.PI / 2,
      hp: v.maxHp,
      maxHp: v.maxHp,
      shield: 40,
      maxShield: 120,
      alive: true,
      respawnTimer: 0,
      invuln: 2.0,
      fireCd: 0,
      coaxCd: 0,
      specialCd: 0,
      specialCharges: 2,
      maxSpecialCharges: 3,
      boostCd: 0,
      boostTimer: 0,
      jumpZ: 0,
      walkPhase: 0,
      rotorAngle: 0,
      treadDist: 0,
      hitFlash: 0,
      weaponLv: 1,
      rapidTimer: 0,
      turboTimer: 0,
      magnetTimer: 0,
      teslaCd: 0,
      reactiveCd: 0,
      plasmaTick: 0,
      wingmen: 0,
      mods: {},
      insideBuildingId: null,
      onPadId: null,
      kills: 0,
    };
    if (existing) {
      Object.assign(existing, p);
      return existing;
    }
    this.players.push(p);
    return p;
  }

  switchPlayerVehicle(slot, newVehicleId) {
    const p = this.players.find(pl => pl.slot === slot);
    if (!p || !VEHICLES[newVehicleId]) return false;
    const v = VEHICLES[newVehicleId];
    const hpRatio = clamp(p.hp / Math.max(1, p.maxHp), 0.4, 1);
    p.vehicle = v.id;
    p.maxHp = v.maxHp;
    p.hp = Math.min(v.maxHp, Math.round(v.maxHp * Math.max(hpRatio, 0.8)));
    p.mods = {};
    p.wingmen = 0;
    p.jumpZ = 0;
    p.boostTimer = 0;
    p.insideBuildingId = null;
    this.addPopup(p.x, p.y - 34, v.name + ' READY!', v.color, 1.3);
    this.emit('sfx', 'swap');
    return true;
  }

  emit(type, data) {
    this.events.push({ type, data });
    if (this.events.length > 64) this.events.shift();
  }

  addPopup(x, y, text, color = '#fff', scale = 1) {
    this.popups.push({ x, y, text, color, scale, life: 1.25, maxLife: 1.25 });
    if (this.popups.length > 48) this.popups.shift();
  }

  addRing(x, y, maxR, color, dur = 0.42, lineW = 5) {
    this.rings.push({ x, y, r: 10, maxR, color, life: dur, maxLife: dur, lineW });
    if (this.rings.length > 42) this.rings.shift();
  }

  addBeam(x1, y1, x2, y2, color, width = 5, dur = 0.18, jagged = false) {
    this.beams.push({ x1, y1, x2, y2, color, width, life: dur, maxLife: dur, jagged });
    if (this.beams.length > 42) this.beams.shift();
  }

  addFlash(x, y, r, color = '#fb923c', dur = 0.22) {
    this.flashes.push({ x, y, r, color, life: dur, maxLife: dur });
    if (this.flashes.length > 36) this.flashes.shift();
  }

  addSmoke(x, y, count = 1, sizeMin = 12, sizeMax = 26, lifeMin = 1.4, lifeMax = 2.8, dark = true) {
    for (let i = 0; i < count; i++) {
      const a = this.rng() * Math.PI * 2;
      const sp = 8 + this.rng() * 24;
      const life = lifeMin + this.rng() * (lifeMax - lifeMin);
      this.smoke.push({
        x: x + (this.rng() - 0.5) * 18,
        y: y + (this.rng() - 0.5) * 18,
        vx: Math.cos(a) * sp + 8, // slight tactical wind drift
        vy: Math.sin(a) * sp - 16,
        r: sizeMin + this.rng() * (sizeMax - sizeMin),
        grow: 10 + this.rng() * 14,
        life,
        maxLife: life,
        dark,
      });
    }
    if (this.smoke.length > 180) this.smoke.splice(0, this.smoke.length - 180);
  }

  addDecal(kind, x, y, angle, size, alpha = 0.62) {
    this.decals.push({ kind, x, y, angle, size, alpha });
    if (this.decals.length > 320) this.decals.shift();
  }

  spawnParticles(x, y, count, color, speedMin, speedMax, sizeMin, sizeMax, lifeMin, lifeMax) {
    for (let i = 0; i < count; i++) {
      const a = this.rng() * Math.PI * 2;
      const sp = speedMin + this.rng() * (speedMax - speedMin);
      const life = lifeMin + this.rng() * (lifeMax - lifeMin);
      this.particles.push({
        x, y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        size: sizeMin + this.rng() * (sizeMax - sizeMin),
        color,
        life,
        maxLife: life,
      });
    }
    if (this.particles.length > 440) this.particles.splice(0, this.particles.length - 440);
  }

  spawnStageBoss() {
    if (this.bossSpawned) return null;
    this.bossSpawned = true;
    const boss = this.spawnEnemy(this.mission.bossType, 800, 560);
    this.bossId = boss.id;
    this.addPopup(boss.x, boss.y - 74, this.mission.bossName + '!', '#ef4444', 1.6);
    this.addFlash(boss.x, boss.y, 260, '#ef4444', 0.4);
    this.shake = Math.max(this.shake, 16);
    this.emit('sfx', 'bigboom');
    this.emit('toast', 'WARNING: ' + this.mission.bossName + ' ENGAGED!');
    return boss;
  }

  spawnEnemy(typeId, x, y) {
    const t = ENEMY_TYPES[typeId] || ENEMY_TYPES.jeep;
    const e = {
      id: this.nextEntId++,
      type: t.id,
      x, y,
      vx: 0, vy: 0,
      angle: Math.PI / 2,
      turretAngle: Math.PI / 2,
      hp: t.hp,
      maxHp: t.hp,
      radius: t.radius,
      isAir: t.isAir,
      isBoss: !!t.isBoss,
      fireCd: 0.4 + this.rng() * t.fireRate,
      stunTimer: 0,
      hitFlash: 0,
      rotorAngle: 0,
      strafeDir: this.rng() < 0.5 ? -1 : 1,
      convoyDir: x < WORLD_W / 2 ? 1 : -1,
    };
    this.enemies.push(e);
    return e;
  }

  spawnPickup(x, y, forcedId = null, preferVehicle = null) {
    let id = forcedId;
    if (!id) {
      const vId = preferVehicle || (this.players[0] ? this.players[0].vehicle : 'heli');
      const vPows = VEHICLES[vId] ? VEHICLES[vId].powerups : [];
      if (vPows.length && this.rng() < 0.5) {
        id = vPows[Math.floor(this.rng() * vPows.length)];
      } else {
        id = UNIVERSAL_POWERUPS[Math.floor(this.rng() * UNIVERSAL_POWERUPS.length)];
      }
    }
    const def = POWERUPS[id] || POWERUPS.repair;
    this.pickups.push({
      id: this.nextEntId++,
      type: def.id,
      x: clamp(x, 60, WORLD_W - 60),
      y: clamp(y, 80, WORLD_H - 180),
      life: 32,
      bob: this.rng() * Math.PI * 2,
    });
    if (this.pickups.length > 40) this.pickups.shift();
  }

  applyPowerup(p, typeId) {
    const def = POWERUPS[typeId];
    if (!def) return;
    this.emit('sfx', 'powerup');
    this.addPopup(p.x, p.y - 32, def.label, def.color, 1.25);
    this.addRing(p.x, p.y, 70, def.color, 0.36, 4);
    this.addFlash(p.x, p.y, 95, def.color, 0.22);

    if (typeId === 'repair') {
      p.hp = Math.min(p.maxHp, p.hp + Math.round(p.maxHp * 0.45));
    } else if (typeId === 'shield') {
      p.shield = Math.min(p.maxShield, p.shield + 85);
    } else if (typeId === 'special_charge') {
      p.specialCharges = Math.min(p.maxSpecialCharges, p.specialCharges + 1);
      p.specialCd = 0;
    } else if (typeId === 'rapid') {
      p.rapidTimer = 18;
    } else if (typeId === 'turbo') {
      p.turboTimer = 18;
      p.boostCd = 0;
    } else if (typeId === 'magnet') {
      p.magnetTimer = 24;
    } else if (typeId === 'weapon_up') {
      if (p.weaponLv < 3) {
        p.weaponLv++;
        this.addPopup(p.x, p.y - 54, 'WEAPON LV ' + p.weaponLv + '!', '#fde047', 1.35);
      } else {
        this.score += 400;
        p.rapidTimer = Math.max(p.rapidTimer, 10);
      }
    } else if (typeId === 'wingman' && p.vehicle === 'heli') {
      p.wingmen = Math.min(2, p.wingmen + 1);
      p.mods.wingman = p.wingmen;
    } else if (def.scope === p.vehicle) {
      p.mods[typeId] = (p.mods[typeId] || 0) + 1;
    } else {
      p.shield = Math.min(p.maxShield, p.shield + 40);
      this.score += 250;
      this.addPopup(p.x, p.y - 52, '+SHIELD & SALVAGE', '#38bdf8', 1.0);
    }
  }

  explode(x, y, radius, dmg, ownerSlot = -1, friendlyToPlayers = true, color = '#fb923c') {
    this.shake = Math.max(this.shake, clamp(radius / 13, 4, 22));
    this.addRing(x, y, radius, color, 0.38, 6);
    this.addFlash(x, y, radius * 1.35, color, 0.28);
    this.addDecal('crater', x, y, this.rng() * Math.PI * 2, radius * 0.56, 0.65);
    this.addSmoke(x, y, Math.min(7, Math.max(2, Math.round(radius / 38))), 14, 30, 1.8, 3.6, true);
    this.spawnParticles(x, y, Math.min(28, Math.round(radius / 5)), color, 70, 280, 3, 10, 0.22, 0.65);
    this.spawnParticles(x, y, 12, '#fef08a', 50, 200, 2, 6, 0.15, 0.4);
    this.emit('sfx', radius >= 150 ? 'bigboom' : 'boom');

    // Ignite/flatten nearby pine trees
    for (const tr of this.trees) {
      if (tr.crushed) continue;
      if (Math.hypot(tr.x - x, tr.y - y) <= radius + tr.r) {
        tr.crushed = true;
        tr.burning = 4.0;
        this.addSmoke(tr.x, tr.y, 2, 12, 22, 1.5, 2.8, true);
      }
    }

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      const d = Math.hypot(e.x - x, e.y - y);
      if (d <= radius + e.radius) {
        const falloff = 1 - clamp(d / (radius + e.radius + 1), 0, 0.65);
        this.damageEnemy(e, dmg * falloff, ownerSlot);
      }
    }

    for (const s of this.structures) {
      if (s.destroyed) continue;
      const cx = s.x + s.w * 0.5, cy = s.y + s.h * 0.5;
      const d = Math.hypot(cx - x, cy - y) - Math.max(s.w, s.h) * 0.45;
      if (d <= radius) {
        const falloff = 1 - clamp(Math.max(0, d) / (radius + 1), 0, 0.6);
        this.damageStructure(s, dmg * falloff * 1.15, ownerSlot);
      }
    }

    if (!friendlyToPlayers) {
      for (const p of this.players) {
        if (!p.alive || p.invuln > 0) continue;
        const d = Math.hypot(p.x - x, p.y - y);
        if (d <= radius + VEHICLES[p.vehicle].radius) {
          this.damagePlayer(p, dmg * 0.5);
        }
      }
    }
  }

  damageStructure(s, amount, ownerSlot = -1) {
    if (s.destroyed) return;
    s.hp -= amount;
    if (s.hp > 0) return;

    s.destroyed = true;
    s.hp = 0;
    const cx = s.x + s.w * 0.5, cy = s.y + s.h * 0.5;

    if (s.kind === 'explosive') {
      this.score += s.sub === 'silo' ? 350 : 60;
      this.addPopup(cx, cy - 18, s.sub === 'silo' ? 'SILO DETONATED!' : 'BOOM!', '#f97316', 1.25);
      this.explode(cx, cy, s.blastR || 125, s.blastDmg || 95, ownerSlot, true, '#f97316');
      if (s.dropTier > 0) this.spawnPickup(cx, cy);
      return;
    }

    if (s.kind === 'crushable') {
      this.emit('sfx', 'crunch');
      this.addDecal('rubble', cx, cy, this.rng() * Math.PI * 2, Math.max(s.w, s.h) * 0.6, 0.65);
      this.spawnParticles(cx, cy, 10, '#a8a29e', 40, 150, 3, 7, 0.25, 0.55);
      this.score += 35;
      if (s.dropTier > 0 && this.rng() < 0.4) this.spawnPickup(cx, cy);
      return;
    }

    if (s.kind === 'wall') {
      this.emit('sfx', 'crunch');
      this.addDecal('rubble', cx, cy, 0, Math.max(s.w, s.h) * 0.65, 0.78);
      this.addSmoke(cx, cy, 3, 12, 24, 1.5, 2.8, true);
      this.spawnParticles(cx, cy, 16, '#cbd5e1', 50, 190, 4, 9, 0.3, 0.65);
      this.score += 80;
      this.addPopup(cx, cy - 12, 'WALL BREACHED!', '#e2e8f0', 1.0);
      return;
    }

    this.emit('sfx', 'collapse');
    this.shake = Math.max(this.shake, 14);
    this.addDecal('rubble', cx, cy, 0, Math.max(s.w, s.h) * 0.72, 0.85);
    this.addRing(cx, cy, Math.max(s.w, s.h) * 0.95, '#fb923c', 0.45, 7);
    this.addFlash(cx, cy, Math.max(s.w, s.h) * 1.2, '#f97316', 0.32);
    this.addSmoke(cx, cy, 8, 18, 36, 2.2, 4.2, true);
    this.spawnParticles(cx, cy, 30, '#94a3b8', 50, 240, 5, 13, 0.35, 0.9);
    this.spawnParticles(cx, cy, 20, '#f97316', 40, 200, 4, 10, 0.2, 0.55);
    const pts = s.tag ? 500 : 250;
    this.score += pts;
    this.addPopup(cx, cy - 22, (s.label || 'BUILDING') + ' DESTROYED! +' + pts, '#fde047', 1.3);

    const pOwner = this.players.find(pl => pl.slot === ownerSlot) || this.players[0];
    const pref = pOwner ? pOwner.vehicle : 'heli';
    this.spawnPickup(cx - 16, cy, null, pref);
    if (s.dropTier >= 2) this.spawnPickup(cx + 22, cy + 12, null, pref);
  }

  damageEnemy(e, amount, ownerSlot = -1) {
    if (e.hp <= 0) return;
    e.hp -= amount;
    e.hitFlash = 0.12;
    if (e.hp > 0) return;

    const idx = this.enemies.indexOf(e);
    if (idx !== -1) this.enemies.splice(idx, 1);

    const t = ENEMY_TYPES[e.type] || ENEMY_TYPES.jeep;
    this.combo = Math.min(8, this.combo + 1);
    this.comboTimer = 4.2;
    const pts = Math.round(t.score * (1 + (this.combo - 1) * 0.2));
    this.score += pts;

    const killer = this.players.find(pl => pl.slot === ownerSlot);
    if (killer) killer.kills++;

    this.addPopup(e.x, e.y - 18, '+' + pts + (this.combo > 2 ? ' x' + this.combo : ''), '#fde047', e.isBoss ? 1.6 : 1.0);
    this.spawnParticles(e.x, e.y, e.isBoss ? 48 : 18, '#fb923c', 55, 260, 4, 11, 0.25, 0.72);
    this.addSmoke(e.x, e.y, e.isBoss ? 10 : 3, 14, 30, 1.8, 3.8, true);
    this.addFlash(e.x, e.y, e.isBoss ? 240 : 90, '#fb923c', 0.3);
    this.addDecal('scorch', e.x, e.y, this.rng() * Math.PI * 2, e.radius * 1.45, 0.65);
    this.emit('sfx', e.isBoss ? 'bigboom' : 'boom');

    if (e.isBoss) {
      this.shake = 24;
      this.bossId = null;
      this.bossDefeated = true;
      this.extractActive = true;
      for (let k = 0; k < 4; k++) {
        this.spawnPickup(e.x + (k - 1.5) * 44, e.y + (k % 2 ? 26 : -26), null, killer ? killer.vehicle : null);
      }
      this.emit('toast', 'STAGE BOSS DESTROYED! ADVANCE TO EXTRACTION PAD!');
    } else if (e.type === 'convoy') {
      this.addPopup(e.x, e.y - 40, 'SUPPLY CONVOY LOOT!', '#facc15', 1.35);
      for (let k = 0; k < 3; k++) {
        this.spawnPickup(e.x + (k - 1) * 34, e.y, null, killer ? killer.vehicle : null);
      }
    } else if (this.rng() < 0.26) {
      this.spawnPickup(e.x, e.y, null, killer ? killer.vehicle : null);
    }
  }

  damagePlayer(p, rawDmg) {
    if (!p.alive || p.invuln > 0) return;
    const v = VEHICLES[p.vehicle];
    let dmg = rawDmg / (v.armor || 1);

    if (p.vehicle === 'tank' && p.mods.reactive && p.reactiveCd <= 0) {
      p.reactiveCd = 3.5;
      dmg *= 0.35;
      this.explode(p.x, p.y, 130, 75, p.slot, true, '#34d399');
      this.addPopup(p.x, p.y - 34, 'REACTIVE BLAST!', '#34d399', 1.1);
    }

    p.hitFlash = 0.16;
    if (p.shield > 0) {
      const absorb = Math.min(p.shield, dmg);
      p.shield -= absorb;
      dmg -= absorb;
    }
    if (dmg > 0) p.hp -= dmg;
    this.shake = Math.max(this.shake, 5);

    if (p.hp <= 0) {
      p.hp = 0;
      p.alive = false;
      p.respawnTimer = 3.5;
      this.combo = 1;
      this.explode(p.x, p.y, 110, 60, p.slot, true, '#ef4444');
      this.addPopup(p.x, p.y - 24, p.name + ' DESTROYED!', '#ef4444', 1.35);
    }
  }

  firePlayerPrimary(p) {
    const v = VEHICLES[p.vehicle];
    const ang = p.aimAngle;
    const cos = Math.cos(ang), sin = Math.sin(ang);
    const perpX = -sin, perpY = cos;
    const lv = p.weaponLv;

    this.addFlash(p.x + cos * 24, p.y + sin * 24, 42, v.accent || '#fde047', 0.08);

    const addProj = (opts) => {
      this.projectiles.push(Object.assign({
        id: this.nextEntId++,
        fromPlayer: true,
        ownerSlot: p.slot,
        isAir: v.isAir,
        x: p.x + cos * 22,
        y: p.y + sin * 22,
        vx: cos * v.projSpeed,
        vy: sin * v.projSpeed,
        dmg: v.dmg * (1 + (lv - 1) * 0.22),
        radius: 5,
        life: 1.1,
        color: '#fde047',
        splash: 0,
        homing: false,
        kind: 'bullet',
      }, opts));
    };

    if (p.vehicle === 'heli') {
      this.emit('sfx', 'mg');
      const offsets = p.mods.rotary5 ? [-0.22, -0.11, 0, 0.11, 0.22] : (lv === 1 ? [-0.03, 0.03] : lv === 2 ? [-0.09, 0, 0.09] : [-0.14, -0.05, 0.05, 0.14]);
      for (const off of offsets) {
        const a = ang + off;
        addProj({
          x: p.x + Math.cos(a) * 20 + perpX * (off * 60),
          y: p.y + Math.sin(a) * 20 + perpY * (off * 60),
          vx: Math.cos(a) * v.projSpeed,
          vy: Math.sin(a) * v.projSpeed,
          color: '#fde047',
        });
      }
      for (let w = 0; w < p.wingmen; w++) {
        const side = w === 0 ? -1 : 1;
        const wx = p.x + perpX * (side * 44) - cos * 12;
        const wy = p.y + perpY * (side * 44) - sin * 12;
        addProj({ x: wx, y: wy, dmg: 15, color: '#38bdf8', radius: 4 });
      }
      if (p.mods.hellfire && (this.tick % 3 === 0)) {
        this.emit('sfx', 'missile');
        addProj({
          x: p.x + perpX * 14, y: p.y + perpY * 14,
          vx: cos * 520, vy: sin * 520,
          dmg: 46, radius: 7, splash: 65, homing: true, life: 1.8, color: '#fb7185', kind: 'missile',
        });
      }
    } else if (p.vehicle === 'vtol') {
      if (p.mods.railgun) {
        this.emit('sfx', 'rail');
        this.fireRailgun(p, ang, 82 * (1 + (lv - 1) * 0.25));
      } else {
        this.emit('sfx', 'mg');
        const spread = lv >= 3 ? [-12, 0, 12] : [-10, 10];
        for (const s of spread) {
          addProj({
            x: p.x + cos * 22 + perpX * s,
            y: p.y + sin * 22 + perpY * s,
            color: '#67e8f9',
            radius: 5,
          });
        }
      }
      if (p.mods.swarm && (this.tick % 2 === 0)) {
        this.emit('sfx', 'missile');
        for (const side of [-1, 1]) {
          const a = ang + side * 0.35;
          addProj({
            x: p.x + perpX * (side * 16), y: p.y + perpY * (side * 16),
            vx: Math.cos(a) * 560, vy: Math.sin(a) * 560,
            dmg: 28, radius: 5, splash: 45, homing: true, life: 1.5, color: '#c084fc', kind: 'missile',
          });
        }
      }
    } else if (p.vehicle === 'tank') {
      this.emit('sfx', 'cannon');
      const barrels = p.mods.twin_barrel ? [-9, 9] : [0];
      const isMortar = !!p.mods.mortar;
      for (const b of barrels) {
        addProj({
          x: p.x + cos * 28 + perpX * b,
          y: p.y + sin * 28 + perpY * b,
          vx: cos * (isMortar ? 540 : v.projSpeed),
          vy: sin * (isMortar ? 540 : v.projSpeed),
          dmg: isMortar ? 98 : (v.dmg * (1 + (lv - 1) * 0.22)),
          radius: isMortar ? 9 : 7,
          splash: isMortar ? 120 : 64,
          color: isMortar ? '#fb923c' : '#facc15',
          kind: 'shell',
        });
      }
      this.addSmoke(p.x + cos * 28, p.y + sin * 28, 1, 8, 14, 0.5, 0.9, false);
      this.shake = Math.max(this.shake, 3);
    } else if (p.vehicle === 'mech') {
      this.emit('sfx', 'mg');
      const arms = p.mods.vulcan ? [-18, -10, 10, 18] : [-16, 16];
      for (const arm of arms) {
        const jitter = (this.rng() - 0.5) * (p.mods.vulcan ? 0.1 : 0.04);
        const a = ang + jitter;
        addProj({
          x: p.x + cos * 20 + perpX * arm,
          y: p.y + sin * 20 + perpY * arm,
          vx: Math.cos(a) * v.projSpeed,
          vy: Math.sin(a) * v.projSpeed,
          dmg: p.mods.vulcan ? 19 : v.dmg * (1 + (lv - 1) * 0.2),
          color: '#fbbf24',
          radius: 5,
        });
      }
    }
  }

  fireRailgun(p, ang, dmg) {
    const maxLen = 820;
    const dx = Math.cos(ang), dy = Math.sin(ang);
    const x2 = p.x + dx * maxLen, y2 = p.y + dy * maxLen;
    this.addBeam(p.x + dx * 20, p.y + dy * 20, x2, y2, '#67e8f9', 9, 0.24, false);
    this.addFlash(p.x + dx * 24, p.y + dy * 24, 110, '#67e8f9', 0.2);
    this.shake = Math.max(this.shake, 5);

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      const t = ((e.x - p.x) * dx + (e.y - p.y) * dy);
      if (t < 0 || t > maxLen) continue;
      const px = p.x + dx * t, py = p.y + dy * t;
      if (Math.hypot(e.x - px, e.y - py) <= e.radius + 14) {
        this.damageEnemy(e, dmg, p.slot);
      }
    }
    for (const s of this.structures) {
      if (s.destroyed) continue;
      const cx = s.x + s.w * 0.5, cy = s.y + s.h * 0.5;
      const t = ((cx - p.x) * dx + (cy - p.y) * dy);
      if (t < 0 || t > maxLen) continue;
      const px = p.x + dx * t, py = p.y + dy * t;
      if (circleRectHit(px, py, 16, s.x, s.y, s.w, s.h)) {
        this.damageStructure(s, dmg * 0.85, p.slot);
      }
    }
  }

  triggerPlayerSpecial(p) {
    const v = VEHICLES[p.vehicle];
    if (p.specialCd > 0 && p.specialCharges <= 0) return false;
    if (p.specialCd > 0) p.specialCharges--;
    p.specialCd = v.specialCd;

    if (p.vehicle === 'heli') {
      const bx = p.x + Math.cos(p.aimAngle) * 75;
      const by = p.y + Math.sin(p.aimAngle) * 75;
      this.explode(bx, by, 240, 180, p.slot, true, '#facc15');
      this.projectiles = this.projectiles.filter(pr => pr.fromPlayer || Math.hypot(pr.x - bx, pr.y - by) > 290);
      this.addPopup(bx, by - 36, 'CARPET BOMB!', '#facc15', 1.4);
      if (p.mods.napalm) {
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * Math.PI * 2;
          this.explode(bx + Math.cos(a) * 110, by + Math.sin(a) * 110, 110, 88, p.slot, true, '#f97316');
        }
      }
    } else if (p.vehicle === 'vtol') {
      this.emit('sfx', 'missile');
      for (let k = 0; k < 6; k++) {
        const a = p.aimAngle + (k - 2.5) * 0.24;
        this.projectiles.push({
          id: this.nextEntId++,
          fromPlayer: true, ownerSlot: p.slot, isAir: true,
          x: p.x + Math.cos(a) * 20, y: p.y + Math.sin(a) * 20,
          vx: Math.cos(a) * 580, vy: Math.sin(a) * 580,
          dmg: 54, radius: 7, splash: 65, homing: true, life: 2.0,
          color: '#a78bfa', kind: 'missile',
        });
      }
      this.addPopup(p.x, p.y - 36, 'MISSILE BARRAGE!', '#a78bfa', 1.3);
      if (p.mods.emp) {
        this.emit('sfx', 'emp');
        this.addRing(p.x, p.y, 350, '#60a5fa', 0.5, 9);
        this.addFlash(p.x, p.y, 340, '#60a5fa', 0.35);
        for (const e of this.enemies) {
          if (Math.hypot(e.x - p.x, e.y - p.y) <= 350) {
            e.stunTimer = 4.0;
            this.damageEnemy(e, 68, p.slot);
          }
        }
        this.addPopup(p.x, p.y - 60, 'EMP NOVA!', '#60a5fa', 1.4);
      }
    } else if (p.vehicle === 'tank') {
      const tx = p.x + Math.cos(p.aimAngle) * 140;
      const ty = p.y + Math.sin(p.aimAngle) * 140;
      this.explode(tx, ty, 205, 195, p.slot, true, '#fb923c');
      this.addRing(p.x, p.y, 140, '#4ade80', 0.35, 6);
      this.addPopup(tx, ty - 34, 'SIEGE BLAST!', '#fb923c', 1.35);
    } else if (p.vehicle === 'mech') {
      this.emit('sfx', 'missile');
      const count = p.mods.salvo6 ? 8 : 6;
      for (let k = 0; k < count; k++) {
        const a = p.aimAngle + (k - (count - 1) / 2) * 0.16;
        this.projectiles.push({
          id: this.nextEntId++,
          fromPlayer: true, ownerSlot: p.slot, isAir: false,
          x: p.x + Math.cos(a) * 22, y: p.y + Math.sin(a) * 22,
          vx: Math.cos(a) * 590, vy: Math.sin(a) * 590,
          dmg: 50, radius: 7, splash: 68, homing: !!p.mods.salvo6, life: 1.8,
          color: '#f87171', kind: 'missile',
        });
      }
      this.addPopup(p.x, p.y - 36, 'ROCKET SALVO!', '#f87171', 1.3);
    }
    return true;
  }

  triggerPlayerBoost(p) {
    const v = VEHICLES[p.vehicle];
    if (p.boostCd > 0) return false;
    p.boostCd = p.turboTimer > 0 ? v.boostCd * 0.65 : v.boostCd;
    p.boostTimer = v.boostDur;
    this.emit('sfx', 'boost');

    if (p.vehicle === 'heli') {
      p.invuln = Math.max(p.invuln, v.boostDur + 0.1);
      this.addPopup(p.x, p.y - 28, 'BARREL DASH!', '#38bdf8', 1.0);
    } else if (p.vehicle === 'vtol') {
      p.invuln = Math.max(p.invuln, v.boostDur);
      this.addPopup(p.x, p.y - 28, 'AFTERBURNER!', '#67e8f9', 1.1);
    } else if (p.vehicle === 'tank') {
      this.addPopup(p.x, p.y - 28, 'RAM BOOST!', '#4ade80', 1.1);
    } else if (p.vehicle === 'mech') {
      p.jumpZ = 1;
      this.addPopup(p.x, p.y - 28, 'JUMP-JET!', '#fbbf24', 1.1);
    }
    return true;
  }

  step(dt = FIXED_DT) {
    if (this.paused || this.gameOver || this.missionCleared) return;
    this.tick++;
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 28);
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.combo = 1;
    }

    this._updatePlayers(dt);
    this._updateEnemies(dt);
    this._updateProjectiles(dt);
    this._updatePickups(dt);
    this._updateVisuals(dt);
    this._updateCorridorDirector(dt);
  }

  _updatePlayers(dt) {
    const insideSet = new Set();

    for (const p of this.players) {
      const inp = this.inputs[p.slot] || { mx: 0, my: 0, aimX: p.x, aimY: p.y - 120, fire: false, special: false, boost: false, swap: false };
      const v = VEHICLES[p.vehicle];

      if (!p.alive) {
        p.respawnTimer -= dt;
        if (p.respawnTimer <= 0) {
          p.alive = true;
          p.hp = v.maxHp;
          p.shield = 40;
          p.invuln = 2.5;
          p.x = 760 + (p.slot % 2) * 80;
          p.y = this.checkpointY;
          p.insideBuildingId = null;
          this.addPopup(p.x, p.y - 30, p.name + ' DEPLOYED!', p.color, 1.25);
        }
        continue;
      }

      if (p.invuln > 0) p.invuln = Math.max(0, p.invuln - dt);
      if (p.fireCd > 0) p.fireCd = Math.max(0, p.fireCd - dt);
      if (p.coaxCd > 0) p.coaxCd = Math.max(0, p.coaxCd - dt);
      if (p.specialCd > 0) p.specialCd = Math.max(0, p.specialCd - dt);
      if (p.boostCd > 0) p.boostCd = Math.max(0, p.boostCd - dt);
      if (p.rapidTimer > 0) p.rapidTimer = Math.max(0, p.rapidTimer - dt);
      if (p.turboTimer > 0) p.turboTimer = Math.max(0, p.turboTimer - dt);
      if (p.magnetTimer > 0) p.magnetTimer = Math.max(0, p.magnetTimer - dt);
      if (p.teslaCd > 0) p.teslaCd = Math.max(0, p.teslaCd - dt);
      if (p.reactiveCd > 0) p.reactiveCd = Math.max(0, p.reactiveCd - dt);
      if (p.hitFlash > 0) p.hitFlash = Math.max(0, p.hitFlash - dt);

      p.rotorAngle += dt * 24;
      p.aimAngle = Math.atan2(inp.aimY - p.y, inp.aimX - p.x);

      if (inp.special && !this._prevSpecial[p.slot]) this.triggerPlayerSpecial(p);
      this._prevSpecial[p.slot] = !!inp.special;
      if (inp.boost && !this._prevBoost[p.slot]) this.triggerPlayerBoost(p);
      this._prevBoost[p.slot] = !!inp.boost;

      let mx = inp.mx || 0, my = inp.my || 0;
      const mLen = Math.hypot(mx, my);
      if (mLen > 1) { mx /= mLen; my /= mLen; }

      let speed = v.speed * (p.turboTimer > 0 ? 1.32 : 1.0);
      const wasBoosting = p.boostTimer > 0;
      if (p.boostTimer > 0) {
        p.boostTimer = Math.max(0, p.boostTimer - dt);
        const mult = p.vehicle === 'vtol' ? 2.15 : (p.vehicle === 'tank' ? 2.3 : (p.vehicle === 'heli' ? 2.1 : 1.65));
        speed *= mult;
        if (mLen < 0.1) { mx = Math.cos(p.aimAngle); my = Math.sin(p.aimAngle); }
        if (p.vehicle === 'vtol') {
          this.spawnParticles(p.x - mx * 18, p.y - my * 18, 2, '#67e8f9', 20, 90, 3, 7, 0.15, 0.35);
          if (p.mods.plasma_trail) {
            p.plasmaTick += dt;
            if (p.plasmaTick >= 0.08) {
              p.plasmaTick = 0;
              this.explode(p.x - mx * 20, p.y - my * 20, 75, 44, p.slot, true, '#f472b6');
            }
          }
          for (const e of this.enemies) {
            if (Math.hypot(e.x - p.x, e.y - p.y) < v.radius + e.radius + 14) {
              this.damageEnemy(e, 34 * dt * 10, p.slot);
            }
          }
        }
        if (p.vehicle === 'mech') {
          const prog = 1 - (p.boostTimer / v.boostDur);
          p.jumpZ = Math.sin(prog * Math.PI);
        }
      } else if (wasBoosting && p.vehicle === 'mech') {
        p.jumpZ = 0;
        const slamR = p.mods.super_slam ? 245 : 160;
        const slamDmg = p.mods.super_slam ? 170 : 100;
        this.explode(p.x, p.y, slamR, slamDmg, p.slot, true, '#fbbf24');
        this.addPopup(p.x, p.y - 34, p.mods.super_slam ? 'SUPER SEISMIC SLAM!' : 'SEISMIC STOMP!', '#fbbf24', 1.3);
      }

      p.vx = mx * speed;
      p.vy = my * speed;
      p.x = clamp(p.x + p.vx * dt, 36, WORLD_W - 36);
      p.y = clamp(p.y + p.vy * dt, 80, WORLD_H - 165);

      if (Math.hypot(p.vx, p.vy) > 15) {
        const targetHull = Math.atan2(p.vy, p.vx);
        p.hullAngle += angleDiff(p.hullAngle, targetHull) * Math.min(1, dt * 12);
        p.walkPhase += dt * 11;
        p.treadDist += Math.hypot(p.vx, p.vy) * dt;
        if (p.vehicle === 'tank' && p.treadDist > 24) {
          p.treadDist = 0;
          this.addDecal('tread', p.x, p.y, p.hullAngle, 22, 0.36);
        } else if (p.vehicle === 'mech' && p.jumpZ <= 0 && p.treadDist > 34) {
          p.treadDist = 0;
          this.spawnParticles(p.x, p.y + 8, 3, '#94a3b8', 10, 45, 3, 6, 0.2, 0.45);
        }
      }

      // Ground vehicle collision, tree flattening, wall smashing & drive-through hangars
      const isAirNow = v.isAir || (p.vehicle === 'mech' && p.jumpZ > 0.05);
      let newInsideId = null;

      if (!isAirNow) {
        // Water zones (passable on any bridge)
        for (const w of this.waterZones) {
          let onBridge = false;
          for (const br of (w.bridges || [])) {
            if (p.x >= br.x && p.x <= br.x + br.w) { onBridge = true; break; }
          }
          if (!onBridge) resolveCircleRect(p, v.radius, w.x, w.y, w.w, w.h);
        }

        // Crushable dark tactical pine trees!
        if (v.canCrush) {
          for (const tr of this.trees) {
            if (tr.crushed) continue;
            if (Math.hypot(p.x - tr.x, p.y - tr.y) < v.radius + tr.r * 0.7) {
              tr.crushed = true;
              this.emit('sfx', 'crunch');
              this.spawnParticles(tr.x, tr.y, 7, '#3f6212', 30, 120, 3, 7, 0.25, 0.55);
              this.score += 15;
            }
          }
        }

        for (const s of this.structures) {
          if (s.destroyed) continue;
          if (!circleRectHit(p.x, p.y, v.radius, s.x, s.y, s.w, s.h)) continue;

          if (s.kind === 'crushable' && v.canCrush) {
            this.damageStructure(s, 999, p.slot);
            continue;
          }
          if (s.kind === 'explosive' && v.canCrush && (p.boostTimer > 0 || p.mods.dozer)) {
            this.damageStructure(s, 999, p.slot);
            continue;
          }
          if (s.kind === 'wall') {
            const canSmash = (p.vehicle === 'tank' && p.mods.dozer) ||
              (p.vehicle === 'tank' && p.boostTimer > 0 && s.hp <= s.maxHp * 0.65) ||
              (p.vehicle === 'mech' && p.boostTimer > 0);
            if (canSmash) {
              this.damageStructure(s, 999, p.slot);
              this.shake = Math.max(this.shake, 9);
              continue;
            }
            resolveCircleRect(p, v.radius, s.x, s.y, s.w, s.h);
            continue;
          }
          if (s.kind === 'drive_through' && v.canDriveThrough) {
            newInsideId = s.id;
            insideSet.add(s.id);
            if (p.insideBuildingId !== s.id) {
              s.breaches.push({ x: p.x, y: p.y, r: 26 });
              this.emit('sfx', 'crunch');
              this.shake = Math.max(this.shake, 8);
              this.addSmoke(p.x, p.y, 4, 14, 24, 1.4, 2.8, true);
              this.spawnParticles(p.x, p.y, 16, '#facc15', 60, 210, 3, 7, 0.2, 0.55);
              this.addPopup(p.x, p.y - 32, 'BREACHED INTERIOR!', '#4ade80', 1.15);
            }
            for (const ip of s.interiorProps) {
              if (ip.destroyed) continue;
              if (Math.hypot(p.x - ip.x, p.y - ip.y) < v.radius + 18) {
                ip.destroyed = true;
                if (ip.kind === 'barrel') {
                  this.explode(ip.x, ip.y, 108, 82, p.slot, true, '#f97316');
                } else {
                  this.emit('sfx', 'crunch');
                  this.spawnParticles(ip.x, ip.y, 8, '#d97706', 40, 140, 3, 7, 0.2, 0.5);
                  this.score += 45;
                  if (this.rng() < 0.45) this.spawnPickup(ip.x, ip.y, null, p.vehicle);
                }
              }
            }
            continue;
          }
          resolveCircleRect(p, v.radius, s.x, s.y, s.w, s.h);
        }

        if (p.insideBuildingId && p.insideBuildingId !== newInsideId) {
          const prev = this.structures.find(st => st.id === p.insideBuildingId);
          if (prev && !prev.destroyed) {
            prev.breaches.push({ x: p.x, y: p.y, r: 26 });
            this.emit('sfx', 'crunch');
            this.addSmoke(p.x, p.y, 3, 12, 22, 1.4, 2.6, true);
            this.spawnParticles(p.x, p.y, 14, '#cbd5e1', 45, 180, 4, 8, 0.25, 0.55);
          }
        }

        if (p.vehicle === 'tank' && (p.boostTimer > 0 || p.mods.dozer)) {
          for (let i = this.enemies.length - 1; i >= 0; i--) {
            const e = this.enemies[i];
            if (e.isAir) continue;
            if (Math.hypot(e.x - p.x, e.y - p.y) < v.radius + e.radius + 6) {
              this.damageEnemy(e, p.mods.dozer ? 92 : 58, p.slot);
              this.emit('sfx', 'crunch');
              this.shake = Math.max(this.shake, 7);
            }
          }
        }
      }
      p.insideBuildingId = newInsideId;

      // Supply/Checkpoint Pads & Extraction Pad
      p.onPadId = null;
      for (const pad of this.pads) {
        if (Math.hypot(p.x - pad.x, p.y - pad.y) <= pad.r + 10) {
          p.onPadId = pad.id;
          if (pad.isExtract) {
            if (this.extractActive && !this.missionCleared) {
              this.missionCleared = true;
              const bonus = 1500 * this.mission.num;
              this.score += bonus;
              this.emit('sfx', 'powerup');
              this.emit('mission_clear', { missionIdx: this.missionIdx, bonus, score: this.score });
            }
          } else {
            if (pad.y < this.checkpointY) {
              this.checkpointY = pad.y;
              this.emit('toast', pad.name + ' CAPTURED — CHECKPOINT SAVED!');
            }
            if (p.hp < p.maxHp) p.hp = Math.min(p.maxHp, p.hp + 20 * dt);
            if (inp.swap && !this._prevSwap[p.slot]) {
              const nextIdx = (VEHICLE_ORDER.indexOf(p.vehicle) + 1) % VEHICLE_ORDER.length;
              this.switchPlayerVehicle(p.slot, VEHICLE_ORDER[nextIdx]);
            }
          }
          break;
        }
      }
      this._prevSwap[p.slot] = !!inp.swap;

      if (inp.fire && p.fireCd <= 0) {
        const rateMult = (p.rapidTimer > 0 ? 0.55 : 1.0) * (p.vehicle === 'mech' && p.mods.vulcan ? 0.52 : 1.0);
        p.fireCd = v.fireRate * rateMult;
        this.firePlayerPrimary(p);
      }
      if (inp.fire && p.vehicle === 'tank' && p.coaxCd <= 0) {
        p.coaxCd = 0.14;
        const a = p.aimAngle + (this.rng() - 0.5) * 0.08;
        this.projectiles.push({
          id: this.nextEntId++,
          fromPlayer: true, ownerSlot: p.slot, isAir: false,
          x: p.x + Math.cos(a) * 26, y: p.y + Math.sin(a) * 26,
          vx: Math.cos(a) * 760, vy: Math.sin(a) * 760,
          dmg: 10, radius: 3, life: 0.75, color: '#fde047', splash: 0, homing: false, kind: 'bullet',
        });
      }

      if (p.vehicle === 'mech' && p.mods.tesla && p.teslaCd <= 0) {
        let nearest = null, bestD = 270;
        for (const e of this.enemies) {
          const d = Math.hypot(e.x - p.x, e.y - p.y);
          if (d < bestD) { bestD = d; nearest = e; }
        }
        if (nearest) {
          p.teslaCd = 0.62;
          this.emit('sfx', 'tesla');
          this.addBeam(p.x, p.y, nearest.x, nearest.y, '#38bdf8', 4, 0.22, true);
          this.damageEnemy(nearest, 36, p.slot);
          let second = null, bestD2 = 195;
          for (const e of this.enemies) {
            if (e.id === nearest.id) continue;
            const d = Math.hypot(e.x - nearest.x, e.y - nearest.y);
            if (d < bestD2) { bestD2 = d; second = e; }
          }
          if (second) {
            this.addBeam(nearest.x, nearest.y, second.x, second.y, '#7dd3fc', 3, 0.22, true);
            this.damageEnemy(second, 28, p.slot);
          }
        }
      }
    }

    for (const s of this.structures) {
      if (s.kind !== 'drive_through' || s.destroyed) continue;
      const target = insideSet.has(s.id) ? 0.14 : 1.0;
      s.roofAlpha += (target - s.roofAlpha) * Math.min(1, dt * 10);
    }
  }

  _updateEnemies(dt) {
    for (const e of this.enemies) {
      const t = ENEMY_TYPES[e.type] || ENEMY_TYPES.jeep;
      if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt);
      e.rotorAngle += dt * 18;
      if (e.stunTimer > 0) {
        e.stunTimer = Math.max(0, e.stunTimer - dt);
        continue;
      }

      if (e.type === 'convoy') {
        e.vx = e.convoyDir * t.speed;
        e.vy = 0;
        e.x += e.vx * dt;
        e.angle = e.convoyDir > 0 ? 0 : Math.PI;
        if (e.x < 160) e.convoyDir = 1;
        if (e.x > WORLD_W - 160) e.convoyDir = -1;
        continue;
      }

      let target = null, bestD = Infinity;
      for (const p of this.players) {
        if (!p.alive) continue;
        const d = Math.hypot(p.x - e.x, p.y - e.y);
        if (d < bestD) { bestD = d; target = p; }
      }
      if (!target || bestD > 1100) continue;

      const angTo = Math.atan2(target.y - e.y, target.x - e.x);
      e.turretAngle = angTo;

      if (t.speed > 0) {
        const desiredDist = e.isBoss ? 270 : (e.type === 'gunship' ? 220 : 240);
        let moveAng = angTo;
        if (bestD < desiredDist - 40) moveAng = angTo + Math.PI;
        else if (bestD < desiredDist + 70) moveAng = angTo + e.strafeDir * (Math.PI / 2);

        e.vx = Math.cos(moveAng) * t.speed;
        e.vy = Math.sin(moveAng) * t.speed;
        e.x = clamp(e.x + e.vx * dt, 60, WORLD_W - 60);
        e.y = clamp(e.y + e.vy * dt, 160, WORLD_H - 180);
        e.angle = moveAng;

        if (!e.isAir) {
          for (const s of this.structures) {
            if (s.destroyed || s.kind === 'crushable') continue;
            if (e.isBoss && s.kind === 'wall') {
              if (circleRectHit(e.x, e.y, e.radius, s.x, s.y, s.w, s.h)) this.damageStructure(s, 999, -1);
              continue;
            }
            resolveCircleRect(e, e.radius, s.x, s.y, s.w, s.h);
          }
        }
      }

      e.fireCd -= dt;
      if (e.fireCd <= 0 && bestD <= t.range) {
        e.fireCd = t.fireRate * (0.85 + this.rng() * 0.3);
        if (e.isBoss) {
          const spreads = e.type === 'boss_dreadnought' ? [-0.32, -0.11, 0.11, 0.32] : [-0.24, 0, 0.24];
          for (const off of spreads) {
            const a = angTo + off;
            this.projectiles.push({
              id: this.nextEntId++,
              fromPlayer: false, ownerSlot: -1, isAir: e.isAir,
              x: e.x + Math.cos(a) * (e.radius * 0.8), y: e.y + Math.sin(a) * (e.radius * 0.8),
              vx: Math.cos(a) * t.projSpeed, vy: Math.sin(a) * t.projSpeed,
              dmg: t.dmg, radius: 8, splash: 52, homing: false, life: 2.2,
              color: '#f43f5e', kind: 'shell',
            });
          }
        } else {
          this.projectiles.push({
            id: this.nextEntId++,
            fromPlayer: false, ownerSlot: -1, isAir: e.isAir,
            x: e.x + Math.cos(angTo) * (e.radius + 6),
            y: e.y + Math.sin(angTo) * (e.radius + 6),
            vx: Math.cos(angTo) * t.projSpeed,
            vy: Math.sin(angTo) * t.projSpeed,
            dmg: t.dmg,
            radius: e.type === 'bunker' ? 7 : 5,
            splash: e.type === 'bunker' || e.type === 'tank' ? 42 : 0,
            homing: false, life: 2.0,
            color: e.type === 'aa' ? '#fb923c' : '#f87171',
            kind: e.type === 'bunker' ? 'missile' : 'bullet',
          });
        }
      }
    }
  }

  _updateProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.life -= dt;
      if (pr.life <= 0) { this.projectiles.splice(i, 1); continue; }

      if (pr.homing && pr.fromPlayer) {
        let best = null, bestD = 540;
        for (const e of this.enemies) {
          const d = Math.hypot(e.x - pr.x, e.y - pr.y);
          if (d < bestD) { bestD = d; best = e; }
        }
        if (best) {
          const curA = Math.atan2(pr.vy, pr.vx);
          const wantA = Math.atan2(best.y - pr.y, best.x - pr.x);
          const spd = Math.hypot(pr.vx, pr.vy);
          const newA = curA + clamp(angleDiff(curA, wantA), -6.5 * dt, 6.5 * dt);
          pr.vx = Math.cos(newA) * spd;
          pr.vy = Math.sin(newA) * spd;
        }
      }

      pr.x += pr.vx * dt;
      pr.y += pr.vy * dt;
      if (pr.x < 0 || pr.x > WORLD_W || pr.y < 0 || pr.y > WORLD_H) {
        this.projectiles.splice(i, 1);
        continue;
      }

      let hit = false;
      if (pr.fromPlayer) {
        for (let j = this.enemies.length - 1; j >= 0; j--) {
          const e = this.enemies[j];
          if (Math.hypot(e.x - pr.x, e.y - pr.y) <= e.radius + pr.radius) {
            if (pr.splash > 0) this.explode(pr.x, pr.y, pr.splash, pr.dmg, pr.ownerSlot, true, pr.color);
            else {
              this.damageEnemy(e, pr.dmg, pr.ownerSlot);
              this.spawnParticles(pr.x, pr.y, 4, pr.color, 30, 120, 2, 5, 0.12, 0.28);
            }
            hit = true;
            break;
          }
        }
      } else {
        for (const p of this.players) {
          if (!p.alive || p.invuln > 0) continue;
          if (Math.hypot(p.x - pr.x, p.y - pr.y) <= VEHICLES[p.vehicle].radius + pr.radius) {
            if (pr.splash > 0) this.explode(pr.x, pr.y, pr.splash, pr.dmg, -1, false, '#f87171');
            else {
              this.damagePlayer(p, pr.dmg);
              this.spawnParticles(pr.x, pr.y, 5, '#f87171', 30, 120, 2, 5, 0.12, 0.3);
            }
            hit = true;
            break;
          }
        }
      }

      if (hit) { this.projectiles.splice(i, 1); continue; }

      for (const s of this.structures) {
        if (s.destroyed) continue;
        if (pr.fromPlayer) {
          const owner = this.players.find(pl => pl.slot === pr.ownerSlot);
          if (owner && owner.insideBuildingId === s.id) continue;
        }
        if (circleRectHit(pr.x, pr.y, pr.radius, s.x, s.y, s.w, s.h)) {
          if (pr.splash > 0) this.explode(pr.x, pr.y, pr.splash, pr.dmg, pr.ownerSlot, pr.fromPlayer, pr.color);
          else {
            this.damageStructure(s, pr.dmg, pr.ownerSlot);
            this.spawnParticles(pr.x, pr.y, 4, '#cbd5e1', 30, 120, 2, 5, 0.12, 0.28);
          }
          this.projectiles.splice(i, 1);
          break;
        }
      }
    }
  }

  _updatePickups(dt) {
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const pk = this.pickups[i];
      pk.life -= dt;
      pk.bob += dt * 4;
      if (pk.life <= 0) { this.pickups.splice(i, 1); continue; }
      for (const p of this.players) {
        if (!p.alive) continue;
        const d = Math.hypot(p.x - pk.x, p.y - pk.y);
        if (p.magnetTimer > 0 && d < 340 && d > 1) {
          pk.x += ((p.x - pk.x) / d) * 330 * dt;
          pk.y += ((p.y - pk.y) / d) * 330 * dt;
        }
        if (d <= VEHICLES[p.vehicle].radius + 22) {
          this.applyPowerup(p, pk.type);
          this.pickups.splice(i, 1);
          break;
        }
      }
    }
  }

  _updateVisuals(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) { this.particles.splice(i, 1); continue; }
      pt.x += pt.vx * dt; pt.y += pt.vy * dt;
      pt.vx *= 0.94; pt.vy *= 0.94;
    }
    for (let i = this.smoke.length - 1; i >= 0; i--) {
      const sm = this.smoke[i];
      sm.life -= dt;
      if (sm.life <= 0) { this.smoke.splice(i, 1); continue; }
      sm.x += sm.vx * dt; sm.y += sm.vy * dt;
      sm.r += sm.grow * dt;
    }
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      this.flashes[i].life -= dt;
      if (this.flashes[i].life <= 0) this.flashes.splice(i, 1);
    }
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pp = this.popups[i];
      pp.life -= dt; pp.y -= 28 * dt;
      if (pp.life <= 0) this.popups.splice(i, 1);
    }
    for (let i = this.beams.length - 1; i >= 0; i--) {
      this.beams[i].life -= dt;
      if (this.beams[i].life <= 0) this.beams.splice(i, 1);
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const rg = this.rings[i];
      rg.life -= dt;
      const prog = 1 - Math.max(0, rg.life / rg.maxLife);
      rg.r = 10 + (rg.maxR - 10) * prog;
      if (rg.life <= 0) this.rings.splice(i, 1);
    }

    // Continuous heavy dark smoke from damaged/burning buildings & burning trees
    this.smokeTick += dt;
    if (this.smokeTick >= 0.22) {
      this.smokeTick = 0;
      for (const s of this.structures) {
        if (!s.destroyed && s.kind !== 'crushable' && s.hp < s.maxHp * 0.65) {
          this.addSmoke(s.x + s.w * 0.5, s.y + s.h * 0.5, 1, 12, 22, 1.4, 2.6, true);
        }
      }
      for (const tr of this.trees) {
        if (tr.burning > 0) {
          tr.burning = Math.max(0, tr.burning - 0.22);
          this.addSmoke(tr.x, tr.y, 1, 10, 18, 1.0, 2.0, true);
        }
      }
    }
  }

  _updateCorridorDirector(dt) {
    let minY = 5300;
    for (const p of this.players) {
      if (p.alive && p.y < minY) minY = p.y;
    }
    if (minY < this.furthestY) this.furthestY = minY;
    this.progressPct = Math.round(clamp(((5300 - this.furthestY) / (5300 - 260)) * 100, 0, 100));

    // Trigger corridor encounters as players advance northward
    for (const enc of this.encounters) {
      if (!enc.triggered && minY <= enc.triggerY) {
        enc.triggered = true;
        for (const spec of enc.enemies) {
          this.spawnEnemy(spec.type, spec.x, spec.y);
        }
      }
    }

    // Trigger Stage Boss when entering the northern boss arena!
    if (!this.bossSpawned && minY <= 1180) {
      this.spawnStageBoss();
    }
  }

  getObjectiveText() {
    if (this.missionCleared) return 'MISSION COMPLETE!';
    if (this.extractActive) return 'REACH NORTH EXTRACTION PAD!';
    if (this.bossSpawned && !this.bossDefeated) return 'DESTROY ' + this.mission.bossName;
    return 'PUSH NORTH TO ' + this.mission.name + ' HQ (' + this.progressPct + '%)';
  }

  getObjectiveTargets() {
    if (this.extractActive) {
      const ext = this.pads.find(p => p.isExtract);
      return ext ? [{ x: ext.x, y: ext.y, label: 'EXTRACT', color: '#4ade80' }] : [];
    }
    const boss = this.enemies.find(e => e.isBoss);
    if (boss) return [{ x: boss.x, y: boss.y, label: 'BOSS', color: '#f43f5e' }];
    return [{ x: 800, y: 560, label: 'NORTH HQ', color: '#facc15' }];
  }

  getSnapshot() {
    return {
      tick: this.tick,
      missionIdx: this.missionIdx,
      score: this.score,
      combo: this.combo,
      progressPct: this.progressPct,
      bossSpawned: this.bossSpawned,
      bossDefeated: this.bossDefeated,
      extractActive: this.extractActive,
      missionCleared: this.missionCleared,
      players: this.players.map(p => ({
        slot: p.slot, name: p.name, color: p.color, vehicle: p.vehicle,
        x: Math.round(p.x), y: Math.round(p.y),
        hullAngle: +p.hullAngle.toFixed(2), aimAngle: +p.aimAngle.toFixed(2),
        hp: Math.round(p.hp), maxHp: p.maxHp, shield: Math.round(p.shield),
        alive: p.alive, respawnTimer: +p.respawnTimer.toFixed(1),
        specialCd: +p.specialCd.toFixed(1), specialCharges: p.specialCharges,
        boostCd: +p.boostCd.toFixed(1), boostTimer: +p.boostTimer.toFixed(2),
        jumpZ: +p.jumpZ.toFixed(2), weaponLv: p.weaponLv, wingmen: p.wingmen,
        mods: p.mods, insideBuildingId: p.insideBuildingId, onPadId: p.onPadId,
      })),
      enemies: this.enemies.map(e => ({
        id: e.id, type: e.type, x: Math.round(e.x), y: Math.round(e.y),
        angle: +e.angle.toFixed(2), turretAngle: +e.turretAngle.toFixed(2),
        hp: Math.round(e.hp), maxHp: e.maxHp, stunTimer: +e.stunTimer.toFixed(1),
      })),
      projectiles: this.projectiles.slice(0, 90).map(pr => ({
        x: Math.round(pr.x), y: Math.round(pr.y),
        vx: Math.round(pr.vx), vy: Math.round(pr.vy),
        radius: pr.radius, color: pr.color, kind: pr.kind,
      })),
      pickups: this.pickups.map(pk => ({
        id: pk.id, type: pk.type, x: Math.round(pk.x), y: Math.round(pk.y),
      })),
      structDmg: this.structures
        .filter(s => s.destroyed || s.hp < s.maxHp || s.breaches.length > 0)
        .map(s => ({ id: s.id, hp: Math.round(s.hp), d: s.destroyed ? 1 : 0, b: s.breaches.length })),
    };
  }

  applySnapshot(snap) {
    if (!snap) return;
    if (snap.missionIdx != null && snap.missionIdx !== this.missionIdx) {
      this.reset(snap.missionIdx, this.players[0] ? this.players[0].vehicle : 'heli', null, snap.score || 0);
    }
    this.tick = snap.tick;
    this.score = snap.score;
    this.combo = snap.combo;
    this.progressPct = snap.progressPct || 0;
    this.bossSpawned = !!snap.bossSpawned;
    this.bossDefeated = !!snap.bossDefeated;
    this.extractActive = !!snap.extractActive;
    this.missionCleared = !!snap.missionCleared;

    for (const sp of snap.players) {
      let p = this.players.find(pl => pl.slot === sp.slot);
      if (!p) p = this.addPlayer(sp.slot, sp.vehicle, sp.name);
      Object.assign(p, sp);
    }
    this.players = this.players.filter(pl => snap.players.some(sp => sp.slot === pl.slot));

    this.enemies = snap.enemies.map(se => {
      const t = ENEMY_TYPES[se.type] || ENEMY_TYPES.jeep;
      return Object.assign({ radius: t.radius, isAir: t.isAir, isBoss: !!t.isBoss, hitFlash: 0, rotorAngle: this.time * 18 }, se);
    });
    this.projectiles = snap.projectiles.map(pr => Object.assign({ fromPlayer: true }, pr));
    this.pickups = snap.pickups.map(pk => Object.assign({ life: 20, bob: this.time * 4 }, pk));

    if (snap.structDmg) {
      const byId = new Map(this.structures.map(s => [s.id, s]));
      for (const sd of snap.structDmg) {
        const s = byId.get(sd.id);
        if (!s) continue;
        s.hp = sd.hp;
        s.destroyed = !!sd.d;
      }
    }
  }
}
