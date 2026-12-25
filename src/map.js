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

  const worldW = mission.worldW || 2200;
  const worldH = mission.worldH || 10800;
  const CX = Math.round(worldW * 0.5);
  const startY = mission.startY || (worldH - 300);
  const extractY = mission.extractY || 260;
  const bossTriggerY = mission.bossTriggerY || 1380;
  const bossY = mission.bossY || 560;

  // 3-lane corridor bounds
  const spineHalf = worldW >= 2400 ? 420 : 380;
  const lanes = {
    west:   { x0: 0, x1: CX - spineHalf, cx: Math.round((CX - spineHalf) * 0.5) },
    center: { x0: CX - spineHalf, x1: CX + spineHalf, cx: CX },
    east:   { x0: CX + spineHalf, x1: worldW, cx: Math.round((CX + spineHalf + worldW) * 0.5) },
  };
  const westX = lanes.west.cx;
  const eastX = lanes.east.cx;

  const structures = [];
  const pads = [];
  const landmarks = [];
  const roads = [];
  const concreteZones = [];
  const waterZones = [];
  const trees = [];
  const searchlights = [];
  const encounters = [];
  const sectors = [];
  const hiddenMedals = [];

  let nextId = 1;
  let nextTreeId = 1;

  function addStruct(s) {
    const obj = Object.assign({
      id: nextId++,
      kind: 'solid',     // 'crushable' | 'wall' | 'solid' | 'drive_through' | 'explosive'
      sub: 'barracks',
      tag: null,         // 'radar' | 'factory' | 'silo' | 'hq' | 'transformer'
      x: 0, y: 0, w: 80, h: 80,
      extH: 22,
      hp: 200, maxHp: 200,
      destroyed: false,
      stage: 0,
      collapseT: 0,
      fallDir: null,
      gap: null,
      protected: false,
      isTower: false,
      roofAlpha: 1,
      breaches: [],
      interiorProps: [],
      dropTier: 1,
      medalDrop: null,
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

  function addCrushable(x, y, w, h, sub, medalDrop = null) {
    return addStruct({
      kind: 'crushable',
      sub,
      x, y, w, h,
      extH: 8,
      hp: sub === 'brick' ? 45 : 26,
      dropTier: sub === 'crate' ? 1 : 0,
      medalDrop,
    });
  }

  function addExplosive(x, y, sub, tag = null) {
    const isSilo = sub === 'silo';
    return addStruct({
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
      const tx = Math.max(60, Math.min(worldW - 60, Math.round(cx + Math.cos(a) * d)));
      const ty = Math.max(120, Math.min(worldH - 200, Math.round(cy + Math.sin(a) * d)));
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

  function addEncounter(triggerY, enemies, opts = null) {
    encounters.push(Object.assign({
      id: encounters.length + 1,
      triggerY,
      triggered: false,
      enemies,
    }, opts || {}));
  }

  function addHiddenMedal(x, y, type = 'medal_gold', inCrate = false) {
    if (inCrate) {
      addCrushable(x - 16, y - 16, 32, 32, 'crate', type);
    } else {
      hiddenMedals.push({ x: Math.round(x), y: Math.round(y), type });
    }
  }

  // ===== SHARED 3-LANE CORRIDOR SPINE & STAGING ZONES =====
  // Continuous central vertical assault highway
  roads.push({ x: CX - 80, y: 180, w: 160, h: worldH - 340, dir: 'v' });
  // Flank service roads (West & East lanes)
  roads.push({ x: westX - 42, y: 900, w: 84, h: worldH - 1300, dir: 'v' });
  roads.push({ x: eastX - 42, y: 900, w: 84, h: worldH - 1300, dir: 'v' });

  // Start Base (south) & North Boss/Extraction Plaza
  concreteZones.push({ x: CX - 280, y: startY - 180, w: 560, h: 320, border: '#22c55e' });
  concreteZones.push({ x: CX - 560, y: 160, w: 1120, h: 820, border: mission.accent });

  // =========================================================================
  // MISSION 1: BLACKWATER LANDING (2200 x 10800, 6 Sectors)
  // =========================================================================
  if (missionIdx === 0) {
    sectors.push(
      { id: 1, name: 'COASTAL BEACHHEAD',    y0: 9000, y1: 10800, tempo: 'L-M', banner: 'SECTOR 1: COASTAL BEACHHEAD' },
      { id: 2, name: 'RIVER DELTA CROSSING', y0: 7200, y1: 9000,  tempo: 'M',   banner: 'SECTOR 2: RIVER DELTA CROSSING' },
      { id: 3, name: 'SUPPLY DEPOT & CONVOY',y0: 5400, y1: 7200,  tempo: 'M-H', banner: 'SECTOR 3: SUPPLY DEPOT — CONVOY ROUTE' },
      { id: 4, name: 'HARBOR BASIN ARENA',   y0: 3600, y1: 5400,  tempo: 'P',   banner: 'SECTOR 4: HARBOR BASIN — MINI-BOSS' },
      { id: 5, name: 'TWIN-BRIDGE GAUNTLET', y0: 1800, y1: 3600,  tempo: 'H',   banner: 'SECTOR 5: TWIN-BRIDGE CANAL GAUNTLET' },
      { id: 6, name: 'COMMAND RADAR CLIMAX', y0: 0,    y1: 1800,  tempo: 'P',   banner: 'SECTOR 6: HARBOR COMMAND RADAR' }
    );

    // Cross-corridor roads at sector boundaries
    for (const ry of [9000, 7200, 5400, 3600, 1800]) {
      roads.push({ x: 180, y: ry - 43, w: worldW - 360, h: 86, dir: 'h' });
    }

    // Drop Zone + 4 Mid-Mission Checkpoints/Swap Pads + Extraction
    pads.push({ id: 1, x: CX, y: 10500, r: 62, name: 'DROP ZONE PAD', isExtract: false });
    pads.push({ id: 2, x: CX, y: 7350,  r: 56, name: 'CHECKPOINT ALPHA', isExtract: false });
    pads.push({ id: 3, x: CX, y: 5550,  r: 56, name: 'CHECKPOINT BRAVO', isExtract: false });
    pads.push({ id: 4, x: CX, y: 3750,  r: 56, name: 'CHECKPOINT CHARLIE', isExtract: false });
    pads.push({ id: 5, x: CX, y: 1950,  r: 56, name: 'CHECKPOINT DELTA', isExtract: false });
    pads.push({ id: 6, x: CX, y: 260,   r: 68, name: 'EXTRACTION PAD', isExtract: true });

    // Water zones (explicit spine: true on central bridges)
    waterZones.push({ x: 0, y: worldH - 150, w: worldW, h: 150, bridges: [], surfSouth: true });
    // Sector 2: River Delta Crossing
    waterZones.push({
      x: 0, y: 8040, w: worldW, h: 140,
      bridges: [
        { x: westX - 65, w: 130, spine: false },
        { x: CX - 80,    w: 160, spine: true },
        { x: eastX - 65, w: 130, spine: false },
      ],
    });
    // Sector 5: Twin-Bridge Canal Gauntlet (2 canals)
    waterZones.push({
      x: 0, y: 3060, w: worldW, h: 120,
      bridges: [
        { x: westX - 65, w: 130, spine: false },
        { x: CX - 80,    w: 160, spine: true },
        { x: eastX - 65, w: 130, spine: false },
      ],
    });
    waterZones.push({
      x: 0, y: 2220, w: worldW, h: 120,
      bridges: [
        { x: westX - 65, w: 130, spine: false },
        { x: CX - 80,    w: 160, spine: true },
        { x: eastX - 65, w: 130, spine: false },
      ],
    });

    landmarks.push(
      { name: 'BLACKWATER BEACHHEAD', x: CX, y: 10180 },
      { name: 'WEST BOAT SHED',       x: westX, y: 9540 },
      { name: 'RIVER DELTA BRIDGES',  x: CX, y: 7960 },
      { name: 'EAST CONVOY HIGHWAY',  x: eastX, y: 6350 },
      { name: 'HARBOR BASIN ARENA',   x: CX, y: 4500 },
      { name: 'TWIN CANAL GAUNTLET',  x: CX, y: 2660 },
      { name: 'HARBOR COMMAND',       x: CX, y: 680 }
    );

    // Sector 1: Beachhead barricades & Drive-Thru Boat Hangars W/E
    addCrushable(CX - 180, 10140, 66, 22, 'sandbag');
    addCrushable(CX - 100, 10140, 66, 22, 'sandbag');
    addCrushable(CX + 34,  10140, 66, 22, 'sandbag');
    addCrushable(CX + 114, 10140, 66, 22, 'sandbag');
    addCrushable(CX - 160, 10050, 32, 32, 'crate');
    addCrushable(CX + 128, 10050, 32, 32, 'crate');
    addExplosive(CX - 40, 10030, 'barrel');
    addExplosive(CX + 16, 10030, 'barrel');
    addDriveThrough(westX - 130, 9620, 260, 155, 'BOAT HANGAR W', 'hangar');
    addDriveThrough(eastX - 130, 9620, 260, 155, 'BOAT HANGAR E', 'hangar');
    addStruct({ kind: 'solid', sub: 'guard_tower', x: CX - 220, y: 9640, w: 68, h: 68, hp: 185, label: 'BEACH TOWER' });
    addStruct({ kind: 'solid', sub: 'guard_tower', x: CX + 152, y: 9640, w: 68, h: 68, hp: 185, label: 'BEACH TOWER' });
    addHiddenMedal(160, 9460, 'medal_gold', true);
    addHiddenMedal(worldW - 160, 9320, 'medal_gold', false);

    // Sector 2: River Delta Crossing
    addWallRow(CX - 340, 8620, 3, true, 76, 26, 155);
    addWallRow(CX + 105, 8620, 3, true, 76, 26, 155);
    addStruct({ kind: 'solid', sub: 'barracks', x: westX - 160, y: 8420, w: 150, h: 96, hp: 230, label: 'SHORE BARRACKS' });
    addStruct({ kind: 'solid', sub: 'barracks', x: eastX + 10,  y: 8420, w: 150, h: 96, hp: 230, label: 'COASTAL DEPOT' });
    addExplosive(CX - 250, 8520, 'barrel');
    addExplosive(CX + 220, 8520, 'barrel');
    addStruct({ kind: 'solid', sub: 'guard_tower', x: CX - 260, y: 7680, w: 68, h: 68, hp: 195, label: 'DELTA TOWER W' });
    addStruct({ kind: 'solid', sub: 'guard_tower', x: CX + 192, y: 7680, w: 68, h: 68, hp: 195, label: 'DELTA TOWER E' });
    addHiddenMedal(170, 7740, 'medal_blue', true);

    // Sector 3: Supply Depot & East Flank Convoy Ambush
    addDriveThrough(westX - 135, 6560, 270, 160, 'DEPOT SHED W', 'warehouse');
    addStruct({ kind: 'solid', sub: 'factory', tag: 'factory', x: CX - 280, y: 6180, w: 165, h: 120, hp: 340, dropTier: 2, label: 'SUPPLY GARAGE' });
    addExplosive(CX + 130, 6220, 'silo', 'silo');
    addExplosive(CX + 220, 6220, 'silo', 'silo');
    addExplosive(eastX - 110, 6680, 'barrel');
    addExplosive(eastX - 74,  6680, 'barrel');
    addCrushable(CX - 180, 6780, 62, 18, 'fence');
    addCrushable(CX + 118, 6780, 62, 18, 'fence');
    addHiddenMedal(worldW - 150, 6080, 'medal_blue', false);

    // Sector 4: Harbor Basin Mini-Boss Arena
    concreteZones.push({ x: CX - 480, y: 4060, w: 960, h: 920, border: '#0284c7' });
    addStruct({ kind: 'solid', sub: 'radar', tag: 'radar', x: westX - 60, y: 4520, w: 112, h: 112, hp: 260, dropTier: 2, label: 'BASIN RADAR W' });
    addStruct({ kind: 'solid', sub: 'radar', tag: 'radar', x: eastX - 52, y: 4520, w: 112, h: 112, hp: 260, dropTier: 2, label: 'BASIN RADAR E' });
    addExplosive(CX - 340, 4340, 'barrel');
    addExplosive(CX + 314, 4340, 'barrel');
    addHiddenMedal(160, 4360, 'medal_miclus', true);

    // Sector 5: Twin-Bridge Canal Gauntlet
    addDriveThrough(westX - 130, 2600, 260, 155, 'DOCK GARAGE W', 'garage');
    addDriveThrough(eastX - 130, 2600, 260, 155, 'DOCK GARAGE E', 'garage');
    addWallRow(CX - 340, 2720, 3, true, 78, 26, 170);
    addWallRow(CX + 102, 2720, 3, true, 78, 26, 170);
    addExplosive(CX - 200, 2660, 'silo', 'silo');
    addExplosive(CX + 134, 2660, 'silo', 'silo');
    addHiddenMedal(worldW - 160, 2460, 'medal_gold', true);

    // Sector 6: Command Radar Climax
    addStruct({ kind: 'solid', sub: 'radar', tag: 'radar', x: eastX - 60, y: 1240, w: 116, h: 116, hp: 280, dropTier: 2, label: 'HARBOR RADAR' });
    addWallRow(CX - 340, 1080, 3, true, 78, 26, 175);
    addWallRow(CX + 102, 1080, 3, true, 78, 26, 175);
    addStruct({ kind: 'solid', sub: 'hq', tag: 'hq', x: CX - 420, y: 560, w: 155, h: 115, hp: 380, dropTier: 3, label: 'HARBOR BUNKER' });
    addStruct({ kind: 'solid', sub: 'barracks', x: CX + 265, y: 560, w: 145, h: 105, hp: 300, dropTier: 2, label: 'AIR CONTROL' });
    addExplosive(CX - 210, 640, 'silo', 'silo');
    addExplosive(CX + 144, 640, 'silo', 'silo');

    // Coastal pine clusters along outer flanks
    for (const ty of [10100, 8800, 7000, 5100, 3400, 1500]) {
      addTreeCluster(150, ty, 7, 90);
      addTreeCluster(worldW - 150, ty - 40, 7, 90);
    }

    // Encounters across 6 sectors
    addEncounter(10200, [
      { type: 'jeep', x: CX - 180, y: 9780 }, { type: 'jeep', x: CX + 180, y: 9780 },
      { type: 'aa', x: westX, y: 9420 }, { type: 'aa', x: eastX, y: 9420 },
    ]);
    addEncounter(8850, [
      { type: 'tank', x: CX - 180, y: 8380 }, { type: 'tank', x: CX + 180, y: 8380 },
      { type: 'bunker', x: westX, y: 7860 }, { type: 'bunker', x: eastX, y: 7860 },
      { type: 'gunship', x: CX, y: 7780 },
    ]);
    // Sector 3 Timed Convoy Ambush (3 trucks running north on East Flank)
    addEncounter(7120, [
      { type: 'convoy', x: eastX, y: 6960, convoyRoute: 'north', convoyExitY: 5440, convoyDur: 14 },
      { type: 'convoy', x: eastX, y: 7060, convoyRoute: 'north', convoyExitY: 5440, convoyDur: 14 },
      { type: 'convoy', x: eastX, y: 7160, convoyRoute: 'north', convoyExitY: 5440, convoyDur: 14 },
      { type: 'jeep', x: eastX - 110, y: 6780 }, { type: 'tank', x: CX, y: 6420 },
    ], { isConvoyAmbush: true, convoyBanner: 'CONVOY AMBUSH! INTERCEPT EAST FLANK TRUCKS!' });
    // Sector 4 Mid-Mission Mini-Boss
    addEncounter(5320, [
      { type: 'miniboss_gunboat', x: CX, y: 4460 },
      { type: 'aa', x: CX - 340, y: 4620 }, { type: 'aa', x: CX + 340, y: 4620 },
    ], { isMiniBossEncounter: true, miniBossBanner: 'WARNING: AMPHIBIOUS GUNBOAT!' });
    // Sector 5 Twin-Bridge Gauntlet
    addEncounter(3550, [
      { type: 'tank', x: CX - 160, y: 2880 }, { type: 'tank', x: CX + 160, y: 2880 },
      { type: 'gunship', x: westX, y: 2680 }, { type: 'gunship', x: eastX, y: 2680 },
      { type: 'bunker', x: CX - 260, y: 2080 }, { type: 'bunker', x: CX + 260, y: 2080 },
    ]);
    // Sector 6 Command Approach
    addEncounter(1820, [
      { type: 'walker', x: CX - 220, y: 1380 }, { type: 'walker', x: CX + 220, y: 1380 },
      { type: 'gunship', x: CX, y: 1180 },
    ]);
  }

  // =========================================================================
  // MISSION 2: SCORCHED REFINERY (2200 x 12000, 6 Sectors)
  // =========================================================================
  else if (missionIdx === 1) {
    sectors.push(
      { id: 1, name: 'OUTER PERIMETER',      y0: 10000, y1: 12000, tempo: 'L-M', banner: 'SECTOR 1: OUTER PERIMETER BREACH' },
      { id: 2, name: 'PIPELINE SILO CANYON', y0: 8000,  y1: 10000, tempo: 'M-H', banner: 'SECTOR 2: PIPELINE & SILO CANYON' },
      { id: 3, name: 'CONVOY HIGHWAY',       y0: 6000,  y1: 8000,  tempo: 'H',   banner: 'SECTOR 3: ARMORED CONVOY HIGHWAY' },
      { id: 4, name: 'PROVING YARD ARENA',   y0: 4000,  y1: 6000,  tempo: 'P',   banner: 'SECTOR 4: PROVING YARD — MINI-BOSS' },
      { id: 5, name: 'DOUBLE-WALL KILLBOX',  y0: 2000,  y1: 4000,  tempo: 'H',   banner: 'SECTOR 5: DOUBLE-WALL KILLBOX' },
      { id: 6, name: 'REFINERY CORE',        y0: 0,     y1: 2000,  tempo: 'P',   banner: 'SECTOR 6: REFINERY CORE BOSS' }
    );

    for (const ry of [10000, 8000, 7000, 6000, 4000, 2000]) {
      roads.push({ x: 160, y: ry - 43, w: worldW - 320, h: 86, dir: 'h' });
    }

    pads.push({ id: 1, x: CX, y: 11700, r: 62, name: 'DROP ZONE PAD', isExtract: false });
    pads.push({ id: 2, x: CX, y: 8150,  r: 56, name: 'CHECKPOINT ALPHA', isExtract: false });
    pads.push({ id: 3, x: CX, y: 6150,  r: 56, name: 'CHECKPOINT BRAVO', isExtract: false });
    pads.push({ id: 4, x: CX, y: 4150,  r: 56, name: 'CHECKPOINT CHARLIE', isExtract: false });
    pads.push({ id: 5, x: CX, y: 2150,  r: 56, name: 'CHECKPOINT DELTA', isExtract: false });
    pads.push({ id: 6, x: CX, y: 260,   r: 68, name: 'EXTRACTION PAD', isExtract: true });

    // Cooling canal at north end of Sector 3
    waterZones.push({
      x: 0, y: 6380, w: worldW, h: 120,
      bridges: [
        { x: westX - 65, w: 130, spine: false },
        { x: CX - 80,    w: 160, spine: true },
        { x: eastX - 65, w: 130, spine: false },
      ],
    });

    landmarks.push(
      { name: 'PERIMETER BREACH',  x: CX, y: 11340 },
      { name: 'SILO CANYON',       x: CX, y: 9000 },
      { name: 'CONVOY HIGHWAY',    x: CX, y: 7000 },
      { name: 'PROVING YARD',      x: CX, y: 4950 },
      { name: 'DOUBLE-WALL BREACH',x: CX, y: 3100 },
      { name: 'REFINERY CORE',     x: CX, y: 680 }
    );

    // Sector 1: Perimeter brick barricades & Pump House Drive-Thrus
    addCrushable(CX - 170, 11300, 68, 22, 'brick');
    addCrushable(CX - 90,  11300, 68, 22, 'brick');
    addCrushable(CX + 22,  11300, 68, 22, 'brick');
    addCrushable(CX + 102, 11300, 68, 22, 'brick');
    addExplosive(CX - 36, 11220, 'barrel');
    addExplosive(CX + 12, 11220, 'barrel');
    addDriveThrough(westX - 135, 10680, 270, 160, 'PUMP HOUSE W', 'garage');
    addDriveThrough(eastX - 135, 10680, 270, 160, 'PUMP HOUSE E', 'garage');
    addHiddenMedal(160, 10480, 'medal_gold', true);

    // Sector 2: Double wall chokepoint + Chain-Reaction Silo Canyon
    addWallRow(CX - 320, 9680, 8, true, 78, 28, 175);
    addDriveThrough(westX - 135, 9560, 270, 160, 'MOTOR POOL W', 'garage');
    addDriveThrough(eastX - 135, 9560, 270, 160, 'MOTOR POOL E', 'garage');
    for (let row = 0; row < 4; row++) {
      const sy = 9220 - row * 124;
      addExplosive(westX - 40, sy, 'silo', 'silo');
      addExplosive(westX + 76, sy + 18, 'barrel');
      addExplosive(CX - 260,   sy, 'silo', 'silo');
      addExplosive(CX - 136,   sy + 18, 'barrel');
      addExplosive(CX + 110,   sy + 18, 'barrel');
      addExplosive(CX + 194,   sy, 'silo', 'silo');
      addExplosive(eastX - 26, sy, 'silo', 'silo');
    }
    addHiddenMedal(worldW - 150, 8680, 'medal_blue', false);

    // Sector 3: Armored Convoy Highway Ambush
    addStruct({ kind: 'solid', sub: 'factory', tag: 'factory', x: westX - 80, y: 7420, w: 165, h: 120, hp: 350, dropTier: 2, label: 'HIGHWAY DEPOT W' });
    addStruct({ kind: 'solid', sub: 'factory', tag: 'factory', x: eastX - 85, y: 7420, w: 165, h: 120, hp: 350, dropTier: 2, label: 'HIGHWAY DEPOT E' });
    addExplosive(CX - 220, 7220, 'barrel');
    addExplosive(CX + 194, 7220, 'barrel');
    addHiddenMedal(160, 6760, 'medal_blue', true);

    // Sector 4: Proving Yard Mini-Boss Arena
    concreteZones.push({ x: CX - 500, y: 4460, w: 1000, h: 960, border: '#ea580c' });
    addDriveThrough(westX - 130, 5620, 260, 155, 'PROVING HANGAR W', 'hangar');
    addStruct({ kind: 'solid', sub: 'guard_tower', x: CX - 340, y: 4920, w: 68, h: 68, hp: 200, label: 'YARD TOWER W' });
    addStruct({ kind: 'solid', sub: 'guard_tower', x: CX + 272, y: 4920, w: 68, h: 68, hp: 200, label: 'YARD TOWER E' });
    addHiddenMedal(worldW - 160, 4880, 'medal_miclus', true);

    // Sector 5: Double-Wall Killbox with Flank Tunnels
    addWallRow(CX - 320, 3420, 8, true, 78, 28, 195);
    addWallRow(CX - 320, 2760, 8, true, 78, 28, 195);
    addDriveThrough(westX - 135, 3020, 270, 165, 'FLANK TUNNEL W', 'warehouse');
    addDriveThrough(eastX - 135, 3020, 270, 165, 'FLANK TUNNEL E', 'warehouse');
    for (const bx of [CX - 120, CX - 40, CX + 40, CX + 120]) {
      addExplosive(bx, 3100, 'barrel');
    }
    addHiddenMedal(160, 2600, 'medal_gold', false);

    // Sector 6: Refinery Core Boss
    addStruct({ kind: 'solid', sub: 'hq', tag: 'hq', x: CX - 420, y: 640, w: 165, h: 120, hp: 410, dropTier: 3, label: 'REFINERY CORE W' });
    addStruct({ kind: 'solid', sub: 'hq', tag: 'hq', x: CX + 255, y: 640, w: 165, h: 120, hp: 410, dropTier: 3, label: 'REFINERY CORE E' });
    addExplosive(CX - 220, 920, 'silo', 'silo');
    addExplosive(CX + 154, 920, 'silo', 'silo');

    for (const ty of [11100, 9000, 6800, 4600, 2500]) {
      addTreeCluster(130, ty, 5, 70);
      addTreeCluster(worldW - 130, ty, 5, 70);
    }

    // Encounters
    addEncounter(11400, [
      { type: 'jeep', x: CX - 200, y: 10940 }, { type: 'jeep', x: CX + 200, y: 10940 },
      { type: 'tank', x: CX, y: 10540 },
    ]);
    addEncounter(9780, [
      { type: 'tank', x: CX - 220, y: 9120 }, { type: 'tank', x: CX + 220, y: 9120 },
      { type: 'bunker', x: westX, y: 8680 }, { type: 'bunker', x: eastX, y: 8680 },
    ]);
    // Sector 3 Timed Armored Convoy Highway Ambush (West -> East)
    addEncounter(7860, [
      { type: 'convoy', x: 220, y: 7000, convoyRoute: 'cross', convoyExitX: worldW - 90, convoyDur: 15 },
      { type: 'convoy', x: 340, y: 7000, convoyRoute: 'cross', convoyExitX: worldW - 90, convoyDur: 15 },
      { type: 'convoy', x: 460, y: 7000, convoyRoute: 'cross', convoyExitX: worldW - 90, convoyDur: 15 },
      { type: 'tank', x: 560, y: 6930 }, { type: 'tank', x: 180, y: 7070 },
    ], { isConvoyAmbush: true, convoyBanner: 'CONVOY HIGHWAY! INTERCEPT ARMORED COLUMN!' });
    // Sector 4 Mid-Mission Mini-Boss
    addEncounter(5920, [
      { type: 'miniboss_crawler', x: CX, y: 4920 },
      { type: 'bunker', x: CX - 340, y: 5120 }, { type: 'bunker', x: CX + 340, y: 5120 },
    ], { isMiniBossEncounter: true, miniBossBanner: 'WARNING: HEAVY SIEGE CRAWLER!' });
    // Sector 5 Double-Wall Killbox
    addEncounter(3920, [
      { type: 'walker', x: CX - 220, y: 3180 }, { type: 'walker', x: CX + 220, y: 3180 },
      { type: 'gunship', x: westX, y: 2920 }, { type: 'gunship', x: eastX, y: 2920 },
    ]);
    // Sector 6 Core Approach
    addEncounter(1980, [
      { type: 'tank', x: CX - 240, y: 1500 }, { type: 'tank', x: CX + 240, y: 1500 },
      { type: 'walker', x: CX, y: 1260 },
    ]);
  }

  // =========================================================================
  // MISSION 3: IRON CITADEL (2400 x 12800, 6 Sectors)
  // =========================================================================
  else {
    sectors.push(
      { id: 1, name: 'OUTER TRENCH LINE',    y0: 10700, y1: 12800, tempo: 'L-M', banner: 'SECTOR 1: OUTER TRENCH & BARRICADES' },
      { id: 2, name: 'SEARCHLIGHT KILLBOX',  y0: 8600,  y1: 10700, tempo: 'M-H', banner: 'SECTOR 2: SEARCHLIGHT KILLBOX' },
      { id: 3, name: 'MOAT & FLANK BRIDGES', y0: 6500,  y1: 8600,  tempo: 'H',   banner: 'SECTOR 3: CITADEL MOAT & CONVOY' },
      { id: 4, name: 'INNER YARD ARENA',     y0: 4400,  y1: 6500,  tempo: 'P',   banner: 'SECTOR 4: INNER YARD — TWIN MECHS' },
      { id: 5, name: 'INNER BASTION',        y0: 2200,  y1: 4400,  tempo: 'H',   banner: 'SECTOR 5: INNER BASTION GAUNTLET' },
      { id: 6, name: 'CITADEL CORE',         y0: 0,     y1: 2200,  tempo: 'P',   banner: 'SECTOR 6: CITADEL CORE — DREADNOUGHT' }
    );

    for (const ry of [10700, 8600, 6500, 4400, 2200]) {
      roads.push({ x: 160, y: ry - 43, w: worldW - 320, h: 86, dir: 'h' });
    }

    pads.push({ id: 1, x: CX, y: 12500, r: 62, name: 'DROP ZONE PAD', isExtract: false });
    pads.push({ id: 2, x: CX, y: 8750,  r: 56, name: 'CHECKPOINT ALPHA', isExtract: false });
    pads.push({ id: 3, x: CX, y: 6650,  r: 56, name: 'CHECKPOINT BRAVO', isExtract: false });
    pads.push({ id: 4, x: CX, y: 4550,  r: 56, name: 'CHECKPOINT CHARLIE', isExtract: false });
    pads.push({ id: 5, x: CX, y: 2350,  r: 56, name: 'CHECKPOINT DELTA', isExtract: false });
    pads.push({ id: 6, x: CX, y: 260,   r: 68, name: 'EXTRACTION PAD', isExtract: true });

    // Sector 3: Citadel Moat
    waterZones.push({
      x: 0, y: 7440, w: worldW, h: 140,
      bridges: [
        { x: westX - 65, w: 130, spine: false },
        { x: CX - 80,    w: 160, spine: true },
        { x: eastX - 65, w: 130, spine: false },
      ],
    });

    landmarks.push(
      { name: 'OUTER TRENCH LINE', x: CX, y: 12100 },
      { name: 'SEARCHLIGHT GRID',  x: CX, y: 9700 },
      { name: 'CITADEL MOAT',      x: CX, y: 7360 },
      { name: 'INNER YARD ARENA',  x: CX, y: 5400 },
      { name: 'INNER BASTION',     x: CX, y: 3300 },
      { name: 'CITADEL CORE',      x: CX, y: 680 }
    );

    // Sector 1: Trenches, sandbags, weapons bays W/E, SW/SE transformers
    addCrushable(CX - 180, 12120, 66, 22, 'sandbag');
    addCrushable(CX + 114, 12120, 66, 22, 'sandbag');
    addWallRow(CX - 380, 11720, 3, true, 78, 28, 190);
    addWallRow(CX + 142, 11720, 3, true, 78, 28, 190);
    addDriveThrough(westX - 135, 11380, 270, 160, 'WEAPONS BAY W', 'hangar');
    addDriveThrough(eastX - 135, 11380, 270, 160, 'WEAPONS BAY E', 'hangar');
    addTransformer(CX - 320, 11060, 'SW TRANSFORMER');
    addTransformer(CX + 266, 11060, 'SE TRANSFORMER');
    searchlights.push(
      { x: CX - 340, y: 11220, baseAngle: 0.5, sweepAmp: 0.8, speed: 0.85, range: 420, phase: 0.2 },
      { x: CX + 340, y: 11220, baseAngle: 2.6, sweepAmp: 0.8, speed: 0.85, range: 420, phase: 1.8 }
    );
    addHiddenMedal(170, 11100, 'medal_gold', true);

    // Sector 2: Searchlight & Transformer Killbox
    addStruct({ kind: 'solid', sub: 'radar', tag: 'radar', x: westX - 58, y: 9780, w: 116, h: 116, hp: 300, dropTier: 2, label: 'CITADEL RADAR W' });
    addStruct({ kind: 'solid', sub: 'radar', tag: 'radar', x: eastX - 58, y: 9780, w: 116, h: 116, hp: 300, dropTier: 2, label: 'CITADEL RADAR E' });
    addTransformer(CX - 280, 9380, 'GRID TRANSFORMER W');
    addTransformer(CX + 226, 9380, 'GRID TRANSFORMER E');
    searchlights.push(
      { x: CX - 360, y: 9920, baseAngle: 0.4,  sweepAmp: 0.8, speed: 0.9, range: 430, phase: 0 },
      { x: CX + 360, y: 9920, baseAngle: 2.7,  sweepAmp: 0.8, speed: 0.9, range: 430, phase: 1.6 },
      { x: CX - 360, y: 9160, baseAngle: 0.6,  sweepAmp: 0.85, speed: 1.0, range: 440, phase: 0.7 },
      { x: CX + 360, y: 9160, baseAngle: 2.5,  sweepAmp: 0.85, speed: 1.0, range: 440, phase: 2.3 }
    );
    addHiddenMedal(worldW - 170, 9420, 'medal_blue', false);

    // Sector 3: Moat & Flank-Bridge Assault + Neon Hangars
    addDriveThrough(westX - 135, 6920, 270, 160, 'NEON HANGAR W', 'hangar');
    addDriveThrough(eastX - 135, 6920, 270, 160, 'NEON HANGAR E', 'hangar');
    addExplosive(CX - 260, 7040, 'silo', 'silo');
    addExplosive(CX + 194, 7040, 'silo', 'silo');
    addHiddenMedal(170, 6820, 'medal_blue', true);

    // Sector 4: Inner Yard Mini-Boss Arena (Twin Heavy Mechs)
    concreteZones.push({ x: CX - 540, y: 4860, w: 1080, h: 1020, border: '#f43f5e' });
    addStruct({ kind: 'solid', sub: 'guard_tower', x: CX - 380, y: 5380, w: 68, h: 68, hp: 220, label: 'YARD TOWER W' });
    addStruct({ kind: 'solid', sub: 'guard_tower', x: CX + 312, y: 5380, w: 68, h: 68, hp: 220, label: 'YARD TOWER E' });
    addHiddenMedal(worldW - 170, 5320, 'medal_miclus', true);

    // Sector 5: Inner Bastion Gauntlet
    addDriveThrough(westX - 135, 3420, 270, 160, 'CITADEL ARMORY W', 'warehouse');
    addDriveThrough(eastX - 135, 3420, 270, 160, 'CITADEL ARMORY E', 'warehouse');
    addWallRow(CX - 340, 3180, 3, true, 78, 28, 210);
    addWallRow(CX + 102, 3180, 3, true, 78, 28, 210);
    addTransformer(CX - 280, 2840, 'BASTION TRANSFORMER');
    addStruct({ kind: 'solid', sub: 'guard_tower', x: CX - 360, y: 2680, w: 68, h: 68, hp: 220, label: 'BASTION TOWER W' });
    addStruct({ kind: 'solid', sub: 'guard_tower', x: CX + 292, y: 2680, w: 68, h: 68, hp: 220, label: 'BASTION TOWER E' });
    searchlights.push(
      { x: CX - 360, y: 3100, baseAngle: 0.5, sweepAmp: 0.8, speed: 1.1, range: 440, phase: 0.4 },
      { x: CX + 360, y: 3100, baseAngle: 2.6, sweepAmp: 0.8, speed: 1.1, range: 440, phase: 2.0 }
    );
    addHiddenMedal(170, 2860, 'medal_gold', false);

    // Sector 6: Citadel Core Boss
    addStruct({ kind: 'solid', sub: 'hq', tag: 'hq', x: CX - 460, y: 620, w: 170, h: 120, hp: 440, dropTier: 3, label: 'CITADEL CORE W' });
    addStruct({ kind: 'solid', sub: 'hq', tag: 'hq', x: CX + 290, y: 620, w: 170, h: 120, hp: 440, dropTier: 3, label: 'CITADEL CORE E' });
    addExplosive(CX - 220, 960, 'silo', 'silo');
    addExplosive(CX + 154, 960, 'silo', 'silo');

    for (const ty of [11800, 9600, 7200, 4800, 2600]) {
      addTreeCluster(130, ty, 4, 65);
      addTreeCluster(worldW - 130, ty, 4, 65);
    }

    // Encounters
    addEncounter(12200, [
      { type: 'walker', x: CX - 200, y: 11600 }, { type: 'walker', x: CX + 200, y: 11600 },
      { type: 'bunker', x: westX, y: 11260 }, { type: 'bunker', x: eastX, y: 11260 },
    ]);
    addEncounter(10550, [
      { type: 'tank', x: CX - 220, y: 9820 }, { type: 'tank', x: CX + 220, y: 9820 },
      { type: 'gunship', x: CX, y: 9440 }, { type: 'aa', x: CX - 300, y: 9240 }, { type: 'aa', x: CX + 300, y: 9240 },
    ]);
    // Sector 3 Timed Convoy Ambush (3 trucks running SOUTH down West Flank)
    addEncounter(8520, [
      { type: 'convoy', x: westX, y: 6820, convoyRoute: 'south', convoyExitY: 8560, convoyDur: 14 },
      { type: 'convoy', x: westX, y: 6720, convoyRoute: 'south', convoyExitY: 8560, convoyDur: 14 },
      { type: 'convoy', x: westX, y: 6620, convoyRoute: 'south', convoyExitY: 8560, convoyDur: 14 },
      { type: 'gunship', x: eastX, y: 7260 }, { type: 'walker', x: CX, y: 7160 },
    ], { isConvoyAmbush: true, convoyBanner: 'INCOMING CONVOY! HEAD-ON WEST FLANK!' });
    // Sector 4 Mid-Mission Mini-Boss (Twin Heavy Mechs)
    addEncounter(6420, [
      { type: 'miniboss_twinmech', x: CX - 220, y: 5340 },
      { type: 'miniboss_twinmech', x: CX + 220, y: 5340 },
    ], { isMiniBossEncounter: true, miniBossBanner: 'WARNING: TWIN HEAVY MECHS!' });
    // Sector 5 Inner Bastion
    addEncounter(4320, [
      { type: 'walker', x: CX - 240, y: 3440 }, { type: 'walker', x: CX + 240, y: 3440 },
      { type: 'tank', x: CX, y: 3080 }, { type: 'gunship', x: westX, y: 2880 }, { type: 'gunship', x: eastX, y: 2880 },
    ]);
    // Sector 6 Citadel Core Approach
    addEncounter(2120, [
      { type: 'walker', x: CX - 240, y: 1580 }, { type: 'walker', x: CX + 240, y: 1580 },
      { type: 'gunship', x: CX - 200, y: 1320 }, { type: 'gunship', x: CX + 200, y: 1320 },
    ]);
  }

  // Normalize bridges using explicit spine flag (fallback to CX check only if omitted)
  const bridges = [];
  let nextBridgeId = 1;
  for (let wi = 0; wi < waterZones.length; wi++) {
    const wz = waterZones[wi];
    const brList = wz.bridges || [];
    for (let bi = 0; bi < brList.length; bi++) {
      const b = brList[bi];
      const isSpine = (b.spine !== undefined) ? !!b.spine : (b.x <= CX && b.x + b.w >= CX - 80);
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

  // Build 512 px Y-band spatial index for static entities
  const bandH = (typeof SPATIAL_BAND_H !== 'undefined' ? SPATIAL_BAND_H : 512);
  const bandCount = Math.ceil(worldH / bandH);
  const spatialBands = [];
  for (let i = 0; i < bandCount; i++) {
    spatialBands.push({ structures: [], trees: [], bridges: [], pads: [] });
  }
  const addToBands = (listName, item, y0, y1) => {
    const b0 = Math.max(0, Math.floor(y0 / bandH));
    const b1 = Math.min(bandCount - 1, Math.floor(y1 / bandH));
    for (let b = b0; b <= b1; b++) spatialBands[b][listName].push(item);
  };
  for (const s of structures) addToBands('structures', s, s.y, s.y + s.h);
  for (const tr of trees) addToBands('trees', tr, tr.y - tr.r, tr.y + tr.r);
  for (const br of bridges) addToBands('bridges', br, br.y, br.y + br.h);
  for (const pd of pads) addToBands('pads', pd, pd.y - pd.r, pd.y + pd.r);

  return {
    mission,
    missionIdx,
    seed,
    worldW,
    worldH,
    centerX: CX,
    startY,
    extractY,
    bossTriggerY,
    bossY,
    lanes,
    sectors,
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
    hiddenMedals,
    bandH,
    spatialBands,
  };
}
