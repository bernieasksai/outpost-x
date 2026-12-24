'use strict';

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function dist2(ax, ay, bx, by) { const dx = ax - bx, dy = ay - by; return dx * dx + dy * dy; }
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
    // Inside rect: push out nearest edge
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
  constructor(seed = 1337) {
    this.seed = seed;
    this.rng = makeRng(seed);
    this.tick = 0;
    this.time = 0;
    this.score = 0;
    this.combo = 1;
    this.comboTimer = 0;
    this.wave = 1;
    this.waveBannerTimer = 0;
    this.waveBannerText = '';
    this.gameOver = false;
    this.paused = false;

    this.map = generateBattlefield(seed);
    this.structures = this.map.structures;
    this.pads = this.map.pads;
    this.landmarks = this.map.landmarks;
    this.roads = this.map.roads;
    this.waterZones = this.map.waterZones;

    this.players = [];
    this.enemies = [];
    this.projectiles = [];
    this.pickups = [];
    this.particles = [];
    this.decals = [];
    this.popups = [];
    this.beams = []; // railgun / tesla visual beams
    this.rings = []; // shockwave / EMP / stomp rings

    this.nextEntId = 1;
    this.shake = 0;
    this.spawnTimer = 0;
    this.convoyTimer = 18;
    this.enemiesRemainingToSpawn = 0;
    this.objectives = [];
    this.bossId = null;

    // Input buffer per slot (0..3)
    this.inputs = [0, 1, 2, 3].map(() => ({
      mx: 0, my: 0, aimX: 600, aimY: 2600,
      fire: false, special: false, boost: false, swap: false,
    }));

    // Track last swap press to edge-trigger
    this._prevSwap = [false, false, false, false];
    this._prevSpecial = [false, false, false, false];
    this._prevBoost = [false, false, false, false];

    // Events for SFX / HUD toasts
    this.events = [];
  }

  reset(seed = 1337, p1Vehicle = 'heli', activeSlots = [{ slot: 0, vehicle: 'heli', name: 'P1' }]) {
    const fresh = new OutpostSim(seed);
    Object.assign(this, fresh);
    for (const s of activeSlots) {
      this.addPlayer(s.slot, s.vehicle || p1Vehicle, s.name || PLAYER_NAMES[s.slot]);
    }
    this.startWave(1);
    // Drop 2 starter powerups near Allied Base so players see them right away
    this.spawnPickup(620, 2600, 'weapon_up');
    this.spawnPickup(660, 2650, VEHICLES[this.players[0].vehicle].powerups[0]);
  }

  addPlayer(slot, vehicleId = 'heli', name = null) {
    const existing = this.players.find(p => p.slot === slot);
    const v = VEHICLES[vehicleId] || VEHICLES.heli;
    const spawnX = 480 + (slot % 2) * 75;
    const spawnY = 2635 + Math.floor(slot / 2) * 70;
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
      hullAngle: -Math.PI / 4,
      aimAngle: -Math.PI / 4,
      hp: v.maxHp,
      maxHp: v.maxHp,
      shield: 35,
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
      jumpZ: 0,         // >0 when Mech is mid-jump-jet
      walkPhase: 0,
      rotorAngle: 0,
      treadDist: 0,
      hitFlash: 0,
      weaponLv: 1,      // 1..3
      rapidTimer: 0,
      turboTimer: 0,
      magnetTimer: 0,
      teslaCd: 0,
      reactiveCd: 0,
      plasmaTick: 0,
      wingmen: 0,       // Heli flanking mini-helis (0..2)
      mods: {},         // vehicle-specific active powerups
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
    const hpRatio = clamp(p.hp / Math.max(1, p.maxHp), 0.35, 1);
    p.vehicle = v.id;
    p.maxHp = v.maxHp;
    p.hp = Math.min(v.maxHp, Math.round(v.maxHp * Math.max(hpRatio, 0.75)));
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
    if (this.rings.length > 40) this.rings.shift();
  }

  addBeam(x1, y1, x2, y2, color, width = 5, dur = 0.18) {
    this.beams.push({ x1, y1, x2, y2, color, width, life: dur, maxLife: dur });
    if (this.beams.length > 40) this.beams.shift();
  }

  addDecal(kind, x, y, angle, size, alpha = 0.55) {
    this.decals.push({ kind, x, y, angle, size, alpha });
    if (this.decals.length > 260) this.decals.shift();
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
    if (this.particles.length > 420) {
      this.particles.splice(0, this.particles.length - 420);
    }
  }

  startWave(w) {
    this.wave = w;
    this.waveBannerTimer = 3.2;
    this.bossId = null;

    // Reset/build sector objectives for this wave
    const activeRadars = this.structures.filter(s => !s.destroyed && s.tag === 'radar');
    const activeSilos = this.structures.filter(s => !s.destroyed && s.tag === 'silo');
    const activeFactories = this.structures.filter(s => !s.destroyed && s.tag === 'factory');

    if (w % 3 === 0) {
      this.waveBannerText = 'WAVE ' + w + ' — BOSS DREADNOUGHT INBOUND!';
      this.enemiesRemainingToSpawn = 6 + w * 2;
      this.spawnBoss();
      this.objectives = [{ kind: 'boss', label: 'DESTROY BOSS DREADNOUGHT' }];
    } else if (w === 1 && activeRadars.length > 0) {
      this.waveBannerText = 'WAVE 1 — DESTROY ENEMY RADARS & PATROLS';
      this.enemiesRemainingToSpawn = 10;
      this.objectives = [{ kind: 'tag', tag: 'radar', label: 'DESTROY RADAR TOWERS' }];
      this.spawnWaveGarrison(6);
    } else if (w === 2 && (activeSilos.length > 0 || activeFactories.length > 0)) {
      this.waveBannerText = 'WAVE 2 — BLOW FUEL SILOS & FACTORIES';
      this.enemiesRemainingToSpawn = 14;
      this.objectives = [{ kind: 'tag', tag: activeFactories.length ? 'factory' : 'silo', label: activeFactories.length ? 'DESTROY ENEMY FACTORIES' : 'DESTROY FUEL SILOS' }];
      this.spawnWaveGarrison(8);
    } else {
      this.waveBannerText = 'WAVE ' + w + ' — SECTOR ASSAULT';
      this.enemiesRemainingToSpawn = 12 + w * 3;
      this.objectives = [{ kind: 'clear', label: 'ELIMINATE HOSTILE FORCES' }];
      this.spawnWaveGarrison(8);
    }
    this.emit('toast', this.waveBannerText);
  }

  spawnWaveGarrison(count) {
    // Place static turrets + initial patrol units around landmarks
    const spots = [
      [1480, 1480, 'aa'], [1830, 1520, 'bunker'],
      [2340, 740, 'aa'], [2460, 2320, 'bunker'],
      [820, 880, 'jeep'], [1140, 1600, 'tank'],
      [1840, 2240, 'jeep'], [2160, 1480, 'gunship'],
      [1580, 960, 'walker'], [960, 1380, 'tank'],
    ];
    for (let i = 0; i < Math.min(count, spots.length); i++) {
      const [x, y, type] = spots[(i + (this.wave - 1) * 2) % spots.length];
      this.spawnEnemy(type, x, y);
    }
  }

  spawnBoss() {
    const boss = this.spawnEnemy('boss', 1600, 620);
    boss.hp = Math.round(ENEMY_TYPES.boss.hp * (1 + (this.wave - 3) * 0.25));
    boss.maxHp = boss.hp;
    this.bossId = boss.id;
    this.addPopup(boss.x, boss.y - 70, 'BOSS DREADNOUGHT!', '#ef4444', 1.6);
    this.shake = Math.max(this.shake, 16);
    this.emit('sfx', 'bigboom');
  }

  spawnEnemy(typeId, x, y) {
    const t = ENEMY_TYPES[typeId] || ENEMY_TYPES.jeep;
    const scale = 1 + (this.wave - 1) * 0.1;
    const e = {
      id: this.nextEntId++,
      type: t.id,
      x, y,
      vx: 0, vy: 0,
      angle: 0,
      turretAngle: 0,
      hp: Math.round(t.hp * scale),
      maxHp: Math.round(t.hp * scale),
      radius: t.radius,
      isAir: t.isAir,
      fireCd: 0.4 + this.rng() * t.fireRate,
      stunTimer: 0,
      hitFlash: 0,
      rotorAngle: 0,
      aiTimer: 0,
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
      if (vPows.length && this.rng() < 0.48) {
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
      y: clamp(y, 60, WORLD_H - 60),
      life: 28,
      bob: this.rng() * Math.PI * 2,
    });
    if (this.pickups.length > 36) this.pickups.shift();
  }

  applyPowerup(p, typeId) {
    const def = POWERUPS[typeId];
    if (!def) return;
    const v = VEHICLES[p.vehicle];
    this.emit('sfx', 'powerup');
    this.addPopup(p.x, p.y - 32, def.label, def.color, 1.25);
    this.addRing(p.x, p.y, 68, def.color, 0.36, 4);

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
      // Picked up another class's powerup -> convert to Weapon Lv+ or Shield+Score!
      p.shield = Math.min(p.maxShield, p.shield + 40);
      this.score += 250;
      this.addPopup(p.x, p.y - 52, '+SHIELD & SALVAGE', '#38bdf8', 1.0);
    }
  }

  explode(x, y, radius, dmg, ownerSlot = -1, friendlyToPlayers = true, color = '#fb923c') {
    this.shake = Math.max(this.shake, clamp(radius / 14, 4, 20));
    this.addRing(x, y, radius, color, 0.36, 6);
    this.addDecal('crater', x, y, this.rng() * Math.PI * 2, radius * 0.55, 0.52);
    this.spawnParticles(x, y, Math.min(26, Math.round(radius / 6)), color, 60, 260, 4, 11, 0.25, 0.65);
    this.spawnParticles(x, y, 10, '#fef08a', 40, 170, 3, 7, 0.15, 0.35);
    this.emit('sfx', radius >= 150 ? 'bigboom' : 'boom');

    // Damage enemies
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      const d = Math.hypot(e.x - x, e.y - y);
      if (d <= radius + e.radius) {
        const falloff = 1 - clamp(d / (radius + e.radius + 1), 0, 0.65);
        this.damageEnemy(e, dmg * falloff, ownerSlot);
      }
    }

    // Damage structures
    for (const s of this.structures) {
      if (s.destroyed) continue;
      const cx = s.x + s.w * 0.5;
      const cy = s.y + s.h * 0.5;
      const d = Math.hypot(cx - x, cy - y) - Math.max(s.w, s.h) * 0.45;
      if (d <= radius) {
        const falloff = 1 - clamp(Math.max(0, d) / (radius + 1), 0, 0.6);
        this.damageStructure(s, dmg * falloff * 1.15, ownerSlot);
      }
    }

    // Damage players if hostile blast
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
    const cx = s.x + s.w * 0.5;
    const cy = s.y + s.h * 0.5;

    if (s.kind === 'explosive') {
      this.score += s.sub === 'silo' ? 350 : 60;
      this.addPopup(cx, cy - 18, s.sub === 'silo' ? 'SILO DETONATED!' : 'BOOM!', '#f97316', 1.25);
      this.explode(cx, cy, s.blastR || 120, s.blastDmg || 90, ownerSlot, true, '#f97316');
      if (s.dropTier > 0) this.spawnPickup(cx, cy);
      return;
    }

    if (s.kind === 'crushable') {
      this.emit('sfx', 'crunch');
      this.addDecal('rubble', cx, cy, this.rng() * Math.PI * 2, Math.max(s.w, s.h) * 0.6, 0.6);
      this.spawnParticles(cx, cy, 10, '#a8a29e', 40, 140, 3, 7, 0.25, 0.55);
      this.score += 35;
      if (s.dropTier > 0 && this.rng() < 0.35) this.spawnPickup(cx, cy);
      return;
    }

    if (s.kind === 'wall') {
      this.emit('sfx', 'crunch');
      this.addDecal('rubble', cx, cy, 0, Math.max(s.w, s.h) * 0.65, 0.72);
      this.spawnParticles(cx, cy, 14, '#cbd5e1', 50, 180, 4, 9, 0.3, 0.65);
      this.score += 80;
      this.addPopup(cx, cy - 12, 'WALL BREACHED!', '#e2e8f0', 1.0);
      return;
    }

    // Solid or Drive-through building collapse!
    this.emit('sfx', 'collapse');
    this.shake = Math.max(this.shake, 13);
    this.addDecal('rubble', cx, cy, 0, Math.max(s.w, s.h) * 0.7, 0.8);
    this.addRing(cx, cy, Math.max(s.w, s.h) * 0.9, '#fb923c', 0.45, 7);
    this.spawnParticles(cx, cy, 28, '#94a3b8', 50, 230, 5, 13, 0.35, 0.9);
    this.spawnParticles(cx, cy, 18, '#f97316', 40, 190, 4, 10, 0.2, 0.55);
    const pts = s.tag ? 500 : 250;
    this.score += pts;
    this.addPopup(cx, cy - 22, (s.label || 'BUILDING') + ' DESTROYED! +' + pts, '#fde047', 1.3);

    // Drop powerups!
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

    this.addPopup(e.x, e.y - 18, '+' + pts + (this.combo > 2 ? ' x' + this.combo : ''), '#fde047', e.type === 'boss' ? 1.6 : 1.0);
    this.spawnParticles(e.x, e.y, e.type === 'boss' ? 42 : 16, '#fb923c', 50, 240, 4, 11, 0.25, 0.7);
    this.addDecal('scorch', e.x, e.y, this.rng() * Math.PI * 2, e.radius * 1.4, 0.55);
    this.emit('sfx', e.type === 'boss' ? 'bigboom' : 'boom');
    if (e.type === 'boss') {
      this.shake = 22;
      this.bossId = null;
      for (let k = 0; k < 4; k++) {
        this.spawnPickup(e.x + (k - 1.5) * 42, e.y + (k % 2 ? 24 : -24), null, killer ? killer.vehicle : null);
      }
    } else if (e.type === 'convoy') {
      this.addPopup(e.x, e.y - 40, 'SUPPLY CONVOY LOOT!', '#facc15', 1.35);
      for (let k = 0; k < 3; k++) {
        this.spawnPickup(e.x + (k - 1) * 34, e.y, null, killer ? killer.vehicle : null);
      }
    } else if (this.rng() < 0.24) {
      this.spawnPickup(e.x, e.y, null, killer ? killer.vehicle : null);
    }
  }

  damagePlayer(p, rawDmg) {
    if (!p.alive || p.invuln > 0) return;
    const v = VEHICLES[p.vehicle];
    let dmg = rawDmg / (v.armor || 1);

    // Tank Reactive Armor counter-blast!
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
      p.respawnTimer = 4.0;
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
        pierce: 0,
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
      // Wingman mini-helis shoot with you!
      for (let w = 0; w < p.wingmen; w++) {
        const side = w === 0 ? -1 : 1;
        const wx = p.x + perpX * (side * 44) - cos * 12;
        const wy = p.y + perpY * (side * 44) - sin * 12;
        addProj({ x: wx, y: wy, dmg: 14, color: '#38bdf8', radius: 4 });
      }
      // Hellfire homing missiles
      if (p.mods.hellfire && (this.tick % 3 === 0)) {
        this.emit('sfx', 'missile');
        addProj({
          x: p.x + perpX * 14, y: p.y + perpY * 14,
          vx: cos * 500, vy: sin * 500,
          dmg: 44, radius: 7, splash: 65, homing: true, life: 1.8, color: '#fb7185', kind: 'missile',
        });
      }
    } else if (p.vehicle === 'vtol') {
      if (p.mods.railgun) {
        this.emit('sfx', 'rail');
        this.fireRailgun(p, ang, 78 * (1 + (lv - 1) * 0.25));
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
            vx: Math.cos(a) * 540, vy: Math.sin(a) * 540,
            dmg: 26, radius: 5, splash: 45, homing: true, life: 1.5, color: '#c084fc', kind: 'missile',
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
          vx: cos * (isMortar ? 520 : v.projSpeed),
          vy: sin * (isMortar ? 520 : v.projSpeed),
          dmg: isMortar ? 95 : (v.dmg * (1 + (lv - 1) * 0.22)),
          radius: isMortar ? 9 : 7,
          splash: isMortar ? 115 : 62,
          color: isMortar ? '#fb923c' : '#facc15',
          kind: 'shell',
        });
      }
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
          dmg: p.mods.vulcan ? 18 : v.dmg * (1 + (lv - 1) * 0.2),
          color: '#fbbf24',
          radius: 5,
        });
      }
    }
  }

  fireRailgun(p, ang, dmg) {
    const maxLen = 780;
    const dx = Math.cos(ang), dy = Math.sin(ang);
    const x2 = p.x + dx * maxLen;
    const y2 = p.y + dy * maxLen;
    this.addBeam(p.x + dx * 20, p.y + dy * 20, x2, y2, '#67e8f9', 8, 0.22);
    this.shake = Math.max(this.shake, 4);

    // Hit all enemies along the line (pierces walls & enemies!)
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      const t = ((e.x - p.x) * dx + (e.y - p.y) * dy);
      if (t < 0 || t > maxLen) continue;
      const px = p.x + dx * t, py = p.y + dy * t;
      if (Math.hypot(e.x - px, e.y - py) <= e.radius + 14) {
        this.damageEnemy(e, dmg, p.slot);
      }
    }
    // Pierce & damage structures along the beam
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
      // Tactical Carpet Bomb: clears enemy bullets + huge AoE!
      const bx = p.x + Math.cos(p.aimAngle) * 75;
      const by = p.y + Math.sin(p.aimAngle) * 75;
      this.explode(bx, by, 240, 175, p.slot, true, '#facc15');
      // Clear enemy projectiles in radius
      this.projectiles = this.projectiles.filter(pr => pr.fromPlayer || Math.hypot(pr.x - bx, pr.y - by) > 280);
      this.addPopup(bx, by - 36, 'CARPET BOMB!', '#facc15', 1.4);
      if (p.mods.napalm) {
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * Math.PI * 2;
          this.explode(bx + Math.cos(a) * 110, by + Math.sin(a) * 110, 110, 85, p.slot, true, '#f97316');
        }
      }
    } else if (p.vehicle === 'vtol') {
      // 6-Missile Lock-On Barrage (+ EMP Nova if equipped)
      this.emit('sfx', 'missile');
      for (let k = 0; k < 6; k++) {
        const a = p.aimAngle + (k - 2.5) * 0.24;
        this.projectiles.push({
          id: this.nextEntId++,
          fromPlayer: true, ownerSlot: p.slot, isAir: true,
          x: p.x + Math.cos(a) * 20, y: p.y + Math.sin(a) * 20,
          vx: Math.cos(a) * 560, vy: Math.sin(a) * 560,
          dmg: 52, radius: 7, splash: 65, homing: true, life: 2.0,
          color: '#a78bfa', kind: 'missile',
        });
      }
      this.addPopup(p.x, p.y - 36, 'MISSILE BARRAGE!', '#a78bfa', 1.3);
      if (p.mods.emp) {
        this.emit('sfx', 'emp');
        this.addRing(p.x, p.y, 340, '#60a5fa', 0.5, 9);
        for (const e of this.enemies) {
          if (Math.hypot(e.x - p.x, e.y - p.y) <= 340) {
            e.stunTimer = 4.0;
            this.damageEnemy(e, 65, p.slot);
          }
        }
        this.addPopup(p.x, p.y - 60, 'EMP NOVA!', '#60a5fa', 1.4);
      }
    } else if (p.vehicle === 'tank') {
      // Siege Blast: massive shockwave + heavy shell
      const tx = p.x + Math.cos(p.aimAngle) * 140;
      const ty = p.y + Math.sin(p.aimAngle) * 140;
      this.explode(tx, ty, 200, 190, p.slot, true, '#fb923c');
      this.addRing(p.x, p.y, 140, '#4ade80', 0.35, 6);
      this.addPopup(tx, ty - 34, 'SIEGE BLAST!', '#fb923c', 1.35);
    } else if (p.vehicle === 'mech') {
      // Shoulder Rocket Salvo
      this.emit('sfx', 'missile');
      const count = p.mods.salvo6 ? 8 : 6;
      for (let k = 0; k < count; k++) {
        const a = p.aimAngle + (k - (count - 1) / 2) * 0.16;
        this.projectiles.push({
          id: this.nextEntId++,
          fromPlayer: true, ownerSlot: p.slot, isAir: false,
          x: p.x + Math.cos(a) * 22, y: p.y + Math.sin(a) * 22,
          vx: Math.cos(a) * 580, vy: Math.sin(a) * 580,
          dmg: 48, radius: 7, splash: 68, homing: !!p.mods.salvo6, life: 1.8,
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
    if (this.paused || this.gameOver) return;
    this.tick++;
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 28);
    if (this.waveBannerTimer > 0) this.waveBannerTimer = Math.max(0, this.waveBannerTimer - dt);
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.combo = 1;
    }

    this._updatePlayers(dt);
    this._updateEnemies(dt);
    this._updateProjectiles(dt);
    this._updatePickups(dt);
    this._updateVisuals(dt);
    this._updateWaveDirector(dt);
  }

  _updatePlayers(dt) {
    // Track which drive-through buildings currently have a player inside
    const insideSet = new Set();

    for (const p of this.players) {
      const inp = this.inputs[p.slot] || { mx: 0, my: 0, aimX: p.x + 100, aimY: p.y, fire: false, special: false, boost: false, swap: false };
      const v = VEHICLES[p.vehicle];

      if (!p.alive) {
        p.respawnTimer -= dt;
        if (p.respawnTimer <= 0) {
          p.alive = true;
          p.hp = v.maxHp;
          p.shield = 40;
          p.invuln = 2.5;
          p.x = 480 + (p.slot % 2) * 75;
          p.y = 2635 + Math.floor(p.slot / 2) * 70;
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

      p.rotorAngle += dt * 22;

      // Aim angle
      p.aimAngle = Math.atan2(inp.aimY - p.y, inp.aimX - p.x);

      // Edge-triggered Special / Boost / Swap
      if (inp.special && !this._prevSpecial[p.slot]) this.triggerPlayerSpecial(p);
      this._prevSpecial[p.slot] = !!inp.special;

      if (inp.boost && !this._prevBoost[p.slot]) this.triggerPlayerBoost(p);
      this._prevBoost[p.slot] = !!inp.boost;

      // Movement vector
      let mx = inp.mx || 0, my = inp.my || 0;
      const mLen = Math.hypot(mx, my);
      if (mLen > 1) { mx /= mLen; my /= mLen; }

      let speed = v.speed * (p.turboTimer > 0 ? 1.32 : 1.0);
      const wasBoosting = p.boostTimer > 0;
      if (p.boostTimer > 0) {
        p.boostTimer = Math.max(0, p.boostTimer - dt);
        const mult = p.vehicle === 'vtol' ? 2.15 : (p.vehicle === 'tank' ? 2.3 : (p.vehicle === 'heli' ? 2.1 : 1.65));
        speed *= mult;
        // If no movement key held during boost, dash toward aim!
        if (mLen < 0.1) {
          mx = Math.cos(p.aimAngle);
          my = Math.sin(p.aimAngle);
        }
        // VTOL Afterburner trail & ram-wind
        if (p.vehicle === 'vtol') {
          this.spawnParticles(p.x - mx * 18, p.y - my * 18, 2, '#67e8f9', 20, 80, 3, 7, 0.15, 0.35);
          if (p.mods.plasma_trail) {
            p.plasmaTick += dt;
            if (p.plasmaTick >= 0.08) {
              p.plasmaTick = 0;
              this.explode(p.x - mx * 20, p.y - my * 20, 75, 42, p.slot, true, '#f472b6');
            }
          }
          for (const e of this.enemies) {
            if (Math.hypot(e.x - p.x, e.y - p.y) < v.radius + e.radius + 14) {
              this.damageEnemy(e, 32 * dt * 10, p.slot);
            }
          }
        }
        // Mech Jump-Jet arc
        if (p.vehicle === 'mech') {
          const prog = 1 - (p.boostTimer / v.boostDur);
          p.jumpZ = Math.sin(prog * Math.PI);
        }
      } else if (wasBoosting && p.vehicle === 'mech') {
        // Mech Seismic Stomp Landing!
        p.jumpZ = 0;
        const slamR = p.mods.super_slam ? 240 : 155;
        const slamDmg = p.mods.super_slam ? 165 : 95;
        this.explode(p.x, p.y, slamR, slamDmg, p.slot, true, '#fbbf24');
        this.addPopup(p.x, p.y - 34, p.mods.super_slam ? 'SUPER SEISMIC SLAM!' : 'SEISMIC STOMP!', '#fbbf24', 1.3);
      }

      p.vx = mx * speed;
      p.vy = my * speed;
      p.x = clamp(p.x + p.vx * dt, 36, WORLD_W - 36);
      p.y = clamp(p.y + p.vy * dt, 36, WORLD_H - 36);

      if (Math.hypot(p.vx, p.vy) > 15) {
        const targetHull = Math.atan2(p.vy, p.vx);
        p.hullAngle += angleDiff(p.hullAngle, targetHull) * Math.min(1, dt * 12);
        p.walkPhase += dt * 11;
        p.treadDist += Math.hypot(p.vx, p.vy) * dt;
        if (p.vehicle === 'tank' && p.treadDist > 26) {
          p.treadDist = 0;
          this.addDecal('tread', p.x, p.y, p.hullAngle, 22, 0.28);
        } else if (p.vehicle === 'mech' && p.jumpZ <= 0 && p.treadDist > 34) {
          p.treadDist = 0;
          this.spawnParticles(p.x, p.y + 8, 3, '#a8a29e', 10, 45, 3, 6, 0.2, 0.45);
        }
      }

      // Ground vehicle collision, crushing, wall ramming & drive-through buildings!
      const isAirNow = v.isAir || (p.vehicle === 'mech' && p.jumpZ > 0.05);
      let newInsideId = null;

      if (!isAirNow) {
        // Water collision (except on bridges)
        for (const w of this.waterZones) {
          const onBridge = (p.x >= w.bridgeX && p.x <= w.bridgeX + w.bridgeW);
          if (!onBridge) {
            resolveCircleRect(p, v.radius, w.x, w.y, w.w, w.h);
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
            // TANK & MECH DRIVE STRAIGHT THROUGH!
            newInsideId = s.id;
            insideSet.add(s.id);
            // If just entered, create a breach hole on the wall!
            if (p.insideBuildingId !== s.id) {
              s.breaches.push({ x: p.x, y: p.y, r: 24 });
              this.emit('sfx', 'crunch');
              this.shake = Math.max(this.shake, 7);
              this.spawnParticles(p.x, p.y, 14, '#cbd5e1', 50, 190, 4, 9, 0.25, 0.6);
              this.addPopup(p.x, p.y - 32, 'BREACHED INTERIOR!', '#4ade80', 1.15);
            }
            // Smash interior crates & barrels as we roll through!
            for (const ip of s.interiorProps) {
              if (ip.destroyed) continue;
              if (Math.hypot(p.x - ip.x, p.y - ip.y) < v.radius + 18) {
                ip.destroyed = true;
                if (ip.kind === 'barrel') {
                  this.explode(ip.x, ip.y, 105, 80, p.slot, true, '#f97316');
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

          // Solid building (or non-drive-through)
          resolveCircleRect(p, v.radius, s.x, s.y, s.w, s.h);
        }

        // If player just exited a drive-through building, stamp an exit breach!
        if (p.insideBuildingId && p.insideBuildingId !== newInsideId) {
          const prev = this.structures.find(st => st.id === p.insideBuildingId);
          if (prev && !prev.destroyed) {
            prev.breaches.push({ x: p.x, y: p.y, r: 24 });
            this.emit('sfx', 'crunch');
            this.spawnParticles(p.x, p.y, 12, '#cbd5e1', 40, 170, 4, 8, 0.25, 0.55);
          }
        }

        // Tank Ram-Boost / Dozer contact damage to enemies
        if (p.vehicle === 'tank' && (p.boostTimer > 0 || p.mods.dozer)) {
          for (let i = this.enemies.length - 1; i >= 0; i--) {
            const e = this.enemies[i];
            if (e.isAir) continue;
            if (Math.hypot(e.x - p.x, e.y - p.y) < v.radius + e.radius + 6) {
              this.damageEnemy(e, p.mods.dozer ? 90 : 55, p.slot);
              this.emit('sfx', 'crunch');
              this.shake = Math.max(this.shake, 7);
            }
          }
        }
      }
      p.insideBuildingId = newInsideId;

      // Supply / Vehicle-Swap Pad detection
      p.onPadId = null;
      for (const pad of this.pads) {
        if (Math.hypot(p.x - pad.x, p.y - pad.y) <= pad.r + 8) {
          p.onPadId = pad.id;
          // Gentle repair on pad
          if (p.hp < p.maxHp) p.hp = Math.min(p.maxHp, p.hp + 18 * dt);
          if (inp.swap && !this._prevSwap[p.slot]) {
            const nextIdx = (VEHICLE_ORDER.indexOf(p.vehicle) + 1) % VEHICLE_ORDER.length;
            this.switchPlayerVehicle(p.slot, VEHICLE_ORDER[nextIdx]);
          }
          break;
        }
      }
      this._prevSwap[p.slot] = !!inp.swap;

      // Primary firing
      if (inp.fire && p.fireCd <= 0) {
        const rateMult = (p.rapidTimer > 0 ? 0.55 : 1.0) * (p.vehicle === 'mech' && p.mods.vulcan ? 0.52 : 1.0);
        p.fireCd = v.fireRate * rateMult;
        this.firePlayerPrimary(p);
      }
      // Tank coaxial MG while firing
      if (inp.fire && p.vehicle === 'tank' && p.coaxCd <= 0) {
        p.coaxCd = 0.14;
        const a = p.aimAngle + (this.rng() - 0.5) * 0.08;
        this.projectiles.push({
          id: this.nextEntId++,
          fromPlayer: true, ownerSlot: p.slot, isAir: false,
          x: p.x + Math.cos(a) * 26, y: p.y + Math.sin(a) * 26,
          vx: Math.cos(a) * 760, vy: Math.sin(a) * 760,
          dmg: 10, radius: 3, life: 0.75, color: '#fde047', splash: 0, homing: false, pierce: 0, kind: 'bullet',
        });
      }

      // Mech Arc Tesla Coil automatic chain lightning!
      if (p.vehicle === 'mech' && p.mods.tesla && p.teslaCd <= 0) {
        let nearest = null, bestD = 260;
        for (const e of this.enemies) {
          const d = Math.hypot(e.x - p.x, e.y - p.y);
          if (d < bestD) { bestD = d; nearest = e; }
        }
        if (nearest) {
          p.teslaCd = 0.65;
          this.emit('sfx', 'tesla');
          this.addBeam(p.x, p.y, nearest.x, nearest.y, '#38bdf8', 4, 0.2);
          this.damageEnemy(nearest, 34, p.slot);
          // Chain to 1 more enemy
          let second = null, bestD2 = 190;
          for (const e of this.enemies) {
            if (e.id === nearest.id) continue;
            const d = Math.hypot(e.x - nearest.x, e.y - nearest.y);
            if (d < bestD2) { bestD2 = d; second = e; }
          }
          if (second) {
            this.addBeam(nearest.x, nearest.y, second.x, second.y, '#7dd3fc', 3, 0.2);
            this.damageEnemy(second, 26, p.slot);
          }
        }
      }
    }

    // Smoothly animate drive-through building roof cutaway alpha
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

      // Convoy drives along central highway
      if (e.type === 'convoy') {
        e.vx = e.convoyDir * t.speed;
        e.vy = 0;
        e.x += e.vx * dt;
        e.angle = e.convoyDir > 0 ? 0 : Math.PI;
        if (e.x < 120) e.convoyDir = 1;
        if (e.x > WORLD_W - 120) e.convoyDir = -1;
        continue;
      }

      // Find nearest alive player
      let target = null, bestD = Infinity;
      for (const p of this.players) {
        if (!p.alive) continue;
        const d = Math.hypot(p.x - e.x, p.y - e.y);
        if (d < bestD) { bestD = d; target = p; }
      }
      if (!target) continue;

      const angTo = Math.atan2(target.y - e.y, target.x - e.x);
      e.turretAngle = angTo;

      if (t.speed > 0) {
        const desiredDist = e.type === 'boss' ? 280 : (e.type === 'gunship' ? 220 : 240);
        let moveAng = angTo;
        if (bestD < desiredDist - 40) moveAng = angTo + Math.PI;
        else if (bestD < desiredDist + 70) moveAng = angTo + e.strafeDir * (Math.PI / 2);

        e.vx = Math.cos(moveAng) * t.speed;
        e.vy = Math.sin(moveAng) * t.speed;
        e.x = clamp(e.x + e.vx * dt, 50, WORLD_W - 50);
        e.y = clamp(e.y + e.vy * dt, 50, WORLD_H - 50);
        e.angle = moveAng;

        if (!e.isAir) {
          for (const s of this.structures) {
            if (s.destroyed || s.kind === 'crushable') continue;
            if (e.type === 'boss' && (s.kind === 'wall' || s.kind === 'crushable')) {
              if (circleRectHit(e.x, e.y, e.radius, s.x, s.y, s.w, s.h)) {
                this.damageStructure(s, 999, -1);
              }
              continue;
            }
            resolveCircleRect(e, e.radius, s.x, s.y, s.w, s.h);
          }
        }
      }

      // Fire at player
      e.fireCd -= dt;
      if (e.fireCd <= 0 && bestD <= t.range) {
        e.fireCd = t.fireRate * (0.85 + this.rng() * 0.3);
        if (e.type === 'boss') {
          // Multi-turret boss volley!
          for (const off of [-0.28, 0, 0.28]) {
            const a = angTo + off;
            this.projectiles.push({
              id: this.nextEntId++,
              fromPlayer: false, ownerSlot: -1, isAir: false,
              x: e.x + Math.cos(a) * 52, y: e.y + Math.sin(a) * 52,
              vx: Math.cos(a) * t.projSpeed, vy: Math.sin(a) * t.projSpeed,
              dmg: t.dmg, radius: 8, splash: 50, homing: false, pierce: 0, life: 2.2,
              color: '#f87171', kind: 'shell',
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
            homing: false, pierce: 0, life: 2.0,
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
      if (pr.life <= 0) {
        this.projectiles.splice(i, 1);
        continue;
      }

      // Homing guidance
      if (pr.homing && pr.fromPlayer) {
        let best = null, bestD = 520;
        for (const e of this.enemies) {
          const d = Math.hypot(e.x - pr.x, e.y - pr.y);
          if (d < bestD) { bestD = d; best = e; }
        }
        if (best) {
          const curA = Math.atan2(pr.vy, pr.vx);
          const wantA = Math.atan2(best.y - pr.y, best.x - pr.x);
          const spd = Math.hypot(pr.vx, pr.vy);
          const newA = curA + clamp(angleDiff(curA, wantA), -6 * dt, 6 * dt);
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
        // Check enemy hits
        for (let j = this.enemies.length - 1; j >= 0; j--) {
          const e = this.enemies[j];
          if (Math.hypot(e.x - pr.x, e.y - pr.y) <= e.radius + pr.radius) {
            if (pr.splash > 0) {
              this.explode(pr.x, pr.y, pr.splash, pr.dmg, pr.ownerSlot, true, pr.color);
            } else {
              this.damageEnemy(e, pr.dmg, pr.ownerSlot);
              this.spawnParticles(pr.x, pr.y, 4, pr.color, 30, 110, 2, 5, 0.12, 0.28);
            }
            hit = true;
            break;
          }
        }
      } else {
        // Check player hits
        for (const p of this.players) {
          if (!p.alive || p.invuln > 0) continue;
          const v = VEHICLES[p.vehicle];
          if (Math.hypot(p.x - pr.x, p.y - pr.y) <= v.radius + pr.radius) {
            if (pr.splash > 0) {
              this.explode(pr.x, pr.y, pr.splash, pr.dmg, -1, false, '#f87171');
            } else {
              this.damagePlayer(p, pr.dmg);
              this.spawnParticles(pr.x, pr.y, 5, '#f87171', 30, 120, 2, 5, 0.12, 0.3);
            }
            hit = true;
            break;
          }
        }
      }

      if (hit) {
        this.projectiles.splice(i, 1);
        continue;
      }

      // Check structure hits (ground shots & player ordnance hit structures; air bullets also damage buildings!)
      for (const s of this.structures) {
        if (s.destroyed) continue;
        // Don't block a player's own shots from inside a drive-through building
        if (pr.fromPlayer) {
          const owner = this.players.find(pl => pl.slot === pr.ownerSlot);
          if (owner && owner.insideBuildingId === s.id) continue;
        }
        if (circleRectHit(pr.x, pr.y, pr.radius, s.x, s.y, s.w, s.h)) {
          if (pr.splash > 0) {
            this.explode(pr.x, pr.y, pr.splash, pr.dmg, pr.ownerSlot, pr.fromPlayer, pr.color);
          } else {
            this.damageStructure(s, pr.dmg, pr.ownerSlot);
            this.spawnParticles(pr.x, pr.y, 4, '#cbd5e1', 30, 110, 2, 5, 0.12, 0.28);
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
      if (pk.life <= 0) {
        this.pickups.splice(i, 1);
        continue;
      }
      for (const p of this.players) {
        if (!p.alive) continue;
        const d = Math.hypot(p.x - pk.x, p.y - pk.y);
        if (p.magnetTimer > 0 && d < 320 && d > 1) {
          pk.x += ((p.x - pk.x) / d) * 320 * dt;
          pk.y += ((p.y - pk.y) / d) * 320 * dt;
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
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= 0.94;
      pt.vy *= 0.94;
    }
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pp = this.popups[i];
      pp.life -= dt;
      pp.y -= 28 * dt;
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
  }

  _updateWaveDirector(dt) {
    // Periodic enemy reinforcements
    if (this.enemiesRemainingToSpawn > 0 && this.enemies.length < 16) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnTimer = Math.max(1.4, 3.2 - this.wave * 0.2);
        this.enemiesRemainingToSpawn--;
        const pool = this.wave === 1
          ? ['jeep', 'jeep', 'tank', 'gunship']
          : ['jeep', 'tank', 'tank', 'gunship', 'walker'];
        const type = pool[Math.floor(this.rng() * pool.length)];
        // Spawn from an intact factory or map edge away from players
        const factories = this.structures.filter(s => !s.destroyed && s.tag === 'factory');
        let sx, sy;
        if (factories.length && this.rng() < 0.55) {
          const f = factories[Math.floor(this.rng() * factories.length)];
          sx = f.x + f.w * 0.5;
          sy = f.y + f.h + 36;
        } else {
          const edge = Math.floor(this.rng() * 4);
          if (edge === 0) { sx = 200 + this.rng() * 2800; sy = 100; }
          else if (edge === 1) { sx = WORLD_W - 100; sy = 200 + this.rng() * 2800; }
          else if (edge === 2) { sx = 200 + this.rng() * 2800; sy = WORLD_H - 100; }
          else { sx = 100; sy = 200 + this.rng() * 1800; }
        }
        this.spawnEnemy(type, sx, sy);
      }
    }

    // Periodic Supply Convoy
    this.convoyTimer -= dt;
    if (this.convoyTimer <= 0) {
      this.convoyTimer = 28;
      if (!this.enemies.some(e => e.type === 'convoy')) {
        this.spawnEnemy('convoy', 160, 1600);
        this.emit('toast', 'SUPPLY CONVOY ON CENTRAL HIGHWAY — INTERCEPT FOR LOOT!');
      }
    }

    // Check wave completion
    let objDone = true;
    for (const o of this.objectives) {
      if (o.kind === 'boss') {
        if (this.enemies.some(e => e.type === 'boss')) objDone = false;
      } else if (o.kind === 'tag') {
        if (this.structures.some(s => !s.destroyed && s.tag === o.tag)) objDone = false;
      } else if (o.kind === 'clear') {
        if (this.enemiesRemainingToSpawn > 0 || this.enemies.some(e => e.type !== 'convoy')) objDone = false;
      }
    }
    if (objDone && this.enemiesRemainingToSpawn <= 0 && this.enemies.filter(e => e.type !== 'convoy').length <= 1) {
      this.score += 1000 * this.wave;
      this.startWave(this.wave + 1);
    }
  }

  getObjectiveTargets() {
    const targets = [];
    for (const o of this.objectives) {
      if (o.kind === 'boss') {
        for (const e of this.enemies) if (e.type === 'boss') targets.push({ x: e.x, y: e.y, label: 'BOSS', color: '#ef4444' });
      } else if (o.kind === 'tag') {
        for (const s of this.structures) {
          if (!s.destroyed && s.tag === o.tag) {
            targets.push({ x: s.x + s.w * 0.5, y: s.y + s.h * 0.5, label: s.label || o.tag.toUpperCase(), color: '#facc15' });
          }
        }
      } else {
        for (const e of this.enemies) {
          if (e.type !== 'convoy') targets.push({ x: e.x, y: e.y, label: 'HOSTILE', color: '#f87171' });
        }
      }
    }
    return targets;
  }

  // Compact state snapshot for WebRTC Co-op sync
  getSnapshot() {
    return {
      tick: this.tick,
      score: this.score,
      combo: this.combo,
      wave: this.wave,
      waveBannerText: this.waveBannerText,
      waveBannerTimer: +this.waveBannerTimer.toFixed(2),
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
    this.tick = snap.tick;
    this.score = snap.score;
    this.combo = snap.combo;
    this.wave = snap.wave;
    this.waveBannerText = snap.waveBannerText || '';
    this.waveBannerTimer = snap.waveBannerTimer || 0;

    // Sync players
    for (const sp of snap.players) {
      let p = this.players.find(pl => pl.slot === sp.slot);
      if (!p) p = this.addPlayer(sp.slot, sp.vehicle, sp.name);
      Object.assign(p, sp);
    }
    this.players = this.players.filter(pl => snap.players.some(sp => sp.slot === pl.slot));

    // Sync enemies
    this.enemies = snap.enemies.map(se => Object.assign({
      radius: (ENEMY_TYPES[se.type] || ENEMY_TYPES.jeep).radius,
      isAir: (ENEMY_TYPES[se.type] || ENEMY_TYPES.jeep).isAir,
      hitFlash: 0, rotorAngle: this.time * 18,
    }, se));

    // Sync projectiles & pickups
    this.projectiles = snap.projectiles.map(pr => Object.assign({ fromPlayer: true }, pr));
    this.pickups = snap.pickups.map(pk => Object.assign({ life: 20, bob: this.time * 4 }, pk));

    // Sync structure damage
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
