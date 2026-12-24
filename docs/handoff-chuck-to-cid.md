# Outpost X v0.3.0 — Phase 1 Handoff (Chuck → Cid)

**Base commit**: local v0.3.0 Phase 1 commit (not pushed to origin)
**Version**: `GAME_VERSION = '0.3.0'`, `NET_PROTOCOL_VER = 3`, `BUILD_ID = 01831d9f`
**Verification**: `python3 tools/assemble.py && node tests/verify.js` — **18/18 checks passing** (0 console/page errors).

`src/render.js` and `src/shell.html` were kept minimal (just `_drawV3Hooks()` placeholders, DPR cap, camera zoom/boss framing, and a 4-line `@media (max-height: 480px)` fix so PAUSE isn't blocked on Pixel landscape). Replace/upgrade `_drawV3Hooks()` and the HUD/touch CSS freely in Phase 2.

---

## 1. Event Queues (Drain Once Per Frame in `render.js`)

### `sim.drainScarEvents()` → Persistent Chunked Scar Layer
Returns an array of monotonic-sequenced stamps (also retained up to 600 entries in `sim.scarLog` for late-joiners/evicted chunk re-baking):
```js
{
  seq: number,
  kind: 'crater' | 'scorch' | 'rubble' | 'topple' | 'breach' | 'tree' | 'bridge_ford' | 'tread',
  x: number, y: number,
  r?: number, a?: number,           // craters, scorch, breaches, trees, treads
  w?: number, h?: number,           // rubble, topple, bridge_ford
  dir?: 'N' | 'S' | 'E' | 'W',      // collapse/topple fall direction
  structId?: number, id?: number,
}
```
*Synced to guests automatically via `snap.dl` (`k: 'sc'`) so guests get identical scars.*

### `sim.drainFxEvents()` → Transient One-Shot VFX Hints
```js
{ kind: 'boom',         x, y, r, color }
{ kind: 'struct_stage', id, stage, x, y }
{ kind: 'collapse',     id, x, y, w, h, dir, isTower }
{ kind: 'blackout',     x, y, r, dur }            // M3 Power Transformer EMP/blackout
{ kind: 'paint_det',    x, y }                    // Co-op Paint & Detonate (+60%) burst
{ kind: 'part_break',   x, y, name }              // Boss subsystem destroyed
{ kind: 'siege_toggle', slot, x, y, target }      // Tank Siege deploy/undeploy (0 or 2)
{ kind: 'alpha_strike', slot, x, y }              // Mech Alpha Strike burst
{ kind: 'coolant_vent', slot, x, y }              // Mech Jump-Jet landing steam flush
```

### `sim.events` (Already Drained by `main.js`)
Now synced to guests via `snap.dl`: `{ type: 'sfx' | 'toast' | 'mission_clear', data }`.

---

## 2. Destruction & World State Fields

- **Structures (`sim.structures`)**:
  - `s.stage`: `0` (Intact >66%) | `1` (Cracked <=66%) | `2` (Breached shell <=33%) | `3` (Collapsed passable rubble, `s.destroyed === true`)
  - `s.collapseT`: `0.4 → 0` seconds sag/collapse telegraph timer
  - `s.fallDir`: `'N' | 'S' | 'E' | 'W'` directional fall / tower topple vector
  - `s.gap`: `{ side: 'N'|'S'|'E'|'W', at: number, w: 64 }` (set at Stage 2 on `solid` structures)
  - `s.isTower`: `boolean` (`sub === 'radar' || sub === 'guard_tower'`) — topples `1.2× h`
  - `s.protected`: `boolean` (`true` on `kind === 'drive_through'`; never collapses, keeps `s.roofAlpha`, `s.breaches[]`, and `s.interiorProps[]`, all synced to guests)
  - `s.sub === 'transformer'`: Mission 3 Power Transformer (`w: 54, h: 54, neonColor: '#38bdf8'`)
- **Bridges (`sim.bridges` & `waterZone.bridges`)**:
  - `br.id`, `br.spine` (`true` = indestructible central spine; `false` = destructible flank bridge)
  - `br.hp`, `br.maxHp`, `br.state`: `'intact' | 'ford'` (`0.55×` speed shallow ford when collapsed)
- **Searchlights (`sim.searchlights`)**:
  - `sl.id`, `sl.disabledTimer` (`> 0` during M3 Power Transformer 6s blackout)
  - Global `sim.blackoutTimer` (`> 0` while blackout active)
- **Rough Terrain (`sim.roughZones`)**:
  - `{ x, y, w, h, kind: 'rubble', structId }`
- **Spider Mines (`sim.mines`)**:
  - `{ id, ownerSlot, x, y, armed: boolean, armTimer, life }` (synced to guests via `snap.mn`)

---

## 3. Player Class Mechanics & HUD Fields (`sim.players[]`)

Data-driven config lives in `CLASS_ABILITIES` (`src/config.js`). Zero new touch buttons are required (double-tap BOOST = Tank Siege Mode; double-tap BOMB = Mech Alpha Strike; desktop shortcuts `Q` / `F` also wired).

- **Blitz Tank (`p.vehicle === 'tank'`)**:
  - `p.siegeMode`: `0` (mobile) | `1` (deploying/undeploying) | `2` (Siege Mode locked)
  - `p.siegeTarget`: `0 | 2`, `p.siegeTimer`: `0..0.7s`
  - Directional armor is active (front ±55° `-30%`, rear `+25%`; front directional shield arc)
  - Siege shots have `pr.kind === 'siege_shell'`
- **Valkyrie VTOL (`p.vehicle === 'vtol'`)**:
  - `p.locks`: `number[]` (up to 6 enemy IDs, 8 with `swarm`) — draw lock brackets on those enemies & `×N LOCKED` badge
- **Titan Mech (`p.vehicle === 'mech'`)**:
  - `p.heat`: `0..100` (`>= 70` = hot `+15%` dmg)
  - `p.overheatTimer`: `> 0` during 2.2s overheat shutdown
  - `p.jumpZ`: `0..1` (landing vents `-30` heat + Seismic Stomp)

---

## 4. Enemy & Boss Fields (`sim.enemies[]`)

- **Paint & Detonate**:
  - `e.paintTimer`: `> 0` seconds remaining (draw spinning red diamond overhead)
  - `e.paintedBy`: `slot` index of painter
- **Enemy Wind-Up Telegraph** (per `art-gui-spec.md` §3.7):
  - `e.telegraph`: `null | { t: number, dur: number, ang: number }` (0.45s normal, 0.7s tank/bunker, 0.9s boss)
- **Boss Subsystems & ×2.5 Reactor Vent** (`e.isBoss === true`):
  - `e.subsystems`: `[{ id, name, ox, oy, hp, maxHp, destroyed }]` (relative offsets `ox, oy` from `e.x, e.y`, synced to guests via `snap.en[].sb`)
  - `e.ventOpen`: `boolean` (`true` = exposed ×2.5 damage reactor vent — draw bright orange pulsing glow!)
  - `e.staggerTimer`: `> 0` brief stagger after a subsystem breaks

---

## 5. Camera & Renderer Contracts to Preserve

- `renderer.dpr`: capped at `1.5` on mobile/compact (`w <= 960 || h <= 500`), `2.0` max on desktop.
- `renderer.camZoom`: auto-zooms out on short viewports (e.g. Pixel landscape `915×412`) and frames active stage bosses on-screen.
- `renderer.screenToWorld(sx, sy)` and `renderer.worldToScreen(wx, wy)` both account for `this.camZoom` (tested in `tests/verify.js`).
