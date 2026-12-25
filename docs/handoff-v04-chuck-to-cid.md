# Outpost X v0.4.0 — Phase 1 Handoff (Chuck → Cid)

**Version:** `0.4.0` (`NET_PROTOCOL_VER = 4`)
**Verification:** `python3 tools/assemble.py && node tests/verify.js` — **27/27 checks passing**, 0 console/page errors.
**Scope:** Phase 1 simulation, maps, networking, audio, and minimal renderer compatibility hooks are complete. `src/render.js` and `src/shell.html` are now yours for the Phase 2 hi-bit pixel-art overhaul.

---

## 1. Independent Tank Hull vs. Turret Hooks (`src/sim.js`)

Available on every player object `p` (and mirrored on enemy tanks/bosses/mini-bosses where applicable, plus synced to co-op guests):

| Field | Type | Semantics |
|---|---|---|
| `p.hullAngle` | `number` (rad) | Smoothly slewed toward driving direction (`5.5 rad/s` for Tank, shortest-arc). Explicitly locked while `p.vehicle === 'tank' && p.siegeMode > 0`. Optional reverse-gear flip supported via `CLASS_ABILITIES.tank.resource.reverseFlip` (default `false`, sets `p.isReversing`). |
| `p.turretAngle` | `number` (rad) | Always synced to `p.aimAngle`; completely decoupled from `p.hullAngle`. |
| `p.trackPhase` | `number` (px) | Accumulated signed ground travel distance along hull forward axis (`vx*cos(hullAngle) + vy*sin(hullAngle)`) for 4-frame scrolling pixel tread links. Also updated on guests from synced deltas. |
| `p.recoilOffset` | `number` (`0..1`) | Set to `1.0` on Tank/Mech fire (`0.45` on Heli/VTOL), decays exponentially (`Math.exp(-12 * dt)`). Synced to guests via `sp.rc`. |
| `p.siegeMode` | `0 | 1 | 2` | `0` mobile, `1` deploying/undeploying outriggers, `2` locked in Siege Mode. |

Enemy ground units (`tank`, `boss_goliath`, `miniboss_crawler`, `convoy`, etc.) also expose `e.hullAngle`, `e.turretAngle`, `e.trackPhase`, and `e.recoilOffset`.

---

## 2. Ballistic Arcing Siege Mortar Interface (`src/sim.js`)

When Blitz Tank fires in Siege Mode (`p.siegeMode === 2`), `sim.projectiles` contains deterministic mortar objects (also synced to guests via `snap.mt` within `0.02 px`):

| Field | Type | Semantics |
|---|---|---|
| `pr.isMortar` | `true` | Activates arcing mortar visuals (also `pr.kind === 'mortar'`). |
| `pr.groundOnly` | `true` | Confirms ground-only splash (strictly skips all `e.isAir` units, including M1 `boss_harbor`). |
| `pr.arcT` / `pr.u` | `0..1` | Normalized tick-based flight progress (`0` launch → `1` impact). |
| `pr.peakH` / `pr.peakZ` | `number` (70..200) | Parabolic apex height in world units. |
| `pr.x, pr.y` | `number` | True ground position under the shell (draw Bayer-dithered ground shadow here). |
| `pr.z` | `number` | Current altitude `4 * peakH * arcT * (1 - arcT)` (draw elevated shell at `(pr.x, pr.y - pr.z)`). |
| `pr.startX, pr.startY` | `number` | Launch barrel tip (`sx, sy` aliases also present). |
| `pr.targetX, pr.targetY` | `number` | Impact ground coordinates (`tx, ty` aliases also present). |
| `pr.splashR` / `pr.blastR` | `number` | Ground splash radius (default `120`, `140` with `mortar` mod) for the target reticle. |
| `pr.ownerSlot` | `0..3` | Player slot for co-op reticle tint (`PLAYER_COLORS[ownerSlot]`). |

On impact (`arcT >= 1`), `explodeGround()` emits a `mortar_impact` FX event and stamps a permanent crater scar.

---

## 3. New & Updated FX Event Queue (`sim.drainFxEvents()`)

| `ev.kind` | Payload | Suggested Pixel-Art Treatment |
|---|---|---|
| `'muzzle'` | `{ slot, x, y, angle, heavy, archetype, weaponLv }` | 2-frame crisp pixel muzzle flash + smoke ring at barrel tip, tinted by `archetype` (`'spread'` warm gold/orange, `'pierce'` cyan, `'chain'` purple). |
| `'ricochet'` | `{ slot, x, y, angle }` | Bright directional deflection sparks on Tank/Mech front armor hits (visual-only feedback; `RICOCHET!` popup + `'ricochet'` SFX already wired). |
| `'mortar_impact'` | `{ x, y, r, color, groundOnly: true }` | Multi-ring ground-plane concussive shockwave, vertical pixel dirt/shrapnel fountain, and 6-frame fireball beneath air shadows. |
| `'medal_collect'` | `{ slot, medalType, chain, pts, x, y }` | Sparkle burst on `medal_gold` / `medal_blue` / `medal_miclus` pickup. |

Projectiles also carry `pr.archetype` (`'spread' | 'pierce' | 'chain'`) and `pr.weaponLv` (`1 | 2 | 3`) for Raiden-style color-coded projectile art (colors defined in `WEAPON_ARCHETYPES` in `src/config.js`).

---

## 4. Expanded 3-Lane Corridors, Sectors, Mini-Bosses & Spatial Index (`src/map.js`, `src/config.js`)

- **Dynamic per-mission dimensions:** `WORLD_W` and `WORLD_H` are now `let` globals updated automatically on `OutpostSim` construct/reset (also exposed as `sim.worldW`, `sim.worldH`, `sim.centerX`, `sim.startY`, `sim.extractY`, `sim.bossTriggerY`, `sim.bossY`):
  - **M1 Blackwater Landing:** `2200 × 10800` (`CX = 1100`, `startY = 10500`)
  - **M2 Scorched Refinery:** `2200 × 12000` (`CX = 1100`, `startY = 11700`)
  - **M3 Iron Citadel:** `2400 × 12800` (`CX = 1200`, `startY = 12500`)
- **6 Named Sectors:** `sim.sectors` (`[{ id, name, y0, y1, tempo, banner }]`) and `sim.currentSectorId`. You can tint ground tiles/props per sector ID if desired.
- **3 Lanes:** `sim.lanes` (`{ west, center, east }`) with continuous spine highway (`x: CX - 80, w: 160`) and flank service roads.
- **Bridges:** Explicit `b.spine === true` on central indestructible bridges; `b.spine === false` on destructible flank bridges that collapse to `0.55×` fords.
- **Mini-Bosses vs. Final Bosses:**
  - Mini-bosses (`miniboss_gunboat`, `miniboss_crawler`, `miniboss_twinmech`) have `e.isMiniBoss === true` and `e.isBoss === false`, with 2 destructible subsystems each.
  - `sim.miniBossSpawned` / `sim.miniBossDefeated` are completely separate from `sim.bossSpawned` / `sim.bossDefeated`.
- **Hidden Off-Road Medals:** Pickups with `type` in `'medal_gold' | 'medal_blue' | 'medal_miclus'` (defined in `POWERUPS` with `isMedal: true`).
- **512 px Spatial Band Index:** `sim.spatialBands` (`sim.bandH === 512`) with `{ structures, trees, bridges, pads }` per band, plus `sim._queryBandStructures(y0, y1)` and `sim._queryBandTrees(y0, y1)`. You can also iterate only viewport bands in `render.js` if helpful.
- **Scar Log:** Permanent scars (`sim.scarLog`, cap `1500`) no longer mix with cosmetic treads (`sim.treadLog`, cap `200`), and guests now persist incoming `sc` deltas into `guestSim.scarLog`.

---

## 5. Exact Minimal Changes Made to `src/render.js` in Phase 1

Only the following compatibility/budget hooks were touched in `src/render.js` so v0.4.0 runs and passes all 27 automated checks before your Phase 2 pixel-art pass:

1. **Constructor (`OutpostRenderer`):**
   - Initialized `this.camX = WORLD_W * 0.5`, `this.camY = WORLD_H - 450`, `this.camFocusX`, `this.camLeadX`, `this._camInitMissionKey`, `this.lastAllyMarkers = []`.
   - Set `this.scarScale = 0.5`, `this.scarMaxChunks = 20`, `this._scarVisibleKeys = new Set()`.
2. **Half-Res Sliding-Window Scar Chunks (`_getOrCreateScarChunk`, `_drawScars`):**
   - Each 512×512 world chunk is backed by a `256×256` canvas (`0.5×`, `0.25 MiB` each) with `g.setTransform(0.5, 0, 0, 0.5, 0, 0)` and blitted via `ctx.drawImage(entry.canvas, cx * sz, cy * sz, sz, sz)`.
   - Eviction skips `_scarVisibleKeys`, releases chunks `> 2` rows outside the viewport, and caps resident chunks at `20..36` (`5–9 MiB` peak even at `0.3×` boss zoom).
3. **Smooth 2D H+V Camera (`render`):**
   - Added mission-reset snap, `±56 px` (`CAM_DEADZONE_X`) horizontal deadzone, smooth velocity look-ahead, frame-rate independent damping (`kX = 6, kY = 9`), bounded co-op teammate pull, horizontal + vertical boss framing, and clamped `ox, oy` so screen shake never exposes void edges.
4. **Tank Hull Angle Fix (3 lines):**
   - Replaced `p.bodyAngle` → `p.hullAngle` at the tank front-armor arc, drop shadow, and vehicle sprite draw calls. Zero `p.bodyAngle` references remain.
5. **Placeholder Arcing Mortar Rendering (`_drawProjectiles`):**
   - Added a compact `if (pr.isMortar || pr.kind === 'mortar')` branch drawing the ground reticle at `(targetX, targetY)`, ground shadow at `(x, y)`, and lifted shell at `(x, y - z)`. Replace this with your 4-layer pixel-art mortar renderer in Phase 2!
6. **Off-Screen Co-op Ally Edge Markers (`_drawObjectiveArrows`):**
   - Added `focusSlot` parameter and off-screen alive teammate arrows in `PLAYER_COLORS`, stored in `this.lastAllyMarkers` (verified by `tests/verify.js`).

---

## 6. Protocol & Performance Invariants to Preserve in Phase 2

- Keep `GAME_VERSION = '0.4.0'` and `NET_PROTOCOL_VER = 4`.
- Keep `renderer.lastAllyMarkers`, `renderer.scarScale`, `renderer.scarMaxChunks`, and `renderer.camX / camY / camZoom` intact (covered by `tests/verify.js`).
- Keep zero `p.bodyAngle` references in `src/render.js`.
- Run `python3 tools/assemble.py && node tests/verify.js` after Phase 2 edits — all 27 checks must stay green.
