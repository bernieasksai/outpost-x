# OUTPOST X (v0.2.0)

**Tiger Heli meets Tank Blitz** — a **Gritty Tactical Modern** top-down arcade co-op corridor shooter.

## Play Online
- **GitHub Pages**: https://bernieasksai.github.io/outpost-x/

## What's New in v0.2.0
- **Gritty Tactical Modern Visual Overhaul**: Offscreen-cached weathered asphalt, slate/ash/blackout tactical terrain, animated dark surf & water canals, true 2.5D-extruded buildings with south-facing facades & warning beacons, multi-part detailed vehicle sprites with headlights & thruster cones, swaying & crushable dark tactical pine trees, heavy lingering dark smoke plumes, sweeping searchlight cones, and additive neon glow VFX.
- **3-Mission Advance-at-Your-Own-Pace Vertical Corridor Campaign** (1600×5600 south-to-north):
  - **M1: BLACKWATER LANDING** — Night-ops coastal beachhead, dark surf shoreline, river bridges, Drive-Thru boat sheds, Radar Array, and the **Harbor Command Gunship** boss.
  - **M2: SCORCHED REFINERY** — Industrial fuel canyon, multi-layer concrete wall chokepoints, Drive-Thru motor pool flanks, chain-reaction fuel silos, and the **Siege Goliath Heavy Tank** boss.
  - **M3: IRON CITADEL** — Blackout fortress with sweeping searchlight cones, neon Drive-Thru weapons hangars, elite walkers & gunships, and the **Outpost X Dreadnought** boss.
- **Direct Mission Select + Seamless Campaign Flow**: Pick Mission 1, 2, or 3 straight from the title screen, or clear each mission's Extraction Pad to advance seamlessly with score bonus and optional vehicle swap.

## 4 Playable Vehicle Classes
- **Tiger Heli** (Air): Flies over walls & rivers, Carpet Bomb, Barrel Dash, Wingman Mini-Helis, Hellfire, 5-Way Rotary, Cluster Napalm.
- **Valkyrie VTOL** (Air): Hover + Afterburner Jet Dash, 6-Missile Barrage, Wall-Piercing Railgun, Swarm Micro-Missiles, EMP Nova, Plasma Wake.
- **Blitz Tank** (Ground): Independent 360° turret, flattens trees & barricades, drives straight through Drive-Thru hangars, Ram Boost through walls, Siege Mortar, Twin Barrel, Dozer Blade, Reactive Armor.
- **Titan Mech** (Walker): Strides through Drive-Thru hangars, Jump-Jet Leaps over walls/rivers with Seismic Stomp, Shoulder Rocket Salvo, Twin Vulcans, Arc Tesla Coil, Super Slam.

## Controls
- **Desktop**: `WASD` / Arrows move • Mouse aim & Left-Click fire • `Space` / Right-Click Special • `Shift` Boost/Dash/Jump-Jet • `E` on green Supply Pad to swap vehicle • `P`/`Esc` pause • `M` mute.
- **Touch (Pixel / iPad)**: Dual virtual joysticks + big **BOMB**, **BOOST**, and **SWAP** buttons.

## Build & Verify
```bash
python3 tools/assemble.py
node tests/verify.js
```
