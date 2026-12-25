# Outpost X v0.5.0 Phase 1 → Phase 2 Handoff (Chuck → Cid)

- **Version / Protocol**: `GAME_VERSION = '0.5.0'` | `NET_PROTOCOL_VER = 5`
- **Verified Build**: `BUILD 40214aba` (`index.html` 466,367 bytes, **36/36** `tests/verify.js` checks passing, **0** console/page errors)
- **Ownership**: Phase 1 updated `src/config.js`, `src/map.js`, `src/sim.js`, `src/net.js` (dynamic proto check), `src/main.js`, `src/audio.js`, `tests/verify.js`, rebuilt `index.html`, plus minimal documented compatibility touches in `src/render.js` (listed in §6 below). `src/shell.html` was **not** modified.

---

## 1. Boss Camera & Off-Screen Indicators (`src/render.js` Contract)

- **Aggressive boss framing removed**: `_bossHudFrame` / northward boss pinning is no longer called. Camera stays centered on the local player (`±56 px` horizontal deadzone + capped co-op pull) during boss fights with relative subtle zoom `baseZoom * BOSS_CAM_ZOOM_MULT` (`0.85`, clamped `>= 0.45`).
- **`renderer.lastBossMarkers`**: Populated every frame alongside `renderer.lastAllyMarkers` whenever a boss or mini-boss is outside the visible viewport:
  ```js
  {
    id, x, y, dx, dy, dist,       // world pos, delta from cam, pixel distance
    hpFrac,                       // 0..1
    phase,                        // 1 | 2 | 3
    name,                         // sim.mission.bossName or miniBossName
    label,                        // 'BOSS P1'..'BOSS P3' or 'MINI-BOSS'
    color: '#f43f5e',
    isBoss: boolean,
    isMiniBoss: boolean,
  }
  ```
- **Boss HUD fields on `enemy` (`e.isBoss || e.isMiniBoss`)**:
  - `e.phase` (`1 | 2 | 3`), `e.phaseTransitionTimer` (`> 0` during the `1.6 s` invuln phase gate — flash/shield-bubble/phase banner cue), `e.phaseGates` (`[66% HP, 33% HP]`).
  - `e.subsystems`: array of 4 (M1 `boss_harbor`), 5 (M2 `boss_goliath`), or 6 (M3 `boss_dreadnought`) independently firing gun emplacements (`{ id, name, ox, oy, hp, maxHp, destroyed, turretAngle }`). Note: M1 `gunboat_heavy` (Coastal Frigate) also has 2 `subsystems` (`turret_f`, `turret_a`).
  - `e.ventOpen` / `e.ventTimer`: reactor vent weak point (`×2.5` dmg once all subsystems are destroyed).

---

## 2. Customizable 3-Charge Super Weapons

- **Config tables in `src/config.js`**:
  - `SUPER_START_CHARGES = 1`, `SUPER_MAX_CHARGES = 3`
  - `SUPER_WEAPONS`: `heli_hellfire`, `vtol_cluster`, `tank_mortar`, `tank_aa`, `mech_beam`
  - `TANK_SIEGE_LOADOUTS = ['tank_mortar', 'tank_aa']`, `SUPER_WEAPON_LIST`
- **Player state fields on `p` (`sim.players[i]`)**:
  - `p.specialCharges` (`0..3`, starts at `1`), `p.maxSpecialCharges` (`3`)
  - `p.superLoadout` (string id from `SUPER_WEAPONS`, synced in snapshot as compact `su` index via `SUPER_WEAPON_LIST`)
- **Switching Blitz Tank Siege loadout**:
  - Sim API: `sim.toggleTankLoadout(slot)` or `sim.setPlayerSuper(slot, superId)` (also works on title/pause/Supply Pad UI buttons in Phase 2).
  - Desktop hotkey `KeyR` is wired in `src/main.js` and sends `{ type: 'guest_command', cmd: 'super_select', superId }` in co-op.
- **Render hooks for active Super FX**:
  - **Valkyrie Cluster Bomb**: canister projectile has `pr.isClusterCanister === true`, `pr.kind === 'cluster_canister'`, `pr.arcT`, `pr.z`, `pr.targetX`, `pr.targetY`, `pr.splashR`. Splits into 14 `kind: 'cluster_bomblet'` arcing sub-munitions + emits `fx` `{ kind: 'super_cluster_split', slot, x, y, r }`.
  - **Titan Mech Giant Plasma Beam**: `sim.activeBeams` holds active beams `{ id, slot, x, y, angle, length, width, timer, maxTimer, color }` (1.8 s piercing beam, +55 heat, stamps `scorch` trench scars every 3 ticks).
  - **Blitz Tank Heavy AA Missile**: `kind: 'aa_missile'`, `preferAir: true`, `airMult: 1.75`, emits `sfx: 'super_aa'`.
  - **Super Resupply Pickup**: `pk.type === 'super_resupply'` (`POWERUPS.super_resupply`, refills +1 charge up to 3).

---

## 3. Raptor-Style Salvage & Supply Pad Auto-Upgrades

- **Config tables in `src/config.js`**:
  - `SALVAGE_UPGRADES`: `phase_shield` (cost 120, maxLv 3), `turret_pod` (cost 180, maxLv 3), `missile_pod` (cost 220, maxLv 3).
  - `SALVAGE_UPGRADE_ORDER = ['phase_shield', 'turret_pod', 'missile_pod']`.
- **Player state fields on `p`**:
  - `p.scrap` (integer, synced in snapshot as `scr`).
  - `p.upgrades` (`{ phase_shield: 0..3, turret_pod: 0..3, missile_pod: 0..3 }`, synced in snapshot as `up: [ps, tp, mp]`).
  - `p.phaseShieldLayers` (active rechargeable phase-shield layer count).
- **Arcing pickups (`sim.pickups`)**:
  - Scrap pickups have `pk.type === 'scrap'`, `pk.value` (15–120), plus optional arcing launch fields `pk.arcT` (`0..1`), `pk.z` (vertical elevation in px), `pk.peakH`. Draw pickup at `(pk.x, pk.y - (pk.z || 0))` with a ground shadow at `(pk.x, pk.y)`.
- **Supply Pad auto-upgrade**:
  - Driving over any non-extract Supply Pad with enough scrap automatically buys the next affordable upgrade in `SALVAGE_UPGRADE_ORDER` (with `0.9 s` cooldown `p.supplyUpgradeCd`), plays `sfx: 'supply_upgrade'`, and emits popup `'+PHASE SHIELD LV1'` / `'+TURRET POD LV1'` / `'+A2G MISSILE POD LV1'` + `fx: { kind: 'supply_upgrade', slot, id, level, x, y }`.

---

## 4. Set-Pieces: M1 Coastal Ships & M2/M3 6-Car Armored Train

- **M1 Coastal Ocean Strip & Ships**:
  - `sim.waterZones` entries with `wz.isCoast === true` mark the west-flank ocean strips (`x: 0..420` across Sectors 2–3 and Sector 7).
  - Coastal enemies (`gunboat_patrol`, `gunboat_heavy`) have `e.domain === 'water'`, `e.isFrigate` (for `gunboat_heavy`), `e.wavePhase` (for wake/bob animation), `e.hullAngle`, `e.turretAngle`, and 2 `subsystems` on the Coastal Frigate.
- **M2 & M3 Horizontal Rail Bridges & 6-Car Armored Trains**:
  - `sim.railBridges`: `{ id, x, y, w, h, railY, underpassX, underpassW, warningTimer, beaconPhase }` — draw steel rail trestle, recessed flank underpass at `underpassX..underpassX+underpassW`, and flashing crossing beacons when `warningTimer > 0`.
  - `sim.trains` (and `sim.train` pointing to the primary active train):
    ```js
    {
      id, trackId, active, dir, speed, x, y, railY, warningTimer,
      cars: [
        { idx, kind, x, y, w, h, hp, maxHp, state, turretAngle }
        // kinds: 'loco' | 'turret' | 'flak' | 'supply' | 'railgun' | 'caboose'
        // state: 'ok' | 'damaged' | 'breached'
      ]
    }
    ```
  - Breached cars (`car.hp <= 0` / `state === 'breached'`) allow ground vehicles to drive through the gap; `underpassX` also guarantees a pass-through flank route.
  - Snapshot encodes active trains compactly in `snap.tr` (`[id, x, y, dir, [carHp...]]`).

---

## 5. Client-Side Clutter Candy Pools & Events (Zero Snapshot Bloat)

- **Pools on `sim.clutter`** (bounded to `CLUTTER_POOL_CAPS`, total `<= 160`):
  - `sim.clutter.casings`: giant ejected mortar brass casings `{ x, y, z, vx, vy, vz, angle, spin, life, maxLife }` (emitted on Siege mortar fire + guest snapshot-diffing).
  - `sim.clutter.crashes`: ~45% of downed air units spiraling down and scattering parts `{ x, y, z, vx, vy, vz, angle, spin, life, maxLife, color, type }` (stamps `debris` scar on impact).
  - `sim.clutter.debris`, `sim.clutter.scrapVisuals`, `sim.clutter.sparks`: bounded pools ready for Phase 2 pixel-art rendering.
- **Walkable Blast Debris Scars**:
  - `sim.emitScar({ kind: 'debris', x, y, r, angle })` stamps directly to the half-res scar canvas and intentionally skips `netDeltaLog` so debris adds **zero** co-op snapshot bytes.
- **New `sim.events` / `fx` / `sfx` cues**:
  - `sfx`: `'train_horn'`, `'boss_phase'`, `'plasma_beam'`, `'super_aa'`, `'casing_clink'`, `'scrap_pickup'`, `'supply_upgrade'`.
  - `fx`: `'boss_phase'`, `'super_cluster_split'`, `'train_chain'`, `'supply_upgrade'`.

---

## 6. Minimal `src/render.js` Touches Made in Phase 1

Only 5 small, isolated compatibility touches were made to `src/render.js` so `tests/verify.js` passes cleanly before Phase 2's full art/HUD overhaul:
1. **Constructor (`~line 25`)**: added `this.lastBossMarkers = [];`.
2. **Scar chunk cap (`~line 332`)**: tightened eviction cap from `36` to `24` half-res chunks (~5–6 MiB peak).
3. **Debris scar stamp (`~line 348`)**: added `if (ev.kind === 'debris')` branch in `_stampScarToChunk`.
4. **Boss camera (`~lines 522-571`)**: replaced `shortBoss` / `_bossHudFrame` northward pinning with player-centered `baseZoom * BOSS_CAM_ZOOM_MULT` (`0.85`).
5. **World & indicator placeholders (`~lines 588-625`, `~lines 1821-1841`)**: added minimal placeholder fills for `sim.railBridges`, `sim.trains`, and `sim.clutter.casings`/`crashes` (ready for Cid to replace with full pixel-art sprites), and populated `this.lastBossMarkers` in `_drawObjectiveArrows`.
