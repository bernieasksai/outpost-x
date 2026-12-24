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

function generateMissionMap(missionIdx = 0, seedOverride = null) {
  const mission = MISSIONS[missionIdx] || MISSIONS[0];
  const seed = seedOverride != null ? seedOverride : mission.seed;
  const rng = makeRng(seed);

  const structures = [];
  const pads = [];
  const landmarks = [];
  const roads = [];
  const concreteZones = [];
  const waterZones = [];
  const trees = [];
  const searchlights = [];
  const encounters = []; // { id, triggerY, triggered, enemies: [{type, x, y}] }

  let nextId = 1;
  let nextTreeId = 1;

  function addStruct(s) {
    const obj = Object.assign({
      id: nextId++,
      kind: 'solid',     // 'crushable' | 'wall' | 'solid' | 'drive_through' | 'explosive'
      sub: 'barracks',
      tag: null,         // 'radar' | 'factory' | 'silo' | 'hq'
      x: 0, y: 0, w: 80, h: 80,
      extH: 22,          // 2.5D south-facing facade height
      hp: 200, maxHp: 200,
      destroyed: false,
      stage: 0,
      collapseT: 0,
      fallDir: null,
      gap: null,
      protected: false,
      isTower: false,
      roofAlpha: 1,
      breaches: [],      // { x, y, r }
      interiorProps: [], // { x, y, kind: 'crate'|'barrel', destroyed }
      dropTier: 1,
      label: '',
      blastR: 0,
      blastDmg: 0,
      neonColor: mission.accent,
    }, s);
    obj.maxHp = obj.hp;
    if (s.protected === undefined) obj.protected = (obj.kind === 'drive_through');
    if (s.isTower === undefined) obj.isTower = (obj.sub === 'radar' || obj.sub === 'guard_tower');
    structures.push(obj);
    return obj;
  }

  function addDriveThrough(x, y, w, h, label, sub = 'warehouse') {
    const props = [];
    const cols = Math.max(2, Math.floor((w - 50) / 58));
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
      extH: 26,
      hp: 440,
      dropTier: 2,
      label: label || 'DRIVE-THRU HANGAR',
      interiorProps: props,
    });
  }

  function addWallRow(x, y, count, horizontal, segLen = 78, thick = 28, hp = 165) {
    for (let i = 0; i < count; i++) {
      addStruct({
        kind: 'wall',
        sub: 'concrete',
        x: horizontal ? x + i * (segLen + 2) : x,
        y: horizontal ? y : y + i * (segLen + 2),
        w: horizontal ? segLen : thick,
        h: horizontal ? thick : segLen,
        extH: 18,
        hp,
      });
    }
  }

  function addCrushable(x, y, w, h, sub) {
    addStruct({
      kind: 'crushable',
      sub,
      x, y, w, h,
      extH: 8,
      hp: sub === 'brick' ? 45 : 26,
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
      extH: isSilo ? 20 : 8,
      hp: isSilo ? 95 : 20,
      blastR: isSilo ? 220 : 125,
      blastDmg: isSilo ? 160 : 95,
      dropTier: isSilo ? 2 : 0,
      label: isSilo ? 'FUEL SILO' : '',
    });
  }

  function addTransformer(x, y, label = 'POWER TRANSFORMER') {
    return addStruct({
      kind: 'explosive',
      sub: 'transformer',
      tag: 'transformer',
      x, y,
      w: 54, h: 54,
      extH: 18,
      hp: 70,
      blastR: 110,
      blastDmg: 60,
      blackoutR: DESTRUCTION_CFG.transformerBlackoutR,
      blackoutDur: DESTRUCTION_CFG.transformerStunDur,
      dropTier: 1,
      label,
      neonColor: '#38bdf8',
    });
  }

  function addTreeCluster(cx, cy, count, spread = 90) {
    for (let i = 0; i < count; i++) {
      const a = rng() * Math.PI * 2;
      const d = rng() * spread;
      const tx = Math.max(60, Math.min(WORLD_W - 60, Math.round(cx + Math.cos(a) * d)));
      const ty = Math.max(120, Math.min(WORLD_H - 180, Math.round(cy + Math.sin(a) * d)));
      trees.push({
        id: nextTreeId++,
        x: tx, y: ty,
        r: 18 + Math.floor(rng() * 10),
        crushed: false,
        burning: 0,
        phase: rng() * Math.PI * 2,
      });
    }
  }

  function addEncounter(triggerY, enemies) {
    encounters.push({ id: encounters.length + 1, triggerY, triggered: false, enemies });
  }

  // ===== SHARED CORRIDOR SPINE & CHECKPOINT PADS =====
  // Central vertical assault highway from beachhead/entry to north boss arena
  roads.push({ x: 720, y: 180, w: 160, h: 5260, dir: 'v' });
  // Cross-corridor tactical access roads
  roads.push({ x: 180, y: 4520, w: 1240, h: 86, dir: 'h' });
  roads.push({ x: 180, y: 2940, w: 1240, h: 86, dir: 'h' });
  roads.push({ x: 180, y: 1420, w: 1240, h: 86, dir: 'h' });

  // Concrete staging zones: Start Base (south), Mid Checkpoints, North Boss & Extraction Plaza
  concreteZones.push({ x: 520, y: 5120, w: 560, h: 320, border: '#22c55e' });
  concreteZones.push({ x: 300, y: 160, w: 1000, h: 760, border: mission.accent });

  // Supply / Swap Pads + Extraction Pad
  pads.push({ id: 1, x: 800, y: 5300, r: 62, name: 'DROP ZONE PAD', isExtract: false });
  pads.push({ id: 2, x: 800, y: 3820, r: 56, name: 'CHECKPOINT ALPHA', isExtract: false });
  pads.push({ id: 3, x: 800, y: 2040, r: 56, name: 'CHECKPOINT BRAVO', isExtract: false });
  pads.push({ id: 4, x: 800, y: 260,  r: 68, name: 'EXTRACTION PAD', isExtract: true });

  // =========================================================================
  // MISSION 1: BLACKWATER LANDING (Night-Ops Coastal Beachhead & Harbor)
  // =========================================================================
  if (missionIdx === 0) {
    // Southern dark surf shoreline
    waterZones.push({ x: 0, y: 5450, w: WORLD_W, h: 150, bridges: [], surfSouth: true });
    // Coastal river with twin armored bridges
    waterZones.push({ x: 0, y: 3440, w: WORLD_W, h: 140, bridges: [{ x: 280, w: 130 }, { x: 720, w: 160 }, { x: 1190, w: 130 }] });
    // Harbor dock canal
    waterZones.push({ x: 0, y: 1680, w: WORLD_W, h: 120, bridges: [{ x: 710, w: 180 }, { x: 1210, w: 120 }] });

    landmarks.push({ name: 'BLACKWATER BEACHHEAD', x: 800, y: 5040 });
    landmarks.push({ name: 'BOAT SHED FLANK', x: 420, y: 4560 });
    landmarks.push({ name: 'RIVER BRIDGEHEAD', x: 800, y: 3360 });
    landmarks.push({ name: 'HARBOR TOWN', x: 800, y: 2480 });
    landmarks.push({ name: 'COASTAL RADAR ARRAY', x: 1220, y: 1340 });
    landmarks.push({ name: 'HARBOR COMMAND', x: 800, y: 680 });

    // Immediate near-spawn beachhead barricades & Drive-Thru Boat Shed
    addCrushable(620, 4960, 66, 22, 'sandbag');
    addCrushable(700, 4960, 66, 22, 'sandbag');
    addCrushable(840, 4960, 66, 22, 'sandbag');
    addCrushable(920, 4960, 66, 22, 'sandbag');
    addCrushable(640, 4880, 32, 32, 'crate');
    addCrushable(920, 4880, 32, 32, 'crate');
    addExplosive(760, 4860, 'barrel');
    addExplosive(810, 4860, 'barrel');

    // Drive-Thru Boat Hangars right ahead on both flanks (clear exit lanes!)
    addDriveThrough(260, 4660, 260, 155, 'BOAT HANGAR W', 'hangar');
    addDriveThrough(1080, 4660, 260, 155, 'BOAT HANGAR E', 'hangar');
    addStruct({ kind: 'solid', sub: 'guard_tower', x: 600, y: 4680, w: 68, h: 68, hp: 185, label: 'BEACH TOWER' });
    addStruct({ kind: 'solid', sub: 'guard_tower', x: 930, y: 4680, w: 68, h: 68, hp: 185, label: 'BEACH TOWER' });

    // Pre-river town & barricades
    addWallRow(480, 4160, 3, true, 76, 26, 150);
    addWallRow(900, 4160, 3, true, 76, 26, 150);
    addStruct({ kind: 'solid', sub: 'barracks', x: 250, y: 4040, w: 150, h: 96, hp: 230, label: 'SHORE BARRACKS' });
    addStruct({ kind: 'solid', sub: 'barracks', x: 1180, y: 4040, w: 150, h: 96, hp: 230, label: 'COASTAL DEPOT' });
    addExplosive(560, 4080, 'barrel');
    addExplosive(594, 4080, 'barrel');
    addExplosive(1020, 4080, 'barrel');

    // North of River — Harbor Town with Drive-Thru Cargo Sheds
    addDriveThrough(240, 2720, 270, 160, 'HARBOR SHED W', 'warehouse');
    addDriveThrough(1090, 2720, 270, 160, 'HARBOR SHED E', 'warehouse');
    addStruct({ kind: 'solid', sub: 'radar', tag: 'radar', x: 420, y: 2340, w: 112, h: 112, hp: 260, dropTier: 2, label: 'WEST RADAR' });
    addStruct({ kind: 'solid', sub: 'factory', tag: 'factory', x: 1060, y: 2320, w: 165, h: 125, hp: 360, dropTier: 3, label: 'DOCK MOTOR POOL' });
    addExplosive(620, 2380, 'silo', 'silo');
    addExplosive(940, 2380, 'silo', 'silo');
    addCrushable(560, 2660, 62, 18, 'fence');
    addCrushable(980, 2660, 62, 18, 'fence');

    // North of Harbor Canal — Radar Array & Command Approaches
    addDriveThrough(260, 1180, 250, 155, 'DOCK GARAGE', 'garage');
    addStruct({ kind: 'solid', sub: 'radar', tag: 'radar', x: 1120, y: 1200, w: 116, h: 116, hp: 280, dropTier: 2, label: 'HARBOR RADAR' });
    addWallRow(480, 1020, 3, true, 78, 26, 170);
    addWallRow(900, 1020, 3, true, 78, 26, 170);
    addStruct({ kind: 'solid', sub: 'hq', tag: 'hq', x: 420, y: 560, w: 155, h: 115, hp: 380, dropTier: 3, label: 'HARBOR BUNKER' });
    addStruct({ kind: 'solid', sub: 'barracks', x: 1030, y: 560, w: 145, h: 105, hp: 300, dropTier: 2, label: 'AIR CONTROL' });
    addExplosive(620, 620, 'silo', 'silo');
    addExplosive(920, 620, 'silo', 'silo');

    // Coastal dark pine clusters
    addTreeCluster(150, 5000, 7, 85);
    addTreeCluster(1440, 4950, 7, 85);
    addTreeCluster(150, 3850, 8, 90);
    addTreeCluster(1440, 3820, 8, 90);
    addTreeCluster(150, 2240, 8, 90);
    addTreeCluster(1440, 2180, 8, 90);

    // Harbor lighthouse / searchlights
    searchlights.push({ x: 380, y: 1620, baseAngle: Math.PI * 0.55, sweepRange: 0.7, speed: 0.9, len: 380, width: 120, color: '#38bdf8' });
    searchlights.push({ x: 1220, y: 920, baseAngle: Math.PI * 0.65, sweepRange: 0.75, speed: 1.1, len: 420, width: 130, color: '#fde047' });

    // Corridor Encounters
    addEncounter(5250, [
      { type: 'jeep', x: 660, y: 4820 }, { type: 'jeep', x: 940, y: 4820 },
      { type: 'aa', x: 560, y: 4540 }, { type: 'aa', x: 1040, y: 4540 },
    ]);
    addEncounter(4450, [
      { type: 'tank', x: 620, y: 4000 }, { type: 'tank', x: 980, y: 4000 },
      { type: 'jeep', x: 800, y: 3920 }, { type: 'bunker', x: 700, y: 3650 },
    ]);
    addEncounter(3650, [
      { type: 'gunship', x: 500, y: 3180 }, { type: 'gunship', x: 1100, y: 3180 },
      { type: 'tank', x: 800, y: 3100 }, { type: 'convoy', x: 260, y: 2980 },
    ]);
    addEncounter(2850, [
      { type: 'aa', x: 560, y: 2440 }, { type: 'bunker', x: 1020, y: 2440 },
      { type: 'walker', x: 800, y: 2260 }, { type: 'jeep', x: 620, y: 2180 },
    ]);
    addEncounter(1950, [
      { type: 'tank', x: 640, y: 1480 }, { type: 'gunship', x: 960, y: 1480 },
      { type: 'aa', x: 540, y: 1120 }, { type: 'bunker', x: 1060, y: 1120 },
    ]);
  }

  // =========================================================================
  // MISSION 2: SCORCHED REFINERY (Industrial Fuel Canyon & Wall Chokepoints)
  // =========================================================================
  else if (missionIdx === 1) {
    // Cooling / slag canal with heavy steel bridges
    waterZones.push({ x: 0, y: 3160, w: WORLD_W, h: 120, bridges: [{ x: 320, w: 120 }, { x: 710, w: 180 }, { x: 1160, w: 120 }] });

    landmarks.push({ name: 'REFINERY APPROACH', x: 800, y: 5020 });
    landmarks.push({ name: 'CHOKEPOINT WALL ALPHA', x: 800, y: 4220 });
    landmarks.push({ name: 'FUEL PIPELINE CANYON', x: 800, y: 2620 });
    landmarks.push({ name: 'MOTOR POOL FLANK', x: 360, y: 1840 });
    landmarks.push({ name: 'GOLIATH PROVING GROUND', x: 800, y: 700 });

    // Near-spawn barricades & Drive-Thru Pump House
    addCrushable(640, 4960, 70, 20, 'brick');
    addCrushable(890, 4960, 70, 20, 'brick');
    addDriveThrough(240, 4640, 265, 160, 'PUMP HOUSE W', 'warehouse');
    addDriveThrough(1095, 4640, 265, 160, 'PUMP HOUSE E', 'warehouse');

    // Chokepoint 1: Multi-layer reinforced concrete wall across highway (blast through OR flank via Drive-Thru Motor Pools!)
    addWallRow(520, 4240, 7, true, 78, 28, 175);
    addWallRow(560, 4160, 6, true, 78, 28, 175);
    addDriveThrough(180, 4120, 260, 170, 'WEST MOTOR POOL', 'hangar');
    addDriveThrough(1160, 4120, 260, 170, 'EAST MOTOR POOL', 'hangar');
    addExplosive(740, 4200, 'barrel');
    addExplosive(776, 4200, 'barrel');
    addExplosive(812, 4200, 'barrel');

    // Chain-reaction Fuel Silo Canyon!
    for (let row = 0; row < 3; row++) {
      const sy = 2740 - row * 190;
      addExplosive(440, sy, 'silo', 'silo');
      addExplosive(530, sy + 20, 'barrel');
      addExplosive(566, sy + 20, 'barrel');
      addExplosive(1090, sy, 'silo', 'silo');
      addExplosive(1020, sy + 20, 'barrel');
      addExplosive(984, sy + 20, 'barrel');
    }
    addStruct({ kind: 'solid', sub: 'factory', tag: 'factory', x: 220, y: 2420, w: 165, h: 130, hp: 380, dropTier: 3, label: 'CRACKING PLANT' });
    addStruct({ kind: 'solid', sub: 'factory', tag: 'factory', x: 1210, y: 2420, w: 165, h: 130, hp: 380, dropTier: 3, label: 'REFINERY CORE' });

    // Chokepoint 2 + Drive-Thru Tank Bays
    addWallRow(480, 1740, 8, true, 78, 28, 190);
    addDriveThrough(170, 1660, 265, 165, 'ARMOR BAY W', 'garage');
    addDriveThrough(1165, 1660, 265, 165, 'ARMOR BAY E', 'garage');
    addExplosive(620, 1680, 'silo', 'silo');
    addExplosive(920, 1680, 'silo', 'silo');

    // Boss Arena perimeter cover
    addStruct({ kind: 'solid', sub: 'guard_tower', x: 380, y: 920, w: 68, h: 68, hp: 220, label: 'FLAK TOWER' });
    addStruct({ kind: 'solid', sub: 'guard_tower', x: 1150, y: 920, w: 68, h: 68, hp: 220, label: 'FLAK TOWER' });
    addExplosive(480, 660, 'silo', 'silo');
    addExplosive(1050, 660, 'silo', 'silo');

    // Scorched flank trees
    addTreeCluster(120, 4900, 6, 70);
    addTreeCluster(1470, 4900, 6, 70);
    addTreeCluster(120, 3550, 6, 75);
    addTreeCluster(1470, 3550, 6, 75);

    searchlights.push({ x: 400, y: 4160, baseAngle: Math.PI * 0.5, sweepRange: 0.65, speed: 1.0, len: 360, width: 120, color: '#fb923c' });
    searchlights.push({ x: 1200, y: 1700, baseAngle: Math.PI * 0.5, sweepRange: 0.7, speed: 1.15, len: 400, width: 130, color: '#fb923c' });

    addEncounter(5250, [
      { type: 'tank', x: 640, y: 4780 }, { type: 'jeep', x: 960, y: 4780 },
      { type: 'bunker', x: 600, y: 4320 }, { type: 'bunker', x: 1000, y: 4320 },
    ]);
    addEncounter(4350, [
      { type: 'tank', x: 700, y: 3940 }, { type: 'tank', x: 900, y: 3940 },
      { type: 'walker', x: 800, y: 3620 }, { type: 'aa', x: 520, y: 3420 },
    ]);
    addEncounter(3450, [
      { type: 'gunship', x: 560, y: 2980 }, { type: 'gunship', x: 1040, y: 2980 },
      { type: 'convoy', x: 240, y: 2980 }, { type: 'tank', x: 800, y: 2660 },
    ]);
    addEncounter(2550, [
      { type: 'walker', x: 620, y: 2220 }, { type: 'walker', x: 980, y: 2220 },
      { type: 'bunker', x: 600, y: 1840 }, { type: 'bunker', x: 1000, y: 1840 },
    ]);
    addEncounter(1750, [
      { type: 'tank', x: 620, y: 1340 }, { type: 'tank', x: 980, y: 1340 },
      { type: 'gunship', x: 800, y: 1220 }, { type: 'aa', x: 460, y: 1020 }, { type: 'aa', x: 1140, y: 1020 },
    ]);
  }

  // =========================================================================
  // MISSION 3: IRON CITADEL (Blackout Fortress & Sweeping Searchlights)
  // =========================================================================
  else {
    // Fortified moat channel
    waterZones.push({ x: 0, y: 2380, w: WORLD_W, h: 126, bridges: [{ x: 300, w: 125 }, { x: 705, w: 190 }, { x: 1175, w: 125 }] });

    landmarks.push({ name: 'CITADEL OUTER GATE', x: 800, y: 4980 });
    landmarks.push({ name: 'SEARCHLIGHT KILLBOX', x: 800, y: 3820 });
    landmarks.push({ name: 'WEAPONS HANGAR ROW', x: 800, y: 2920 });
    landmarks.push({ name: 'INNER MOAT DEFENSE', x: 800, y: 2280 });
    landmarks.push({ name: 'DREADNOUGHT CITADEL', x: 800, y: 720 });

    // Outer Gate fortifications + Neon Weapons Hangars
    addWallRow(480, 4840, 3, true, 78, 28, 190);
    addWallRow(900, 4840, 3, true, 78, 28, 190);
    addDriveThrough(210, 4560, 270, 165, 'WEAPONS BAY W', 'hangar');
    addDriveThrough(1120, 4560, 270, 165, 'WEAPONS BAY E', 'hangar');
    addCrushable(660, 4920, 66, 20, 'sandbag');
    addCrushable(870, 4920, 66, 20, 'sandbag');

    // Killbox Sector with Searchlight Towers & Radar
    addStruct({ kind: 'solid', sub: 'radar', tag: 'radar', x: 340, y: 3680, w: 118, h: 118, hp: 310, dropTier: 2, label: 'CITADEL RADAR W' });
    addStruct({ kind: 'solid', sub: 'radar', tag: 'radar', x: 1140, y: 3680, w: 118, h: 118, hp: 310, dropTier: 2, label: 'CITADEL RADAR E' });
    addWallRow(520, 3440, 7, true, 78, 28, 195);
    addExplosive(560, 3520, 'barrel');
    addExplosive(1010, 3520, 'barrel');

    // Weapons Hangar Row (double Drive-Thru complexes!)
    addDriveThrough(200, 2720, 280, 170, 'NEON HANGAR ALPHA', 'hangar');
    addDriveThrough(1120, 2720, 280, 170, 'NEON HANGAR BETA', 'hangar');
    addStruct({ kind: 'solid', sub: 'factory', tag: 'factory', x: 520, y: 2680, w: 155, h: 120, hp: 410, dropTier: 3, label: 'MECH FOUNDRY' });
    addStruct({ kind: 'solid', sub: 'factory', tag: 'factory', x: 925, y: 2680, w: 155, h: 120, hp: 410, dropTier: 3, label: 'DRONE FACTORY' });

    // North of Moat — Inner Citadel Fortress
    addDriveThrough(220, 1480, 265, 160, 'CITADEL ARMORY W', 'warehouse');
    addDriveThrough(1115, 1480, 265, 160, 'CITADEL ARMORY E', 'warehouse');
    addWallRow(480, 1260, 3, true, 78, 28, 210);
    addWallRow(900, 1260, 3, true, 78, 28, 210);
    addStruct({ kind: 'solid', sub: 'hq', tag: 'hq', x: 350, y: 600, w: 165, h: 125, hp: 460, dropTier: 3, label: 'CITADEL CORE W' });
    addStruct({ kind: 'solid', sub: 'hq', tag: 'hq', x: 1085, y: 600, w: 165, h: 125, hp: 460, dropTier: 3, label: 'CITADEL CORE E' });
    addExplosive(560, 680, 'silo', 'silo');
    addExplosive(970, 680, 'silo', 'silo');

    // Dramatic sweeping searchlight cones across the blackout complex!
    // Mission 3 Power Transformers: destroying blacks out nearby searchlights & stuns turrets within 420px for 6s
    addTransformer(420, 4680, 'SW TRANSFORMER');
    addTransformer(1126, 4680, 'SE TRANSFORMER');
    addTransformer(450, 3680, 'NW TRANSFORMER');
    addTransformer(1096, 3680, 'NE TRANSFORMER');

    searchlights.push({ x: 360,  y: 4720, baseAngle: Math.PI * 0.35, sweepRange: 0.75, speed: 1.0,  len: 440, width: 135, color: '#38bdf8' });
    searchlights.push({ x: 1240, y: 4720, baseAngle: Math.PI * 0.65, sweepRange: 0.75, speed: 1.1,  len: 440, width: 135, color: '#f43f5e' });
    searchlights.push({ x: 400,  y: 3740, baseAngle: Math.PI * 0.30, sweepRange: 0.85, speed: 1.2,  len: 480, width: 145, color: '#facc15' });
    searchlights.push({ x: 1200, y: 3740, baseAngle: Math.PI * 0.70, sweepRange: 0.85, speed: 1.05, len: 480, width: 145, color: '#38bdf8' });
    searchlights.push({ x: 420,  y: 1240, baseAngle: Math.PI * 0.35, sweepRange: 0.8,  speed: 1.25, len: 460, width: 140, color: '#f43f5e' });
    searchlights.push({ x: 1180, y: 1240, baseAngle: Math.PI * 0.65, sweepRange: 0.8,  speed: 1.15, len: 460, width: 140, color: '#38bdf8' });

    addTreeCluster(110, 4200, 6, 65);
    addTreeCluster(1485, 4200, 6, 65);

    addEncounter(5250, [
      { type: 'tank', x: 640, y: 4720 }, { type: 'tank', x: 960, y: 4720 },
      { type: 'aa', x: 540, y: 4420 }, { type: 'aa', x: 1060, y: 4420 },
    ]);
    addEncounter(4350, [
      { type: 'walker', x: 620, y: 3920 }, { type: 'walker', x: 980, y: 3920 },
      { type: 'gunship', x: 800, y: 3680 }, { type: 'bunker', x: 620, y: 3520 }, { type: 'bunker', x: 980, y: 3520 },
    ]);
    addEncounter(3350, [
      { type: 'gunship', x: 520, y: 2960 }, { type: 'gunship', x: 1080, y: 2960 },
      { type: 'convoy', x: 240, y: 2980 }, { type: 'walker', x: 800, y: 2560 },
    ]);
    addEncounter(2450, [
      { type: 'tank', x: 580, y: 2140 }, { type: 'tank', x: 1020, y: 2140 },
      { type: 'bunker', x: 620, y: 1840 }, { type: 'bunker', x: 980, y: 1840 },
    ]);
    addEncounter(1750, [
      { type: 'walker', x: 600, y: 1360 }, { type: 'walker', x: 1000, y: 1360 },
      { type: 'gunship', x: 540, y: 1120 }, { type: 'gunship', x: 1060, y: 1120 },
    ]);
  }

  // Normalize bridges: central spine bridges are indestructible; flank bridges collapse into 0.55x shallow fords
  const bridges = [];
  let nextBridgeId = 1;
  for (let wi = 0; wi < waterZones.length; wi++) {
    const wz = waterZones[wi];
    const brList = wz.bridges || [];
    for (let bi = 0; bi < brList.length; bi++) {
      const b = brList[bi];
      const isSpine = (b.x <= 800 && b.x + b.w >= 720);
      const hp = isSpine ? 99999 : (260 + missionIdx * 20);
      b.id = nextBridgeId++;
      b.waterIdx = wi;
      b.y = wz.y;
      b.h = wz.h;
      b.spine = isSpine;
      b.hp = hp;
      b.maxHp = hp;
      b.state = 'intact'; // 'intact' | 'ford'
      bridges.push(b);
    }
  }

  for (let si = 0; si < searchlights.length; si++) {
    searchlights[si].id = si + 1;
    searchlights[si].disabledTimer = 0;
  }

  return {
    mission,
    missionIdx,
    seed,
    structures,
    pads,
    landmarks,
    roads,
    concreteZones,
    waterZones,
    bridges,
    trees,
    searchlights,
    encounters,
  };
}
