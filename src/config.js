'use strict';

const GAME_VERSION = '0.1.0';
const BUILD_ID = '__BUILD_ID__';
const NET_PROTOCOL_VER = 1;

const WORLD_W = 3200;
const WORLD_H = 3200;
const FIXED_DT = 1 / 60;

const PLAYER_COLORS = ['#38bdf8', '#4ade80', '#fbbf24', '#f472b6'];
const PLAYER_NAMES = ['P1', 'P2', 'P3', 'P4'];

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
    maxHp: 135,
    armor: 1.0,
    speed: 285,
    fireRate: 0.125,
    dmg: 18,
    projSpeed: 760,
    specialName: 'CARPET BOMB',
    specialCd: 6.5,
    boostName: 'BARREL DASH',
    boostCd: 2.8,
    boostDur: 0.36,
    desc: 'Flies over walls & buildings. Twin autocannons, screen-clearing Carpet Bomb & evasive Barrel Dash.',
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
    maxHp: 120,
    armor: 0.95,
    speed: 315,
    fireRate: 0.145,
    dmg: 22,
    projSpeed: 900,
    specialName: 'LOCK BARRAGE',
    specialCd: 6.0,
    boostName: 'AFTERBURNER',
    boostCd: 3.0,
    boostDur: 0.55,
    desc: 'Hover precision + blazing Afterburner strafing runs. Twin plasma cannons & 6-missile Lock-On Barrage.',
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
    maxHp: 270,
    armor: 1.45,
    speed: 205,
    fireRate: 0.44,
    dmg: 62,
    projSpeed: 640,
    specialName: 'SIEGE BLAST',
    specialCd: 5.5,
    boostName: 'RAM BOOST',
    boostCd: 3.4,
    boostDur: 0.55,
    desc: '360° turret, crushes fences/sandbags, drives straight through warehouses & smashes walls with Ram Boost!',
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
    maxHp: 220,
    armor: 1.25,
    speed: 235,
    fireRate: 0.17,
    dmg: 26,
    projSpeed: 720,
    specialName: 'ROCKET SALVO',
    specialCd: 5.8,
    boostName: 'JUMP-JET SLAM',
    boostCd: 3.8,
    boostDur: 0.65,
    desc: 'Strides through drive-through buildings, leaps over walls with Jump-Jets & crushes foes with Seismic Stomp!',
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
  jeep:    { id: 'jeep',    name: 'Gunner Jeep',    isAir: false, radius: 18, hp: 55,   speed: 155, fireRate: 1.15, dmg: 9,  projSpeed: 420, range: 430, score: 120, color: '#ef4444' },
  tank:    { id: 'tank',    name: 'Patrol Tank',    isAir: false, radius: 24, hp: 145,  speed: 92,  fireRate: 1.9,  dmg: 22, projSpeed: 440, range: 500, score: 260, color: '#dc2626' },
  aa:      { id: 'aa',      name: 'AA Flak Turret', isAir: false, radius: 20, hp: 110,  speed: 0,   fireRate: 0.75, dmg: 11, projSpeed: 510, range: 560, score: 220, color: '#f97316' },
  bunker:  { id: 'bunker',  name: 'Rocket Bunker',  isAir: false, radius: 24, hp: 180,  speed: 0,   fireRate: 2.3,  dmg: 26, projSpeed: 360, range: 600, score: 300, color: '#b91c1c' },
  gunship: { id: 'gunship', name: 'Enemy Gunship',  isAir: true,  radius: 22, hp: 115,  speed: 165, fireRate: 0.95, dmg: 12, projSpeed: 490, range: 500, score: 280, color: '#f43f5e' },
  walker:  { id: 'walker',  name: 'Siege Walker',   isAir: false, radius: 26, hp: 230,  speed: 85,  fireRate: 1.25, dmg: 18, projSpeed: 470, range: 520, score: 420, color: '#ea580c' },
  convoy:  { id: 'convoy',  name: 'Supply Convoy',  isAir: false, radius: 24, hp: 140,  speed: 120, fireRate: 999,  dmg: 0,  projSpeed: 0,   range: 0,   score: 500, color: '#facc15' },
  boss:    { id: 'boss',    name: 'DREADNOUGHT',    isAir: false, radius: 66, hp: 1600, speed: 58,  fireRate: 0.85, dmg: 22, projSpeed: 450, range: 680, score: 3000,color: '#991b1b' },
};
