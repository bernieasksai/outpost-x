'use strict';

function makeRng(seed) {
  let a = (seed >>> 0) || 0x9e3779b9;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateBattlefield(seed = 1337) {
  const rng = makeRng(seed);
  const structures = [];
  const pads = [];
  const landmarks = [];
  const roads = [];
  const waterZones = [];
  let nextId = 1;

  function addStruct(s) {
    const obj = Object.assign({
      id: nextId++,
      kind: 'solid',     // 'crushable' | 'wall' | 'solid' | 'drive_through' | 'explosive'
      sub: 'barracks',
      tag: null,         // 'radar' | 'factory' | 'silo' | 'hq'
      x: 0, y: 0, w: 80, h: 80,
      hp: 200, maxHp: 200,
      destroyed: false,
      roofAlpha: 1,
      breaches: [],      // { x, y, r }
      interiorProps: [], // for drive-through buildings: { x, y, kind: 'crate'|'barrel', destroyed }
      dropTier: 1,
      label: '',
      blastR: 0,
      blastDmg: 0,
    }, s);
    obj.maxHp = obj.hp;
    structures.push(obj);
    return obj;
  }

  // Major road network (horizontal & vertical highways + ring road)
  roads.push({ x: 0, y: 1540, w: WORLD_W, h: 120, dir: 'h' });
  roads.push({ x: 1540, y: 0, w: 120, h: WORLD_H, dir: 'v' });
  // Perimeter tactical ring
  roads.push({ x: 460, y: 500, w: 2280, h: 76, dir: 'h' });
  roads.push({ x: 460, y: 2620, w: 2280, h: 76, dir: 'h' });
  roads.push({ x: 460, y: 500, w: 76, h: 2196, dir: 'v' });
  roads.push({ x: 2664, y: 500, w: 76, h: 2196, dir: 'v' });

  // Scenic canal / river channel in the north-west & south-east with road bridges
  waterZones.push({ x: 0, y: 1180, w: 1240, h: 96, bridgeX: 452, bridgeW: 92 });
  waterZones.push({ x: 1960, y: 1940, w: 1240, h: 96, bridgeX: 2656, bridgeW: 92 });

  // Landmarks
  landmarks.push({ name: 'ALLIED BASE', x: 520, y: 2660, color: '#22c55e' });
  landmarks.push({ name: 'COMMAND CITADEL', x: 1600, y: 1600, color: '#f97316' });
  landmarks.push({ name: 'FUEL DEPOT', x: 780, y: 760, color: '#ef4444' });
  landmarks.push({ name: 'RADAR ARRAY', x: 2420, y: 780, color: '#38bdf8' });
  landmarks.push({ name: 'MOTOR POOL', x: 2400, y: 2380, color: '#facc15' });
  landmarks.push({ name: 'SUPPLY DEPOT W', x: 840, y: 1740, color: '#a3e635' });
  landmarks.push({ name: 'SUPPLY DEPOT E', x: 2320, y: 1400, color: '#a3e635' });

  // Green Supply / Vehicle-Swap Pads
  pads.push({ id: 1, x: 500, y: 2660, r: 64, name: 'BASE HANGAR PAD' });
  pads.push({ id: 2, x: 1600, y: 2740, r: 58, name: 'SOUTH SUPPLY PAD' });
  pads.push({ id: 3, x: 1600, y: 440, r: 58, name: 'NORTH SUPPLY PAD' });
  pads.push({ id: 4, x: 320, y: 1600, r: 58, name: 'WEST FORWARD PAD' });

  // Helper to add a drive-through warehouse/hangar with interior crates & barrels
  function addDriveThrough(x, y, w, h, label, sub = 'warehouse') {
    const props = [];
    const cols = Math.max(2, Math.floor((w - 50) / 56));
    for (let i = 0; i < cols; i++) {
      const px = x + 38 + i * ((w - 76) / Math.max(1, cols - 1));
      const py = y + 36 + (i % 2) * (h - 72);
      props.push({
        x: Math.round(px),
        y: Math.round(py),
        kind: (i === 1) ? 'barrel' : 'crate',
        destroyed: false,
      });
    }
    return addStruct({
      kind: 'drive_through',
      sub,
      x, y, w, h,
      hp: 420,
      dropTier: 2,
      label: label || 'DRIVE-THRU HANGAR',
      interiorProps: props,
    });
  }

  // Helper to add a wall segment row
  function addWallRow(x, y, count, horizontal, segLen = 76, thick = 26, hp = 160) {
    for (let i = 0; i < count; i++) {
      addStruct({
        kind: 'wall',
        sub: 'concrete',
        x: horizontal ? x + i * (segLen + 2) : x,
        y: horizontal ? y : y + i * (segLen + 2),
        w: horizontal ? segLen : thick,
        h: horizontal ? thick : segLen,
        hp,
      });
    }
  }

  // Helper to add crushables (sandbags, fences, crates, low brick walls)
  function addCrushable(x, y, w, h, sub) {
    addStruct({
      kind: 'crushable',
      sub,
      x, y, w, h,
      hp: sub === 'brick' ? 45 : 28,
      dropTier: sub === 'crate' ? 1 : 0,
    });
  }

  function addExplosive(x, y, sub, tag = null) {
    const isSilo = sub === 'silo';
    addStruct({
      kind: 'explosive',
      sub,
      tag,
      x, y,
      w: isSilo ? 66 : 26,
      h: isSilo ? 66 : 26,
      hp: isSilo ? 95 : 20,
      blastR: isSilo ? 210 : 120,
      blastDmg: isSilo ? 150 : 90,
      dropTier: isSilo ? 2 : 0,
      label: isSilo ? 'FUEL SILO' : '',
    });
  }

  // ===== 1. NEAR-SPAWN PLAYGROUND (Allied Base East) =====
  // Immediate crushable sandbags/fences and a Drive-Through Warehouse right near spawn!
  addCrushable(680, 2560, 56, 22, 'sandbag');
  addCrushable(744, 2560, 56, 22, 'sandbag');
  addCrushable(680, 2720, 60, 16, 'fence');
  addCrushable(748, 2720, 60, 16, 'fence');
  addCrushable(820, 2600, 32, 32, 'crate');
  addCrushable(820, 2642, 32, 32, 'crate');
  addDriveThrough(900, 2400, 260, 160, 'FORWARD WAREHOUSE', 'warehouse');
  addExplosive(1210, 2400, 'barrel');
  addExplosive(1244, 2400, 'barrel');
  addWallRow(1190, 2530, 3, true, 72, 24, 150);

  // ===== 2. CENTRAL COMMAND CITADEL (1600, 1600) =====
  // Perimeter reinforced concrete walls with four wide road gaps
  addWallRow(1240, 1240, 3, true, 84, 28, 180);
  addWallRow(1700, 1240, 3, true, 84, 28, 180);
  addWallRow(1240, 1940, 3, true, 84, 28, 180);
  addWallRow(1700, 1940, 3, true, 84, 28, 180);
  addWallRow(1240, 1280, 3, false, 80, 28, 180);
  addWallRow(1240, 1690, 3, false, 80, 28, 180);
  addWallRow(1940, 1280, 3, false, 80, 28, 180);
  addWallRow(1940, 1690, 3, false, 80, 28, 180);

  // Citadel buildings
  addStruct({ kind: 'solid', sub: 'hq', tag: 'hq', x: 1350, y: 1340, w: 150, h: 120, hp: 440, dropTier: 3, label: 'COMMAND HQ' });
  addStruct({ kind: 'solid', sub: 'radar', tag: 'radar', x: 1710, y: 1340, w: 110, h: 110, hp: 280, dropTier: 2, label: 'CITADEL RADAR' });
  addDriveThrough(1320, 1710, 210, 150, 'CITADEL GARAGE', 'garage');
  addStruct({ kind: 'solid', sub: 'factory', tag: 'factory', x: 1700, y: 1710, w: 160, h: 130, hp: 380, dropTier: 3, label: 'ARMOR FACTORY' });
  addExplosive(1525, 1380, 'barrel');
  addExplosive(1558, 1380, 'barrel');
  addExplosive(1660, 1760, 'barrel');

  // ===== 3. FUEL DEPOT (North-West 780, 760) =====
  addWallRow(580, 600, 5, true, 80, 24, 150);
  addWallRow(580, 960, 5, true, 80, 24, 150);
  // Chain-reaction fuel silos & barrels!
  addExplosive(660, 680, 'silo', 'silo');
  addExplosive(760, 680, 'silo', 'silo');
  addExplosive(860, 680, 'silo', 'silo');
  addExplosive(710, 780, 'barrel');
  addExplosive(745, 780, 'barrel');
  addExplosive(780, 780, 'barrel');
  addExplosive(815, 780, 'barrel');
  addExplosive(660, 840, 'silo', 'silo');
  addExplosive(860, 840, 'silo', 'silo');
  addDriveThrough(1040, 690, 240, 155, 'FUEL LOADING BAY', 'warehouse');
  addCrushable(600, 760, 52, 22, 'sandbag');
  addCrushable(950, 760, 52, 22, 'sandbag');

  // ===== 4. RADAR ARRAY (North-East 2420, 780) =====
  addStruct({ kind: 'solid', sub: 'radar', tag: 'radar', x: 2280, y: 660, w: 115, h: 115, hp: 280, dropTier: 2, label: 'NORTH RADAR' });
  addStruct({ kind: 'solid', sub: 'radar', tag: 'radar', x: 2490, y: 810, w: 115, h: 115, hp: 280, dropTier: 2, label: 'EAST RADAR' });
  addStruct({ kind: 'solid', sub: 'guard_tower', x: 2180, y: 830, w: 64, h: 64, hp: 190, dropTier: 1, label: 'GUARD TOWER' });
  addStruct({ kind: 'solid', sub: 'barracks', x: 2270, y: 860, w: 140, h: 86, hp: 240, dropTier: 1, label: 'COMMS BARRACKS' });
  addWallRow(2160, 610, 5, true, 82, 24, 160);
  addCrushable(2430, 700, 32, 32, 'crate');
  addCrushable(2430, 740, 32, 32, 'crate');
  addExplosive(2420, 830, 'barrel');
  addExplosive(2454, 830, 'barrel');

  // ===== 5. ARMORED MOTOR POOL (South-East 2400, 2380) =====
  addDriveThrough(2140, 2180, 270, 165, 'MOTOR HANGAR A', 'hangar');
  addDriveThrough(2140, 2410, 270, 165, 'MOTOR HANGAR B', 'hangar');
  addStruct({ kind: 'solid', sub: 'factory', tag: 'factory', x: 2470, y: 2220, w: 165, h: 140, hp: 400, dropTier: 3, label: 'TANK FACTORY' });
  addStruct({ kind: 'solid', sub: 'barracks', x: 2470, y: 2420, w: 140, h: 96, hp: 250, dropTier: 2, label: 'CREW QUARTERS' });
  addCrushable(2060, 2240, 20, 64, 'fence');
  addCrushable(2060, 2320, 20, 64, 'fence');
  addCrushable(2060, 2400, 20, 64, 'fence');
  addExplosive(2430, 2350, 'barrel');
  addExplosive(2430, 2384, 'barrel');

  // ===== 6. SUPPLY WAREHOUSE DISTRICTS (West & East) =====
  addDriveThrough(680, 1710, 260, 160, 'WEST SUPPLY BAY', 'warehouse');
  addDriveThrough(680, 1940, 240, 150, 'CARGO SHED', 'garage');
  addStruct({ kind: 'solid', sub: 'barracks', x: 1000, y: 1740, w: 120, h: 95, hp: 220, dropTier: 1, label: 'DEPOT OFFICE' });
  addCrushable(960, 1890, 68, 20, 'brick');
  addCrushable(1038, 1890, 68, 20, 'brick');

  addDriveThrough(2180, 1260, 265, 160, 'EAST SUPPLY BAY', 'warehouse');
  addDriveThrough(2180, 1700, 245, 155, 'MUNITIONS BAY', 'hangar');
  addStruct({ kind: 'solid', sub: 'guard_tower', x: 2510, y: 1320, w: 66, h: 66, hp: 200, dropTier: 1, label: 'WATCHTOWER' });
  addExplosive(2480, 1440, 'silo', 'silo');
  addExplosive(2480, 1740, 'barrel');
  addExplosive(2514, 1740, 'barrel');

  // ===== 7. SCATTERED TACTICAL COVER, BARRICADES & OUTPOSTS =====
  const scatterSpots = [
    [1220, 740], [1820, 740], [1220, 2340], [1820, 2340],
    [1040, 1360], [2020, 1140], [980, 2180], [1880, 2120],
    [320, 960], [2840, 1100], [2820, 1780], [310, 2140],
  ];
  for (let i = 0; i < scatterSpots.length; i++) {
    const [sx, sy] = scatterSpots[i];
    if (i % 3 === 0) {
      addStruct({ kind: 'solid', sub: 'guard_tower', x: sx, y: sy, w: 60, h: 60, hp: 185, dropTier: 1, label: 'OUTPOST' });
      addCrushable(sx - 56, sy + 18, 48, 20, 'sandbag');
      addExplosive(sx + 70, sy + 18, 'barrel');
    } else if (i % 3 === 1) {
      addCrushable(sx, sy, 68, 20, 'brick');
      addCrushable(sx + 74, sy, 68, 20, 'brick');
      addCrushable(sx + 20, sy + 32, 32, 32, 'crate');
      addCrushable(sx + 60, sy + 32, 32, 32, 'crate');
    } else {
      addCrushable(sx, sy, 62, 16, 'fence');
      addCrushable(sx + 68, sy, 62, 16, 'fence');
      addExplosive(sx + 48, sy + 28, 'barrel');
      addExplosive(sx + 82, sy + 28, 'barrel');
    }
  }

  // Random extra crates/sandbags away from roads & pads
  for (let k = 0; k < 34; k++) {
    const rx = 240 + Math.floor(rng() * (WORLD_W - 480));
    const ry = 240 + Math.floor(rng() * (WORLD_H - 480));
    let blocked = false;
    for (const r of roads) {
      if (rx + 48 > r.x - 16 && rx < r.x + r.w + 16 && ry + 48 > r.y - 16 && ry < r.y + r.h + 16) {
        blocked = true; break;
      }
    }
    for (const p of pads) {
      if (Math.hypot(rx - p.x, ry - p.y) < p.r + 90) { blocked = true; break; }
    }
    for (const s of structures) {
      if (rx + 60 > s.x - 24 && rx < s.x + s.w + 24 && ry + 60 > s.y - 24 && ry < s.y + s.h + 24) {
        blocked = true; break;
      }
    }
    if (blocked) continue;
    const roll = rng();
    if (roll < 0.35) addCrushable(rx, ry, 32, 32, 'crate');
    else if (roll < 0.65) addCrushable(rx, ry, 54, 20, 'sandbag');
    else if (roll < 0.85) addCrushable(rx, ry, 62, 18, 'fence');
    else addExplosive(rx, ry, 'barrel');
  }

  return { seed, structures, pads, landmarks, roads, waterZones };
}
