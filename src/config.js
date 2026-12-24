'use strict';

const GAME_VERSION = '0.3.0';
const BUILD_ID = '__BUILD_ID__';
const NET_PROTOCOL_VER = 3;

// Wide vertical corridor battlefield (push south -> north at your own pace)
const WORLD_W = 1600;
const WORLD_H = 5600;
const FIXED_DT = 1 / 60;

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
    bossType: 'boss_harbor',
    bossName: 'HARBOR COMMAND GUNSHIP',
    accent: '#38bdf8',
    ambientDark: 0.22,
    brief: 'Storm the dark surf beachhead, cross the fortified river bridges, smash through Drive-Thru boat hangars, and destroy the Harbor Command Gunship.',
  },
  {
    id: 1,
    num: 2,
    code: 'M2',
    name: 'SCORCHED REFINERY',
    subtitle: 'Industrial Fuel Canyon & Chokepoints',
    theme: 'refinery',
    seed: 2022,
    bossType: 'boss_goliath',
    bossName: 'SIEGE GOLIATH HEAVY TANK',
    accent: '#fb923c',
    ambientDark: 0.18,
    brief: 'Breach multi-layer concrete wall chokepoints or flank via Drive-Thru motor pools, detonate chain-reaction fuel silos, and crush the Siege Goliath.',
  },
  {
    id: 2,
    num: 3,
    code: 'M3',
    name: 'IRON CITADEL',
    subtitle: 'Blackout Fortress & Searchlight Killboxes',
    theme: 'citadel',
    seed: 3033,
    bossType: 'boss_dreadnought',
    bossName: 'OUTPOST X DREADNOUGHT',
    accent: '#f43f5e',
    ambientDark: 0.30,
    brief: 'Infiltrate the blackout fortress under sweeping searchlights, tear through neon weapons hangars, and annihilate the Outpost X Dreadnought.',
  },
];

const VEHICLES = {
  heli: {
    id: 'heli',
    name: 'TIGER HELI',
    role: 'Attack Chopper',
    badge: 'AIR',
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
    specialName: 'CARPET BOMB',
    specialCd: 6.5,
    boostName: 'BARREL DASH',
    boostCd: 2.8,
    boostDur: 0.36,
    desc: 'Flies over walls, rivers & buildings. Twin autocannons, screen-clearing Carpet Bomb & Wingman Mini-Helis.',
    powerups: ['wingman', 'hellfire', 'rotary5', 'napalm'],
  },
  vtol: {
    id: 'vtol',
    name: 'VALKYRIE VTOL',
    role: 'Strike Jet',
    badge: 'AIR',
    color: '#a78bfa',
    accent: '#38bdf8',
    isAir: true,
    canCrush: false,
    canDriveThrough: false,
    radius: 23,
    maxHp: 125,
    armor: 0.95,
    speed: 320,
    fireRate: 0.14,
    dmg: 23,
    projSpeed: 920,
    specialName: 'LOCK BARRAGE',
    specialCd: 6.0,
    boostName: 'AFTERBURNER',
    boostCd: 3.0,
    boostDur: 0.55,
    desc: 'Hover precision + blazing Afterburner strafing runs. Wall-piercing Railgun, EMP Nova & 6-missile Barrage.',
    powerups: ['railgun', 'swarm', 'emp', 'plasma_trail'],
  },
  tank: {
    id: 'tank',
    name: 'BLITZ TANK',
    role: 'Heavy Armor',
    badge: 'GROUND',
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
    specialName: 'SIEGE BLAST',
    specialCd: 5.5,
    boostName: 'RAM BOOST',
    boostCd: 3.3,
    boostDur: 0.55,
    desc: '360° turret, flattens trees & barricades, smashes straight through Drive-Thru hangars & walls with Ram Boost!',
    powerups: ['mortar', 'twin_barrel', 'dozer', 'reactive'],
  },
  mech: {
    id: 'mech',
    name: 'TITAN MECH',
    role: 'Assault Walker',
    badge: 'WALKER',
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
    specialName: 'ROCKET SALVO',
    specialCd: 5.8,
    boostName: 'JUMP-JET SLAM',
    boostCd: 3.7,
    boostDur: 0.65,
    desc: 'Strides through Drive-Thru hangars, vaults over walls & rivers with Jump-Jets & lands with a Seismic Stomp!',
    powerups: ['vulcan', 'salvo6', 'tesla', 'super_slam'],
  },
};

const VEHICLE_ORDER = ['heli', 'vtol', 'tank', 'mech'];

const POWERUPS = {
  // Universal
  repair:         { id: 'repair',         label: '+REPAIR',       short: 'REP',  color: '#22c55e', icon: '+',  scope: 'all',  desc: 'Restore 45% Armor' },
  shield:         { id: 'shield',         label: '+SHIELD',       short: 'SHD',  color: '#38bdf8', icon: '◈',  scope: 'all',  desc: '+85 Overcharge Shield' },
  special_charge: { id: 'special_charge', label: '+BOMB/SPEC',    short: 'SPC',  color: '#f97316', icon: '★',  scope: 'all',  desc: '+1 Special Charge' },
  rapid:          { id: 'rapid',          label: 'RAPID FIRE',    short: 'RPD',  color: '#facc15', icon: '»',  scope: 'all',  desc: '18s Hyper Fire Rate' },
  turbo:          { id: 'turbo',          label: 'TURBO SPEED',   short: 'TRB',  color: '#06b6d4', icon: '⚡', scope: 'all',  desc: '18s Speed & Boost' },
  magnet:         { id: 'magnet',         label: 'SALVAGE MAG',   short: 'MAG',  color: '#e879f9', icon: 'U',  scope: 'all',  desc: 'Pulls crates & loot' },
  weapon_up:      { id: 'weapon_up',      label: 'WEAPON LV+',    short: 'WPN',  color: '#fde047', icon: '▲',  scope: 'all',  desc: 'Upgrade Weapon Tier (Lv1-3)' },

  // Heli
  wingman:        { id: 'wingman',        label: '+WINGMAN HELI', short: 'WNG',  color: '#38bdf8', icon: 'W',  scope: 'heli', desc: 'Flanking Mini-Heli Drone' },
  hellfire:       { id: 'hellfire',       label: 'HELLFIRE',      short: 'HFR',  color: '#fb7185', icon: 'M',  scope: 'heli', desc: 'Homing Hellfire Missiles' },
  rotary5:        { id: 'rotary5',        label: '5-WAY ROTARY',  short: '5WY',  color: '#facc15', icon: 'V',  scope: 'heli', desc: '5-Way Autocannon Spread' },
  napalm:         { id: 'napalm',         label: 'CLUSTER NAPALM',short: 'NPL',  color: '#f97316', icon: '🔥', scope: 'heli', desc: 'Carpet Bomb spawns Napalm' },

  // VTOL
  railgun:        { id: 'railgun',        label: 'RAILGUN',       short: 'RLG',  color: '#67e8f9', icon: 'I',  scope: 'vtol', desc: 'Wall-Piercing Railgun' },
  swarm:          { id: 'swarm',          label: 'SWARM MISSILES',short: 'SWM',  color: '#c084fc', icon: 'S',  scope: 'vtol', desc: 'Micro-Missile Swarm' },
  emp:            { id: 'emp',            label: 'EMP NOVA',      short: 'EMP',  color: '#60a5fa', icon: '◎',  scope: 'vtol', desc: 'Special triggers EMP Stun' },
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

const UNIVERSAL_POWERUPS = ['repair', 'shield', 'special_charge', 'rapid', 'turbo', 'magnet', 'weapon_up'];

const ENEMY_TYPES = {
  jeep:            { id: 'jeep',            name: 'Gunner Jeep',     isAir: false, isBoss: false, radius: 18, hp: 55,   speed: 155, fireRate: 1.15, dmg: 9,  projSpeed: 420, range: 440, score: 120,  color: '#ef4444' },
  tank:            { id: 'tank',            name: 'Patrol Tank',     isAir: false, isBoss: false, radius: 24, hp: 145,  speed: 92,  fireRate: 1.85, dmg: 22, projSpeed: 445, range: 510, score: 260,  color: '#dc2626' },
  aa:              { id: 'aa',              name: 'AA Flak Turret',  isAir: false, isBoss: false, radius: 20, hp: 115,  speed: 0,   fireRate: 0.72, dmg: 11, projSpeed: 520, range: 570, score: 220,  color: '#f97316' },
  bunker:          { id: 'bunker',          name: 'Rocket Bunker',   isAir: false, isBoss: false, radius: 24, hp: 185,  speed: 0,   fireRate: 2.2,  dmg: 26, projSpeed: 365, range: 600, score: 300,  color: '#b91c1c' },
  gunship:         { id: 'gunship',         name: 'Enemy Gunship',   isAir: true,  isBoss: false, radius: 22, hp: 120,  speed: 165, fireRate: 0.95, dmg: 12, projSpeed: 490, range: 510, score: 280,  color: '#f43f5e' },
  walker:          { id: 'walker',          name: 'Siege Walker',    isAir: false, isBoss: false, radius: 26, hp: 235,  speed: 88,  fireRate: 1.25, dmg: 18, projSpeed: 475, range: 530, score: 420,  color: '#ea580c' },
  convoy:          { id: 'convoy',          name: 'Supply Convoy',   isAir: false, isBoss: false, radius: 24, hp: 140,  speed: 125, fireRate: 999,  dmg: 0,  projSpeed: 0,   range: 0,   score: 500,  color: '#facc15' },
  boss_harbor:     { id: 'boss_harbor',     name: 'HARBOR COMMAND GUNSHIP', isAir: true,  isBoss: true, radius: 52, hp: 1350, speed: 105, fireRate: 0.95, dmg: 19, projSpeed: 480, range: 680, score: 2800, color: '#e11d48' },
  boss_goliath:    { id: 'boss_goliath',    name: 'SIEGE GOLIATH TANK',     isAir: false, isBoss: true, radius: 60, hp: 1850, speed: 68,  fireRate: 0.90, dmg: 24, projSpeed: 460, range: 690, score: 3500, color: '#c2410c' },
  boss_dreadnought:{ id: 'boss_dreadnought',name: 'OUTPOST X DREADNOUGHT',  isAir: false, isBoss: true, radius: 68, hp: 2400, speed: 58,  fireRate: 0.80, dmg: 25, projSpeed: 470, range: 720, score: 5000, color: '#991b1b' },
};


// v0.3.0 Data-Driven Class Ability & Resource Table
const CLASS_ABILITIES = {
  heli: {
    resource: { kind: 'none', label: '', max: 0 },
    special: { id: 'carpet_bomb', name: 'CARPET BOMB', isHeavy: true },
    boost: { id: 'barrel_dash', name: 'BARREL DASH' },
    doubleTapBoost: null,
    doubleTapSpecial: null,
    directionalArmor: false,
  },
  vtol: {
    resource: { kind: 'locks', label: 'LOCKS', max: 6, maxSwarm: 8, coneRad: 0.52, range: 720, lockTime: 0.25, paintDur: 4.5, coopDetonateMult: 1.60, soloDetonateMult: 1.25 },
    special: { id: 'lock_salvo', name: 'LOCK BARRAGE', isHeavy: true, lockBonusMult: 1.25, homingTurn: 12.0 },
    boost: { id: 'afterburner', name: 'AFTERBURNER' },
    doubleTapBoost: null,
    doubleTapSpecial: null,
    directionalArmor: false,
  },
  tank: {
    resource: { kind: 'mode', label: 'SIEGE', deployDur: 0.70, siegeDmgMult: 1.60, siegeRateMult: 1.35, siegeSplash: 110, siegeProjSpeed: 960, siegeLife: 1.32, mineInterval: 4.0, mineMax: 3, mineArmTime: 0.8, mineDetectR: 140, mineSplash: 90, mineDmg: 110 },
    special: { id: 'siege_blast', name: 'SIEGE BLAST', isHeavy: true },
    boost: { id: 'ram_boost', name: 'RAM BOOST' },
    doubleTapBoost: { id: 'siege_toggle', name: 'SIEGE MODE' },
    doubleTapSpecial: null,
    directionalArmor: { frontArcRad: 0.96, rearArcRad: 2.18, frontMult: 0.70, rearMult: 1.25 },
  },
  mech: {
    resource: { kind: 'heat', label: 'HEAT', max: 100, primaryHeat: 3.5, salvoHeat: 22, alphaHeat: 45, coolRate: 14, walkCoolRate: 18, hotThresh: 70, hotDmgMult: 1.15, overheatDur: 2.2, overheatSlowMult: 0.65, jumpVentAmount: 30 },
    special: { id: 'rocket_salvo', name: 'ROCKET SALVO', isHeavy: true },
    boost: { id: 'jump_jet', name: 'JUMP-JET SLAM' },
    doubleTapBoost: null,
    doubleTapSpecial: { id: 'alpha_strike', name: 'ALPHA STRIKE', isHeavy: true },
    directionalArmor: { frontArcRad: 0.96, rearArcRad: 2.18, frontMult: 0.70, rearMult: 1.25 },
  },
};

// v0.3.0 Destructible Boss Subsystems -> exposes x2.5 Reactor Vent
const BOSS_SUBSYSTEMS = {
  boss_harbor: [
    { id: 'pod_l', name: 'PORT ROCKET POD', ox: -36, oy: 10, hp: 320 },
    { id: 'pod_r', name: 'STARBOARD ROCKET POD', ox: 36, oy: 10, hp: 320 },
    { id: 'rotor', name: 'TAIL ROTOR', ox: 0, oy: -42, hp: 280 },
  ],
  boss_goliath: [
    { id: 'tread_l', name: 'LEFT TREAD', ox: -40, oy: 0, hp: 380 },
    { id: 'tread_r', name: 'RIGHT TREAD', ox: 40, oy: 0, hp: 380 },
    { id: 'cannon', name: 'SIEGE CANNON', ox: 0, oy: 28, hp: 420 },
  ],
  boss_dreadnought: [
    { id: 'turret_l', name: 'PORT TURRET', ox: -46, oy: 12, hp: 440 },
    { id: 'turret_r', name: 'STARBOARD TURRET', ox: 46, oy: 12, hp: 440 },
    { id: 'vent_baffle', name: 'VENT BAFFLE', ox: 0, oy: -38, hp: 360 },
  ],
};
const REACTOR_VENT_MULT = 2.5;

// v0.3.0 Destruction & Set-Piece Constants
const DESTRUCTION_CFG = {
  stage1Thresh: 0.66,
  stage2Thresh: 0.33,
  collapseCrushDmg: 120,
  collapseExtMult: 0.45,
  towerFallMult: 1.20,
  fuseMinTicks: 8,   // ~133ms at 60Hz
  fuseJitterTicks: 5, // 8..12 ticks = 133..200ms
  fuseMaxPerTick: 4,
  fuseMaxHops: 6,
  fordSpeedMult: 0.55,
  rubbleEnemySpeedMult: 0.80,
  transformerBlackoutR: 420,
  transformerStunDur: 6.0,
  scarLogCap: 600,
};
