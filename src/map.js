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
  const worldH = mission.worldH || 18400;
  const CX = Math.round(worldW * 0.5);
  const startY = mission.startY || (worldH - 300);
  const extractY = mission.extractY || 260;
  const bossTriggerY = mission.bossTriggerY || 1580;
  const bossY = mission.bossY || 620;

  // 3-lane corridor bounds
  const spineHalf = worldW >= 2400 ? 420 : 380;
  const lanes = {
    west:   { x0: 0, x1: CX - spineHalf, cx: Math.round((CX - spineHalf) * 0.5) },
    center: { x0: CX - spineHalf, x1: CX + spineHalf, cx: CX },
    east:   { x0: CX + spineHalf, x1: worldW, cx: Math.round((CX + spineHalf + worldW) * 0.5) },
  };
  const westX = missionIdx === 0 ? 520 : lanes.west.cx; // M1 west seawall dock road sits east of x=0..420 ocean strip
  const eastX = lanes.east.cx;

  const structures = [];
  const pads = [];
  const landmarks = [];
  const roads = [];
  const concreteZones = [];
  const waterZones = [];
  const railBridges = [];
  const railTracks = [];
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
      breachable: false,
      destructible: true,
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
    if (s.breachable === undefined) obj.breachable = (obj.kind === 'drive_through');
    if (s.destructible === undefined) obj.destructible = true;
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
      breachable: true,
      destructible: true,
      x, y, w, h,
      extH: 26,
      hp: 420,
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

  // Modular wave builder for staggered arcade density (130-220 enemies/mission)
  function addWavePack(triggerY, yBase, specList, opts = null) {
    const out = [];
    let idx = 0;
    for (const sp of specList) {
      const form = sp.form || 'line';
      const cnt = sp.count || 1;
      const baseDelay = sp.delay || 0;
      const xCenter = sp.x != null ? sp.x : CX;
      const yOff = sp.y != null ? sp.y : yBase;
      for (let i = 0; i < cnt; i++) {
        let ex = xCenter;
        let ey = yOff;
        if (form === 'v_squad') {
          const k = i - (cnt - 1) * 0.5;
          ex = xCenter + k * 78;
          ey = yOff - Math.abs(k) * 52;
        } else if (form === 'strafe_line') {
          const k = i - (cnt - 1) * 0.5;
          ex = xCenter + k * 125;
          ey = yOff;
        } else if (form === 'column') {
          ex = xCenter + ((i % 2 === 0) ? -38 : 38);
          ey = yOff - i * 86;
        } else if (form === 'cluster') {
          const ang = (i / Math.max(1, cnt)) * Math.PI * 2;
          ex = xCenter + Math.cos(ang) * 95;
          ey = yOff + Math.sin(ang) * 65;
        } else if (form === 'flank_pair') {
          ex = (i % 2 === 0) ? Math.max(180, westX) : Math.min(worldW - 180, eastX);
          ey = yOff - Math.floor(i / 2) * 90;
        } else {
          const k = i - (cnt - 1) * 0.5;
          ex = xCenter + k * 90;
          ey = yOff - (i % 2) * 45;
        }
        ex = Math.max(120, Math.min(worldW - 120, Math.round(ex)));
        ey = Math.max(220, Math.min(worldH - 260, Math.round(ey)));
        const delay = +(baseDelay + Math.floor(idx / 4) * 0.42 + (idx % 4) * 0.08).toFixed(2);
        const isConvoySp = sp.type === 'convoy';
        const entry = { type: sp.type, x: ex, y: ey, delay: isConvoySp ? 0 : delay, formation: form };
        if (isConvoySp) {
          entry.convoyRoute = 'north';
          entry.convoyExitY = Math.max(400, ey - 1600);
          entry.convoyDur = 18;
        }
        if (sp.waterZoneIdx != null) entry.waterZoneIdx = sp.waterZoneIdx;
        if (sp.patrolDir != null) entry.patrolDir = sp.patrolDir;
        out.push(entry);
        idx++;
      }
    }
    const encOpts = Object.assign({}, opts || {});
    if (out.some(e => e.type === 'convoy')) encOpts.isConvoy = true;
    addEncounter(triggerY, out, encOpts);
  }

  function addRailCrossing(y, mode = 'timed', dir = 1, speed = 260, triggerOffset = 760) {
    const id = railBridges.length + 1;
    const underpassX = eastX - 65;
    const underpassW = 130;
    railBridges.push({
      id,
      x: 0,
      y: y - 60,
      w: worldW,
      h: 120,
      stage: 0,
      underpassX,
      underpassW,
      mode,
    });
    railTracks.push({
      id,
      bridgeId: id,
      y,
      x0: -980,
      x1: worldW + 980,
      dir,
      speed,
      mode, // 'timed' (M2 freight) | 'derail' (M3 siege)
      triggerY: y + triggerOffset,
      underpassX,
      underpassW,
      cars: ['loco', 'twin', 'flak', 'supply', 'heavy', 'caboose'],
    });
    roads.push({ x: 0, y: y - 48, w: worldW, h: 96, dir: 'h', isRail: true });
    landmarks.push({ x: CX, y: y - 82, text: mode === 'derail' ? 'SIEGE RAIL VIADUCT — DERAIL TRAIN' : 'ARMORED FREIGHT LINE — WATCH SIGNALS', color: '#facc15' });
  }

  function addHiddenMedal(x, y, type = 'medal_gold', inCrate = false) {
    if (inCrate) {
      addCrushable(x - 16, y - 16, 32, 32, 'crate', type);
    } else {
      hiddenMedals.push({ x: Math.round(x), y: Math.round(y), type });
    }
  }

  // ===== SHARED 3-LANE CORRIDOR SPINE & STAGING ZONES =====
  roads.push({ x: CX - 80, y: 180, w: 160, h: worldH - 340, dir: 'v' });
  roads.push({ x: westX - 42, y: 900, w: 84, h: worldH - 1300, dir: 'v' });
  roads.push({ x: eastX - 42, y: 900, w: 84, h: worldH - 1300, dir: 'v' });

  // Start Base (south) & North Boss/Extraction Plaza (widened for bigger v0.5.0 bosses)
  concreteZones.push({ x: CX - 280, y: startY - 180, w: 560, h: 320, border: '#22c55e' });
  concreteZones.push({ x: CX - 640, y: 140, w: 1280, h: 940, border: mission.accent });

  // =========================================================================
  // MISSION 1: BLACKWATER LANDING (2200 x 18400, 8 Sectors, West Coastal Ships)
  // =========================================================================
  if (missionIdx === 0) {
    const secH = 2300;
    const secNames = [
      ['COASTAL BEACHHEAD',     'L-M', 'SECTOR 1: COASTAL BEACHHEAD'],
      ['SEAWALL ROAD',          'M',   'SECTOR 2: SEAWALL ROAD — COASTAL PATROLS'],
      ['HARBOR DOCKS',          'M-H', 'SECTOR 3: HARBOR DOCKS — GUNBOAT ASSAULT'],
      ['RIVER DELTA CROSSING',  'M',   'SECTOR 4: RIVER DELTA CROSSING'],
      ['SUPPLY DEPOT & CONVOY', 'M-H', 'SECTOR 5: SUPPLY DEPOT — CONVOY ROUTE'],
      ['HARBOR BASIN ARENA',    'P',   'SECTOR 6: HARBOR BASIN — MINI-BOSS'],
      ['BREAKWATER GAUNTLET',   'H',   'SECTOR 7: BREAKWATER — COASTAL FRIGATE'],
      ['HARBOR COMMAND CLIMAX', 'P',   'SECTOR 8: HARBOR COMMAND — BOSS ARENA'],
    ];
    for (let i = 0; i < secNames.length; i++) {
      const y1 = worldH - i * secH;
      const y0 = y1 - secH;
      sectors.push({ id: i + 1, name: secNames[i][0], y0, y1, tempo: secNames[i][1], banner: secNames[i][2] });
      if (y0 > 0) roads.push({ x: 440, y: y0 - 43, w: worldW - 620, h: 86, dir: 'h' });
    }

    // 9 Pads (Drop + 7 Supply/Checkpoint Swap Pads + Extract), max gap <= 2500 px
    pads.push({ id: 'p_drop', x: CX, y: startY, r: 70, type: 'swap', label: 'DROP ZONE / SUPPLY' });
    pads.push({ id: 'p_cp1',  x: CX, y: 15800,  r: 68, type: 'swap', label: 'SUPPLY PAD 1' });
    pads.push({ id: 'p_cp2',  x: CX, y: 13400,  r: 68, type: 'swap', label: 'SUPPLY PAD 2' });
    pads.push({ id: 'p_cp3',  x: CX, y: 11000,  r: 68, type: 'swap', label: 'SUPPLY PAD 3' });
    pads.push({ id: 'p_cp4',  x: CX, y: 8600,   r: 68, type: 'swap', label: 'SUPPLY PAD 4' });
    pads.push({ id: 'p_cp5',  x: CX, y: 6350,   r: 68, type: 'swap', label: 'SUPPLY PAD 5' });
    pads.push({ id: 'p_cp6',  x: CX, y: 4400,   r: 68, type: 'swap', label: 'SUPPLY PAD 6' });
    pads.push({ id: 'p_cp7',  x: CX, y: 2050,   r: 68, type: 'swap', label: 'PRE-BOSS SUPPLY PAD' });
    pads.push({ id: 'p_ext',  x: CX, y: extractY, r: 76, type: 'extract', label: 'EXTRACT LZ' });

    // West-Flank Coastal Ocean Strips (x: 0..420 across Sectors 2-3 and Sector 7)
    // waterZone index 0: Sectors 2-3 coastal strip (y 11500..16100)
    waterZones.push({
      x: 0, y: 11500, w: 420, h: 4600, isCoast: true,
      bridges: [
        // Optional dock piers extending into water (not required routes)
        { x: 260, w: 160, y: 14600, h: 80, spine: false, isPier: true },
        { x: 260, w: 160, y: 12600, h: 80, spine: false, isPier: true },
      ],
    });
    // waterZone index 1: Sector 7 Breakwater ocean strip (y 2300..4600)
    waterZones.push({
      x: 0, y: 2300, w: 420, h: 2300, isCoast: true,
      bridges: [
        { x: 260, w: 160, y: 3450, h: 80, spine: false, isPier: true },
      ],
    });

    // Horizontal River Delta & Breakwater Canals (all have indestructible spine bridge + destructible flank bridges)
    waterZones.push({
      x: 0, y: 10050, w: worldW, h: 210,
      bridges: [
        { x: westX - 65, w: 130, spine: false },
        { x: CX - 105,   w: 210, spine: true },
        { x: eastX - 65, w: 130, spine: false },
      ],
    });
    waterZones.push({
      x: 420, y: 3850, w: worldW - 420, h: 190,
      bridges: [
        { x: westX - 55, w: 110, spine: false },
        { x: CX - 105,   w: 210, spine: true },
        { x: eastX - 65, w: 130, spine: false },
      ],
    });
    waterZones.push({
      x: 420, y: 2750, w: worldW - 420, h: 190,
      bridges: [
        { x: westX - 55, w: 110, spine: false },
        { x: CX - 105,   w: 210, spine: true },
        { x: eastX - 65, w: 130, spine: false },
      ],
    });

    // Sector 1 (16100-18400): Coastal Beachhead
    landmarks.push({ x: CX, y: 17650, text: 'SECTOR 1: COASTAL BEACHHEAD', color: '#38bdf8' });
    addDriveThrough(westX - 110, 17150, 220, 140, 'BOAT HANGAR W', 'hangar');
    addDriveThrough(eastX - 110, 17150, 220, 140, 'BOAT HANGAR E', 'hangar');
    addWallRow(CX - 260, 16850, 3, true);
    addWallRow(CX + 20,  16850, 3, true);
    addCrushable(CX - 140, 17450, 48, 22, 'sandbags');
    addCrushable(CX + 92,  17450, 48, 22, 'sandbags');
    addExplosive(CX - 210, 17320, 'barrel');
    addExplosive(CX + 185, 17320, 'barrel');
    addStruct({ kind: 'solid', sub: 'guard_tower', x: CX - 340, y: 16500, w: 56, h: 56, extH: 38, hp: 165, isTower: true, label: 'WATCH TOWER' });
    addStruct({ kind: 'solid', sub: 'guard_tower', x: CX + 284, y: 16500, w: 56, h: 56, extH: 38, hp: 165, isTower: true, label: 'WATCH TOWER' });
    addHiddenMedal(eastX + 190, 17600, 'medal_gold', true);
    addTreeCluster(220, 17400, 14, 150);
    addTreeCluster(worldW - 220, 16700, 12, 140);

    // Sector 2 (13800-16100): Seawall Road
    landmarks.push({ x: CX, y: 15200, text: 'SECTOR 2: SEAWALL ROAD — GUNBOAT PASS', color: '#38bdf8' });
    addStruct({ kind: 'solid', sub: 'barracks', x: westX + 120, y: 14900, w: 120, h: 80, hp: 210, label: 'SEAWALL GARRISON' });
    addStruct({ kind: 'solid', sub: 'depot',    x: eastX - 90,  y: 14650, w: 130, h: 90, hp: 230, label: 'COASTAL DEPOT' });
    addExplosive(eastX + 80, 14700, 'silo', 'silo');
    addExplosive(eastX + 80, 14820, 'barrel');
    addWallRow(CX - 220, 14250, 4, true);
    addHiddenMedal(330, 14630, 'medal_gold', false); // on pier 1

    // Sector 3 (11500-13800): Harbor Docks (Set-piece A1)
    landmarks.push({ x: CX, y: 12900, text: 'SECTOR 3: HARBOR DOCKS — GUNBOAT ASSAULT', color: '#38bdf8' });
    addDriveThrough(eastX - 110, 12550, 220, 145, 'DOCK WAREHOUSE', 'warehouse');
    addStruct({ kind: 'solid', sub: 'radar', x: westX + 110, y: 12450, w: 72, h: 72, extH: 40, hp: 220, tag: 'radar', isTower: true, label: 'HARBOR RADAR' });
    addExplosive(CX - 240, 12250, 'silo', 'silo');
    addExplosive(CX + 210, 12250, 'silo', 'silo');
    addCrushable(westX + 90, 12800, 42, 42, 'crate');
    addHiddenMedal(eastX + 180, 12100, 'medal_blue', true);

    // Sector 4 (9200-11500): River Delta Crossing
    landmarks.push({ x: CX, y: 10550, text: 'SECTOR 4: RIVER DELTA CROSSING', color: '#38bdf8' });
    addWallRow(CX - 280, 9650, 3, true);
    addWallRow(CX + 40,  9650, 3, true);
    addStruct({ kind: 'solid', sub: 'guard_tower', x: westX - 90, y: 9700, w: 56, h: 56, extH: 38, hp: 165, isTower: true });
    addStruct({ kind: 'solid', sub: 'guard_tower', x: eastX + 50, y: 9700, w: 56, h: 56, extH: 38, hp: 165, isTower: true });
    addTreeCluster(260, 9550, 14, 150);
    addTreeCluster(worldW - 240, 10600, 14, 150);

    // Sector 5 (6900-9200): Supply Depot & Convoy
    landmarks.push({ x: CX, y: 8100, text: 'SECTOR 5: SUPPLY DEPOT — EAST CONVOY', color: '#facc15' });
    addDriveThrough(westX - 80, 7950, 210, 140, 'MOTOR POOL W', 'warehouse');
    addExplosive(CX - 230, 7650, 'silo', 'silo');
    addExplosive(CX - 135, 7650, 'silo', 'silo');
    addExplosive(CX + 180, 7650, 'silo', 'silo');
    addExplosive(eastX + 110, 7800, 'silo', 'silo');
    addStruct({ kind: 'solid', sub: 'factory', x: westX - 90, y: 7300, w: 140, h: 100, hp: 280, tag: 'factory', label: 'MUNITIONS PLANT' });
    addHiddenMedal(westX - 180, 7450, 'medal_miclus', true);

    // Sector 6 (4600-6900): Harbor Basin Mini-Boss Arena
    concreteZones.push({ x: CX - 420, y: 5000, w: 840, h: 1100, border: '#0284c7' });
    landmarks.push({ x: CX, y: 5900, text: 'SECTOR 6: HARBOR BASIN — AMPHIBIOUS GUNBOAT', color: '#38bdf8' });
    addExplosive(CX - 340, 5650, 'barrel');
    addExplosive(CX + 315, 5650, 'barrel');
    addWallRow(CX - 350, 5150, 2, true);
    addWallRow(CX + 190, 5150, 2, true);

    // Sector 7 (2300-4600): Breakwater Gauntlet (Set-piece A2: Coastal Frigate)
    landmarks.push({ x: CX, y: 4250, text: 'SECTOR 7: BREAKWATER — COASTAL FRIGATE', color: '#38bdf8' });
    addDriveThrough(eastX - 110, 3220, 220, 140, 'CANAL BUNKER E', 'hangar');
    addStruct({ kind: 'solid', sub: 'barracks', x: westX + 100, y: 3250, w: 120, h: 85, hp: 240, label: 'BREAKWATER POST' });
    addExplosive(CX - 230, 3300, 'silo', 'silo');
    addExplosive(CX + 190, 3300, 'silo', 'silo');
    addHiddenMedal(eastX + 170, 3100, 'medal_gold', true);

    // Sector 8 (0-2300): Harbor Command Boss Arena
    landmarks.push({ x: CX, y: 1220, text: 'SECTOR 8: HARBOR COMMAND — GUNSHIP ARENA', color: '#e11d48' });
    addStruct({ kind: 'solid', sub: 'radar', x: CX - 490, y: 980, w: 68, h: 68, extH: 40, hp: 230, tag: 'radar', isTower: true, label: 'COMMAND RADAR W' });
    addStruct({ kind: 'solid', sub: 'radar', x: CX + 422, y: 980, w: 68, h: 68, extH: 40, hp: 230, tag: 'radar', isTower: true, label: 'COMMAND RADAR E' });
    addExplosive(CX - 430, 1260, 'barrel');
    addExplosive(CX + 405, 1260, 'barrel');
    addTreeCluster(200, 1600, 10, 130);
    addTreeCluster(worldW - 200, 1600, 10, 130);

    // M1 Encounters (~142 enemies total across 8 sectors incl. 7 coastal ships)
    addWavePack(17900, 17300, [
      { type: 'jeep', count: 4, form: 'column', x: CX },
      { type: 'aa', count: 2, form: 'flank_pair', y: 17000 },
      { type: 'jeep', count: 4, form: 'strafe_line', x: eastX, y: 16850, delay: 0.6 },
      { type: 'tank', count: 2, form: 'line', x: CX, y: 16600, delay: 1.0 },
    ]);
    addWavePack(16550, 15950, [
      { type: 'gunship', count: 5, form: 'v_squad', x: CX, y: 15750 },
      { type: 'jeep', count: 4, form: 'column', x: westX + 120, y: 15550, delay: 0.5 },
      { type: 'aa', count: 3, form: 'cluster', x: eastX, y: 15300, delay: 0.8 },
    ]);
    // Sector 2 Coastal Gunboat Pass + Seawall fight
    addWavePack(15450, 14800, [
      { type: 'gunboat_patrol', count: 2, form: 'column', x: 210, y: 14700, waterZoneIdx: 0, patrolDir: 1 },
      { type: 'tank', count: 3, form: 'column', x: CX, y: 14650, delay: 0.4 },
      { type: 'bunker', count: 2, form: 'flank_pair', y: 14350, delay: 0.8 },
      { type: 'gunship', count: 4, form: 'strafe_line', x: CX, y: 14100, delay: 1.1 },
    ]);
    // Sector 3 Set-piece A1: Harbor Docks Gunboats
    addWavePack(13750, 13000, [
      { type: 'gunboat_patrol', count: 2, form: 'column', x: 200, y: 13000, waterZoneIdx: 0, patrolDir: 1 },
      { type: 'aa', count: 4, form: 'cluster', x: westX + 140, y: 12750, delay: 0.4 },
      { type: 'tank', count: 3, form: 'line', x: eastX, y: 12600, delay: 0.7 },
      { type: 'gunboat_patrol', count: 2, form: 'column', x: 210, y: 12050, waterZoneIdx: 0, patrolDir: -1, delay: 1.2 },
      { type: 'gunship', count: 5, form: 'v_squad', x: CX, y: 12100, delay: 1.5 },
    ]);
    // Sector 4 River Delta
    addWavePack(11450, 10700, [
      { type: 'jeep', count: 5, form: 'column', x: CX, y: 10650 },
      { type: 'tank', count: 3, form: 'line', x: CX, y: 10350, delay: 0.5 },
      { type: 'bunker', count: 3, form: 'line', x: CX, y: 9750, delay: 0.8 },
      { type: 'gunship', count: 5, form: 'strafe_line', x: CX, y: 9600, delay: 1.2 },
      { type: 'walker', count: 2, form: 'flank_pair', y: 9450, delay: 1.6 },
    ]);
    // Sector 5 Supply Depot + East Flank Convoy Ambush
    addWavePack(9150, 8400, [
      { type: 'convoy', count: 3, form: 'column', x: eastX, y: 8300 },
      { type: 'jeep', count: 5, form: 'column', x: eastX, y: 8050, delay: 0.4 },
      { type: 'tank', count: 4, form: 'line', x: CX, y: 7800, delay: 0.7 },
      { type: 'aa', count: 4, form: 'cluster', x: westX + 120, y: 7550, delay: 1.0 },
      { type: 'gunship', count: 5, form: 'v_squad', x: CX, y: 7300, delay: 1.3 },
    ], { isConvoy: true });
    // Sector 6 Mini-Boss: Amphibious Gunboat + Escorts
    addWavePack(6700, 5650, [
      { type: 'miniboss_gunboat', count: 1, form: 'line', x: CX, y: 5500 },
      { type: 'jeep', count: 4, form: 'flank_pair', y: 5800, delay: 0.5 },
      { type: 'aa', count: 3, form: 'line', x: CX, y: 5250, delay: 0.9 },
      { type: 'gunship', count: 4, form: 'strafe_line', x: CX, y: 5150, delay: 1.4 },
    ], { isMiniBoss: true });
    // Sector 7 Set-piece A2: Coastal Frigate + Breakwater Gauntlet
    addWavePack(4550, 3800, [
      { type: 'gunboat_heavy', count: 1, form: 'line', x: 210, y: 3500, waterZoneIdx: 1, patrolDir: 1 },
      { type: 'gunboat_patrol', count: 2, form: 'column', x: 180, y: 3950, waterZoneIdx: 1, patrolDir: -1, delay: 0.5 },
      { type: 'tank', count: 4, form: 'line', x: CX, y: 3600, delay: 0.6 },
      { type: 'walker', count: 3, form: 'line', x: eastX, y: 3350, delay: 1.0 },
      { type: 'bunker', count: 3, form: 'cluster', x: CX, y: 3100, delay: 1.3 },
      { type: 'gunship', count: 6, form: 'v_squad', x: CX, y: 2850, delay: 1.6 },
    ]);
    // Sector 8 Pre-Boss Escort Screen
    addWavePack(2450, 1850, [
      { type: 'tank', count: 4, form: 'line', x: CX, y: 1800 },
      { type: 'aa', count: 4, form: 'flank_pair', y: 1650, delay: 0.4 },
      { type: 'gunship', count: 5, form: 'strafe_line', x: CX, y: 1500, delay: 0.9 },
      { type: 'walker', count: 2, form: 'flank_pair', y: 1380, delay: 1.2 },
    ]);
  }

  // =========================================================================
  // MISSION 2: SCORCHED REFINERY (2200 x 21200, 9 Sectors, Armored Freight Train)
  // =========================================================================
  else if (missionIdx === 1) {
    const secBounds = [
      [18900, 21200, 'OUTER PERIMETER',      'L-M', 'SECTOR 1: OUTER PERIMETER'],
      [16600, 18900, 'PIPELINE RUN',         'M',   'SECTOR 2: PIPELINE RUN'],
      [14300, 16600, 'SILO CANYON',          'M-H', 'SECTOR 3: SILO CANYON — FUEL CHAINS'],
      [12000, 14300, 'FREIGHT LINE',         'H',   'SECTOR 4: FREIGHT LINE — ARMORED TRAIN'],
      [9700,  12000, 'CONVOY HIGHWAY',       'H',   'SECTOR 5: CONVOY HIGHWAY'],
      [7400,  9700,  'COOLING CANAL',        'M',   'SECTOR 6: COOLING CANAL'],
      [5100,  7400,  'PROVING YARD',         'P',   'SECTOR 7: PROVING YARD — MINI-BOSS'],
      [2400,  5100,  'DOUBLE-WALL KILLBOX',  'H',   'SECTOR 8: DOUBLE-WALL KILLBOX'],
      [0,     2400,  'REFINERY CORE',        'P',   'SECTOR 9: REFINERY CORE — BOSS ARENA'],
    ];
    for (let i = 0; i < secBounds.length; i++) {
      const [y0, y1, name, tempo, banner] = secBounds[i];
      sectors.push({ id: i + 1, name, y0, y1, tempo, banner });
      if (y0 > 0) roads.push({ x: 180, y: y0 - 43, w: worldW - 360, h: 86, dir: 'h' });
    }

    // 10 Pads (Drop + 8 Supply/Checkpoint Swap Pads + Extract), max gap <= 2550 px
    pads.push({ id: 'p_drop', x: CX, y: startY, r: 70, type: 'swap', label: 'DROP ZONE / SUPPLY' });
    pads.push({ id: 'p_cp1',  x: CX, y: 18500,  r: 68, type: 'swap', label: 'SUPPLY PAD 1' });
    pads.push({ id: 'p_cp2',  x: CX, y: 16150,  r: 68, type: 'swap', label: 'SUPPLY PAD 2' });
    pads.push({ id: 'p_cp3',  x: CX, y: 13850,  r: 68, type: 'swap', label: 'PRE-RAIL SUPPLY PAD' });
    pads.push({ id: 'p_cp4',  x: CX, y: 11600,  r: 68, type: 'swap', label: 'SUPPLY PAD 4' });
    pads.push({ id: 'p_cp5',  x: CX, y: 9200,   r: 68, type: 'swap', label: 'SUPPLY PAD 5' });
    pads.push({ id: 'p_cp6',  x: CX, y: 6950,   r: 68, type: 'swap', label: 'SUPPLY PAD 6' });
    pads.push({ id: 'p_cp7',  x: CX, y: 4650,   r: 68, type: 'swap', label: 'SUPPLY PAD 7' });
    pads.push({ id: 'p_cp8',  x: CX, y: 2150,   r: 68, type: 'swap', label: 'PRE-BOSS SUPPLY PAD' });
    pads.push({ id: 'p_ext',  x: CX, y: extractY, r: 76, type: 'extract', label: 'EXTRACT LZ' });

    // Cooling Canal Water Zone (Sector 6)
    waterZones.push({
      x: 0, y: 8450, w: worldW, h: 210,
      bridges: [
        { x: westX - 65, w: 130, spine: false },
        { x: CX - 105,   w: 210, spine: true },
        { x: eastX - 65, w: 130, spine: false },
      ],
    });

    // Set-piece B1: Horizontal Freight Train Crossing at y = 13150 (Sector 4)
    addRailCrossing(13150, 'timed', 1, 260, 720);

    // Sector 1: Outer Perimeter
    landmarks.push({ x: CX, y: 20200, text: 'SECTOR 1: OUTER PERIMETER', color: '#fb923c' });
    addDriveThrough(westX - 110, 19800, 220, 145, 'PUMP HOUSE W', 'warehouse');
    addDriveThrough(eastX - 110, 19800, 220, 145, 'PUMP HOUSE E', 'warehouse');
    addWallRow(CX - 250, 19350, 3, true);
    addWallRow(CX + 20,  19350, 3, true);
    addExplosive(CX - 180, 19600, 'barrel');
    addExplosive(CX + 155, 19600, 'barrel');
    addHiddenMedal(westX - 170, 20050, 'medal_gold', true);

    // Sector 2: Pipeline Run
    landmarks.push({ x: CX, y: 17850, text: 'SECTOR 2: PIPELINE RUN', color: '#fb923c' });
    addStruct({ kind: 'solid', sub: 'factory', x: westX - 80, y: 17550, w: 150, h: 100, hp: 270, tag: 'factory', label: 'PUMP STATION' });
    addStruct({ kind: 'solid', sub: 'depot',   x: eastX - 70, y: 17550, w: 140, h: 95,  hp: 240, label: 'VALVE GARAGE' });
    addExplosive(CX - 260, 17200, 'silo', 'silo');
    addExplosive(CX - 165, 17200, 'silo', 'silo');
    addExplosive(CX - 260, 17090, 'silo', 'silo');
    addExplosive(CX - 165, 17090, 'silo', 'silo');
    addExplosive(CX + 170, 17200, 'silo', 'silo');
    addTreeCluster(200, 18000, 10, 130);
    addTreeCluster(worldW - 200, 17100, 10, 130);

    // Sector 3: Silo Canyon (8 tightly linked silos for chain-reaction fuse queue)
    landmarks.push({ x: CX, y: 15800, text: 'SECTOR 3: SILO CANYON — CHAIN BLAST', color: '#fb923c' });
    for (let i = 0; i < 4; i++) {
      addExplosive(CX - 255 + i * 95, 15250, 'silo', 'silo');
      addExplosive(CX - 255 + i * 95, 15080, 'silo', 'silo');
    }
    addExplosive(westX - 40, 15450, 'silo', 'silo');
    addExplosive(eastX + 20, 15450, 'silo', 'silo');
    addDriveThrough(eastX - 110, 14650, 220, 140, 'REFINERY BAY E', 'warehouse');
    addHiddenMedal(westX - 160, 14850, 'medal_blue', true);

    // Sector 4: Freight Line (north/south of rail bridge y=13150)
    addStruct({ kind: 'solid', sub: 'guard_tower', x: CX - 340, y: 13450, w: 56, h: 56, extH: 38, hp: 180, isTower: true, label: 'SIGNAL TOWER W' });
    addStruct({ kind: 'solid', sub: 'guard_tower', x: CX + 284, y: 13450, w: 56, h: 56, extH: 38, hp: 180, isTower: true, label: 'SIGNAL TOWER E' });
    addWallRow(CX - 260, 12650, 3, true);
    addWallRow(CX + 20,  12650, 3, true);

    // Sector 5: Convoy Highway
    landmarks.push({ x: CX, y: 11000, text: 'SECTOR 5: CONVOY HIGHWAY', color: '#facc15' });
    addDriveThrough(westX - 110, 10550, 220, 140, 'TRUCK STOP W', 'warehouse');
    addExplosive(eastX + 80, 10750, 'silo', 'silo');
    addExplosive(eastX + 80, 10600, 'silo', 'silo');
    addHiddenMedal(eastX + 190, 10300, 'medal_miclus', true);

    // Sector 6: Cooling Canal
    landmarks.push({ x: CX, y: 8900, text: 'SECTOR 6: COOLING CANAL', color: '#fb923c' });
    addStruct({ kind: 'solid', sub: 'guard_tower', x: westX - 95, y: 8050, w: 56, h: 56, extH: 38, hp: 175, isTower: true });
    addStruct({ kind: 'solid', sub: 'guard_tower', x: eastX + 55, y: 8050, w: 56, h: 56, extH: 38, hp: 175, isTower: true });

    // Sector 7: Proving Yard Mini-Boss Arena
    concreteZones.push({ x: CX - 440, y: 5400, w: 880, h: 1200, border: '#ea580c' });
    landmarks.push({ x: CX, y: 6450, text: 'SECTOR 7: PROVING YARD — SIEGE CRAWLER', color: '#fb923c' });
    addExplosive(CX - 340, 6100, 'barrel');
    addExplosive(CX + 315, 6100, 'barrel');

    // Sector 8: Double-Wall Killbox
    landmarks.push({ x: CX, y: 4600, text: 'SECTOR 8: DOUBLE-WALL KILLBOX', color: '#fb923c' });
    addWallRow(CX - 320, 4150, 4, true, 78, 28, 200);
    addWallRow(CX + 20,  4150, 4, true, 78, 28, 200);
    addWallRow(CX - 320, 3450, 4, true, 78, 28, 210);
    addWallRow(CX + 20,  3450, 4, true, 78, 28, 210);
    addDriveThrough(westX - 110, 3700, 220, 140, 'FLANK TUNNEL W', 'hangar');
    addDriveThrough(eastX - 110, 3700, 220, 140, 'FLANK TUNNEL E', 'hangar');
    addExplosive(CX - 220, 3750, 'silo', 'silo');
    addExplosive(CX + 180, 3750, 'silo', 'silo');
    addTreeCluster(200, 3100, 12, 130);
    addTreeCluster(worldW - 200, 3100, 12, 130);

    // Sector 9: Refinery Core Boss Arena
    landmarks.push({ x: CX, y: 1280, text: 'SECTOR 9: REFINERY CORE — SIEGE GOLIATH', color: '#c2410c' });
    addExplosive(CX - 460, 1180, 'silo', 'silo');
    addExplosive(CX + 394, 1180, 'silo', 'silo');

    // M2 Encounters (~174 enemies total across 9 sectors, plus 6-car Armored Freight Train)
    addWavePack(20650, 20000, [
      { type: 'jeep', count: 5, form: 'column', x: CX },
      { type: 'aa', count: 3, form: 'line', x: CX, y: 19650, delay: 0.5 },
      { type: 'tank', count: 3, form: 'line', x: westX, y: 19400, delay: 0.9 },
      { type: 'gunship', count: 4, form: 'v_squad', x: CX, y: 19200, delay: 1.3 },
    ]);
    addWavePack(18700, 18050, [
      { type: 'jeep', count: 6, form: 'column', x: eastX, y: 17950 },
      { type: 'tank', count: 4, form: 'line', x: CX, y: 17650, delay: 0.5 },
      { type: 'bunker', count: 3, form: 'cluster', x: westX, y: 17400, delay: 0.9 },
      { type: 'gunship', count: 5, form: 'strafe_line', x: CX, y: 17150, delay: 1.3 },
    ]);
    addWavePack(16500, 15800, [
      { type: 'tank', count: 4, form: 'line', x: CX, y: 15650 },
      { type: 'walker', count: 3, form: 'line', x: eastX, y: 15350, delay: 0.5 },
      { type: 'aa', count: 4, form: 'flank_pair', y: 15100, delay: 0.9 },
      { type: 'jeep', count: 6, form: 'column', x: westX, y: 14850, delay: 1.2 },
      { type: 'gunship', count: 5, form: 'v_squad', x: CX, y: 14650, delay: 1.5 },
    ]);
    // Sector 4 Freight Line Escorts (Train spawns automatically from railTracks)
    addWavePack(14100, 13450, [
      { type: 'aa', count: 4, form: 'flank_pair', y: 13450 },
      { type: 'tank', count: 4, form: 'line', x: CX, y: 12800, delay: 0.7 },
      { type: 'gunship', count: 5, form: 'strafe_line', x: CX, y: 12550, delay: 1.2 },
      { type: 'walker', count: 3, form: 'line', x: CX, y: 12300, delay: 1.6 },
    ]);
    // Sector 5 Convoy Highway
    addWavePack(11900, 11100, [
      { type: 'convoy', count: 4, form: 'column', x: CX, y: 11000 },
      { type: 'jeep', count: 6, form: 'flank_pair', y: 10750, delay: 0.4 },
      { type: 'tank', count: 4, form: 'line', x: eastX, y: 10450, delay: 0.8 },
      { type: 'gunship', count: 6, form: 'v_squad', x: CX, y: 10150, delay: 1.2 },
    ], { isConvoy: true });
    // Sector 6 Cooling Canal
    addWavePack(9600, 8900, [
      { type: 'tank', count: 4, form: 'line', x: CX, y: 8800 },
      { type: 'bunker', count: 4, form: 'flank_pair', y: 8200, delay: 0.5 },
      { type: 'walker', count: 3, form: 'line', x: westX, y: 7950, delay: 0.9 },
      { type: 'gunship', count: 5, form: 'strafe_line', x: CX, y: 7750, delay: 1.3 },
    ]);
    // Sector 7 Mini-Boss: Heavy Siege Crawler
    addWavePack(7250, 6100, [
      { type: 'miniboss_crawler', count: 1, form: 'line', x: CX, y: 5950 },
      { type: 'tank', count: 3, form: 'line', x: CX, y: 6350, delay: 0.5 },
      { type: 'aa', count: 4, form: 'flank_pair', y: 5750, delay: 0.9 },
      { type: 'gunship', count: 5, form: 'v_squad', x: CX, y: 5600, delay: 1.4 },
    ], { isMiniBoss: true });
    // Sector 8 Double-Wall Killbox (2 dense waves)
    addWavePack(5000, 4350, [
      { type: 'walker', count: 4, form: 'line', x: CX, y: 4280 },
      { type: 'bunker', count: 4, form: 'flank_pair', y: 4000, delay: 0.5 },
      { type: 'tank', count: 5, form: 'column', x: westX, y: 3800, delay: 0.9 },
      { type: 'gunship', count: 6, form: 'strafe_line', x: CX, y: 3650, delay: 1.3 },
    ]);
    addWavePack(3550, 2950, [
      { type: 'walker', count: 4, form: 'line', x: eastX, y: 2950 },
      { type: 'tank', count: 5, form: 'line', x: CX, y: 2750, delay: 0.5 },
      { type: 'aa', count: 4, form: 'flank_pair', y: 2600, delay: 0.9 },
      { type: 'gunship', count: 6, form: 'v_squad', x: CX, y: 2480, delay: 1.3 },
    ]);
    // Sector 9 Pre-Boss Screen
    addWavePack(2350, 1820, [
      { type: 'tank', count: 4, form: 'line', x: CX, y: 1780 },
      { type: 'walker', count: 3, form: 'line', x: CX, y: 1580, delay: 0.6 },
      { type: 'gunship', count: 5, form: 'strafe_line', x: CX, y: 1450, delay: 1.0 },
    ]);
  }

  // =========================================================================
  // MISSION 3: IRON CITADEL (2400 x 23600, 10 Sectors, Siege Train + Blackout)
  // =========================================================================
  else {
    const secH = 2360;
    const secNames = [
      ['OUTER TRENCH LINE',    'L-M', 'SECTOR 1: OUTER TRENCH LINE'],
      ['SEARCHLIGHT KILLBOX',  'M-H', 'SECTOR 2: SEARCHLIGHT KILLBOX'],
      ['FORWARD DEPOT',        'M',   'SECTOR 3: FORWARD DEPOT'],
      ['SIEGE RAIL VIADUCT',   'H',   'SECTOR 4: SIEGE RAIL VIADUCT — DERAIL TRAIN'],
      ['CITADEL MOAT',         'H',   'SECTOR 5: CITADEL MOAT — WEST CONVOY'],
      ['BARRACKS QUARTER',     'M-H', 'SECTOR 6: BARRACKS QUARTER'],
      ['INNER YARD',           'P',   'SECTOR 7: INNER YARD — TWIN HEAVY MECHS'],
      ['INNER BASTION',        'H',   'SECTOR 8: INNER BASTION'],
      ['CITADEL APPROACH',     'H',   'SECTOR 9: CITADEL APPROACH — SUPPLY LINE'],
      ['CITADEL CORE',         'P',   'SECTOR 10: CITADEL CORE — DREADNOUGHT'],
    ];
    for (let i = 0; i < secNames.length; i++) {
      const y1 = worldH - i * secH;
      const y0 = y1 - secH;
      sectors.push({ id: i + 1, name: secNames[i][0], y0, y1, tempo: secNames[i][1], banner: secNames[i][2] });
      if (y0 > 0) roads.push({ x: 180, y: y0 - 43, w: worldW - 360, h: 86, dir: 'h' });
    }

    // 11 Pads (Drop + 9 Supply/Checkpoint Swap Pads + Extract), max gap <= 2550 px
    pads.push({ id: 'p_drop', x: CX, y: startY, r: 70, type: 'swap', label: 'DROP ZONE / SUPPLY' });
    pads.push({ id: 'p_cp1',  x: CX, y: 20900,  r: 68, type: 'swap', label: 'SUPPLY PAD 1' });
    pads.push({ id: 'p_cp2',  x: CX, y: 18450,  r: 68, type: 'swap', label: 'SUPPLY PAD 2' });
    pads.push({ id: 'p_cp3',  x: CX, y: 16050,  r: 68, type: 'swap', label: 'PRE-VIADUCT SUPPLY' });
    pads.push({ id: 'p_cp4',  x: CX, y: 13750,  r: 68, type: 'swap', label: 'SUPPLY PAD 4' });
    pads.push({ id: 'p_cp5',  x: CX, y: 11300,  r: 68, type: 'swap', label: 'SUPPLY PAD 5' });
    pads.push({ id: 'p_cp6',  x: CX, y: 8850,   r: 68, type: 'swap', label: 'SUPPLY PAD 6' });
    pads.push({ id: 'p_cp7',  x: CX, y: 6550,   r: 68, type: 'swap', label: 'SUPPLY PAD 7' });
    pads.push({ id: 'p_cp8',  x: CX, y: 4200,   r: 68, type: 'swap', label: 'SUPPLY PAD 8' });
    pads.push({ id: 'p_cp9',  x: CX, y: 2150,   r: 68, type: 'swap', label: 'PRE-BOSS SUPPLY PAD' });
    pads.push({ id: 'p_ext',  x: CX, y: extractY, r: 76, type: 'extract', label: 'EXTRACT LZ' });

    // Citadel Moat Water Zone (Sector 5)
    waterZones.push({
      x: 0, y: 12900, w: worldW, h: 220,
      bridges: [
        { x: westX - 65, w: 130, spine: false },
        { x: CX - 110,   w: 220, spine: true },
        { x: eastX - 65, w: 130, spine: false },
      ],
    });

    // Set-piece B2: Siege Rail Viaduct (derailment encounter) at y = 15340
    addRailCrossing(15340, 'derail', -1, 210, 740);
    // Optional second timed Supply Train crossing in Sector 9 at y = 3540
    addRailCrossing(3540, 'timed', 1, 280, 680);

    // 5 Power Transformers + Sweeping Searchlights (preserves M3 blackout mechanic)
    addTransformer(CX - 260, 22100, 'TRANSFORMER ALPHA');
    addTransformer(CX + 220, 19850, 'TRANSFORMER BETA');
    addTransformer(westX + 110, 17450, 'TRANSFORMER GAMMA');
    addTransformer(CX - 280, 10550, 'TRANSFORMER DELTA');
    addTransformer(CX + 260, 5650,  'TRANSFORMER OMEGA');

    searchlights.push(
      { x: CX - 260, y: 22000, angle: 0.6,  sweep: 0.9, speed: 0.85, range: 430 },
      { x: CX + 260, y: 19950, angle: 2.3,  sweep: 0.9, speed: 0.95, range: 440 },
      { x: CX - 220, y: 19450, angle: 0.8,  sweep: 0.9, speed: 0.90, range: 430 },
      { x: CX - 280, y: 10500, angle: 0.5,  sweep: 1.0, speed: 1.0,  range: 450 },
      { x: CX + 280, y: 5600,  angle: 2.4,  sweep: 1.0, speed: 1.05, range: 460 },
      { x: CX - 260, y: 3900,  angle: 0.7,  sweep: 1.0, speed: 1.10, range: 460 },
      { x: CX + 260, y: 2600,  angle: 2.3,  sweep: 1.0, speed: 1.10, range: 460 }
    );

    // Sector 1-3 structures
    landmarks.push({ x: CX, y: 22600, text: 'SECTOR 1: OUTER TRENCH LINE', color: '#f43f5e' });
    addDriveThrough(westX - 110, 22150, 220, 145, 'TRENCH BUNKER W', 'hangar');
    addDriveThrough(eastX - 110, 22150, 220, 145, 'TRENCH BUNKER E', 'hangar');
    addWallRow(CX - 280, 21650, 3, true);
    addWallRow(CX + 40,  21650, 3, true);
    addHiddenMedal(eastX + 190, 22350, 'medal_gold', true);

    landmarks.push({ x: CX, y: 20200, text: 'SECTOR 2: SEARCHLIGHT KILLBOX', color: '#f43f5e' });
    addStruct({ kind: 'solid', sub: 'radar', x: westX - 40, y: 19750, w: 72, h: 72, extH: 42, hp: 250, tag: 'radar', isTower: true, label: 'SENSOR TOWER' });
    addStruct({ kind: 'solid', sub: 'guard_tower', x: eastX + 40, y: 19750, w: 58, h: 58, extH: 40, hp: 200, isTower: true });
    addExplosive(CX - 220, 19400, 'silo', 'silo');
    addExplosive(CX + 180, 19400, 'silo', 'silo');

    landmarks.push({ x: CX, y: 17800, text: 'SECTOR 3: FORWARD DEPOT', color: '#f43f5e' });
    addDriveThrough(eastX - 110, 17350, 220, 145, 'ARMORY GARAGE E', 'warehouse');
    addHiddenMedal(westX - 180, 17600, 'medal_blue', true);

    // Sector 4-6 structures
    addStruct({ kind: 'solid', sub: 'guard_tower', x: CX - 380, y: 15650, w: 58, h: 58, extH: 40, hp: 210, isTower: true });
    addStruct({ kind: 'solid', sub: 'guard_tower', x: CX + 322, y: 15650, w: 58, h: 58, extH: 40, hp: 210, isTower: true });
    landmarks.push({ x: CX, y: 12450, text: 'SECTOR 5: CITADEL MOAT — WEST CONVOY', color: '#facc15' });
    addWallRow(CX - 300, 12300, 3, true);
    addWallRow(CX + 60,  12300, 3, true);

    landmarks.push({ x: CX, y: 10850, text: 'SECTOR 6: BARRACKS QUARTER', color: '#f43f5e' });
    addStruct({ kind: 'solid', sub: 'barracks', x: westX - 80, y: 10450, w: 140, h: 95, hp: 280, label: 'CITADEL BARRACKS W' });
    addStruct({ kind: 'solid', sub: 'barracks', x: eastX - 60, y: 10450, w: 140, h: 95, hp: 280, label: 'CITADEL BARRACKS E' });
    addHiddenMedal(eastX + 190, 10200, 'medal_miclus', true);

    // Sector 7: Inner Yard Mini-Boss Arena
    concreteZones.push({ x: CX - 480, y: 7400, w: 960, h: 1250, border: '#dc2626' });
    landmarks.push({ x: CX, y: 8400, text: 'SECTOR 7: INNER YARD — TWIN HEAVY MECHS', color: '#f43f5e' });
    addExplosive(CX - 380, 8050, 'barrel');
    addExplosive(CX + 355, 8050, 'barrel');

    // Sector 8-9: Inner Bastion & Approach
    landmarks.push({ x: CX, y: 6350, text: 'SECTOR 8: INNER BASTION', color: '#f43f5e' });
    addWallRow(CX - 340, 5950, 4, true, 78, 28, 220);
    addWallRow(CX + 20,  5950, 4, true, 78, 28, 220);
    addDriveThrough(westX - 110, 5350, 220, 145, 'BASTION HANGAR W', 'hangar');
    addDriveThrough(eastX - 110, 5350, 220, 145, 'BASTION HANGAR E', 'hangar');
    addExplosive(CX - 230, 5400, 'silo', 'silo');
    addExplosive(CX + 185, 5400, 'silo', 'silo');
    addTreeCluster(220, 6600, 12, 130);
    addTreeCluster(worldW - 220, 4400, 12, 130);

    // Sector 10: Citadel Core Boss Arena
    landmarks.push({ x: CX, y: 1320, text: 'SECTOR 10: CITADEL CORE — DREADNOUGHT', color: '#991b1b' });
    addStruct({ kind: 'solid', sub: 'radar', x: CX - 530, y: 1050, w: 70, h: 70, extH: 42, hp: 260, tag: 'radar', isTower: true, label: 'CORE RADAR W' });
    addStruct({ kind: 'solid', sub: 'radar', x: CX + 460, y: 1050, w: 70, h: 70, extH: 42, hp: 260, tag: 'radar', isTower: true, label: 'CORE RADAR E' });

    // M3 Encounters (~206 enemies total across 10 sectors, plus 2x 6-car trains)
    addWavePack(23050, 22400, [
      { type: 'jeep', count: 5, form: 'column', x: CX },
      { type: 'aa', count: 4, form: 'cluster', x: CX - 220, y: 22050, delay: 0.4 },
      { type: 'tank', count: 4, form: 'line', x: CX, y: 21750, delay: 0.8 },
      { type: 'gunship', count: 5, form: 'v_squad', x: CX, y: 21500, delay: 1.2 },
    ]);
    addWavePack(21100, 20350, [
      { type: 'aa', count: 4, form: 'cluster', x: CX + 200, y: 19950 },
      { type: 'bunker', count: 4, form: 'flank_pair', y: 19750, delay: 0.4 },
      { type: 'walker', count: 4, form: 'line', x: CX, y: 19450, delay: 0.8 },
      { type: 'gunship', count: 6, form: 'strafe_line', x: CX, y: 19150, delay: 1.2 },
    ]);
    addWavePack(18700, 18000, [
      { type: 'jeep', count: 6, form: 'column', x: eastX, y: 17850 },
      { type: 'tank', count: 4, form: 'line', x: westX, y: 17550, delay: 0.5 },
      { type: 'walker', count: 3, form: 'line', x: CX, y: 17200, delay: 0.9 },
      { type: 'gunship', count: 5, form: 'v_squad', x: CX, y: 16900, delay: 1.3 },
    ]);
    // Sector 4 Siege Rail Viaduct Escorts (Siege Train spawns from railTracks)
    addWavePack(16250, 15700, [
      { type: 'aa', count: 4, form: 'flank_pair', y: 15650 },
      { type: 'tank', count: 4, form: 'line', x: CX, y: 14950, delay: 0.6 },
      { type: 'walker', count: 4, form: 'line', x: CX, y: 14650, delay: 1.0 },
      { type: 'gunship', count: 6, form: 'strafe_line', x: CX, y: 14400, delay: 1.4 },
    ]);
    // Sector 5 Citadel Moat + West Flank Convoy
    addWavePack(14000, 13400, [
      { type: 'convoy', count: 4, form: 'column', x: westX, y: 13350 },
      { type: 'tank', count: 4, form: 'line', x: CX, y: 12650, delay: 0.4 },
      { type: 'bunker', count: 4, form: 'flank_pair', y: 12400, delay: 0.8 },
      { type: 'gunship', count: 6, form: 'v_squad', x: CX, y: 12100, delay: 1.2 },
    ], { isConvoy: true });
    // Sector 6 Barracks Quarter (turret cluster around Transformer Delta)
    addWavePack(11650, 10900, [
      { type: 'aa', count: 5, form: 'cluster', x: CX - 240, y: 10550 },
      { type: 'bunker', count: 4, form: 'flank_pair', y: 10450, delay: 0.4 },
      { type: 'walker', count: 4, form: 'line', x: CX, y: 10150, delay: 0.8 },
      { type: 'tank', count: 5, form: 'column', x: eastX, y: 9850, delay: 1.2 },
      { type: 'gunship', count: 5, form: 'strafe_line', x: CX, y: 9650, delay: 1.5 },
    ]);
    // Sector 7 Mini-Boss: Twin Heavy Mechs
    addWavePack(9250, 8100, [
      { type: 'miniboss_twinmech', count: 1, form: 'line', x: CX - 180, y: 7950 },
      { type: 'miniboss_twinmech', count: 1, form: 'line', x: CX + 180, y: 7950 },
      { type: 'aa', count: 4, form: 'flank_pair', y: 8250, delay: 0.5 },
      { type: 'jeep', count: 5, form: 'column', x: CX, y: 7650, delay: 1.0 },
      { type: 'gunship', count: 5, form: 'v_squad', x: CX, y: 7500, delay: 1.4 },
    ], { isMiniBoss: true });
    // Sector 8 Inner Bastion
    addWavePack(6950, 6250, [
      { type: 'walker', count: 5, form: 'line', x: CX, y: 6150 },
      { type: 'bunker', count: 4, form: 'flank_pair', y: 5850, delay: 0.4 },
      { type: 'tank', count: 5, form: 'line', x: westX, y: 5550, delay: 0.8 },
      { type: 'aa', count: 4, form: 'cluster', x: CX + 240, y: 5600, delay: 1.1 },
      { type: 'gunship', count: 6, form: 'strafe_line', x: CX, y: 5150, delay: 1.4 },
    ]);
    // Sector 9 Citadel Approach
    addWavePack(4650, 4050, [
      { type: 'walker', count: 5, form: 'line', x: CX, y: 3950 },
      { type: 'tank', count: 5, form: 'line', x: eastX, y: 3250, delay: 0.5 },
      { type: 'bunker', count: 4, form: 'flank_pair', y: 3000, delay: 0.9 },
      { type: 'gunship', count: 6, form: 'v_squad', x: CX, y: 2750, delay: 1.3 },
    ]);
    // Sector 10 Pre-Boss Screen
    addWavePack(2450, 1900, [
      { type: 'walker', count: 4, form: 'line', x: CX, y: 1850 },
      { type: 'tank', count: 4, form: 'line', x: CX, y: 1650, delay: 0.5 },
      { type: 'aa', count: 4, form: 'flank_pair', y: 1520, delay: 0.9 },
      { type: 'gunship', count: 6, form: 'strafe_line', x: CX, y: 1420, delay: 1.3 },
    ]);
  }

  // Ensure no structure overlaps any pad or boss spawn zone
  for (let i = structures.length - 1; i >= 0; i--) {
    const s = structures[i];
    let bad = false;
    for (const pd of pads) {
      const cx = Math.max(s.x, Math.min(pd.x, s.x + s.w));
      const cy = Math.max(s.y, Math.min(pd.y, s.y + s.h));
      const dx = pd.x - cx, dy = pd.y - cy;
      if (dx * dx + dy * dy < (pd.r + 36) * (pd.r + 36)) { bad = true; break; }
    }
    if (!bad) {
      const bcx = Math.max(s.x, Math.min(CX, s.x + s.w));
      const bcy = Math.max(s.y, Math.min(bossY, s.y + s.h));
      const dx = CX - bcx, dy = bossY - bcy;
      if (dx * dx + dy * dy < 220 * 220) bad = true;
    }
    if (bad) structures.splice(i, 1);
  }

  // Normalize pads with numeric id, name, label, and isExtract
  for (let pi = 0; pi < pads.length; pi++) {
    const pd = pads[pi];
    pd.code = pd.id;
    pd.id = pi + 1;
    pd.name = pd.label || ('SUPPLY PAD ' + pi);
    pd.isExtract = (pd.type === 'extract');
  }

  // Normalize bridges using explicit spine flag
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
      if (b.y === undefined) b.y = wz.y;
      if (b.h === undefined) b.h = wz.h;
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
    railBridges,
    railTracks,
    trees,
    searchlights,
    encounters,
    hiddenMedals,
    bandH,
    spatialBands,
  };
}
