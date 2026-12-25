'use strict';

const PROJ_COLORS = [
  '#fde047', '#38bdf8', '#fb7185', '#67e8f9', '#c084fc',
  '#fb923c', '#facc15', '#fbbf24', '#a78bfa', '#f87171', '#f43f5e',
];
const PROJ_KINDS = ['bullet', 'shell', 'missile', 'siege_shell', 'mortar'];
function _packAng(a) {
  let n = ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  return Math.round((n / (Math.PI * 2)) * 255) & 255;
}
function _unpackAng(b) {
  let a = ((b & 255) / 255) * Math.PI * 2;
  if (a > Math.PI) a -= Math.PI * 2;
  return a;
}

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

let _simResetSeq = 1;

class OutpostSim {
  constructor(missionIdx = 0, seed = null) {
    this.resetId = _simResetSeq++;
    this.missionIdx = clamp(missionIdx, 0, MISSIONS.length - 1);
    this.mission = MISSIONS[this.missionIdx];
    this.seed = seed != null ? seed : this.mission.seed;
    this.rng = makeRng(this.seed);

    this.map = generateMissionMap(this.missionIdx, this.seed);
    this.worldW = this.map.worldW;
    this.worldH = this.map.worldH;
    this.centerX = this.map.centerX;
    this.startY = this.map.startY;
    this.extractY = this.map.extractY;
    this.bossTriggerY = this.map.bossTriggerY;
    this.bossY = this.map.bossY;
    WORLD_W = this.worldW;
    WORLD_H = this.worldH;

    this.tick = 0;
    this.time = 0;
    this.score = 0;
    this.combo = 1;
    this.comboTimer = 0;
    this.progressPct = 0;
    this.furthestY = this.startY;
    this.checkpointY = this.startY;
    this.blackoutTimer = 0;
    this.currentSectorId = 1;

    this.miniBossSpawned = false;
    this.miniBossDefeated = false;
    this.convoyActive = false;
    this.convoyEscaped = 0;
    this.convoyIntercepted = 0;

    this.bossSpawned = false;
    this.bossDefeated = false;
    this.bossId = null;
    this.extractActive = false;
    this.missionCleared = false;
    this.clearInfo = null;
    this.gameOver = false;
    this.paused = false;

    this.sectors = this.map.sectors || [];
    this.lanes = this.map.lanes || null;
    this.bandH = this.map.bandH || 512;
    this.spatialBands = this.map.spatialBands || [];
    this.structures = this.map.structures;
    this.pads = this.map.pads;
    this.landmarks = this.map.landmarks;
    this.roads = this.map.roads;
    this.concreteZones = this.map.concreteZones;
    this.waterZones = this.map.waterZones;
    this.bridges = this.map.bridges || [];
    this.trees = this.map.trees;
    this.searchlights = this.map.searchlights;
    this.encounters = this.map.encounters;

    this.players = [];
    this.enemies = [];
    this.projectiles = [];
    this.pickups = [];
    this.mines = [];        // Blitz Tank Spider Mines
    this.roughZones = [];   // Collapsed rubble / crater rough terrain zones
    this.particles = [];
    this.smoke = [];
    this.flashes = [];
    this.decals = [];
    this.popups = [];
    this.beams = [];
    this.rings = [];

    // Staggered chain-reaction fuse queue (133-200ms hop, max 4/tick, max 6 hops)
    this.fuseQueue = [];
    this.lastTickFuseDets = 0;
    this.maxFuseDepthSeen = 0;

    // Event queues for Cid's chunked scar/FX layers & guest sync
    this.scarSeq = 0;
    this.scarEvents = [];
    this.scarLog = [];
    this.treadLog = [];
    this.fxEvents = [];
    this.deltaSeq = 0;
    this.netDeltaLog = [];
    this.lastSnapTick = -1;
    this.lastAppliedDeltaSeq = 0;

    this.nextEntId = 1;
    this.shake = 0;
    this.smokeTick = 0;

    this.inputs = [0, 1, 2, 3].map(() => ({
      mx: 0, my: 0, aimX: this.centerX, aimY: this.startY - 300,
      fire: false, special: false, boost: false, swap: false,
      doubleBoost: false, doubleSpecial: false,
    }));
    this._prevSwap = [false, false, false, false];
    this._prevSpecial = [false, false, false, false];
    this._prevBoost = [false, false, false, false];
    this._lastBoostTapTick = [-999, -999, -999, -999];
    this._lastSpecialTapTick = [-999, -999, -999, -999];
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
    this.spawnPickup(this.centerX - 60, this.startY - 150, 'weapon_up');
    const vPows = VEHICLES[this.players[0].vehicle].powerups;
    this.spawnPickup(this.centerX + 60, this.startY - 150, vPows[0]);
    // Spawn off-road hidden medals from map
    for (const hm of (this.map.hiddenMedals || [])) {
      const pk = this.spawnPickup(hm.x, hm.y, hm.type);
      if (pk) pk.life = 9999;
    }
    this.emit('toast', this.mission.code + ': ' + this.mission.name + ' — PUSH NORTH!');
  }

  // 512px spatial band queries (deterministic id-ordered)
  _queryBandStructures(y0, y1) {
    if (!this.spatialBands || !this.spatialBands.length) return this.structures;
    const b0 = Math.max(0, Math.floor(y0 / this.bandH));
    const b1 = Math.min(this.spatialBands.length - 1, Math.floor(y1 / this.bandH));
    if (b0 === b1) return this.spatialBands[b0].structures;
    const seen = new Set();
    const out = [];
    for (let b = b0; b <= b1; b++) {
      const arr = this.spatialBands[b].structures;
      for (let i = 0; i < arr.length; i++) {
        const st = arr[i];
        if (!seen.has(st.id)) { seen.add(st.id); out.push(st); }
      }
    }
    return out;
  }

  _queryBandTrees(y0, y1) {
    if (!this.spatialBands || !this.spatialBands.length) return this.trees;
    const b0 = Math.max(0, Math.floor(y0 / this.bandH));
    const b1 = Math.min(this.spatialBands.length - 1, Math.floor(y1 / this.bandH));
    if (b0 === b1) return this.spatialBands[b0].trees;
    const seen = new Set();
    const out = [];
    for (let b = b0; b <= b1; b++) {
      const arr = this.spatialBands[b].trees;
      for (let i = 0; i < arr.length; i++) {
        const tr = arr[i];
        if (!seen.has(tr.id)) { seen.add(tr.id); out.push(tr); }
      }
    }
    return out;
  }

  addPlayer(slot, vehicleId = 'heli', name = null) {
    const existing = this.players.find(p => p.slot === slot);
    const v = VEHICLES[vehicleId] || VEHICLES.heli;
    const spawnX = this.centerX - 40 + (slot % 2) * 80;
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
      turretAngle: -Math.PI / 2,
      trackPhase: 0,
      recoilOffset: 0,
      isReversing: false,
      medalChain: 0,
      medalChainTimer: 0,
      medalsCollected: 0,
      _ricochetPopupCd: 0,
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
      // v0.3.0 Class Mechanics state
      siegeMode: 0,        // Tank: 0=mobile, 1=transitioning, 2=sieged
      siegeTarget: 0,
      siegeTimer: 0,
      mineCd: 2.0,
      heat: 0,             // Mech: 0..100
      overheatTimer: 0,
      locks: [],           // VTOL: array of locked enemy IDs (max 6, 8 w/ swarm)
      _lockTimers: {},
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
    p.siegeMode = 0;
    p.siegeTarget = 0;
    p.siegeTimer = 0;
    p.heat = 0;
    p.overheatTimer = 0;
    p.locks = [];
    p._lockTimers = {};
    this.addPopup(p.x, p.y - 34, v.name + ' READY!', v.color, 1.3);
    this.emit('sfx', 'swap');
    return true;
  }

  _pushDelta(entry) {
    const d = Object.assign({ seq: ++this.deltaSeq }, entry);
    this.netDeltaLog.push(d);
    if (this.netDeltaLog.length > 96) this.netDeltaLog.shift();
    return d;
  }

  emit(type, data) {
    this.events.push({ type, data });
    if (this.events.length > 64) this.events.shift();
    if (type === 'sfx') this._pushDelta({ k: 'sf', v: data });
    else if (type === 'toast') this._pushDelta({ k: 'to', v: data });
  }

  emitScar(scar) {
    const ev = Object.assign({ seq: ++this.scarSeq }, scar);
    this.scarEvents.push(ev);
    if (this.scarEvents.length > 128) this.scarEvents.shift();
    if (ev.kind === 'tread') {
      this.treadLog.push(ev);
      if (this.treadLog.length > (DESTRUCTION_CFG.treadLogCap || 200)) this.treadLog.shift();
      return ev;
    }
    this.scarLog.push(ev);
    if (this.scarLog.length > DESTRUCTION_CFG.scarLogCap) {
      // Prefer dropping scorch before structural scars; never drop craters/rubble if avoidable
      const dropIdx = this.scarLog.findIndex(st => st.kind === 'scorch');
      this.scarLog.splice(dropIdx !== -1 ? dropIdx : 0, 1);
    }
    const scDelta = { k: 'sc', kind: ev.kind, x: Math.round(ev.x), y: Math.round(ev.y) };
    if (ev.r) scDelta.r = Math.round(ev.r);
    if (ev.w) scDelta.w = Math.round(ev.w);
    if (ev.h) scDelta.h = Math.round(ev.h);
    if (ev.dir) scDelta.dir = ev.dir;
    this._pushDelta(scDelta);
    return ev;
  }

  emitFx(fx) {
    this.fxEvents.push(fx);
    if (this.fxEvents.length > 96) this.fxEvents.shift();
  }

  drainScarEvents() {
    const out = this.scarEvents;
    this.scarEvents = [];
    return out;
  }

  drainFxEvents() {
    const out = this.fxEvents;
    this.fxEvents = [];
    return out;
  }

  addPopup(x, y, text, color = '#fff', scale = 1) {
    // Merge identical popups within 220px & 0.6s to prevent clutter
    for (const pp of this.popups) {
      if (pp.baseText === text && (pp.maxLife - pp.life) < 0.6 && Math.hypot(pp.x - x, pp.y - y) < 220) {
        pp.count = (pp.count || 1) + 1;
        pp.text = text + ' ×' + pp.count;
        pp.life = pp.maxLife;
        return;
      }
    }
    this.popups.push({ x, y, text, baseText: text, count: 1, color, scale, life: 1.25, maxLife: 1.25 });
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
        vx: Math.cos(a) * sp + 8,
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
    if (kind === 'crater' || kind === 'scorch' || kind === 'rubble' || kind === 'tread') {
      this.emitScar({ kind, x, y, r: size, a: +angle.toFixed(2) });
    }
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
    const boss = this.spawnEnemy(this.mission.bossType, this.centerX, this.bossY);
    this.bossId = boss.id;
    this.addPopup(boss.x, boss.y - 74, this.mission.bossName + '!', '#ef4444', 1.6);
    this.addFlash(boss.x, boss.y, 260, '#ef4444', 0.4);
    this.shake = Math.max(this.shake, 16);
    this.emit('sfx', 'bigboom');
    this.emit('toast', 'WARNING: ' + this.mission.bossName + ' ENGAGED!');
    return boss;
  }

  spawnEnemy(typeId, x, y, opts = null) {
    const t = ENEMY_TYPES[typeId] || ENEMY_TYPES.jeep;
    const subsSpec = (t.isBoss || t.isMiniBoss) && BOSS_SUBSYSTEMS[t.id] ? BOSS_SUBSYSTEMS[t.id] : null;
    const e = {
      id: this.nextEntId++,
      type: t.id,
      x, y,
      vx: 0, vy: 0,
      angle: Math.PI / 2,
      hullAngle: Math.PI / 2,
      turretAngle: Math.PI / 2,
      trackPhase: 0,
      recoilOffset: 0,
      hp: t.hp,
      maxHp: t.hp,
      radius: t.radius,
      isAir: t.isAir,
      isBoss: !!t.isBoss,
      isMiniBoss: !!t.isMiniBoss,
      sleeping: false,
      wakeTimer: 0,
      fireCd: 0.4 + this.rng() * t.fireRate,
      stunTimer: 0,
      staggerTimer: 0,
      hitFlash: 0,
      rotorAngle: 0,
      strafeDir: this.rng() < 0.5 ? -1 : 1,
      convoyDir: x < this.worldW / 2 ? 1 : -1,
      convoyRoute: opts && opts.convoyRoute ? opts.convoyRoute : null,
      convoyExitX: opts && opts.convoyExitX != null ? opts.convoyExitX : null,
      convoyExitY: opts && opts.convoyExitY != null ? opts.convoyExitY : null,
      convoyTimer: opts && opts.convoyDur != null ? opts.convoyDur : 15,
      // Paint & Detonate + Boss/Mini-Boss Subsystems + Telegraph
      paintTimer: 0,
      paintedBy: -1,
      telegraph: null,
      subsystems: subsSpec ? subsSpec.map(sb => ({
        id: sb.id, name: sb.name, ox: sb.ox, oy: sb.oy,
        hp: sb.hp, maxHp: sb.hp, destroyed: false,
      })) : null,
      ventOpen: false,
      ventTimer: 0,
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
    const pk = {
      id: this.nextEntId++,
      type: def.id,
      x: clamp(x, 60, this.worldW - 60),
      y: clamp(y, 80, this.worldH - 180),
      life: def.isMedal ? 120 : 32,
      bob: this.rng() * Math.PI * 2,
    };
    this.pickups.push(pk);
    if (this.pickups.length > 48) {
      const nonMedal = this.pickups.findIndex(item => !(POWERUPS[item.type] && POWERUPS[item.type].isMedal));
      this.pickups.splice(nonMedal !== -1 ? nonMedal : 0, 1);
    }
    return pk;
  }

  applyPowerup(p, typeId) {
    const def = POWERUPS[typeId];
    if (!def) return;
    if (def.isMedal) {
      p.medalChain = Math.min(MEDAL_CHAIN_MAX, (p.medalChainTimer > 0 ? p.medalChain : 0) + 1);
      p.medalChainTimer = MEDAL_CHAIN_WINDOW;
      p.medalsCollected = (p.medalsCollected || 0) + 1;
      const pts = (def.medalValue || 500) * p.medalChain;
      this.score += pts;
      this.emit('sfx', 'medal');
      this.addPopup(p.x, p.y - 34, def.label + (p.medalChain > 1 ? ' x' + p.medalChain : '') + ' +' + pts, def.color, 1.3);
      this.addRing(p.x, p.y, 64, def.color, 0.34, 4);
      this.addFlash(p.x, p.y, 80, def.color, 0.18);
      this.emitFx({ kind: 'medal_collect', slot: p.slot, medalType: typeId, chain: p.medalChain, pts, x: Math.round(p.x), y: Math.round(p.y) });
      return;
    }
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

  _scheduleFuse(s, depth, ownerSlot) {
    const clampedDepth = Math.min(DESTRUCTION_CFG.fuseMaxHops, depth);
    if (clampedDepth > this.maxFuseDepthSeen) this.maxFuseDepthSeen = clampedDepth;
    const delay = (clampedDepth === 0 || clampedDepth >= DESTRUCTION_CFG.fuseMaxHops)
      ? 0
      : (DESTRUCTION_CFG.fuseMinTicks + (s.id % DESTRUCTION_CFG.fuseJitterTicks));
    this.fuseQueue.push({
      id: s.id,
      fireTick: this.tick + delay,
      depth: clampedDepth,
      ownerSlot,
    });
  }

  _processFuseQueue() {
    this.lastTickFuseDets = 0;
    if (!this.fuseQueue.length) return;
    let dets = 0;
    for (let i = 0; i < this.fuseQueue.length && dets < DESTRUCTION_CFG.fuseMaxPerTick; ) {
      const entry = this.fuseQueue[i];
      if (entry.fireTick > this.tick) { i++; continue; }
      this.fuseQueue.splice(i, 1);
      const s = this.structures.find(st => st.id === entry.id);
      if (!s) continue;
      dets++;
      this.lastTickFuseDets = dets;
      const cx = s.x + s.w * 0.5, cy = s.y + s.h * 0.5;
      if (s.sub === 'transformer') {
        this._triggerTransformerBlackout(s, cx, cy, entry.ownerSlot, entry.depth);
      } else {
        this.score += s.sub === 'silo' ? 350 : 60;
        this.addPopup(cx, cy - 18, s.sub === 'silo' ? 'SILO DETONATED!' : 'BOOM!', '#f97316', 1.25);
        this.explode(cx, cy, s.blastR || 125, s.blastDmg || 95, entry.ownerSlot, true, '#f97316', entry.depth + 1);
        if (s.dropTier > 0) this.spawnPickup(cx, cy);
      }
    }
  }

  _triggerTransformerBlackout(s, cx, cy, ownerSlot, fuseDepth) {
    const r = s.blackoutR || DESTRUCTION_CFG.transformerBlackoutR;
    const dur = s.blackoutDur || DESTRUCTION_CFG.transformerStunDur;
    this.score += 320;
    this.blackoutTimer = Math.max(this.blackoutTimer, dur);
    this.explode(cx, cy, s.blastR || 110, s.blastDmg || 60, ownerSlot, true, '#38bdf8', fuseDepth + 1);
    this.addRing(cx, cy, r, '#38bdf8', 0.55, 8);
    this.addFlash(cx, cy, r * 0.75, '#38bdf8', 0.35);
    this.emit('sfx', 'blackout');
    this.emit('toast', 'POWER TRANSFORMER DESTROYED — BLACKOUT (6s)!');
    this.addPopup(cx, cy - 28, 'BLACKOUT! TURRETS STUNNED!', '#38bdf8', 1.35);

    for (const sl of this.searchlights) {
      if (Math.hypot(sl.x - cx, sl.y - cy) <= r) {
        sl.disabledTimer = Math.max(sl.disabledTimer || 0, dur);
      }
    }
    for (const e of this.enemies) {
      if (Math.hypot(e.x - cx, e.y - cy) <= r && (e.type === 'aa' || e.type === 'bunker')) {
        e.stunTimer = Math.max(e.stunTimer, dur);
      }
    }
    this.emitFx({ kind: 'blackout', x: cx, y: cy, r, dur });
    this._pushDelta({ k: 'bo', x: Math.round(cx), y: Math.round(cy), r, dur });
    if (s.dropTier > 0) this.spawnPickup(cx, cy);
  }

  damageBridge(br, amount, ownerSlot = -1) {
    if (!br || br.spine || br.state === 'ford') return false;
    br.hp = Math.max(0, br.hp - amount);
    if (br.hp > 0) return false;
    br.state = 'ford';
    const cx = br.x + br.w * 0.5, cy = br.y + br.h * 0.5;
    this.score += 180;
    this.shake = Math.max(this.shake, 14);
    this.emit('sfx', 'collapse');
    this.emit('toast', 'FLANK BRIDGE COLLAPSED — SHALLOW FORD (0.55×)!');
    this.addPopup(cx, cy - 20, 'BRIDGE COLLAPSED -> FORD!', '#38bdf8', 1.3);
    this.addRing(cx, cy, Math.max(br.w, br.h) * 0.9, '#38bdf8', 0.45, 6);
    this.addSmoke(cx, cy, 5, 14, 28, 1.6, 3.0, true);
    this.spawnParticles(cx, cy, 18, '#94a3b8', 40, 200, 4, 9, 0.3, 0.7);
    this.emitScar({ kind: 'bridge_ford', id: br.id, x: br.x, y: br.y, w: br.w, h: br.h });
    this._pushDelta({ k: 'bg', id: br.id, hp: 0, st: 1 });
    return true;
  }

  explode(x, y, radius, dmg, ownerSlot = -1, friendlyToPlayers = true, color = '#fb923c', fuseDepth = 0) {
    this.shake = Math.max(this.shake, clamp(radius / 13, 4, 22));
    this.addRing(x, y, radius, color, 0.38, 6);
    this.addFlash(x, y, radius * 1.1, color, 0.25);
    this.addDecal('crater', x, y, this.rng() * Math.PI * 2, radius * 0.56, 0.65);
    this.addSmoke(x, y, Math.min(4, Math.max(2, Math.round(radius / 55))), 14, 30, 1.8, 3.6, true);
    this.spawnParticles(x, y, Math.min(18, Math.round(radius / 8)), color, 70, 260, 3, 10, 0.22, 0.65);
    this.spawnParticles(x, y, 8, '#fef08a', 50, 190, 2, 6, 0.15, 0.4);
    this.emit('sfx', radius >= 150 ? 'bigboom' : 'boom');
    this.emitFx({ kind: 'boom', x: Math.round(x), y: Math.round(y), r: Math.round(radius), color });

    // Ignite/flatten nearby pine trees (spatial band query)
    for (const tr of this._queryBandTrees(y - radius - 32, y + radius + 32)) {
      if (tr.crushed) continue;
      if (Math.hypot(tr.x - x, tr.y - y) <= radius + tr.r) {
        tr.crushed = true;
        tr.burning = 4.0;
        this.addSmoke(tr.x, tr.y, 2, 12, 22, 1.5, 2.8, true);
        this.emitScar({ kind: 'tree', x: tr.x, y: tr.y, r: tr.r });
        this._pushDelta({ k: 'tr', id: tr.id });
      }
    }

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      const d = Math.hypot(e.x - x, e.y - y);
      if (d <= radius + e.radius) {
        const falloff = 1 - clamp(d / (radius + e.radius + 1), 0, 0.65);
        this.damageEnemy(e, dmg * falloff, ownerSlot, { isHeavy: true, isSplash: true, hitX: x, hitY: y });
      }
    }

    for (const s of this._queryBandStructures(y - radius - 180, y + radius + 180)) {
      if (s.destroyed) continue;
      const cx = s.x + s.w * 0.5, cy = s.y + s.h * 0.5;
      const d = Math.hypot(cx - x, cy - y) - Math.max(s.w, s.h) * 0.45;
      if (d <= radius) {
        const falloff = 1 - clamp(Math.max(0, d) / (radius + 1), 0, 0.6);
        this.damageStructure(s, dmg * falloff * 1.15, ownerSlot, x, y, fuseDepth);
      }
    }

    // Check destructible flank bridges
    for (const br of this.bridges) {
      if (br.spine || br.state === 'ford') continue;
      if (circleRectHit(x, y, radius, br.x, br.y, br.w, br.h)) {
        this.damageBridge(br, dmg * 0.85, ownerSlot);
      }
    }

    if (!friendlyToPlayers) {
      for (const p of this.players) {
        if (!p.alive || p.invuln > 0) continue;
        // Jumping Mech is immune to ground explosions
        if (p.vehicle === 'mech' && p.jumpZ > 0.05) continue;
        const d = Math.hypot(p.x - x, p.y - y);
        if (d <= radius + VEHICLES[p.vehicle].radius) {
          this.damagePlayer(p, dmg * 0.5, x, y);
        }
      }
    }
  }

  // v0.4.0 Ground-only mortar blast: damages ground enemies/bosses, structures, walls, props, trees & flank bridges.
  // Strictly ignores ALL air units (e.isAir, including gunship and M1 boss_harbor).
  explodeGround(x, y, radius, dmg, ownerSlot = -1, color = '#fb923c', fuseDepth = 0) {
    this.shake = Math.max(this.shake, clamp(radius / 11, 6, 22));
    this.addRing(x, y, radius, color, 0.42, 7);
    this.addRing(x, y, radius * 0.65, '#fef08a', 0.28, 4);
    this.addFlash(x, y, radius * 1.15, color, 0.28);
    this.addDecal('crater', x, y, this.rng() * Math.PI * 2, radius * 0.64, 0.72);
    this.addSmoke(x, y, Math.min(5, Math.max(3, Math.round(radius / 45))), 16, 34, 1.9, 3.8, true);
    this.spawnParticles(x, y, 22, color, 70, 270, 3, 11, 0.24, 0.68);
    this.spawnParticles(x, y, 10, '#fef08a', 55, 200, 2, 6, 0.16, 0.44);
    this.emit('sfx', 'bigboom');
    this.emitFx({ kind: 'mortar_impact', x: Math.round(x), y: Math.round(y), r: Math.round(radius), color, groundOnly: true });

    for (const tr of this._queryBandTrees(y - radius - 32, y + radius + 32)) {
      if (tr.crushed) continue;
      if (Math.hypot(tr.x - x, tr.y - y) <= radius + tr.r) {
        tr.crushed = true;
        tr.burning = 4.0;
        this.addSmoke(tr.x, tr.y, 2, 12, 22, 1.5, 2.8, true);
        this.emitScar({ kind: 'tree', x: tr.x, y: tr.y, r: tr.r });
        this._pushDelta({ k: 'tr', id: tr.id });
      }
    }

    // Strictly skip ALL air units (e.isAir)
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.isAir) continue;
      const d = Math.hypot(e.x - x, e.y - y);
      if (d <= radius + e.radius) {
        const falloff = 1 - clamp(d / (radius + e.radius + 1), 0, 0.62);
        this.damageEnemy(e, dmg * falloff, ownerSlot, { isHeavy: true, isSplash: true, isMortar: true, hitX: x, hitY: y });
      }
    }

    for (const s of this._queryBandStructures(y - radius - 180, y + radius + 180)) {
      if (s.destroyed) continue;
      // Break Drive-Thru interior props caught in the mortar blast
      if (s.kind === 'drive_through' && s.interiorProps && s.interiorProps.length) {
        for (let ipIdx = 0; ipIdx < s.interiorProps.length; ipIdx++) {
          const ip = s.interiorProps[ipIdx];
          if (ip.destroyed) continue;
          if (Math.hypot(ip.x - x, ip.y - y) <= radius) {
            ip.destroyed = true;
            this._pushDelta({ k: 'ip', id: s.id, idx: ipIdx });
            if (ip.kind === 'barrel') {
              this.explode(ip.x, ip.y, 90, 60, ownerSlot, true, '#fb923c', fuseDepth + 1);
            }
          }
        }
      }
      const cx = s.x + s.w * 0.5, cy = s.y + s.h * 0.5;
      const d = Math.hypot(cx - x, cy - y) - Math.max(s.w, s.h) * 0.45;
      if (d <= radius) {
        const falloff = 1 - clamp(Math.max(0, d) / (radius + 1), 0, 0.58);
        this.damageStructure(s, dmg * falloff * 1.25, ownerSlot, x, y, fuseDepth);
      }
    }

    for (const br of this.bridges) {
      if (br.spine || br.state === 'ford') continue;
      if (circleRectHit(x, y, radius, br.x, br.y, br.w, br.h)) {
        this.damageBridge(br, dmg * 0.9, ownerSlot);
      }
    }
  }

  _quantizeDir(srcX, srcY, cx, cy) {
    if (srcX == null || srcY == null) return 'N';
    const dx = cx - srcX, dy = cy - srcY;
    if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'E' : 'W';
    return dy >= 0 ? 'S' : 'N';
  }

  _isNearPad(x, y, minDist = 120) {
    for (const pad of this.pads) {
      if (Math.hypot(pad.x - x, pad.y - y) < minDist) return true;
    }
    return false;
  }

  // Spawn a structure's hidden medal exactly once (medalDrop is cleared on release).
  _releaseMedalDrop(s, cx, cy) {
    if (!s.medalDrop) return null;
    const type = s.medalDrop;
    s.medalDrop = null;
    const pk = this.spawnPickup(cx, cy, type);
    if (pk) {
      pk.life = 9999; // hidden medals persist like the free off-road ones
      this.addPopup(pk.x, pk.y - 22, 'MEDAL REVEALED!', (POWERUPS[type] && POWERUPS[type].color) || '#facc15', 1.1);
    }
    return pk;
  }

  damageStructure(s, amount, ownerSlot = -1, srcX = null, srcY = null, fuseDepth = 0) {
    if (s.destroyed) return;
    // Protect Drive-Thru hangars so they never lose Drive-Thru interior/roof-cutaway gameplay
    if (s.protected) {
      s.hp = Math.max(1, s.hp - amount * 0.25);
      const ratio = s.hp / Math.max(1, s.maxHp);
      const newStage = ratio <= DESTRUCTION_CFG.stage2Thresh ? 2 : (ratio <= DESTRUCTION_CFG.stage1Thresh ? 1 : 0);
      if (newStage > s.stage) {
        s.stage = newStage;
        this.emitFx({ kind: 'struct_stage', id: s.id, stage: s.stage, x: s.x + s.w * 0.5, y: s.y + s.h * 0.5 });
      }
      return;
    }

    s.hp -= amount;
    const cx = s.x + s.w * 0.5, cy = s.y + s.h * 0.5;

    if (s.hp > 0) {
      const ratio = s.hp / Math.max(1, s.maxHp);
      if (s.kind === 'solid') {
        const newStage = ratio <= DESTRUCTION_CFG.stage2Thresh ? 2 : (ratio <= DESTRUCTION_CFG.stage1Thresh ? 1 : 0);
        if (newStage > s.stage) {
          s.stage = newStage;
          if (newStage === 2 && !s.gap) {
            const side = this._quantizeDir(cx, cy, srcX != null ? srcX : cx, srcY != null ? srcY : cy + 60);
            s.gap = {
              side,
              at: (side === 'N' || side === 'S') ? Math.round(cx) : Math.round(cy),
              w: 64,
            };
          }
          this.addSmoke(cx, cy, 3, 12, 22, 1.4, 2.6, true);
          this.spawnParticles(cx, cy, 10, '#94a3b8', 40, 160, 3, 7, 0.2, 0.5);
          this.emitFx({ kind: 'struct_stage', id: s.id, stage: s.stage, x: cx, y: cy });
          this._pushDelta({ k: 'st', id: s.id, hp: Math.round(s.hp), st: s.stage, d: 0, gap: s.gap });
        }
      } else if (s.kind === 'wall' && ratio <= 0.65 && s.stage < 1) {
        s.stage = 1;
        this._pushDelta({ k: 'st', id: s.id, hp: Math.round(s.hp), st: 1, d: 0 });
      }
      return;
    }

    // Structure reached 0 HP -> Stage 3
    s.destroyed = true;
    s.hp = 0;
    s.stage = 3;

    if (s.kind === 'explosive') {
      this._pushDelta({ k: 'st', id: s.id, hp: 0, st: 3, d: 1 });
      if (s.medalDrop) this._releaseMedalDrop(s, cx, cy);
      // Staggered fuse queue instead of instant recursion!
      this._scheduleFuse(s, fuseDepth, ownerSlot);
      // If depth 0 (direct hit), process immediately on this tick if under cap so direct shots feel snappy
      if (fuseDepth === 0) this._processFuseQueue();
      return;
    }

    if (s.kind === 'crushable') {
      this.emit('sfx', 'crunch');
      this.addDecal('rubble', cx, cy, this.rng() * Math.PI * 2, Math.max(s.w, s.h) * 0.6, 0.65);
      this.spawnParticles(cx, cy, 10, '#a8a29e', 40, 150, 3, 7, 0.25, 0.55);
      this.score += 35;
      this._pushDelta({ k: 'st', id: s.id, hp: 0, st: 3, d: 1 });
      if (s.medalDrop) {
        // Hidden medal crate (incl. Miclus): always release its medal, whatever destroyed it
        // (bullets, crushing, mortar, explosions, chain reactions). Cleared so it can never double-spawn.
        this._releaseMedalDrop(s, cx, cy);
      } else if (s.dropTier > 0 && this.rng() < 0.4) {
        this.spawnPickup(cx, cy);
      }
      return;
    }

    if (s.kind === 'wall') {
      this.emit('sfx', 'crunch');
      this.addDecal('rubble', cx, cy, 0, Math.max(s.w, s.h) * 0.65, 0.78);
      this.addSmoke(cx, cy, 3, 12, 24, 1.5, 2.8, true);
      this.spawnParticles(cx, cy, 16, '#cbd5e1', 50, 190, 4, 9, 0.3, 0.65);
      this.score += 80;
      this.addPopup(cx, cy - 12, 'WALL BREACHED!', '#e2e8f0', 1.0);
      this._pushDelta({ k: 'st', id: s.id, hp: 0, st: 3, d: 1 });
      if (s.medalDrop) this._releaseMedalDrop(s, cx, cy);
      return;
    }

    // 4-Stage Solid Building Collapse (Stage 3: Passable rough rubble + 120 crush dmg + toppling towers!)
    s.collapseT = 0.4;
    s.fallDir = this._quantizeDir(srcX, srcY, cx, cy);

    const extMult = s.isTower ? DESTRUCTION_CFG.towerFallMult : DESTRUCTION_CFG.collapseExtMult;
    let rx = s.x, ry = s.y, rw = s.w, rh = s.h;
    if (s.fallDir === 'N') { ry -= s.h * extMult; rh += s.h * extMult; }
    else if (s.fallDir === 'S') { rh += s.h * extMult; }
    else if (s.fallDir === 'W') { rx -= s.w * extMult; rw += s.w * extMult; }
    else if (s.fallDir === 'E') { rw += s.w * extMult; }

    // 120 crush damage to ground enemies in footprint + fallen extension (50% falloff +60px outside)
    const crushDmg = DESTRUCTION_CFG.collapseCrushDmg;
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.isAir) continue;
      if (circleRectHit(e.x, e.y, e.radius, rx, ry, rw, rh)) {
        const mult = e.isBoss ? 0.25 : 1.0;
        this.damageEnemy(e, crushDmg * mult, ownerSlot, { isHeavy: true });
      } else if (circleRectHit(e.x, e.y, e.radius + 60, rx, ry, rw, rh)) {
        const mult = e.isBoss ? 0.125 : 0.5;
        this.damageEnemy(e, crushDmg * mult, ownerSlot, { isHeavy: true });
      }
    }

    // Register passable rough rubble zone (protect 120px around pads)
    if (!this._isNearPad(cx, cy, 120)) {
      this.roughZones.push({ x: rx, y: ry, w: rw, h: rh, kind: 'rubble', structId: s.id });
    }

    this.emit('sfx', 'collapse');
    this.shake = Math.max(this.shake, 14);
    this.addDecal('rubble', cx, cy, 0, Math.max(s.w, s.h) * 0.72, 0.85);
    this.emitScar({ kind: s.isTower ? 'topple' : 'rubble', x: rx, y: ry, w: rw, h: rh, dir: s.fallDir, structId: s.id });
    this.emitFx({ kind: 'collapse', id: s.id, x: cx, y: cy, w: s.w, h: s.h, dir: s.fallDir, isTower: s.isTower });
    this.addRing(cx, cy, Math.max(s.w, s.h) * 1.3, '#fb923c', 0.45, 7);
    this.addFlash(cx, cy, Math.max(s.w, s.h) * 1.1, '#f97316', 0.30);
    this.addSmoke(cx, cy, 6, 18, 36, 2.2, 4.2, true);
    this.spawnParticles(cx, cy, 24, '#94a3b8', 50, 240, 5, 13, 0.35, 0.9);
    this.spawnParticles(cx, cy, 16, '#f97316', 40, 200, 4, 10, 0.2, 0.55);
    const pts = s.tag ? 500 : 250;
    this.score += pts;
    this.addPopup(cx, cy - 22, (s.isTower ? 'TOWER TOPPLED! +' : (s.label ? s.label + ' DESTROYED! +' : 'COLLAPSED! +')) + pts, '#facc15', 1.25);
    this._pushDelta({ k: 'st', id: s.id, hp: 0, st: 3, d: 1, fd: s.fallDir });

    if (s.medalDrop) {
      this._releaseMedalDrop(s, cx, cy);
    } else if (s.dropTier > 0) {
      this.spawnPickup(cx, cy);
      if (s.dropTier >= 2) this.spawnPickup(cx + 28, cy + 12);
    }
  }

  damageEnemy(e, amount, ownerSlot = -1, opts = {}) {
    if (e.hp <= 0) return;
    if (e.sleeping) { e.sleeping = false; }
    e.wakeTimer = 4.0;

    let finalDmg = amount;

    // Co-op Paint & Detonate (+60% teammate heavy damage, +25% solo heavy)
    if (e.paintTimer > 0 && opts.isHeavy) {
      const cfg = CLASS_ABILITIES.vtol.resource;
      if (ownerSlot >= 0 && ownerSlot !== e.paintedBy) {
        finalDmg *= cfg.coopDetonateMult;
        e.paintTimer = 0;
        e.paintedBy = -1;
        this.addRing(e.x, e.y, 95, '#f43f5e', 0.38, 6);
        this.addPopup(e.x, e.y - 36, 'PAINT DETONATE! +60%', '#f43f5e', 1.3);
        this.emit('sfx', 'boom');
        this.emitFx({ kind: 'paint_det', x: Math.round(e.x), y: Math.round(e.y) });
      } else if (ownerSlot === e.paintedBy) {
        finalDmg *= cfg.soloDetonateMult;
      }
    }

    // Boss & Mini-Boss Subsystems & x2.5 Reactor Vent
    if ((e.isBoss || e.isMiniBoss) && e.subsystems && e.subsystems.length) {
      const aliveSubs = e.subsystems.filter(sb => !sb.destroyed);
      // Subsystems stay targetable during the brief post-volley vent; the x2.5 multiplier
      // only applies once every subsystem is destroyed.
      if (aliveSubs.length > 0) {
        // Check if hit lands on/near a subsystem (or target subsystem directly via opts.subId)
        let hitSub = null;
        if (opts.subId) {
          hitSub = aliveSubs.find(sb => sb.id === opts.subId) || null;
        } else if (opts.hitX != null && opts.hitY != null) {
          let bestD = 42;
          for (const sb of aliveSubs) {
            const sx = e.x + sb.ox, sy = e.y + sb.oy;
            const d = Math.hypot(opts.hitX - sx, opts.hitY - sy);
            if (d < bestD) { bestD = d; hitSub = sb; }
          }
        }
        if (hitSub) {
          hitSub.hp = Math.max(0, hitSub.hp - finalDmg);
          if (hitSub.hp <= 0 && !hitSub.destroyed) {
            hitSub.destroyed = true;
            e.staggerTimer = 1.2;
            const sx = e.x + hitSub.ox, sy = e.y + hitSub.oy;
            this.score += 400;
            this.addRing(sx, sy, 85, '#fb923c', 0.4, 6);
            this.spawnParticles(sx, sy, 18, '#fb923c', 50, 220, 4, 9, 0.2, 0.6);
            this.addPopup(sx, sy - 26, hitSub.name + ' DESTROYED!', '#facc15', 1.35);
            this.emit('sfx', 'boom');
            this.emitFx({ kind: 'part_break', x: Math.round(sx), y: Math.round(sy), name: hitSub.name });
            this.spawnPickup(sx, sy);
            // If all subsystems are down, expose the x2.5 Reactor Vent!
            if (e.subsystems.every(sb => sb.destroyed)) {
              e.ventOpen = true;
              e.ventTimer = 999;
              this.addPopup(e.x, e.y - 54, 'REACTOR VENT EXPOSED! ×2.5!', '#f97316', 1.5);
              this.emit('toast', 'BOSS REACTOR VENT EXPOSED — ×2.5 DAMAGE!');
            }
          }
          // Hull takes 60% bleed-through when hitting a subsystem
          finalDmg *= 0.6;
        }
      } else if (aliveSubs.length === 0) {
        finalDmg *= REACTOR_VENT_MULT;
      }
    }

    e.hp -= finalDmg;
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
    this.spawnParticles(e.x, e.y, e.isBoss ? 36 : 16, '#fb923c', 55, 250, 4, 11, 0.25, 0.72);
    this.addSmoke(e.x, e.y, e.isBoss ? 8 : 3, 14, 30, 1.8, 3.8, true);
    this.addFlash(e.x, e.y, e.isBoss ? 220 : 85, '#fb923c', 0.28);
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
    } else if (e.isMiniBoss) {
      this.shake = 18;
      const anyMiniLeft = this.enemies.some(o => o.isMiniBoss);
      if (!anyMiniLeft) {
        this.miniBossDefeated = true;
        this.emit('toast', 'MINI-BOSS DESTROYED! ADVANCE TO NEXT SECTOR!');
      }
      this.spawnPickup(e.x - 32, e.y, 'repair');
      this.spawnPickup(e.x + 32, e.y, null, killer ? killer.vehicle : null);
      this.spawnPickup(e.x, e.y - 26, 'medal_blue');
    } else if (e.type === 'convoy') {
      this.addPopup(e.x, e.y - 40, 'SUPPLY CONVOY LOOT!', '#facc15', 1.35);
      for (let k = 0; k < 2; k++) {
        this.spawnPickup(e.x + (k - 0.5) * 36, e.y, null, killer ? killer.vehicle : null);
      }
      if (this.convoyActive && !this.enemies.some(o => o.type === 'convoy')) {
        this.convoyActive = false;
        this.convoyIntercepted++;
        this.score += 1200;
        this.spawnPickup(e.x, e.y - 28, 'medal_blue');
        this.emit('toast', 'CONVOY INTERCEPTED! +1200 BONUS!');
      }
    } else if (this.rng() < 0.26) {
      this.spawnPickup(e.x, e.y, null, killer ? killer.vehicle : null);
    }
  }

  damagePlayer(p, rawDmg, srcX = null, srcY = null) {
    if (!p.alive || p.invuln > 0) return;
    const v = VEHICLES[p.vehicle];
    let dmg = rawDmg / (v.armor || 1);

    // Directional Armor for Tank & Mech (front -30%, rear +25%)
    const abil = CLASS_ABILITIES[p.vehicle];
    let isRearHit = false;
    if (abil && abil.directionalArmor && srcX != null && srcY != null) {
      const atkAng = Math.atan2(srcY - p.y, srcX - p.x);
      const diff = Math.abs(angleDiff(p.hullAngle, atkAng));
      if (diff <= abil.directionalArmor.frontArcRad) {
        dmg *= abil.directionalArmor.frontMult;
        // Visual-only front-armor ricochet feedback (Endless War 5 / Tiger Tank feel)
        // Ricochet SFX shares the 0.35 s popup throttle so sustained front hits don't spam ~30 sounds/sec
        // (also limits the co-op 'sf' ricochet deltas sent to guests).
        const ricochetCue = (p._ricochetPopupCd || 0) <= 0;
        if (ricochetCue) this.emit('sfx', 'ricochet');
        this.spawnParticles(p.x + Math.cos(atkAng) * 18, p.y + Math.sin(atkAng) * 18, 6, '#fef08a', 90, 240, 2, 5, 0.12, 0.30);
        this.emitFx({ kind: 'ricochet', slot: p.slot, x: Math.round(p.x + Math.cos(atkAng) * 18), y: Math.round(p.y + Math.sin(atkAng) * 18), angle: atkAng });
        if (ricochetCue) {
          p._ricochetPopupCd = 0.35;
          this.addPopup(p.x, p.y - 44, 'RICOCHET!', '#fde047', 1.0);
        }
      } else if (diff >= abil.directionalArmor.rearArcRad) {
        dmg *= abil.directionalArmor.rearMult;
        isRearHit = true;
        this.addPopup(p.x, p.y - 42, 'REAR HIT!', '#ef4444', 1.0);
      }
    }

    if (p.vehicle === 'tank' && p.mods.reactive && p.reactiveCd <= 0) {
      p.reactiveCd = 3.5;
      dmg *= 0.35;
      this.explode(p.x, p.y, 130, 75, p.slot, true, '#34d399');
      this.addPopup(p.x, p.y - 34, 'REACTIVE BLAST!', '#34d399', 1.1);
    }

    p.hitFlash = 0.16;
    // Directional shield on Tank/Mech absorbs frontal/flank hits first; rear hits bypass half shield
    if (p.shield > 0 && (!isRearHit || !abil.directionalArmor)) {
      const absorb = Math.min(p.shield, dmg);
      p.shield -= absorb;
      dmg -= absorb;
    } else if (p.shield > 0 && isRearHit) {
      const absorb = Math.min(p.shield, dmg * 0.5);
      p.shield -= absorb;
      dmg -= absorb;
    }
    if (dmg > 0) p.hp -= dmg;
    this.shake = Math.max(this.shake, 5);

    // Infinite 3.5s respawns preserved (no Downed/Revive, no game-over lives)
    if (p.hp <= 0) {
      p.hp = 0;
      p.alive = false;
      p.respawnTimer = 3.5;
      p.siegeMode = 0;
      p.siegeTarget = 0;
      p.siegeTimer = 0;
      p.heat = 0;
      p.overheatTimer = 0;
      p.locks = [];
      this.combo = 1;
      this.explode(p.x, p.y, 110, 60, p.slot, true, '#ef4444');
      this.addPopup(p.x, p.y - 24, p.name + ' DESTROYED!', '#ef4444', 1.35);
    }
  }

  toggleTankSiege(p) {
    if (p.vehicle !== 'tank' || !p.alive) return false;
    const cfg = CLASS_ABILITIES.tank.resource;
    p.boostTimer = 0;
    if (p.siegeMode === 0 || (p.siegeMode === 1 && p.siegeTarget === 0)) {
      p.siegeMode = 1;
      p.siegeTarget = 2;
      p.siegeTimer = cfg.deployDur;
      this.emit('sfx', 'siege');
      this.addRing(p.x, p.y, 110, '#fb923c', 0.45, 6);
      this.addPopup(p.x, p.y - 34, 'DEPLOYING SIEGE MODE!', '#fb923c', 1.25);
      this.emitFx({ kind: 'siege_toggle', slot: p.slot, x: Math.round(p.x), y: Math.round(p.y), target: 2 });
    } else {
      p.siegeMode = 1;
      p.siegeTarget = 0;
      p.siegeTimer = cfg.deployDur;
      this.emit('sfx', 'siege');
      this.addPopup(p.x, p.y - 34, 'UNDEPLOYING SIEGE!', '#4ade80', 1.15);
      this.emitFx({ kind: 'siege_toggle', slot: p.slot, x: Math.round(p.x), y: Math.round(p.y), target: 0 });
    }
    return true;
  }

  triggerMechAlphaStrike(p) {
    if (p.vehicle !== 'mech' || !p.alive || p.overheatTimer > 0) return false;
    const cfg = CLASS_ABILITIES.mech.resource;
    const v = VEHICLES.mech;
    const ang = p.aimAngle;
    const hotMult = p.heat >= cfg.hotThresh ? cfg.hotDmgMult : 1.0;

    this.emit('sfx', 'bigboom');
    this.shake = Math.max(this.shake, 10);
    this.addRing(p.x, p.y, 115, '#ef4444', 0.35, 6);
    this.addFlash(p.x, p.y, 130, '#fb923c', 0.25);
    this.addPopup(p.x, p.y - 42, 'ALPHA STRIKE!', '#ef4444', 1.45);
    this.emitFx({ kind: 'alpha_strike', slot: p.slot, x: Math.round(p.x), y: Math.round(p.y) });

    // Wide fan of 8 heavy rockets + 6 vulcan rounds simultaneously
    for (let k = 0; k < 8; k++) {
      const a = ang + (k - 3.5) * 0.14;
      this.projectiles.push({
        id: this.nextEntId++,
        fromPlayer: true, ownerSlot: p.slot, isAir: false, isHeavy: true,
        x: p.x + Math.cos(a) * 24, y: p.y + Math.sin(a) * 24,
        vx: Math.cos(a) * 640, vy: Math.sin(a) * 640,
        dmg: 62 * hotMult, radius: 8, splash: 78, homing: !!p.mods.salvo6, life: 1.8,
        color: '#f87171', kind: 'missile',
      });
    }
    for (let k = 0; k < 6; k++) {
      const a = ang + (k - 2.5) * 0.08;
      this.projectiles.push({
        id: this.nextEntId++,
        fromPlayer: true, ownerSlot: p.slot, isAir: false, isHeavy: false,
        x: p.x + Math.cos(a) * 22, y: p.y + Math.sin(a) * 22,
        vx: Math.cos(a) * v.projSpeed, vy: Math.sin(a) * v.projSpeed,
        dmg: 28 * hotMult, radius: 5, splash: 0, homing: false, life: 1.1,
        color: '#fbbf24', kind: 'bullet',
      });
    }

    this._addMechHeat(p, cfg.alphaHeat);
    return true;
  }

  _addMechHeat(p, amount) {
    if (p.vehicle !== 'mech') return;
    const cfg = CLASS_ABILITIES.mech.resource;
    p.heat = Math.min(cfg.max, p.heat + amount);
    if (p.heat >= cfg.max && p.overheatTimer <= 0) {
      p.overheatTimer = cfg.overheatDur;
      this.emit('sfx', 'overheat');
      this.addSmoke(p.x, p.y, 6, 14, 24, 0.9, 1.8, false);
      this.addPopup(p.x, p.y - 44, 'OVERHEAT!', '#ef4444', 1.35);
    }
  }

  firePlayerPrimary(p) {
    const v = VEHICLES[p.vehicle];
    // Tank cannot fire while transitioning Siege Mode; Mech cannot fire while overheated
    if (p.vehicle === 'tank' && p.siegeMode === 1) return;
    if (p.vehicle === 'mech' && p.overheatTimer > 0) return;

    const ang = p.aimAngle;
    const cos = Math.cos(ang), sin = Math.sin(ang);
    const perpX = -sin, perpY = cos;
    const lv = p.weaponLv;
    const arch = v.archetype || 'spread';

    p.recoilOffset = (p.vehicle === 'tank' || p.vehicle === 'mech') ? 1.0 : 0.45;
    this.addFlash(p.x + cos * 24, p.y + sin * 24, 42, v.accent || '#fde047', 0.08);
    this.emitFx({
      kind: 'muzzle', slot: p.slot,
      x: Math.round(p.x + cos * 26), y: Math.round(p.y + sin * 26),
      angle: ang, heavy: p.vehicle === 'tank', archetype: arch, weaponLv: lv,
    });

    const addProj = (opts) => {
      this.projectiles.push(Object.assign({
        id: this.nextEntId++,
        fromPlayer: true,
        ownerSlot: p.slot,
        isAir: v.isAir,
        isHeavy: false,
        archetype: arch,
        weaponLv: lv,
        x: p.x + cos * 22,
        y: p.y + sin * 22,
        vx: cos * v.projSpeed,
        vy: sin * v.projSpeed,
        dmg: v.dmg * (1 + (lv - 1) * 0.22),
        radius: 4 + lv,
        life: 1.1,
        color: (WEAPON_ARCHETYPES[arch] && WEAPON_ARCHETYPES[arch].color) || '#fde047',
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
          dmg: 46, radius: 7, splash: 65, homing: true, isHeavy: true, life: 1.8, color: '#fb7185', kind: 'missile',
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
            dmg: 28, radius: 5, splash: 45, homing: true, isHeavy: true, life: 1.5, color: '#c084fc', kind: 'missile',
          });
        }
      }
    } else if (p.vehicle === 'tank') {
      const barrels = p.mods.twin_barrel ? [-9, 9] : [0];
      const hasMortarMod = !!p.mods.mortar;
      const isSiege = p.siegeMode === 2;
      const sCfg = CLASS_ABILITIES.tank.resource;
      if (isSiege) {
        // v0.4.0 Deterministic ballistic arcing Siege Mortar (skips walls in flight, ground-only splash)
        this.emit('sfx', 'mortar');
        const inp = this.inputs[p.slot] || { aimX: p.x + cos * 440, aimY: p.y + sin * 440 };
        let dx = (inp.aimX != null ? inp.aimX : (p.x + cos * 440)) - p.x;
        let dy = (inp.aimY != null ? inp.aimY : (p.y + sin * 440)) - p.y;
        let dist = Math.hypot(dx, dy);
        if (dist < 10) { dx = cos * 440; dy = sin * 440; dist = 440; }
        const clampedDist = clamp(dist, sCfg.mortarMinRange || 160, sCfg.mortarMaxRange || 760);
        const dirX = dx / dist, dirY = dy / dist;
        const baseTx = clamp(p.x + dirX * clampedDist, 36, this.worldW - 36);
        const baseTy = clamp(p.y + dirY * clampedDist, 80, this.worldH - 165);
        const flightTicks = Math.max(12, Math.round(clamp(clampedDist / (sCfg.mortarSpeed || 620), sCfg.mortarMinFlight || 0.55, sCfg.mortarMaxFlight || 1.25) * 60));
        const peakH = Math.round(clamp(clampedDist * 0.28, sCfg.mortarPeakMin || 70, sCfg.mortarPeakMax || 200));
        const splashR = Math.max(sCfg.siegeSplash || 120, hasMortarMod ? 140 : 0);
        const baseDmg = hasMortarMod ? 98 : (v.dmg * (1 + (lv - 1) * 0.22));
        for (const b of barrels) {
          const sx = p.x + cos * 28 + perpX * b;
          const sy = p.y + sin * 28 + perpY * b;
          const tx = clamp(baseTx + perpX * b * 2, 36, this.worldW - 36);
          const ty = clamp(baseTy + perpY * b * 2, 80, this.worldH - 165);
          this.projectiles.push({
            id: this.nextEntId++,
            fromPlayer: true,
            ownerSlot: p.slot,
            isAir: false,
            isHeavy: true,
            isMortar: true,
            groundOnly: true,
            archetype: 'spread',
            weaponLv: lv,
            kind: 'mortar',
            startX: sx, startY: sy, sx, sy,
            targetX: tx, targetY: ty, tx, ty,
            x: sx, y: sy, z: 0,
            vx: 0, vy: 0,
            t0: this.tick,
            flightTicks,
            arcT: 0, u: 0,
            peakH, peakZ: peakH,
            dmg: baseDmg * (sCfg.siegeDmgMult || 1.65),
            radius: 10,
            splash: splashR, splashR, blastR: splashR,
            life: (flightTicks / 60) + 0.5,
            color: '#fb923c',
            homing: false,
          });
        }
        this.addSmoke(p.x + cos * 28, p.y + sin * 28, 2, 10, 16, 0.6, 1.1, false);
        this.shake = Math.max(this.shake, 6);
      } else {
        this.emit('sfx', 'cannon');
        for (const b of barrels) {
          const baseDmg = hasMortarMod ? 98 : (v.dmg * (1 + (lv - 1) * 0.22));
          addProj({
            x: p.x + cos * 28 + perpX * b,
            y: p.y + sin * 28 + perpY * b,
            vx: cos * (hasMortarMod ? 540 : v.projSpeed),
            vy: sin * (hasMortarMod ? 540 : v.projSpeed),
            dmg: baseDmg,
            radius: hasMortarMod ? 9 : (6 + Math.min(2, lv)),
            splash: hasMortarMod ? 120 : 64,
            life: 1.1,
            color: hasMortarMod ? '#fb923c' : '#facc15',
            kind: 'shell',
            isHeavy: true,
          });
        }
        this.addSmoke(p.x + cos * 28, p.y + sin * 28, 1, 8, 14, 0.5, 0.9, false);
        this.shake = Math.max(this.shake, 3);
      }
    } else if (p.vehicle === 'mech') {
      this.emit('sfx', 'mg');
      const mCfg = CLASS_ABILITIES.mech.resource;
      const hotMult = p.heat >= mCfg.hotThresh ? mCfg.hotDmgMult : 1.0;
      const arms = p.mods.vulcan ? [-18, -10, 10, 18] : [-16, 16];
      for (const arm of arms) {
        const jitter = (this.rng() - 0.5) * (p.mods.vulcan ? 0.1 : 0.04);
        const a = ang + jitter;
        addProj({
          x: p.x + cos * 20 + perpX * arm,
          y: p.y + sin * 20 + perpY * arm,
          vx: Math.cos(a) * v.projSpeed,
          vy: Math.sin(a) * v.projSpeed,
          dmg: (p.mods.vulcan ? 19 : v.dmg * (1 + (lv - 1) * 0.2)) * hotMult,
          color: p.heat >= mCfg.hotThresh ? '#fb923c' : '#fbbf24',
          radius: 5,
        });
      }
      this._addMechHeat(p, mCfg.primaryHeat);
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
        this.damageEnemy(e, dmg, p.slot, { isHeavy: true, hitX: px, hitY: py });
      }
    }
    for (const s of this.structures) {
      if (s.destroyed) continue;
      const cx = s.x + s.w * 0.5, cy = s.y + s.h * 0.5;
      const t = ((cx - p.x) * dx + (cy - p.y) * dy);
      if (t < 0 || t > maxLen) continue;
      const px = p.x + dx * t, py = p.y + dy * t;
      if (circleRectHit(px, py, 16, s.x, s.y, s.w, s.h)) {
        this.damageStructure(s, dmg * 0.85, p.slot, p.x, p.y);
      }
    }
  }

  triggerPlayerSpecial(p) {
    const v = VEHICLES[p.vehicle];
    if (p.vehicle === 'mech' && p.overheatTimer > 0) return false;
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
      const vCfg = CLASS_ABILITIES.vtol.resource;
      const sCfg = CLASS_ABILITIES.vtol.special;
      const lockedTargets = (p.locks || [])
        .map(id => this.enemies.find(e => e.id === id))
        .filter(Boolean);

      if (lockedTargets.length > 0) {
        for (let k = 0; k < lockedTargets.length; k++) {
          const tgt = lockedTargets[k];
          tgt.paintTimer = Math.max(tgt.paintTimer, vCfg.paintDur);
          tgt.paintedBy = p.slot;
          const a = p.aimAngle + (k - (lockedTargets.length - 1) / 2) * 0.22;
          this.projectiles.push({
            id: this.nextEntId++,
            fromPlayer: true, ownerSlot: p.slot, isAir: true, isHeavy: true,
            x: p.x + Math.cos(a) * 20, y: p.y + Math.sin(a) * 20,
            vx: Math.cos(a) * 620, vy: Math.sin(a) * 620,
            dmg: Math.round(54 * sCfg.lockBonusMult), radius: 7, splash: 65,
            homing: true, homingTurn: sCfg.homingTurn, targetId: tgt.id, life: 2.2,
            color: '#a78bfa', kind: 'missile',
          });
        }
        this.addPopup(p.x, p.y - 36, 'LOCK SALVO ×' + lockedTargets.length + '!', '#a78bfa', 1.35);
      } else {
        for (let k = 0; k < 6; k++) {
          const a = p.aimAngle + (k - 2.5) * 0.24;
          this.projectiles.push({
            id: this.nextEntId++,
            fromPlayer: true, ownerSlot: p.slot, isAir: true, isHeavy: true,
            x: p.x + Math.cos(a) * 20, y: p.y + Math.sin(a) * 20,
            vx: Math.cos(a) * 580, vy: Math.sin(a) * 580,
            dmg: 54, radius: 7, splash: 65, homing: true, life: 2.0,
            color: '#a78bfa', kind: 'missile',
          });
        }
        this.addPopup(p.x, p.y - 36, 'MISSILE BARRAGE!', '#a78bfa', 1.3);
      }
      if (p.mods.emp) {
        this.emit('sfx', 'emp');
        this.addRing(p.x, p.y, 350, '#60a5fa', 0.5, 9);
        this.addFlash(p.x, p.y, 340, '#60a5fa', 0.35);
        for (const e of this.enemies) {
          if (Math.hypot(e.x - p.x, e.y - p.y) <= 350) {
            e.stunTimer = 4.0;
            this.damageEnemy(e, 68, p.slot, { isHeavy: true });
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
      const mCfg = CLASS_ABILITIES.mech.resource;
      const hotMult = p.heat >= mCfg.hotThresh ? mCfg.hotDmgMult : 1.0;
      this.emit('sfx', 'missile');
      const count = p.mods.salvo6 ? 8 : 6;
      for (let k = 0; k < count; k++) {
        const a = p.aimAngle + (k - (count - 1) / 2) * 0.16;
        this.projectiles.push({
          id: this.nextEntId++,
          fromPlayer: true, ownerSlot: p.slot, isAir: false, isHeavy: true,
          x: p.x + Math.cos(a) * 22, y: p.y + Math.sin(a) * 22,
          vx: Math.cos(a) * 590, vy: Math.sin(a) * 590,
          dmg: 50 * hotMult, radius: 7, splash: 68, homing: !!p.mods.salvo6, life: 1.8,
          color: '#f87171', kind: 'missile',
        });
      }
      this._addMechHeat(p, mCfg.salvoHeat);
      this.addPopup(p.x, p.y - 36, 'ROCKET SALVO!', '#f87171', 1.3);
    }
    return true;
  }

  triggerPlayerBoost(p) {
    const v = VEHICLES[p.vehicle];
    if (p.vehicle === 'tank' && p.siegeMode > 0) return false;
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
    if (this.blackoutTimer > 0) this.blackoutTimer = Math.max(0, this.blackoutTimer - dt);
    for (const sl of this.searchlights) {
      if (sl.disabledTimer > 0) sl.disabledTimer = Math.max(0, sl.disabledTimer - dt);
    }
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.combo = 1;
    }

    this._processFuseQueue();
    this._updatePlayers(dt);
    this._updateMines(dt);
    this._updateEnemies(dt);
    this._updateProjectiles(dt);
    this._updatePickups(dt);
    this._updateVisuals(dt);
    this._updateCorridorDirector(dt);
  }

  _updateVtolLocks(p, dt) {
    const cfg = CLASS_ABILITIES.vtol.resource;
    const maxLocks = p.mods.swarm ? cfg.maxSwarm : cfg.max;
    const aliveIds = new Set(this.enemies.map(e => e.id));
    p.locks = (p.locks || []).filter(id => aliveIds.has(id));
    if (!p._lockTimers) p._lockTimers = {};

    for (const e of this.enemies) {
      const dx = e.x - p.x, dy = e.y - p.y;
      const d = Math.hypot(dx, dy);
      const inCone = d <= cfg.range && Math.abs(angleDiff(p.aimAngle, Math.atan2(dy, dx))) <= cfg.coneRad;
      if (inCone) {
        p._lockTimers[e.id] = (p._lockTimers[e.id] || 0) + dt;
        if (p._lockTimers[e.id] >= cfg.lockTime && !p.locks.includes(e.id) && p.locks.length < maxLocks) {
          p.locks.push(e.id);
          e.paintTimer = Math.max(e.paintTimer, cfg.paintDur);
          e.paintedBy = p.slot;
          this.emit('sfx', 'lock');
        } else if (p.locks.includes(e.id)) {
          e.paintTimer = Math.max(e.paintTimer, cfg.paintDur);
          e.paintedBy = p.slot;
        }
      } else {
        p._lockTimers[e.id] = Math.max(0, (p._lockTimers[e.id] || 0) - dt * 1.5);
        if (d > cfg.range * 1.15) {
          const idx = p.locks.indexOf(e.id);
          if (idx !== -1) p.locks.splice(idx, 1);
        }
      }
    }
  }

  _updateMines(dt) {
    const cfg = CLASS_ABILITIES.tank.resource;
    for (let i = this.mines.length - 1; i >= 0; i--) {
      const m = this.mines[i];
      m.life -= dt;
      if (m.life <= 0) { this.mines.splice(i, 1); continue; }
      if (!m.armed) {
        m.armTimer -= dt;
        if (m.armTimer <= 0) m.armed = true;
        continue;
      }
      let target = null, bestD = cfg.mineDetectR;
      for (const e of this.enemies) {
        if (e.isAir) continue;
        const d = Math.hypot(e.x - m.x, e.y - m.y);
        if (d < bestD) { bestD = d; target = e; }
      }
      if (target) {
        const ang = Math.atan2(target.y - m.y, target.x - m.x);
        m.x += Math.cos(ang) * 280 * dt;
        m.y += Math.sin(ang) * 280 * dt;
        if (Math.hypot(target.x - m.x, target.y - m.y) <= target.radius + 18) {
          this.explode(m.x, m.y, cfg.mineSplash, cfg.mineDmg, m.ownerSlot, true, '#fb923c');
          this.addPopup(m.x, m.y - 20, 'SPIDER MINE!', '#fb923c', 1.0);
          this.mines.splice(i, 1);
        }
      }
    }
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
          p.x = this.centerX - 40 + (p.slot % 2) * 80;
          p.y = this.checkpointY;
          p.insideBuildingId = null;
          this.addPopup(p.x, p.y - 30, p.name + ' DEPLOYED!', p.color, 1.25);
        }
        if (inp.doubleBoost || inp.doubleSpecial) { inp.doubleBoost = false; inp.doubleSpecial = false; }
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
      if (p.recoilOffset > 0) p.recoilOffset = p.recoilOffset > 0.005 ? p.recoilOffset * Math.exp(-12 * dt) : 0;
      if (p._ricochetPopupCd > 0) p._ricochetPopupCd = Math.max(0, p._ricochetPopupCd - dt);
      if (p.medalChainTimer > 0) {
        p.medalChainTimer = Math.max(0, p.medalChainTimer - dt);
        if (p.medalChainTimer <= 0) p.medalChain = 0;
      }

      // Tank Siege Mode transition & auto Spider Mines
      if (p.vehicle === 'tank') {
        const sCfg = CLASS_ABILITIES.tank.resource;
        if (p.siegeMode === 1) {
          p.siegeTimer -= dt;
          if (p.siegeTimer <= 0) {
            p.siegeMode = p.siegeTarget;
            p.siegeTimer = 0;
            if (p.siegeMode === 2) {
              this.addPopup(p.x, p.y - 34, 'SIEGE LOCKED!', '#fb923c', 1.2);
              p.mineCd = 0.6; // deploy first spider mine shortly after locking
            }
          }
        } else if (p.siegeMode === 2) {
          p.mineCd -= dt;
          const ownMines = this.mines.filter(m => m.ownerSlot === p.slot).length;
          if (p.mineCd <= 0 && ownMines < sCfg.mineMax) {
            p.mineCd = sCfg.mineInterval;
            const ang = p.hullAngle + Math.PI + (this.rng() - 0.5) * 1.4;
            this.mines.push({
              id: this.nextEntId++,
              ownerSlot: p.slot,
              x: clamp(p.x + Math.cos(ang) * 46, 50, WORLD_W - 50),
              y: clamp(p.y + Math.sin(ang) * 46, 100, WORLD_H - 180),
              armTimer: sCfg.mineArmTime,
              armed: false,
              life: 24,
            });
          }
        }
      }

      // Mech Heat Cooling & Overheat recovery
      if (p.vehicle === 'mech') {
        const mCfg = CLASS_ABILITIES.mech.resource;
        if (p.overheatTimer > 0) {
          p.overheatTimer = Math.max(0, p.overheatTimer - dt);
          p.heat = Math.max(0, p.heat - (mCfg.max / mCfg.overheatDur) * 0.65 * dt);
        } else if (!inp.fire && p.heat > 0) {
          const moving = Math.hypot(inp.mx || 0, inp.my || 0) > 0.1;
          p.heat = Math.max(0, p.heat - (moving ? mCfg.walkCoolRate : mCfg.coolRate) * dt);
        }
      }

      // VTOL 6-Target Lock-On Cone
      if (p.vehicle === 'vtol') {
        this._updateVtolLocks(p, dt);
      }

      p.rotorAngle += dt * 24;
      p.aimAngle = Math.atan2(inp.aimY - p.y, inp.aimX - p.x);
      p.turretAngle = p.aimAngle;

      // Rising-edge + double-tap detection for BOMB (Special) and BOOST (zero new touch buttons)
      const specialRise = !!(inp.special && !this._prevSpecial[p.slot]);
      this._prevSpecial[p.slot] = !!inp.special;
      if (inp.doubleSpecial) {
        if (p.vehicle === 'mech') this.triggerMechAlphaStrike(p);
      } else if (specialRise) {
        if (p.vehicle === 'mech' && (this.tick - this._lastSpecialTapTick[p.slot]) <= 22) {
          this._lastSpecialTapTick[p.slot] = -999;
          this.triggerMechAlphaStrike(p);
        } else {
          this._lastSpecialTapTick[p.slot] = this.tick;
          this.triggerPlayerSpecial(p);
        }
      }

      const boostRise = !!(inp.boost && !this._prevBoost[p.slot]);
      this._prevBoost[p.slot] = !!inp.boost;
      if (inp.doubleBoost) {
        if (p.vehicle === 'tank') this.toggleTankSiege(p);
      } else if (boostRise) {
        if (p.vehicle === 'tank' && (this.tick - this._lastBoostTapTick[p.slot]) <= 22) {
          this._lastBoostTapTick[p.slot] = -999;
          this.toggleTankSiege(p);
        } else {
          this._lastBoostTapTick[p.slot] = this.tick;
          this.triggerPlayerBoost(p);
        }
      }

      let mx = inp.mx || 0, my = inp.my || 0;
      const mLen = Math.hypot(mx, my);
      if (mLen > 1) { mx /= mLen; my /= mLen; }

      // Tank immobilized in Siege Mode / deploying
      if (p.vehicle === 'tank' && p.siegeMode > 0) {
        mx = 0; my = 0;
      }

      let speed = v.speed * (p.turboTimer > 0 ? 1.32 : 1.0);
      if (p.vehicle === 'mech' && p.overheatTimer > 0) {
        speed *= CLASS_ABILITIES.mech.resource.overheatSlowMult;
      }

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
      }
      if (wasBoosting && p.boostTimer <= 0 && p.vehicle === 'mech') {
        p.jumpZ = 0;
        const slamR = p.mods.super_slam ? 245 : 160;
        const slamDmg = p.mods.super_slam ? 170 : 100;
        this.explode(p.x, p.y, slamR, slamDmg, p.slot, true, '#fbbf24');
        // Jump-Jet landing vents coolant!
        const mCfg = CLASS_ABILITIES.mech.resource;
        if (p.heat > 0) {
          p.heat = Math.max(0, p.heat - mCfg.jumpVentAmount);
          if (p.heat < 50) p.overheatTimer = 0;
          this.addSmoke(p.x, p.y, 4, 12, 22, 0.7, 1.4, false);
          this.addPopup(p.x, p.y - 54, 'COOLANT VENTED!', '#38bdf8', 1.15);
          this.emitFx({ kind: 'coolant_vent', slot: p.slot, x: Math.round(p.x), y: Math.round(p.y) });
        }
        this.addPopup(p.x, p.y - 34, p.mods.super_slam ? 'SUPER SEISMIC SLAM!' : 'SEISMIC STOMP!', '#fbbf24', 1.3);
      }

      const isAirNow = v.isAir || (p.vehicle === 'mech' && p.jumpZ > 0.05);

      // Apply 0.55x shallow ford speed penalty for ground units crossing a collapsed flank bridge
      if (!isAirNow) {
        for (const br of this.bridges) {
          if (br.state === 'ford' && circleRectHit(p.x, p.y, v.radius * 0.5, br.x, br.y, br.w, br.h)) {
            speed *= DESTRUCTION_CFG.fordSpeedMult;
            break;
          }
        }
      }

      p.vx = mx * speed;
      p.vy = my * speed;
      p.x = clamp(p.x + p.vx * dt, 36, this.worldW - 36);
      p.y = clamp(p.y + p.vy * dt, 80, this.worldH - 165);

      const moveSpd = Math.hypot(p.vx, p.vy);
      const tCfg = CLASS_ABILITIES.tank.resource;
      const siegeLocked = (p.vehicle === 'tank' && p.siegeMode > 0);
      p.isReversing = false;
      if (!siegeLocked && moveSpd > (tCfg.hullMoveEps || 15)) {
        let targetHull = Math.atan2(p.vy, p.vx);
        const allowReverseFlip = (p.vehicle === 'tank') && (p.reverseFlip != null ? !!p.reverseFlip : !!tCfg.reverseFlip);
        if (allowReverseFlip && Math.abs(angleDiff(p.hullAngle, targetHull)) > (tCfg.reverseArc || 2.36)) {
          targetHull += Math.PI;
          p.isReversing = true;
        }
        const diff = angleDiff(p.hullAngle, targetHull);
        const turnRate = p.vehicle === 'tank' ? (tCfg.hullTurnRate || 5.5) : 10.0;
        const maxStep = turnRate * dt;
        p.hullAngle += clamp(diff * Math.min(1, dt * 12), -maxStep, maxStep);
        const fwdDot = p.vx * Math.cos(p.hullAngle) + p.vy * Math.sin(p.hullAngle);
        p.trackPhase = (p.trackPhase || 0) + fwdDot * dt;
        p.walkPhase += dt * 11;
        p.treadDist += moveSpd * dt;
        if (p.vehicle === 'tank' && p.treadDist > 24) {
          p.treadDist = 0;
          this.addDecal('tread', p.x, p.y, p.hullAngle, 22, 0.36);
        } else if (p.vehicle === 'mech' && p.jumpZ <= 0 && p.treadDist > 34) {
          p.treadDist = 0;
          this.spawnParticles(p.x, p.y + 8, 3, '#94a3b8', 10, 45, 3, 6, 0.2, 0.45);
        }
      }

      let newInsideId = null;

      if (!isAirNow) {
        // Water zones (passable on intact bridge OR collapsed shallow ford)
        for (const w of this.waterZones) {
          let onBridgeOrFord = false;
          for (const br of (w.bridges || [])) {
            if (p.x >= br.x && p.x <= br.x + br.w) { onBridgeOrFord = true; break; }
          }
          if (!onBridgeOrFord) resolveCircleRect(p, v.radius, w.x, w.y, w.w, w.h);
        }

        // Crushable dark tactical pine trees
        if (v.canCrush) {
          for (const tr of this._queryBandTrees(p.y - 64, p.y + 64)) {
            if (tr.crushed) continue;
            if (Math.hypot(p.x - tr.x, p.y - tr.y) < v.radius + tr.r * 0.7) {
              tr.crushed = true;
              this.emit('sfx', 'crunch');
              this.spawnParticles(tr.x, tr.y, 7, '#3f6212', 30, 120, 3, 7, 0.25, 0.55);
              this.emitScar({ kind: 'tree', x: tr.x, y: tr.y, r: tr.r });
              this._pushDelta({ k: 'tr', id: tr.id });
              this.score += 15;
            }
          }
        }

        for (const s of this._queryBandStructures(p.y - 180, p.y + 180)) {
          if (s.destroyed) continue;
          if (!circleRectHit(p.x, p.y, v.radius, s.x, s.y, s.w, s.h)) continue;

          if (s.kind === 'crushable' && v.canCrush) {
            this.damageStructure(s, 999, p.slot, p.x, p.y);
            continue;
          }
          if (s.kind === 'explosive' && v.canCrush && (p.boostTimer > 0 || p.mods.dozer)) {
            this.damageStructure(s, 999, p.slot, p.x, p.y);
            continue;
          }
          if (s.kind === 'wall') {
            const canSmash = (p.vehicle === 'tank' && p.mods.dozer) ||
              (p.vehicle === 'tank' && p.boostTimer > 0 && s.hp <= s.maxHp * 0.65) ||
              (p.vehicle === 'mech' && p.boostTimer > 0);
            if (canSmash) {
              this.damageStructure(s, 999, p.slot, p.x, p.y);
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
              const bx = Math.round(p.x), by = Math.round(p.y);
              if (s.breaches.length < 16) s.breaches.push({ x: bx, y: by, r: 26 });
              this.emit('sfx', 'crunch');
              this.shake = Math.max(this.shake, 8);
              this.addSmoke(p.x, p.y, 4, 14, 24, 1.4, 2.8, true);
              this.spawnParticles(p.x, p.y, 16, '#facc15', 60, 210, 3, 7, 0.2, 0.55);
              this.addPopup(p.x, p.y - 32, 'BREACHED INTERIOR!', '#4ade80', 1.15);
              this.emitScar({ kind: 'breach', x: bx, y: by, r: 26, structId: s.id });
              this._pushDelta({ k: 'br', id: s.id, x: bx, y: by, r: 26 });
            }
            for (let pi = 0; pi < s.interiorProps.length; pi++) {
              const ip = s.interiorProps[pi];
              if (ip.destroyed) continue;
              if (Math.hypot(p.x - ip.x, p.y - ip.y) < v.radius + 18) {
                ip.destroyed = true;
                this._pushDelta({ k: 'ip', id: s.id, idx: pi });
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
          // Stage 2 solid breached shell: allow entry through gap
          if (s.kind === 'solid' && s.stage === 2 && s.gap) {
            const g = s.gap;
            const inGap = (g.side === 'N' || g.side === 'S')
              ? Math.abs(p.x - g.at) < g.w * 0.5
              : Math.abs(p.y - g.at) < g.w * 0.5;
            if (inGap) continue;
          }
          resolveCircleRect(p, v.radius, s.x, s.y, s.w, s.h);
        }

        if (p.insideBuildingId && p.insideBuildingId !== newInsideId) {
          const prev = this.structures.find(st => st.id === p.insideBuildingId);
          if (prev && !prev.destroyed) {
            const bx = Math.round(p.x), by = Math.round(p.y);
            if (prev.breaches.length < 16) prev.breaches.push({ x: bx, y: by, r: 26 });
            this.emit('sfx', 'crunch');
            this.addSmoke(p.x, p.y, 3, 12, 22, 1.4, 2.6, true);
            this.spawnParticles(p.x, p.y, 14, '#cbd5e1', 45, 180, 4, 8, 0.25, 0.55);
            this.emitScar({ kind: 'breach', x: bx, y: by, r: 26, structId: prev.id });
            this._pushDelta({ k: 'br', id: prev.id, x: bx, y: by, r: 26 });
          }
        }

        if (p.vehicle === 'tank' && (p.boostTimer > 0 || p.mods.dozer)) {
          for (let i = this.enemies.length - 1; i >= 0; i--) {
            const e = this.enemies[i];
            if (e.isAir) continue;
            if (Math.hypot(e.x - p.x, e.y - p.y) < v.radius + e.radius + 6) {
              this.damageEnemy(e, p.mods.dozer ? 92 : 58, p.slot, { isHeavy: true });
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
              this.clearInfo = { missionIdx: this.missionIdx, bonus, score: this.score };
              this.emit('sfx', 'powerup');
              this.emit('mission_clear', this.clearInfo);
              this._pushDelta({ k: 'mc', m: this.missionIdx, b: bonus, sc: this.score });
            }
          } else {
            if (pad.y < this.checkpointY) {
              this.checkpointY = pad.y;
              this.emit('toast', pad.name + ' CAPTURED — CHECKPOINT SAVED!');
              this._pushDelta({ k: 'cp', y: pad.y, name: pad.name });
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

      // Consume one-shot edge flags so a stored co-op guest input can't re-trigger them every tick.
      if (inp.doubleBoost || inp.doubleSpecial) { inp.doubleBoost = false; inp.doubleSpecial = false; }

      if (inp.fire && p.fireCd <= 0) {
        const siegeRateMult = (p.vehicle === 'tank' && p.siegeMode === 2) ? CLASS_ABILITIES.tank.resource.siegeRateMult : 1.0;
        const rateMult = (p.rapidTimer > 0 ? 0.55 : 1.0) * (p.vehicle === 'mech' && p.mods.vulcan ? 0.52 : 1.0) * siegeRateMult;
        p.fireCd = v.fireRate * rateMult;
        this.firePlayerPrimary(p);
      }
      if (inp.fire && p.vehicle === 'tank' && p.siegeMode !== 1 && p.coaxCd <= 0) {
        p.coaxCd = 0.14;
        const a = p.aimAngle + (this.rng() - 0.5) * 0.08;
        this.projectiles.push({
          id: this.nextEntId++,
          fromPlayer: true, ownerSlot: p.slot, isAir: false, isHeavy: false,
          x: p.x + Math.cos(a) * 26, y: p.y + Math.sin(a) * 26,
          vx: Math.cos(a) * 760, vy: Math.sin(a) * 760,
          dmg: 10, radius: 3, life: 0.75, color: '#fde047', splash: 0, homing: false, kind: 'bullet',
        });
      }

      if (p.vehicle === 'mech' && p.mods.tesla && p.teslaCd <= 0 && p.overheatTimer <= 0) {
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
    for (let ei = this.enemies.length - 1; ei >= 0; ei--) {
      const e = this.enemies[ei];
      const t = ENEMY_TYPES[e.type] || ENEMY_TYPES.jeep;
      if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt);
      if (e.recoilOffset > 0) e.recoilOffset = e.recoilOffset > 0.005 ? e.recoilOffset * Math.exp(-12 * dt) : 0;
      if (e.wakeTimer > 0) e.wakeTimer = Math.max(0, e.wakeTimer - dt);
      if (e.paintTimer > 0) {
        e.paintTimer = Math.max(0, e.paintTimer - dt);
        if (e.paintTimer <= 0) e.paintedBy = -1;
      }
      if ((e.isBoss || e.isMiniBoss) && e.ventTimer > 0 && e.ventTimer < 900) {
        e.ventTimer = Math.max(0, e.ventTimer - dt);
        if (e.ventTimer <= 0 && (!e.subsystems || !e.subsystems.every(sb => sb.destroyed))) {
          e.ventOpen = false;
        }
      }
      e.rotorAngle += dt * 18;
      if (e.stunTimer > 0) {
        e.stunTimer = Math.max(0, e.stunTimer - dt);
        e.telegraph = null;
        continue;
      }
      if (e.staggerTimer > 0) {
        e.staggerTimer = Math.max(0, e.staggerTimer - dt);
        e.telegraph = null;
        continue;
      }

      if (e.type === 'convoy') {
        e.sleeping = false;
        if (e.convoyRoute) {
          e.convoyTimer = (e.convoyTimer != null ? e.convoyTimer : 14) - dt;
          if (e.convoyRoute === 'north') {
            e.vx = 0; e.vy = -t.speed; e.angle = -Math.PI * 0.5;
          } else if (e.convoyRoute === 'south') {
            e.vx = 0; e.vy = t.speed; e.angle = Math.PI * 0.5;
          } else {
            e.vx = t.speed; e.vy = 0; e.angle = 0;
          }
          e.hullAngle = e.angle;
          e.x += e.vx * dt;
          e.y += e.vy * dt;
          const escaped =
            e.convoyTimer <= 0 ||
            (e.convoyRoute === 'north' && e.convoyExitY != null && e.y <= e.convoyExitY) ||
            (e.convoyRoute === 'south' && e.convoyExitY != null && e.y >= e.convoyExitY) ||
            (e.convoyRoute === 'cross' && e.convoyExitX != null && e.x >= e.convoyExitX);
          if (escaped) {
            this.enemies.splice(ei, 1);
            this.convoyEscaped++;
            if (this.convoyActive && !this.enemies.some(o => o.type === 'convoy')) {
              this.convoyActive = false;
              this.emit('toast', 'CONVOY ESCAPED THE SECTOR!');
            }
          }
        } else {
          e.vx = e.convoyDir * t.speed;
          e.vy = 0;
          e.x += e.vx * dt;
          e.angle = e.convoyDir > 0 ? 0 : Math.PI;
          e.hullAngle = e.angle;
          if (e.x < 160) e.convoyDir = 1;
          if (e.x > this.worldW - 160) e.convoyDir = -1;
        }
        continue;
      }

      let target = null, bestD = Infinity, minDY = Infinity;
      for (const p of this.players) {
        if (!p.alive) continue;
        const dy = Math.abs(p.y - e.y);
        if (dy < minDY) minDY = dy;
        const d = Math.hypot(p.x - e.x, p.y - e.y);
        if (d < bestD) { bestD = d; target = p; }
      }
      const sleepDist = typeof ENEMY_SLEEP_DIST !== 'undefined' ? ENEMY_SLEEP_DIST : 1150;
      if (!e.isBoss && !e.isMiniBoss && e.wakeTimer <= 0 && (!target || minDY > sleepDist)) {
        e.sleeping = true;
        e.telegraph = null;
        continue;
      }
      e.sleeping = false;
      if (!target || bestD > 1200) { e.telegraph = null; continue; }

      const angTo = Math.atan2(target.y - e.y, target.x - e.x);
      e.turretAngle = angTo;

      let effSpeed = t.speed;
      if (e.isBoss && e.subsystems) {
        if (e.type === 'boss_harbor') {
          const rotor = e.subsystems.find(sb => sb.id === 'rotor');
          if (rotor && rotor.destroyed) effSpeed *= 0.55;
        } else if (e.type === 'boss_goliath') {
          const tl = e.subsystems.find(sb => sb.id === 'tread_l');
          const tr = e.subsystems.find(sb => sb.id === 'tread_r');
          if (tl && tr && tl.destroyed && tr.destroyed) effSpeed = 0;
          else if ((tl && tl.destroyed) || (tr && tr.destroyed)) effSpeed *= 0.55;
        }
      }

      if (effSpeed > 0) {
        // Rough terrain / shallow ford speed modifiers for ground enemies
        if (!e.isAir) {
          for (const br of this.bridges) {
            if (br.state === 'ford' && circleRectHit(e.x, e.y, e.radius * 0.5, br.x, br.y, br.w, br.h)) {
              effSpeed *= DESTRUCTION_CFG.fordSpeedMult;
              break;
            }
          }
          for (const rz of this.roughZones) {
            if (circleRectHit(e.x, e.y, e.radius * 0.5, rz.x, rz.y, rz.w, rz.h)) {
              effSpeed *= DESTRUCTION_CFG.rubbleEnemySpeedMult;
              break;
            }
          }
        }

        const desiredDist = e.isBoss ? 270 : (e.type === 'gunship' ? 220 : 240);
        let moveAng = angTo;
        if (bestD < desiredDist - 40) moveAng = angTo + Math.PI;
        else if (bestD < desiredDist + 70) moveAng = angTo + e.strafeDir * (Math.PI / 2);

        e.vx = Math.cos(moveAng) * effSpeed;
        e.vy = Math.sin(moveAng) * effSpeed;
        e.x = clamp(e.x + e.vx * dt, 60, WORLD_W - 60);
        e.y = clamp(e.y + e.vy * dt, 160, WORLD_H - 180);
        e.angle = moveAng;

        if (!e.isAir) {
          for (const s of this._queryBandStructures(e.y - 160, e.y + 160)) {
            if (s.destroyed || s.kind === 'crushable') continue;
            if (e.isBoss && s.kind === 'wall') {
              if (circleRectHit(e.x, e.y, e.radius, s.x, s.y, s.w, s.h)) this.damageStructure(s, 999, -1, e.x, e.y);
              continue;
            }
            resolveCircleRect(e, e.radius, s.x, s.y, s.w, s.h);
          }
        }
      }

      e.fireCd -= dt;
      const windup = e.isBoss ? 0.9 : (e.type === 'bunker' || e.type === 'tank' ? 0.7 : 0.45);
      if (e.fireCd > 0 && e.fireCd < windup && bestD <= t.range) {
        e.telegraph = { t: +(windup - e.fireCd).toFixed(2), dur: windup, ang: +angTo.toFixed(2) };
      } else {
        e.telegraph = null;
      }

      if (e.fireCd <= 0 && bestD <= t.range) {
        let rateMult = 1.0;
        if (e.isBoss && e.type === 'boss_goliath' && e.subsystems) {
          const can = e.subsystems.find(sb => sb.id === 'cannon');
          if (can && can.destroyed) rateMult = 2.0;
        }
        e.fireCd = t.fireRate * rateMult * (0.85 + this.rng() * 0.3);
        if (e.isBoss) {
          let spreads = e.type === 'boss_dreadnought' ? [-0.32, -0.11, 0.11, 0.32] : [-0.24, 0, 0.24];
          if (e.subsystems) {
            if (e.type === 'boss_harbor') {
              const pl = e.subsystems.find(sb => sb.id === 'pod_l');
              const pr = e.subsystems.find(sb => sb.id === 'pod_r');
              spreads = [0];
              if (pl && !pl.destroyed) spreads.unshift(-0.24);
              if (pr && !pr.destroyed) spreads.push(0.24);
            } else if (e.type === 'boss_dreadnought') {
              const tl = e.subsystems.find(sb => sb.id === 'turret_l');
              const tr = e.subsystems.find(sb => sb.id === 'turret_r');
              spreads = [-0.11, 0.11];
              if (tl && !tl.destroyed) spreads.unshift(-0.32);
              if (tr && !tr.destroyed) spreads.push(0.32);
            }
          }
          for (const off of spreads) {
            const a = angTo + off;
            this.projectiles.push({
              id: this.nextEntId++,
              fromPlayer: false, ownerSlot: -1, isAir: e.isAir, isHeavy: true,
              x: e.x + Math.cos(a) * (e.radius * 0.8), y: e.y + Math.sin(a) * (e.radius * 0.8),
              vx: Math.cos(a) * t.projSpeed, vy: Math.sin(a) * t.projSpeed,
              dmg: t.dmg, radius: 8, splash: 52, homing: false, life: 2.2,
              color: '#f43f5e', kind: 'shell',
            });
          }
          // Brief reactor vent window after boss volley (longer if baffle down)
          if (!e.ventOpen) {
            const baffle = e.subsystems && e.subsystems.find(sb => sb.id === 'vent_baffle');
            e.ventOpen = true;
            e.ventTimer = (baffle && baffle.destroyed) ? 4.5 : 2.5;
          }
        } else {
          this.projectiles.push({
            id: this.nextEntId++,
            fromPlayer: false, ownerSlot: -1, isAir: e.isAir, isHeavy: e.type === 'bunker',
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
      if (pr.isMortar || pr.kind === 'mortar') {
        const u = clamp((this.tick - pr.t0) / Math.max(1, pr.flightTicks), 0, 1);
        pr.arcT = u;
        pr.u = u;
        pr.x = pr.startX + (pr.targetX - pr.startX) * u;
        pr.y = pr.startY + (pr.targetY - pr.startY) * u;
        pr.z = 4 * pr.peakH * u * (1 - u);
        if (u >= 1) {
          this.explodeGround(pr.targetX, pr.targetY, pr.splashR || pr.splash || 120, pr.dmg, pr.ownerSlot, pr.color || '#fb923c');
          this.projectiles.splice(i, 1);
        }
        continue;
      }

      pr.life -= dt;
      if (pr.life <= 0) { this.projectiles.splice(i, 1); continue; }

      if (pr.homing && pr.fromPlayer) {
        let best = null;
        if (pr.targetId) best = this.enemies.find(e => e.id === pr.targetId) || null;
        if (!best) {
          let bestD = 540;
          for (const e of this.enemies) {
            const d = Math.hypot(e.x - pr.x, e.y - pr.y);
            if (d < bestD) { bestD = d; best = e; }
          }
        }
        if (best) {
          const curA = Math.atan2(pr.vy, pr.vx);
          const wantA = Math.atan2(best.y - pr.y, best.x - pr.x);
          const spd = Math.hypot(pr.vx, pr.vy);
          const turn = pr.homingTurn || 6.5;
          const newA = curA + clamp(angleDiff(curA, wantA), -turn * dt, turn * dt);
          pr.vx = Math.cos(newA) * spd;
          pr.vy = Math.sin(newA) * spd;
        }
      }

      pr.x += pr.vx * dt;
      pr.y += pr.vy * dt;
      if (pr.x < 0 || pr.x > this.worldW || pr.y < 0 || pr.y > this.worldH) {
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
              this.damageEnemy(e, pr.dmg, pr.ownerSlot, { isHeavy: !!pr.isHeavy, hitX: pr.x, hitY: pr.y });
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
              this.damagePlayer(p, pr.dmg, pr.x - pr.vx * 0.05, pr.y - pr.vy * 0.05);
              this.spawnParticles(pr.x, pr.y, 5, '#f87171', 30, 120, 2, 5, 0.12, 0.3);
            }
            hit = true;
            break;
          }
        }
      }

      if (hit) { this.projectiles.splice(i, 1); continue; }

      for (const s of this._queryBandStructures(pr.y - 160, pr.y + 160)) {
        if (s.destroyed) continue;
        // QA Fix: Air units (Heli / VTOL / air enemies) fly over building roofs — their shots pass over roofs
        // instead of getting eaten by structures beneath them (still hit explosive silos/barrels/transformers!)
        if (pr.isAir && s.kind !== 'explosive') continue;
        if (pr.fromPlayer) {
          const owner = this.players.find(pl => pl.slot === pr.ownerSlot);
          if (owner && owner.insideBuildingId === s.id) continue;
        }
        if (circleRectHit(pr.x, pr.y, pr.radius, s.x, s.y, s.w, s.h)) {
          if (pr.splash > 0) this.explode(pr.x, pr.y, pr.splash, pr.dmg, pr.ownerSlot, pr.fromPlayer, pr.color);
          else {
            this.damageStructure(s, pr.dmg, pr.ownerSlot, pr.x, pr.y);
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

    for (const s of this.structures) {
      if (s.collapseT > 0) s.collapseT = Math.max(0, s.collapseT - dt);
    }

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
    let minY = this.startY;
    for (const p of this.players) {
      if (p.alive && p.y < minY) minY = p.y;
    }
    if (minY < this.furthestY) this.furthestY = minY;
    const span = Math.max(1, this.startY - this.extractY);
    this.progressPct = Math.round(clamp(((this.startY - this.furthestY) / span) * 100, 0, 100));

    for (const sec of this.sectors) {
      if (minY >= sec.y0 && minY <= sec.y1 && sec.id !== this.currentSectorId) {
        this.currentSectorId = sec.id;
        if (sec.banner) this.emit('toast', sec.banner);
        break;
      }
    }

    for (const enc of this.encounters) {
      if (!enc.triggered && minY <= enc.triggerY) {
        enc.triggered = true;
        for (const spec of enc.enemies) {
          this.spawnEnemy(spec.type, spec.x, spec.y, spec);
        }
        if (enc.isMiniBossEncounter) {
          this.miniBossSpawned = true;
          this.emit('sfx', 'bigboom');
          if (enc.miniBossBanner) this.emit('toast', enc.miniBossBanner);
        }
        if (enc.isConvoyAmbush) {
          this.convoyActive = true;
          this.emit('sfx', 'convoy');
          if (enc.convoyBanner) this.emit('toast', enc.convoyBanner);
        }
      }
    }

    if (!this.bossSpawned && minY <= this.bossTriggerY) {
      this.spawnStageBoss();
    }
  }

  getObjectiveText() {
    if (this.missionCleared) return 'MISSION COMPLETE!';
    if (this.extractActive) return 'REACH NORTH EXTRACTION PAD!';
    if (this.bossSpawned && !this.bossDefeated) return 'DESTROY ' + this.mission.bossName;
    const mb = this.enemies.find(e => e.isMiniBoss);
    if (mb) return 'DEFEAT ' + this.mission.miniBossName;
    if (this.convoyActive) return 'INTERCEPT SUPPLY CONVOY! (' + this.progressPct + '%)';
    return 'PUSH NORTH TO ' + this.mission.name + ' HQ (' + this.progressPct + '%)';
  }

  getObjectiveTargets() {
    if (this.extractActive) {
      const ext = this.pads.find(p => p.isExtract);
      return ext ? [{ x: ext.x, y: ext.y, label: 'EXTRACT', color: '#4ade80' }] : [];
    }
    const boss = this.enemies.find(e => e.isBoss);
    if (boss) return [{ x: boss.x, y: boss.y, label: 'BOSS', color: '#f43f5e' }];
    const mb = this.enemies.find(e => e.isMiniBoss);
    if (mb) return [{ x: mb.x, y: mb.y, label: 'MINI-BOSS', color: '#fb923c' }];
    return [{ x: this.centerX, y: this.bossY, label: 'NORTH HQ', color: '#facc15' }];
  }

  // Compact v0.4.0 Snapshot (NET_PROTOCOL_VER = 4, guaranteed <= 4,096 B even in 4P combat)
  _nearestPlayerDistSq(x, y) {
    let best = Infinity;
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      const dx = p.x - x, dy = p.y - y;
      const d2 = dx * dx + dy * dy;
      if (d2 < best) best = d2;
    }
    return best;
  }

  getSnapshot() {
    const fl =
      (this.bossSpawned ? 1 : 0) |
      (this.bossDefeated ? 2 : 0) |
      (this.extractActive ? 4 : 0) |
      (this.missionCleared ? 8 : 0) |
      (this.miniBossSpawned ? 16 : 0) |
      (this.miniBossDefeated ? 32 : 0);

    const pl = this.players.map(p => {
      const o = {
        s: p.slot, v: p.vehicle, x: Math.round(p.x), y: Math.round(p.y),
        ha: _packAng(p.hullAngle), aa: _packAng(p.aimAngle),
        hp: Math.round(p.hp), sh: Math.round(p.shield),
        al: p.alive ? 1 : 0, scg: p.specialCharges, wl: p.weaponLv,
      };
      if (p.respawnTimer > 0) o.rt = +p.respawnTimer.toFixed(1);
      if (p.specialCd > 0) o.scd = +p.specialCd.toFixed(1);
      if (p.boostCd > 0) o.bcd = +p.boostCd.toFixed(1);
      if (p.boostTimer > 0) o.bt = +p.boostTimer.toFixed(2);
      if (p.jumpZ > 0) o.jz = +p.jumpZ.toFixed(2);
      if (p.wingmen > 0) o.wm = p.wingmen;
      if (p.mods && Object.keys(p.mods).length) o.md = p.mods;
      if (p.insideBuildingId) o.ib = p.insideBuildingId;
      if (p.onPadId) o.op = p.onPadId;
      if (p.siegeMode) o.sm = p.siegeMode;
      if (p.heat > 0) o.ht = Math.round(p.heat);
      if (p.overheatTimer > 0) o.oh = +p.overheatTimer.toFixed(1);
      if (p.locks && p.locks.length) o.lk = p.locks.slice(0, 8);
      if (p.recoilOffset > 0.05) o.rc = +p.recoilOffset.toFixed(2);
      if (p.medalChain > 0) o.mc = p.medalChain;
      return o;
    });

    const enSorted = this.enemies.slice().sort((a, b) => {
      const pa = (a.isBoss || a.isMiniBoss || a.type === 'convoy') ? 0 : 1;
      const pb = (b.isBoss || b.isMiniBoss || b.type === 'convoy') ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return this._nearestPlayerDistSq(a.x, a.y) - this._nearestPlayerDistSq(b.x, b.y);
    }).slice(0, 32);

    const en = enSorted.map(e => {
      const tpIdx = Math.max(0, ENEMY_TYPE_LIST.indexOf(e.type));
      const row = [
        e.id, tpIdx, Math.round(e.x), Math.round(e.y),
        _packAng(e.angle), _packAng(e.turretAngle), Math.round(e.hp),
      ];
      const hasExtra = e.stunTimer > 0 || e.paintTimer > 0 || e.ventOpen || (e.subsystems && e.subsystems.length);
      if (hasExtra) {
        row.push(Math.round(e.stunTimer * 10));
        row.push(Math.round(e.paintTimer * 10));
        row.push(e.paintedBy >= 0 ? e.paintedBy : -1);
        row.push(e.ventOpen ? 1 : 0);
        if (e.subsystems && e.subsystems.length) row.push(e.subsystems.map(sb => Math.round(sb.hp)));
      }
      return row;
    });

    const mortars = [];
    const flatProjs = [];
    for (let i = 0; i < this.projectiles.length; i++) {
      const pr = this.projectiles[i];
      if (pr.isMortar || pr.kind === 'mortar') {
        mortars.push(pr);
      } else if (this._nearestPlayerDistSq(pr.x, pr.y) <= 1300 * 1300) {
        flatProjs.push(pr);
      }
    }
    flatProjs.sort((a, b) => this._nearestPlayerDistSq(a.x, a.y) - this._nearestPlayerDistSq(b.x, b.y));
    const pr = flatProjs.slice(0, 40).map(p => [
      Math.round(p.x), Math.round(p.y), Math.round(p.vx), Math.round(p.vy),
      Math.max(0, PROJ_COLORS.indexOf(p.color)),
      Math.max(0, PROJ_KINDS.indexOf(p.kind)),
    ]);

    const pkSorted = this.pickups.slice()
      .sort((a, b) => this._nearestPlayerDistSq(a.x, a.y) - this._nearestPlayerDistSq(b.x, b.y))
      .slice(0, 20);
    const pk = pkSorted.map(p => [p.id, p.type, Math.round(p.x), Math.round(p.y)]);

    const sdList = this.structures
      .filter(s => s.destroyed || s.stage > 0 || s.hp < s.maxHp)
      .sort((a, b) => this._nearestPlayerDistSq(a.x + a.w * 0.5, a.y + a.h * 0.5) - this._nearestPlayerDistSq(b.x + b.w * 0.5, b.y + b.h * 0.5))
      .slice(0, 44)
      .map(s => [s.id, Math.round(s.hp), s.stage, s.destroyed ? 1 : 0]);

    const snap = {
      v: NET_PROTOCOL_VER,
      rid: this.resetId,
      t: this.tick,
      m: this.missionIdx,
      sc: this.score,
      cb: this.combo,
      pg: this.progressPct,
      cp: this.checkpointY,
      fl,
      pl,
      en,
      pr,
      pk,
      sd: sdList,
      dl: this.netDeltaLog.slice(-20),
    };
    if (this.blackoutTimer > 0) snap.bo = +this.blackoutTimer.toFixed(1);
    if (mortars.length) {
      snap.mt = mortars.slice(0, 12).map(m => [
        m.id, m.ownerSlot,
        Math.round(m.startX), Math.round(m.startY),
        Math.round(m.targetX), Math.round(m.targetY),
        Math.max(0, m.t0 + m.flightTicks - this.tick),
        m.flightTicks,
        Math.round(m.splashR || m.splash || 120),
        Math.round(m.peakH || 95),
      ]);
    }
    if (this.mines.length) {
      snap.mn = this.mines.slice(0, 12).map(m => [m.id, m.ownerSlot, Math.round(m.x), Math.round(m.y), m.armed ? 1 : 0]);
    }
    const brDmg = this.bridges.filter(b => !b.spine && (b.state === 'ford' || b.hp < b.maxHp));
    if (brDmg.length) {
      snap.bg = brDmg.map(b => [b.id, Math.round(b.hp), b.state === 'ford' ? 1 : 0]);
    }
    const dtDirty = this.structures.filter(s => s.kind === 'drive_through' && (s.breaches.length > 0 || s.interiorProps.some(ip => ip.destroyed)));
    if (dtDirty.length) {
      snap.dt = dtDirty.slice(0, 10).map(s => {
        let mask = 0;
        for (let i = 0; i < s.interiorProps.length; i++) if (s.interiorProps[i].destroyed) mask |= (1 << i);
        return [s.id, s.breaches.slice(-6).map(b => [Math.round(b.x), Math.round(b.y)]), mask];
      });
    }
    const slDis = this.searchlights.filter(sl => sl.disabledTimer > 0);
    if (slDis.length) {
      snap.sl = slDis.map(sl => [sl.id, +sl.disabledTimer.toFixed(1)]);
    }
    if (this.clearInfo) snap.ci = this.clearInfo;

    // Hard 4 KB packet budget guard
    let bytes = JSON.stringify({ t: 'snap', d: snap }).length;
    if (bytes > 3950 && snap.pr.length > 20) { snap.pr = snap.pr.slice(0, 20); bytes = JSON.stringify({ t: 'snap', d: snap }).length; }
    if (bytes > 3950 && snap.sd.length > 24) { snap.sd = snap.sd.slice(0, 24); bytes = JSON.stringify({ t: 'snap', d: snap }).length; }
    if (bytes > 3950 && snap.en.length > 20) { snap.en = snap.en.slice(0, 20); bytes = JSON.stringify({ t: 'snap', d: snap }).length; }
    if (bytes > 3950 && snap.dl.length > 8)  { snap.dl = snap.dl.slice(-8);   bytes = JSON.stringify({ t: 'snap', d: snap }).length; }
    if (bytes > 3950 && snap.pr.length > 10) { snap.pr = snap.pr.slice(0, 10); bytes = JSON.stringify({ t: 'snap', d: snap }).length; }
    if (bytes > 3950 && snap.sd.length > 12) { snap.sd = snap.sd.slice(0, 12); }
    return snap;
  }

  applySnapshot(snap) {
    if (!snap) return false;
    const isNewSession = (snap.m != null && snap.m !== this.missionIdx) || (snap.rid != null && snap.rid !== this.resetId && snap.t <= 5);
    if (!isNewSession && snap.t <= this.lastSnapTick) {
      const sameTickClear = snap.t === this.lastSnapTick && !!((snap.fl || 0) & 8) && !this.missionCleared;
      if (!sameTickClear) return false;
    }

    if (isNewSession) {
      const p0v = this.players[0] ? this.players[0].vehicle : 'heli';
      this.reset(snap.m != null ? snap.m : 0, p0v, null, snap.sc || 0);
      this.resetId = snap.rid || this.resetId;
      this.lastSnapTick = -1;
      this.lastAppliedDeltaSeq = 0;
    }

    this.lastSnapTick = snap.t;
    this.tick = snap.t;
    this.time = snap.t * FIXED_DT;
    this.score = snap.sc || 0;
    this.combo = snap.cb || 1;
    this.progressPct = snap.pg || 0;
    if (snap.cp != null) this.checkpointY = snap.cp;
    this.blackoutTimer = snap.bo || 0;

    const fl = snap.fl || 0;
    const wasCleared = this.missionCleared;
    this.bossSpawned = !!(fl & 1);
    this.bossDefeated = !!(fl & 2);
    this.extractActive = !!(fl & 4);
    this.missionCleared = !!(fl & 8);
    this.miniBossSpawned = !!(fl & 16);
    this.miniBossDefeated = !!(fl & 32);

    const insideSet = new Set();
    for (const sp of (snap.pl || [])) {
      let p = this.players.find(pl => pl.slot === sp.s);
      if (!p) p = this.addPlayer(sp.s, sp.v, PLAYER_NAMES[sp.s]);
      const vDef = VEHICLES[sp.v] || VEHICLES.heli;
      const dx = sp.x - p.x, dy = sp.y - p.y;
      p.vehicle = sp.v;
      p.maxHp = vDef.maxHp;
      p.x = sp.x; p.y = sp.y;
      p.hullAngle = _unpackAng(sp.ha);
      p.aimAngle = _unpackAng(sp.aa);
      p.turretAngle = p.aimAngle;
      if (Math.hypot(dx, dy) > 0.5 && Math.hypot(dx, dy) < 120) {
        p.trackPhase = (p.trackPhase || 0) + dx * Math.cos(p.hullAngle) + dy * Math.sin(p.hullAngle);
      }
      p.recoilOffset = sp.rc || 0;
      p.hp = sp.hp; p.shield = sp.sh;
      p.alive = !!sp.al; p.respawnTimer = sp.rt || 0;
      p.specialCd = sp.scd || 0; p.specialCharges = sp.scg || 0;
      p.boostCd = sp.bcd || 0; p.boostTimer = sp.bt || 0;
      p.jumpZ = sp.jz || 0; p.weaponLv = sp.wl || 1; p.wingmen = sp.wm || 0;
      p.mods = sp.md || {};
      p.insideBuildingId = sp.ib || null;
      p.onPadId = sp.op || null;
      p.siegeMode = sp.sm || 0;
      p.heat = sp.ht || 0;
      p.overheatTimer = sp.oh || 0;
      p.locks = sp.lk || [];
      p.medalChain = sp.mc || 0;
      if (p.insideBuildingId) insideSet.add(p.insideBuildingId);
    }
    this.players = this.players.filter(pl => (snap.pl || []).some(sp => sp.s === pl.slot));

    for (const s of this.structures) {
      if (s.kind !== 'drive_through' || s.destroyed) continue;
      s.roofAlpha = insideSet.has(s.id) ? 0.14 : 1.0;
    }

    this.enemies = (snap.en || []).map(arr => {
      const tp = ENEMY_TYPE_LIST[arr[1]] || 'jeep';
      const t = ENEMY_TYPES[tp] || ENEMY_TYPES.jeep;
      const subsSpec = (t.isBoss || t.isMiniBoss) && BOSS_SUBSYSTEMS[t.id] ? BOSS_SUBSYSTEMS[t.id] : null;
      const ang = _unpackAng(arr[4]);
      const tur = _unpackAng(arr[5]);
      const subsHp = arr[11] || null;
      return {
        id: arr[0], type: tp, x: arr[2], y: arr[3],
        angle: ang, hullAngle: ang, turretAngle: tur,
        hp: arr[6], maxHp: t.hp,
        stunTimer: (arr[7] || 0) / 10,
        radius: t.radius, isAir: t.isAir, isBoss: !!t.isBoss, isMiniBoss: !!t.isMiniBoss,
        hitFlash: 0, rotorAngle: this.time * 18,
        paintTimer: (arr[8] || 0) / 10,
        paintedBy: arr[9] != null ? arr[9] : -1,
        ventOpen: !!arr[10],
        subsystems: subsSpec && subsHp ? subsSpec.map((sb, idx) => ({
          id: sb.id, name: sb.name, ox: sb.ox, oy: sb.oy,
          hp: subsHp[idx] != null ? subsHp[idx] : 0, maxHp: sb.hp,
          destroyed: (subsHp[idx] || 0) <= 0,
        })) : null,
      };
    });

    const projs = (snap.pr || []).map(arr => {
      const kind = PROJ_KINDS[arr[5]] || 'bullet';
      const defR = kind === 'shell' ? 7 : (kind === 'missile' ? 7 : (kind === 'siege_shell' ? 10 : 5));
      return {
        fromPlayer: true,
        x: arr[0], y: arr[1], vx: arr[2], vy: arr[3],
        radius: defR,
        color: PROJ_COLORS[arr[4]] || '#fde047',
        kind,
      };
    });
    for (const m of (snap.mt || [])) {
      const [id, ownerSlot, sx, sy, tx, ty, ticksLeft, flightTicks, splashR, peakH] = m;
      const ft = Math.max(1, flightTicks || 30);
      const u = clamp(1 - (ticksLeft / ft), 0, 1);
      const pH = peakH || 95;
      projs.push({
        id, ownerSlot, fromPlayer: true,
        isMortar: true, groundOnly: true, kind: 'mortar',
        startX: sx, startY: sy, sx, sy,
        targetX: tx, targetY: ty, tx, ty,
        flightTicks: ft, arcT: u, u,
        peakH: pH, peakZ: pH,
        x: sx + (tx - sx) * u,
        y: sy + (ty - sy) * u,
        z: 4 * pH * u * (1 - u),
        vx: 0, vy: 0,
        radius: 10, splash: splashR || 120, splashR: splashR || 120, blastR: splashR || 120,
        color: '#fb923c',
      });
    }
    this.projectiles = projs;

    this.pickups = (snap.pk || []).map(arr => ({
      id: arr[0], type: arr[1], x: arr[2], y: arr[3],
      life: 20, bob: this.time * 4,
    }));

    this.mines = (snap.mn || []).map(arr => ({
      id: arr[0], ownerSlot: arr[1], x: arr[2], y: arr[3], armed: !!arr[4], life: 10,
    }));

    const structById = new Map(this.structures.map(s => [s.id, s]));
    for (const sd of (snap.sd || [])) {
      const s = structById.get(sd[0]);
      if (!s) continue;
      s.hp = sd[1];
      s.stage = sd[2];
      s.destroyed = !!sd[3];
    }

    for (const dt of (snap.dt || [])) {
      const s = structById.get(dt[0]);
      if (!s) continue;
      s.breaches = (dt[1] || []).map(pt => ({ x: pt[0], y: pt[1], r: 26 }));
      const mask = dt[2] || 0;
      for (let i = 0; i < s.interiorProps.length; i++) {
        if (mask & (1 << i)) s.interiorProps[i].destroyed = true;
      }
    }

    const bridgeById = new Map(this.bridges.map(b => [b.id, b]));
    for (const bg of (snap.bg || [])) {
      const b = bridgeById.get(bg[0]);
      if (!b) continue;
      b.hp = bg[1];
      b.state = bg[2] ? 'ford' : 'intact';
    }

    for (const sl of this.searchlights) sl.disabledTimer = 0;
    for (const sld of (snap.sl || [])) {
      const sl = this.searchlights.find(x => x.id === sld[0]);
      if (sl) sl.disabledTimer = sld[1];
    }

    const treeById = new Map(this.trees.map(tr => [tr.id, tr]));
    let gotClearDelta = false;
    for (const d of (snap.dl || [])) {
      if (d.seq <= this.lastAppliedDeltaSeq) continue;
      this.lastAppliedDeltaSeq = d.seq;
      if (d.k === 'st') {
        const s = structById.get(d.id);
        if (s) {
          s.hp = d.hp; s.stage = d.st; s.destroyed = !!d.d;
          if (d.fd) s.fallDir = d.fd;
          if (d.gap) s.gap = d.gap;
        }
      } else if (d.k === 'br') {
        const s = structById.get(d.id);
        if (s && s.breaches.length < 16) s.breaches.push({ x: d.x, y: d.y, r: d.r });
      } else if (d.k === 'ip') {
        const s = structById.get(d.id);
        if (s && s.interiorProps[d.idx]) s.interiorProps[d.idx].destroyed = true;
      } else if (d.k === 'tr') {
        const tr = treeById.get(d.id);
        if (tr) tr.crushed = true;
      } else if (d.k === 'bg') {
        const b = bridgeById.get(d.id);
        if (b) { b.hp = d.hp; b.state = d.st ? 'ford' : 'intact'; }
      } else if (d.k === 'bo') {
        this.emitFx({ kind: 'blackout', x: d.x, y: d.y, r: d.r, dur: d.dur });
      } else if (d.k === 'cp') {
        this.checkpointY = d.y;
      } else if (d.k === 'to') {
        this.events.push({ type: 'toast', data: d.v });
      } else if (d.k === 'sf') {
        this.events.push({ type: 'sfx', data: d.v });
      } else if (d.k === 'sc') {
        const scEv = { seq: ++this.scarSeq, kind: d.kind, x: d.x, y: d.y, r: d.r || 0, w: d.w || 0, h: d.h || 0, dir: d.dir || null };
        this.scarEvents.push(scEv);
        this.scarLog.push(scEv);
        if (this.scarLog.length > DESTRUCTION_CFG.scarLogCap) {
          const dropIdx = this.scarLog.findIndex(st => st.kind === 'scorch');
          this.scarLog.splice(dropIdx !== -1 ? dropIdx : 0, 1);
        }
      } else if (d.k === 'mc') {
        gotClearDelta = true;
        this.clearInfo = { missionIdx: d.m, bonus: d.b, score: d.sc };
        this.events.push({ type: 'mission_clear', data: this.clearInfo });
      }
    }

    if (this.missionCleared && !wasCleared && !gotClearDelta) {
      const ci = snap.ci || { missionIdx: this.missionIdx, bonus: 1500 * this.mission.num, score: this.score };
      this.clearInfo = ci;
      this.events.push({ type: 'mission_clear', data: ci });
    }
    return true;
  }
}
