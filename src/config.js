'use strict';

const GAME_VERSION = '0.5.0';
const BUILD_ID = '__BUILD_ID__';
const NET_PROTOCOL_VER = 5;

// Active mission battlefield dimensions (updated dynamically per mission in OutpostSim)
let WORLD_W = 2200;
let WORLD_H = 18400;
const FIXED_DT = 1 / 60;

// v0.5.0 Spatial, Density, Boss & Camera Constants
const SPATIAL_BAND_H = 512;
const ENEMY_SLEEP_DIST = 1150;
const ENEMY_RETIRE_DIST = 1400;
const ENEMY_AWAKE_CAP = 36;
const ENEMY_PROJ_CAP = 70;
const CAM_DEADZONE_X = 56;
const CAM_DEADZONE_Y = 20;
const BOSS_CAM_ZOOM_MULT = 0.85;
const BOSS_COOP_HP_SCALE = [1.0, 1.65, 2.2, 2.7];
const BOSS_PHASE_TRANSITION_DUR = 1.6;
const BOSS_PHASE_BULLET_CLEAR_R = 540;
const BOSS_SUPER_PHASE_CAP = 0.18;
const BOSS_PART_HIT_RADIUS = 64;
const BOSS_PHASE_FLOOR_SECS = [12, 12, 10];
const SUPER_START_CHARGES = 1;
const SUPER_MAX_CHARGES = 3;
const CLUTTER_POOL_CAPS = {
  casings: 12,
  crashes: 4,
  debris: 80,
  scrapVisuals: 24,
  sparks: 40,
};

const PLAYER_COLORS = ['#38bdf8', '#4ade80', '#fbbf24', '#f472b6'];
const PLAYER_NAMES = ['P1', 'P2', 'P3', 'P4'];

const MISSIONS = [
  {
    id: 0,
    num: 1,
    code: 'M1',
    name: 'BLACKWATER LANDING',
    subtitle: 'Night-Ops Coastal Beachhead & Harbor',
    theme: 'coastal',
    seed: 1011,
    worldW: 2200,
    worldH: 18400,
    startY: 18100,
    extractY: 260,
    bossTriggerY: 1580,
    bossY: 620,
    miniBossType: 'miniboss_gunboat',
    miniBossName: 'AMPHIBIOUS GUNBOAT',
    bossType: 'boss_harbor',
    bossName: 'HARBOR COMMAND GUNSHIP',
    accent: '#38bdf8',
    ambientDark: 0.22,
    brief: 'Storm the dark surf beachhead, battle coastal gunboats and a Frigate along the West seawall, cross delta bridges, ambush the East convoy, and bring down the Harbor Command Gunship.',
  },
  {
    id: 1,
    num: 2,
    code: 'M2',
    name: 'SCORCHED REFINERY',
    subtitle: 'Industrial Fuel Canyon & Freight Line',
    theme: 'refinery',
    seed: 2022,
    worldW: 2200,
    worldH: 21200,
    startY: 20900,
    extractY: 260,
    bossTriggerY: 1680,
    bossY: 620,
    miniBossType: 'miniboss_crawler',
    miniBossName: 'HEAVY SIEGE CRAWLER',
    bossType: 'boss_goliath',
    bossName: 'SIEGE GOLIATH HEAVY TANK',
    accent: '#fb923c',
    ambientDark: 0.18,
    brief: 'Ignite chain-reaction silos, survive the armored Freight Train crossing, intercept the Convoy Highway, wreck the Heavy Siege Crawler, and crush the Siege Goliath.',
  },
  {
    id: 2,
    num: 3,
    code: 'M3',
    name: 'IRON CITADEL',
    subtitle: 'Blackout Fortress & Siege Rail Viaduct',
    theme: 'citadel',
    seed: 3033,
    worldW: 2400,
    worldH: 23600,
    startY: 23300,
    extractY: 260,
    bossTriggerY: 1780,
    bossY: 640,
    miniBossType: 'miniboss_twinmech',
    miniBossName: 'TWIN HEAVY MECHS',
    bossType: 'boss_dreadnought',
    bossName: 'OUTPOST X DREADNOUGHT',
    accent: '#f43f5e',
    ambientDark: 0.30,
    brief: 'Infiltrate the blackout fortress under sweeping searchlights, derail the multi-cannon Siege Train, defeat the Twin Heavy Mechs, and annihilate the Outpost X Dreadnought.',
  },
];

// Raiden-style color-coded weapon archetypes
const WEAPON_ARCHETYPES = {
  spread: { id: 'spread', name: 'VULCAN SPREAD', color: '#fde047', accent: '#fb923c', tracerLen: 18 },
  pierce: { id: 'pierce', name: 'LASER PIERCE',  color: '#67e8f9', accent: '#38bdf8', tracerLen: 28 },
  chain:  { id: 'chain',  name: 'PLASMA CHAIN',  color: '#c084fc', accent: '#f472b6', tracerLen: 22 },
};

// v0.5.0 Customizable 3-Charge Super Weapons (start 1/3, max 3)
const SUPER_WEAPONS = {
  heli_hellfire: {
    id: 'heli_hellfire', vehicle: 'heli', name: 'HELLFIRE BARRAGE', short: 'HELLFIRE',
    count: 8, dmg: 95, splashR: 72, stunDur: 1.0, hitsGroundStructures: true,
    desc: '8 laser-guided Hellfire missiles that home on enemies & smash ground buildings.',
  },
  vtol_cluster: {
    id: 'vtol_cluster', vehicle: 'vtol', name: 'CLUSTER BOMB', short: 'CLUSTER',
    primaryDmg: 300, primaryR: 190, bomblets: 14, bombletDmg: 70, bombletR: 85,
    hitsGroundStructures: true,
    desc: 'Giant Cluster Canister that carpets a 520x300 corridor with 14 ground-strike bomblets.',
  },
  tank_mortar: {
    id: 'tank_mortar', vehicle: 'tank', name: 'HIGH-POWERED MORTAR', short: 'MORTAR',
    dmg: 520, splashR: 210, groundOnly: true, hitsGroundStructures: true,
    desc: 'Heavy arcing Siege Mortar shell that flies over cover & obliterates ground targets.',
  },
  tank_aa: {
    id: 'tank_aa', vehicle: 'tank', name: 'HEAVY AA MISSILE', short: 'AA MISSILE',
    count: 2, dmg: 320, airMult: 1.75, splashR: 120, groundOnly: false, hitsGroundStructures: false,
    desc: 'Twin long-range radar-guided Heavy AA Missiles that lock & shred air threats.',
  },
  mech_beam: {
    id: 'mech_beam', vehicle: 'mech', name: 'GIANT PLASMA BEAM', short: 'PLASMA BEAM',
    dur: 1.8, width: 56, length: 900, dps: 420, heatCost: 55, hitsGroundStructures: true,
    desc: 'Sustained piercing Plasma Beam that scorches a trench & melts armor (+55 heat).',
  },
};
const TANK_SIEGE_LOADOUTS = ['tank_mortar', 'tank_aa'];
const SUPER_WEAPON_LIST = Object.keys(SUPER_WEAPONS);

// v0.5.0 Raptor-Style Salvage & Supply Pad Upgrades (auto-upgrade on pad, zero new buttons)
const SALVAGE_UPGRADES = {
  phase_shield: { id: 'phase_shield', name: 'PHASE SHIELD',    short: 'SHIELD+', cost: 40, maxLv: 3, shieldBonus: 65, color: '#38bdf8', desc: '+65 Phase-Shield Layer' },
  turret_pod:   { id: 'turret_pod',   name: 'AUTO-TURRET POD', short: 'TURRET+', cost: 60, maxLv: 2, fireRate: 0.72, dmg: 18, color: '#fbbf24', desc: 'Auto-Track Defense Turret Pod' },
  missile_pod:  { id: 'missile_pod',  name: 'A2G MISSILE POD', short: 'A2G POD', cost: 75, maxLv: 2, fireRate: 1.65, dmg: 44, color: '#f97316', desc: 'Air-to-Ground Strike Missile Pod' },
};
const SALVAGE_UPGRADE_ORDER = ['phase_shield', 'turret_pod', 'missile_pod'];

const VEHICLES = {
  heli: {
    id: 'heli',
    name: 'TIGER HELI',
    role: 'Attack Chopper',
    badge: 'AIR',
    archetype: 'spread',
    color: '#38bdf8',
    accent: '#facc15',
    isAir: true,
    canCrush: false,
    canDriveThrough: false,
    radius: 24,
    maxHp: 140,
    armor: 1.0,
    speed: 290,
    fireRate: 0.125,
    dmg: 19,
    projSpeed: 780,
    defaultSuper: 'heli_hellfire',
    specialName: 'HELLFIRE BARRAGE',
    specialCd: 4.5,
    boostName: 'BARREL DASH',
    boostCd: 2.8,
    boostDur: 0.36,
    desc: 'Flies over walls, rivers & buildings. Twin autocannons, ground-strike rockets, Hellfire Barrage & Wingman Drones.',
    powerups: ['wingman', 'hellfire', 'rotary5', 'napalm'],
  },
  vtol: {
    id: 'vtol',
    name: 'VALKYRIE VTOL',
    role: 'Strike Jet',
    badge: 'AIR',
    archetype: 'pierce',
    color: '#a78bfa',
    accent: '#38bdf8',
    isAir: true,
    canCrush: false,
    canDriveThrough: false,
    radius: 23,
    maxHp: 125,
    armor: 0.92,
    speed: 340,
    fireRate: 0.11,
    dmg: 23,
    projSpeed: 920,
    defaultSuper: 'vtol_cluster',
    specialName: 'CLUSTER BOMB',
    specialCd: 4.5,
    boostName: 'AFTERBURNER',
    boostCd: 3.0,
    boostDur: 0.55,
    desc: 'Hover precision + blazing Afterburner strafing runs. Wall-piercing Railgun, 6-Target Lock-On & Giant Cluster Bomb.',
    powerups: ['railgun', 'swarm', 'emp', 'plasma_trail'],
  },
  tank: {
    id: 'tank',
    name: 'BLITZ TANK',
    role: 'Heavy Armor',
    badge: 'GROUND',
    archetype: 'spread',
    color: '#4ade80',
    accent: '#fb923c',
    isAir: false,
    canCrush: true,
    canDriveThrough: true,
    radius: 26,
    maxHp: 280,
    armor: 1.45,
    speed: 210,
    fireRate: 0.42,
    dmg: 66,
    projSpeed: 660,
    defaultSuper: 'tank_mortar',
    specialName: 'SIEGE MORTAR',
    specialCd: 4.2,
    boostName: 'RAM BOOST',
    boostCd: 3.3,
    boostDur: 0.55,
    desc: 'Independent hull & 360° turret, arcing Siege Mortar or Heavy AA Missile loadout, flattens trees & smashes Drive-Thru hangars!',
    powerups: ['mortar', 'twin_barrel', 'dozer', 'reactive'],
  },
  mech: {
    id: 'mech',
    name: 'TITAN MECH',
    role: 'Assault Walker',
    badge: 'WALKER',
    archetype: 'chain',
    color: '#fbbf24',
    accent: '#ef4444',
    isAir: false,
    canCrush: true,
    canDriveThrough: true,
    radius: 25,
    maxHp: 230,
    armor: 1.25,
    speed: 240,
    fireRate: 0.165,
    dmg: 27,
    projSpeed: 740,
    defaultSuper: 'mech_beam',
    specialName: 'PLASMA BEAM',
    specialCd: 4.8,
    boostName: 'JUMP-JET SLAM',
    boostCd: 3.7,
    boostDur: 0.65,
    desc: 'Strides through Drive-Thru hangars, vaults over walls & rivers with Jump-Jets, fires Giant Plasma Beam & Alpha Strike!',
    powerups: ['vulcan', 'salvo6', 'tesla', 'super_slam'],
  },
};

const VEHICLE_ORDER = ['heli', 'vtol', 'tank', 'mech'];

const POWERUPS = {
  // Universal
  repair:         { id: 'repair',         label: '+REPAIR',       short: 'REP',  color: '#22c55e', icon: '+',  scope: 'all',  desc: 'Restore 45% Armor' },
  shield:         { id: 'shield',         label: '+SHIELD',       short: 'SHD',  color: '#38bdf8', icon: '◈',  scope: 'all',  desc: '+85 Overcharge Shield' },
  special_charge: { id: 'special_charge', label: '+SUPER CHARGE', short: 'SUP',  color: '#f97316', icon: '★',  scope: 'all',  desc: '+1 Super Weapon Charge (Max 3)' },
  super_resupply: { id: 'super_resupply', label: 'SUPER RESUPPLY',short: 'SUP',  color: '#fb923c', icon: '★',  scope: 'all',  desc: '+1 Super Weapon Charge (Max 3)' },
  rapid:          { id: 'rapid',          label: 'RAPID FIRE',    short: 'RPD',  color: '#facc15', icon: '»',  scope: 'all',  desc: '18s Hyper Fire Rate' },
  turbo:          { id: 'turbo',          label: 'TURBO SPEED',   short: 'TRB',  color: '#06b6d4', icon: '⚡', scope: 'all',  desc: '18s Speed & Boost' },
  magnet:         { id: 'magnet',         label: 'LOOT MAGNET',   short: 'MAG',  color: '#e879f9', icon: 'U',  scope: 'all',  desc: 'Pulls crates, scrap & medals' },
  weapon_up:      { id: 'weapon_up',      label: 'WEAPON LV+',    short: 'WPN',  color: '#fde047', icon: '▲',  scope: 'all',  desc: 'Upgrade Weapon Tier (Lv1-3)' },

  // Salvage Scrap (Raptor-style Supply Pad currency)
  scrap:          { id: 'scrap',          label: 'SCRAP',         short: 'SCR',  color: '#fbbf24', icon: '⚙',  scope: 'all',  isScrap: true, scrapValue: 10, desc: '+10 Salvage Scrap for Supply Pads' },

  // Raiden-style hidden off-road medals (score + chain bonus)
  medal_gold:     { id: 'medal_gold',     label: 'GOLD MEDAL',    short: 'GLD',  color: '#facc15', icon: '★',  scope: 'all',  isMedal: true, medalValue: 500,  desc: '+500 Score & Medal Chain' },
  medal_blue:     { id: 'medal_blue',     label: 'BLUE MEDAL',    short: 'BLU',  color: '#38bdf8', icon: '◆',  scope: 'all',  isMedal: true, medalValue: 1000, desc: '+1000 Score & Medal Chain' },
  medal_miclus:   { id: 'medal_miclus',   label: 'MICLUS MEDAL',  short: 'MCL',  color: '#e879f9', icon: '✦',  scope: 'all',  isMedal: true, medalValue: 2500, desc: 'Rare +2500 Score & Chain!' },

  // Heli
  wingman:        { id: 'wingman',        label: '+WINGMAN HELI', short: 'WNG',  color: '#38bdf8', icon: 'W',  scope: 'heli', desc: 'Flanking Mini-Heli Drone (Ground-Strike)' },
  hellfire:       { id: 'hellfire',       label: 'HELLFIRE PODS', short: 'HFR',  color: '#fb7185', icon: 'M',  scope: 'heli', desc: 'Homing Ground-Strike Missiles' },
  rotary5:        { id: 'rotary5',        label: '5-WAY ROTARY',  short: '5WY',  color: '#facc15', icon: 'V',  scope: 'heli', desc: '5-Way Autocannon Spread' },
  napalm:         { id: 'napalm',         label: 'CLUSTER NAPALM',short: 'NPL',  color: '#f97316', icon: '🔥', scope: 'heli', desc: 'Super spawns Napalm' },

  // VTOL
  railgun:        { id: 'railgun',        label: 'RAILGUN',       short: 'RLG',  color: '#67e8f9', icon: 'I',  scope: 'vtol', desc: 'Wall-Piercing Railgun' },
  swarm:          { id: 'swarm',          label: 'SWARM MISSILES',short: 'SWM',  color: '#c084fc', icon: 'S',  scope: 'vtol', desc: 'Ground-Strike Micro-Missiles' },
  emp:            { id: 'emp',            label: 'EMP NOVA',      short: 'EMP',  color: '#60a5fa', icon: '◎',  scope: 'vtol', desc: 'Super triggers EMP Stun' },
  plasma_trail:   { id: 'plasma_trail',   label: 'PLASMA WAKE',   short: 'PLS',  color: '#f472b6', icon: '≈',  scope: 'vtol', desc: 'Afterburner Plasma Trail' },

  // Tank
  mortar:         { id: 'mortar',         label: 'SIEGE MORTAR',  short: 'MRT',  color: '#fb923c', icon: '●',  scope: 'tank', desc: 'Huge AoE Building Buster' },
  twin_barrel:    { id: 'twin_barrel',    label: 'TWIN BARREL',   short: 'TWN',  color: '#4ade80', icon: '‖',  scope: 'tank', desc: 'Dual Main Cannons' },
  dozer:          { id: 'dozer',          label: 'DOZER BLADE',   short: 'DZR',  color: '#facc15', icon: '⏢',  scope: 'tank', desc: 'Instant Wall Smash Plow' },
  reactive:       { id: 'reactive',       label: 'REACTIVE ARMOR',short: 'RCT',  color: '#34d399', icon: '⬡',  scope: 'tank', desc: 'Explosive Counter-Blast' },

  // Mech
  vulcan:         { id: 'vulcan',         label: 'TWIN VULCANS',  short: 'VLC',  color: '#fbbf24', icon: '≡',  scope: 'mech', desc: 'Blistering Minigun Storm' },
  salvo6:         { id: 'salvo6',         label: '6-ROCKET SALVO',short: 'SLV',  color: '#f87171', icon: '❖',  scope: 'mech', desc: 'Upgraded Homing Salvo' },
  tesla:          { id: 'tesla',          label: 'ARC TESLA',     short: 'TSL',  color: '#38bdf8', icon: '⚡', scope: 'mech', desc: 'Chain Lightning Aura' },
  super_slam:     { id: 'super_slam',     label: 'SUPER SLAM',    short: 'SLM',  color: '#fb923c', icon: '◉',  scope: 'mech', desc: 'Massive Wall-Flattening Stomp' },
};

const UNIVERSAL_POWERUPS = ['repair', 'shield', 'super_resupply', 'rapid', 'turbo', 'magnet', 'weapon_up'];
const MEDAL_CHAIN_WINDOW = 5.0; // seconds to chain medals for bonus multiplier
const MEDAL_CHAIN_MAX = 10;

const ENEMY_TYPES = {
  jeep:              { id: 'jeep',              name: 'Gunner Jeep',            isAir: false, domain: 'ground', isBoss: false, isMiniBoss: false, radius: 18, hp: 55,    speed: 155, fireRate: 1.15, dmg: 9,  projSpeed: 420, range: 440, score: 120,  color: '#ef4444' },
  tank:              { id: 'tank',              name: 'Patrol Tank',            isAir: false, domain: 'ground', isBoss: false, isMiniBoss: false, radius: 24, hp: 145,   speed: 92,  fireRate: 1.85, dmg: 22, projSpeed: 445, range: 510, score: 260,  color: '#dc2626' },
  aa:                { id: 'aa',                name: 'AA Flak Turret',         isAir: false, domain: 'ground', isBoss: false, isMiniBoss: false, radius: 20, hp: 115,   speed: 0,   fireRate: 0.72, dmg: 11, projSpeed: 520, range: 570, score: 220,  color: '#f97316' },
  bunker:            { id: 'bunker',            name: 'Rocket Bunker',          isAir: false, domain: 'ground', isBoss: false, isMiniBoss: false, radius: 24, hp: 185,   speed: 0,   fireRate: 2.2,  dmg: 26, projSpeed: 365, range: 600, score: 300,  color: '#b91c1c' },
  gunship:           { id: 'gunship',           name: 'Enemy Gunship',          isAir: true,  domain: 'air',    isBoss: false, isMiniBoss: false, radius: 22, hp: 120,   speed: 165, fireRate: 0.95, dmg: 12, projSpeed: 490, range: 510, score: 280,  color: '#f43f5e' },
  walker:            { id: 'walker',            name: 'Siege Walker',           isAir: false, domain: 'ground', isBoss: false, isMiniBoss: false, radius: 26, hp: 235,   speed: 88,  fireRate: 1.25, dmg: 18, projSpeed: 475, range: 530, score: 420,  color: '#ea580c' },
  convoy:            { id: 'convoy',            name: 'Supply Convoy',          isAir: false, domain: 'ground', isBoss: false, isMiniBoss: false, radius: 24, hp: 140,   speed: 135, fireRate: 999,  dmg: 0,  projSpeed: 0,   range: 0,   score: 500,  color: '#facc15' },
  gunboat_patrol:    { id: 'gunboat_patrol',    name: 'Patrol Gunboat',         isAir: false, domain: 'water',  isBoss: false, isMiniBoss: false, radius: 28, hp: 160,   speed: 150, fireRate: 1.15, dmg: 14, projSpeed: 470, range: 580, score: 340,  color: '#0ea5e9' },
  gunboat_heavy:     { id: 'gunboat_heavy',     name: 'Coastal Frigate',        isAir: false, domain: 'water',  isBoss: false, isMiniBoss: false, isFrigate: true, radius: 56, hp: 900, speed: 60, fireRate: 1.35, dmg: 22, projSpeed: 460, range: 660, score: 1100, color: '#0284c7' },
  miniboss_gunboat:  { id: 'miniboss_gunboat',  name: 'AMPHIBIOUS GUNBOAT',     isAir: false, domain: 'ground', isBoss: false, isMiniBoss: true,  radius: 44, hp: 920,   speed: 95,  fireRate: 1.05, dmg: 16, projSpeed: 460, range: 620, score: 1500, color: '#0284c7' },
  miniboss_crawler:  { id: 'miniboss_crawler',  name: 'HEAVY SIEGE CRAWLER',    isAir: false, domain: 'ground', isBoss: false, isMiniBoss: true,  radius: 48, hp: 1150,  speed: 62,  fireRate: 1.15, dmg: 20, projSpeed: 450, range: 640, score: 1800, color: '#ea580c' },
  miniboss_twinmech: { id: 'miniboss_twinmech', name: 'TWIN HEAVY MECH',        isAir: false, domain: 'ground', isBoss: false, isMiniBoss: true,  radius: 40, hp: 820,   speed: 105, fireRate: 0.95, dmg: 18, projSpeed: 480, range: 620, score: 1300, color: '#dc2626' },
  boss_harbor:       { id: 'boss_harbor',       name: 'HARBOR COMMAND GUNSHIP', isAir: true,  domain: 'air',    isBoss: true,  isMiniBoss: false, radius: 86, hp: 12000, speed: 95,  fireRate: 0.92, dmg: 19, projSpeed: 480, range: 720, score: 4500, color: '#e11d48' },
  boss_goliath:      { id: 'boss_goliath',      name: 'SIEGE GOLIATH TANK',     isAir: false, domain: 'ground', isBoss: true,  isMiniBoss: false, radius: 96, hp: 14400, speed: 62,  fireRate: 0.88, dmg: 24, projSpeed: 460, range: 740, score: 5500, color: '#c2410c' },
  boss_dreadnought:  { id: 'boss_dreadnought',  name: 'OUTPOST X DREADNOUGHT',  isAir: false, domain: 'ground', isBoss: true,  isMiniBoss: false, radius: 112, hp: 16800, speed: 52, fireRate: 0.80, dmg: 25, projSpeed: 470, range: 780, score: 7500, color: '#991b1b' },
};
const ENEMY_TYPE_LIST = Object.keys(ENEMY_TYPES);

// Armored Train Car Specs (M2 Freight & M3 Siege Viaduct)
const TRAIN_CAR_SPECS = {
  loco:    { kind: 'loco',    name: 'Armored Locomotive', w: 170, h: 68, hp: 700, dmg: 14, fireRate: 1.4,  projSpeed: 460 },
  twin:    { kind: 'twin',    name: 'Twin-Cannon Car',    w: 148, h: 62, hp: 420, dmg: 22, fireRate: 1.35, projSpeed: 450 },
  flak:    { kind: 'flak',    name: 'Flak AA Car',        w: 148, h: 62, hp: 380, dmg: 14, fireRate: 0.85, projSpeed: 540, antiAir: true },
  supply:  { kind: 'supply',  name: 'Volatile Ammo Car',  w: 144, h: 60, hp: 300, dmg: 0,  fireRate: 999,  projSpeed: 0,   volatile: true, chainDmg: 250 },
  heavy:   { kind: 'heavy',   name: 'Railgun Siege Car',  w: 152, h: 64, hp: 520, dmg: 34, fireRate: 2.2,  projSpeed: 640, railgun: true },
  caboose: { kind: 'caboose', name: 'Escort Caboose',     w: 144, h: 60, hp: 340, dmg: 12, fireRate: 1.5,  projSpeed: 440, dropsEscorts: true },
};

// Data-Driven Class Ability & Resource Table
const CLASS_ABILITIES = {
  heli: {
    resource: { kind: 'none', label: '', max: 0 },
    special: { id: 'heli_hellfire', name: 'HELLFIRE BARRAGE', isHeavy: true },
    boost: { id: 'barrel_dash', name: 'BARREL DASH' },
    doubleTapBoost: null,
    doubleTapSpecial: null,
    directionalArmor: false,
  },
  vtol: {
    resource: { kind: 'locks', label: 'LOCKS', max: 6, maxSwarm: 8, coneRad: 0.52, range: 720, lockTime: 0.25, paintDur: 4.5, coopDetonateMult: 1.60, soloDetonateMult: 1.25 },
    special: { id: 'vtol_cluster', name: 'CLUSTER BOMB', isHeavy: true, lockBonusMult: 1.25, homingTurn: 12.0 },
    boost: { id: 'afterburner', name: 'AFTERBURNER' },
    doubleTapBoost: null,
    doubleTapSpecial: null,
    directionalArmor: false,
  },
  tank: {
    resource: {
      kind: 'mode', label: 'SIEGE', deployDur: 0.70,
      siegeDmgMult: 1.65, siegeRateMult: 1.45, siegeSplash: 120,
      mortarMinRange: 160, mortarMaxRange: 760, mortarSpeed: 620,
      mortarMinFlight: 0.55, mortarMaxFlight: 1.25, mortarPeakMin: 70, mortarPeakMax: 200,
      hullTurnRate: 5.5, hullMoveEps: 15, reverseArc: 2.36, reverseFlip: false,
      mineInterval: 4.0, mineMax: 3, mineArmTime: 0.8, mineDetectR: 140, mineSplash: 90, mineDmg: 110,
    },
    special: { id: 'tank_mortar', name: 'SIEGE MORTAR', isHeavy: true },
    boost: { id: 'ram_boost', name: 'RAM BOOST' },
    doubleTapBoost: { id: 'siege_toggle', name: 'SIEGE MODE' },
    doubleTapSpecial: null,
    directionalArmor: { frontArcRad: 0.96, rearArcRad: 2.18, frontMult: 0.70, rearMult: 1.25 },
  },
  mech: {
    resource: { kind: 'heat', label: 'HEAT', max: 100, primaryHeat: 3.5, salvoHeat: 22, alphaHeat: 45, beamHeat: 55, coolRate: 14, walkCoolRate: 18, hotThresh: 70, hotDmgMult: 1.15, overheatDur: 2.2, overheatSlowMult: 0.65, jumpVentAmount: 30 },
    special: { id: 'mech_beam', name: 'PLASMA BEAM', isHeavy: true },
    boost: { id: 'jump_jet', name: 'JUMP-JET SLAM' },
    doubleTapBoost: null,
    doubleTapSpecial: { id: 'alpha_strike', name: 'ALPHA STRIKE', isHeavy: true },
    directionalArmor: { frontArcRad: 0.96, rearArcRad: 2.18, frontMult: 0.70, rearMult: 1.25 },
  },
};

// Destructible Boss, Mini-Boss & Frigate Gun Emplacements (scaled ~1.4x for v0.5.0 chassis)
const BOSS_SUBSYSTEMS = {
  gunboat_heavy: [
    { id: 'bow_cannon', name: 'BOW DECK GUN',   ox: 0,   oy: 44,  hp: 260, fireRate: 1.8, dmg: 18, projSpeed: 460 },
    { id: 'stern_flak', name: 'STERN AA POD',   ox: 0,   oy: -44, hp: 240, fireRate: 1.2, dmg: 12, projSpeed: 520 },
  ],
  miniboss_gunboat: [
    { id: 'bow_cannon', name: 'BOW CANNON',     ox: 0,   oy: 30,  hp: 240, fireRate: 1.5, dmg: 16, projSpeed: 460 },
    { id: 'stern_flak', name: 'STERN FLAK',     ox: 0,   oy: -30, hp: 220, fireRate: 1.1, dmg: 12, projSpeed: 500 },
  ],
  miniboss_crawler: [
    { id: 'tread_l',      name: 'LEFT CRAWLER POD', ox: -34, oy: 0,  hp: 300, fireRate: 1.7, dmg: 18, projSpeed: 440 },
    { id: 'siege_turret', name: 'SIEGE TURRET',     ox: 0,   oy: 26, hp: 320, fireRate: 1.5, dmg: 22, projSpeed: 460 },
  ],
  miniboss_twinmech: [
    { id: 'pod_l', name: 'LEFT ROCKET POD',  ox: -30, oy: 8, hp: 210, fireRate: 1.4, dmg: 16, projSpeed: 470 },
    { id: 'pod_r', name: 'RIGHT ROCKET POD', ox: 30,  oy: 8, hp: 210, fireRate: 1.4, dmg: 16, projSpeed: 470 },
  ],
  // Final Bosses: 4-6 independently destructible gun emplacements
  boss_harbor: [
    { id: 'pod_l',    name: 'PORT ROCKET POD',      ox: -54, oy: 16,  hp: 1150, fireRate: 1.55, dmg: 16, projSpeed: 470 },
    { id: 'pod_r',    name: 'STARBOARD ROCKET POD', ox: 54,  oy: 16,  hp: 1150, fireRate: 1.55, dmg: 16, projSpeed: 470 },
    { id: 'chin_gun', name: 'CHIN AUTOCANNON',      ox: 0,   oy: 48,  hp: 950,  fireRate: 1.15, dmg: 14, projSpeed: 510 },
    { id: 'rotor',    name: 'TAIL ROTOR BATTERY',   ox: 0,   oy: -56, hp: 900,  fireRate: 1.85, dmg: 18, projSpeed: 460 },
  ],
  boss_goliath: [
    { id: 'tread_l',   name: 'LEFT TREAD BATTERY',   ox: -62, oy: 12,  hp: 1250, fireRate: 1.75, dmg: 20, projSpeed: 450 },
    { id: 'tread_r',   name: 'RIGHT TREAD BATTERY',  ox: 62,  oy: 12,  hp: 1250, fireRate: 1.75, dmg: 20, projSpeed: 450 },
    { id: 'sponson_l', name: 'PORT SPONSON FLAK',    ox: -52, oy: -32, hp: 1050, fireRate: 1.25, dmg: 14, projSpeed: 520 },
    { id: 'sponson_r', name: 'STBD SPONSON FLAK',    ox: 52,  oy: -32, hp: 1050, fireRate: 1.25, dmg: 14, projSpeed: 520 },
    { id: 'cannon',    name: 'TWIN SIEGE CANNON',    ox: 0,   oy: 44,  hp: 1450, fireRate: 1.60, dmg: 26, projSpeed: 480 },
  ],
  boss_dreadnought: [
    { id: 'turret_l',    name: 'PORT BARGE TURRET',  ox: -72, oy: 18,  hp: 1350, fireRate: 1.50, dmg: 22, projSpeed: 470 },
    { id: 'turret_r',    name: 'STBD BARGE TURRET',  ox: 72,  oy: 18,  hp: 1350, fireRate: 1.50, dmg: 22, projSpeed: 470 },
    { id: 'bow_turret',  name: 'BOW TRIPLE TURRET',  ox: 0,   oy: 56,  hp: 1550, fireRate: 1.35, dmg: 24, projSpeed: 490 },
    { id: 'flak_l',      name: 'PORT AA BATTERY',    ox: -54, oy: -34, hp: 1050, fireRate: 1.10, dmg: 14, projSpeed: 530 },
    { id: 'flak_r',      name: 'STBD AA BATTERY',    ox: 54,  oy: -34, hp: 1050, fireRate: 1.10, dmg: 14, projSpeed: 530 },
    { id: 'vent_baffle', name: 'REACTOR VENT BAFFLE',ox: 0,   oy: -52, hp: 1200, fireRate: 1.90, dmg: 20, projSpeed: 460 },
  ],
};
const REACTOR_VENT_MULT = 2.5;

// Destruction & Set-Piece Constants
const DESTRUCTION_CFG = {
  stage1Thresh: 0.66,
  stage2Thresh: 0.33,
  collapseCrushDmg: 120,
  collapseExtMult: 0.45,
  towerFallMult: 1.20,
  fuseMinTicks: 8,
  fuseJitterTicks: 5,
  fuseMaxPerTick: 4,
  fuseMaxHops: 6,
  fordSpeedMult: 0.55,
  rubbleEnemySpeedMult: 0.80,
  transformerBlackoutR: 420,
  transformerStunDur: 6.0,
  scarLogCap: 1500,
  treadLogCap: 200,
};
