# OUTPOST X

**Tiger Heli meets Tank Blitz** — a modern-retro top-down arcade co-op shooter on an open 3200×3200 destructible battlefield.

## Play Online
- **GitHub Pages**: https://bernieasksai.github.io/outpost-x/

## Features (v0.1.0 Prototype)
- **4 Distinct Playable Vehicles** (pick on title screen or swap mid-mission on green Supply/Repair Pads):
  - **Tiger Heli** (Air): Flies over walls & buildings, twin autocannons, screen-clearing Carpet Bomb, evasive Barrel Dash. Powerups: Wingman Mini-Helis, Hellfire Homing Missiles, 5-Way Rotary Spread, Cluster Napalm.
  - **Valkyrie VTOL** (Air): Hover precision + blazing Afterburner Jet Dash, twin plasma cannons, 6-Missile Lock-On Barrage. Powerups: Wall-Piercing Railgun, Swarm Micro-Missiles, EMP Shockwave Nova, Plasma Afterburner Trail.
  - **Blitz Tank** (Ground): Independent 360° turret, crushes sandbags/fences/crates, drives straight through Drive-Through Warehouses & Hangars, Ram-Boosts through concrete walls. Powerups: Siege Mortar, Twin-Barrel Cannon, Dozer Ram Blade, Reactive Armor.
  - **Titan Mech** (Walker): Omnidirectional bipedal walker, crushes low obstacles, strides through Drive-Through buildings, Jump-Jet Leaps over walls with Seismic Stomp shockwave, Shoulder Rocket Salvo. Powerups: Twin Vulcan Miniguns, 6-Rocket Homing Salvo, Arc Tesla Coil, Super Seismic Slam.
- **Destructible & Drive-Through Battlefield**: Reinforced walls, solid Radar Towers & Factories, chain-reaction Fuel Silos & Barrels, crushable barricades, and Drive-Through Warehouses with dynamic roof cutaway and permanent wall breach holes.
- **Co-op Multiplayer (up to 4 players)**: Built-in WebRTC P2P Host/Client Copy-Paste lobby with strict Build ID version checking and heartbeat disconnect handling.
- **High-Contrast Adjustable UI**: Built for readability with **Normal / Large (default) / XL** UI scale presets, plus full Desktop (keyboard + mouse) and Mobile/Tablet (dual virtual joysticks + touch buttons) support.

## Controls
- **Desktop**: `WASD` / Arrows to move • Mouse to aim • Left-Click to fire • `Space` / Right-Click for Special/Bomb • `Shift` for Boost/Dash/Jump-Jet • `E` on a green Supply Pad to swap vehicle • `P`/`Esc` pause • `M` mute.
- **Touch (Pixel / iPad)**: Left stick move • Right stick aim & auto-fire • Big **BOMB**, **BOOST**, and **SWAP** buttons.

## Build & Verify Locally
```bash
python3 tools/assemble.py
node tests/verify.js
```
