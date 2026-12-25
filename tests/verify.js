'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium } = require('/usr/local/lib/pnpm/5/.pnpm/playwright-core@1.59.1/node_modules/playwright-core');

const ROOT = path.resolve(__dirname, '..');
const SHOTS = path.join(ROOT, 'screenshots');

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      const file = path.join(ROOT, urlPath === '/' ? 'index.html' : urlPath);
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404); res.end('Not found'); return;
      }
      const ext = path.extname(file);
      const ct = ext === '.html' ? 'text/html; charset=utf-8' : 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': ct });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function assert(cond, msg) { if (!cond) throw new Error('ASSERT FAILED: ' + msg); }

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const { server, port } = await startServer();
  const url = 'http://127.0.0.1:' + port + '/index.html';
  const browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
  });

  const results = [];
  const pass = (name, detail = '') => { results.push({ name, ok: true, detail }); console.log('  [PASS] ' + name + (detail ? ' — ' + detail : '')); };

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console.error: ' + m.text()); });
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(200);

    // 1. Version 0.3.0, NET_PROTOCOL_VER = 3, Build ID & Default UI Scale
    const meta = await page.evaluate(() => ({
      ver: window.OUTPOST.version,
      build: window.OUTPOST.buildId,
      scale: window.OUTPOST.getScale(),
      tag: document.getElementById('versionTag').textContent,
      proto: window.OUTPOST.net.simulateLoopbackHandshake({}).proto,
    }));
    assert(meta.ver === '0.5.0', 'Expected v0.5.0, got ' + meta.ver);
    assert(meta.proto === 5, 'Expected NET_PROTOCOL_VER 5, got ' + meta.proto);
    assert(/^[0-9a-f]{8}$/.test(meta.build), 'Expected 8-char hex buildId, got ' + meta.build);
    assert(meta.scale === 'large', 'Expected default UI scale large');
    assert(meta.tag.includes(meta.build), 'Version tag missing buildId');
    pass('Title, v0.5.0, Proto v5 & Build ID', 'v' + meta.ver + ' BUILD ' + meta.build + ' (proto ' + meta.proto + ')');

    // 2. All 3 Corridor Missions load cleanly & advance northward
    const missionChecks = await page.evaluate(() => {
      const out = [];
      for (let m = 0; m < 3; m++) {
        window.OUTPOST.selectVehicle('heli');
        window.OUTPOST.startGame('solo', m, 0);
        const sim = window.OUTPOST.sim;
        const p = sim.players[0];
        const y0 = p.y;
        sim.inputs[0] = { mx: 0, my: -1, aimX: p.x, aimY: p.y - 200, fire: false, special: false, boost: false, swap: false };
        for (let i = 0; i < 40; i++) sim.step(1 / 60);
        out.push({
          code: sim.mission.code,
          structs: sim.structures.length,
          bridges: sim.bridges.length,
          searchlights: sim.searchlights.length,
          transformers: sim.structures.filter(s => s.sub === 'transformer').length,
          advancedNorth: p.y < y0 - 150,
          progressPct: sim.progressPct,
        });
      }
      return out;
    });
    assert(missionChecks.every(m => m.advancedNorth && m.structs > 15 && m.bridges >= 3 && m.progressPct > 0), 'Mission check failed: ' + JSON.stringify(missionChecks));
    assert(missionChecks[2].searchlights >= 6 && missionChecks[2].transformers >= 4, 'M3 needs searchlights + 4 transformers: ' + JSON.stringify(missionChecks[2]));
    pass('All 3 Corridor Missions + Bridges & M3 Transformers', JSON.stringify(missionChecks.map(m => m.code + ':' + m.bridges + 'br/' + m.transformers + 'xf')));

    // 3. All 4 vehicles spawn, move, fire, boost & special
    const vehRes = await page.evaluate(() => {
      const out = {};
      for (const vid of ['heli', 'vtol', 'tank', 'mech']) {
        window.OUTPOST.selectVehicle(vid);
        window.OUTPOST.startGame('solo', 0, 0);
        const sim = window.OUTPOST.sim;
        const p = sim.players[0];
        const y0 = p.y;
        sim.inputs[0] = { mx: 0, my: -1, aimX: p.x, aimY: p.y - 200, fire: true, special: false, boost: false, swap: false };
        for (let i = 0; i < 20; i++) sim.step(1 / 60);
        const moved = Math.round(y0 - p.y);
        const fired = sim.projectiles.length;
        const boostOk = sim.triggerPlayerBoost(p);
        for (let i = 0; i < 10; i++) sim.step(1 / 60);
        const specOk = sim.triggerPlayerSpecial(p);
        out[vid] = { moved, fired, boostOk, specOk };
      }
      return out;
    });
    for (const vid of ['heli', 'vtol', 'tank', 'mech']) {
      assert(vehRes[vid].moved > 30 && vehRes[vid].fired > 0 && vehRes[vid].boostOk && vehRes[vid].specOk, vid + ' failed: ' + JSON.stringify(vehRes[vid]));
    }
    pass('All 4 Vehicles Core Mechanics', JSON.stringify(vehRes));

    // 4. 4-Stage Building Collapse, Toppling Tower (120 crush dmg), Protected Drive-Thru Hangar & Scar Events
    const destr = await page.evaluate(() => {
      const sim = window.OUTPOST.sim;
      window.OUTPOST.selectVehicle('tank');
      window.OUTPOST.startGame('solo', 0, 0);
      const p = sim.players[0];
      sim.drainScarEvents();

      // 4-stage solid building collapse + toppling tower crush damage
      const tower = sim.structures.find(s => s.kind === 'solid' && s.isTower && !s.destroyed);
      const st0 = tower.stage;
      sim.damageStructure(tower, tower.maxHp * 0.40, 0, tower.x - 40, tower.y + 30); // -> 60% -> stage 1
      const st1 = tower.stage;
      sim.damageStructure(tower, tower.maxHp * 0.35, 0, tower.x - 40, tower.y + 30); // -> 25% -> stage 2
      const st2 = tower.stage;
      const hasGap = !!tower.gap;
      // Place an enemy on the East (fall) side of the tower to verify 120 crush dmg
      const victim = sim.spawnEnemy('tank', tower.x + tower.w + 20, tower.y + tower.h * 0.5);
      const vHp0 = victim.hp;
      sim.damageStructure(tower, tower.maxHp, 0, tower.x - 40, tower.y + tower.h * 0.5); // -> stage 3, falls East
      const st3 = tower.stage;
      const crushDealt = Math.round(vHp0 - victim.hp);
      const scars = sim.drainScarEvents();
      const hasToppleScar = scars.some(sc => sc.kind === 'topple' && sc.structId === tower.id);

      // Protected Drive-Thru hangar survives massive explosions and still admits Tank + roof cutaway + breaches
      const dtb = sim.structures.find(s => s.kind === 'drive_through');
      sim.explode(dtb.x + dtb.w * 0.5, dtb.y + dtb.h * 0.5, 220, 600, 0, true);
      const dtbProtected = dtb.protected && !dtb.destroyed && dtb.hp >= 1;
      p.x = dtb.x - 36; p.y = dtb.y + dtb.h * 0.5;
      sim.inputs[0] = { mx: 1, my: 0, aimX: p.x + 100, aimY: p.y, fire: false, special: false, boost: false, swap: false };
      let wasInside = false, minAlpha = 1;
      for (let i = 0; i < 120; i++) {
        sim.step(1 / 60);
        if (p.insideBuildingId === dtb.id) wasInside = true;
        if (dtb.roofAlpha < minAlpha) minAlpha = dtb.roofAlpha;
      }
      const exited = p.x > dtb.x + dtb.w;
      const breaches = dtb.breaches.length;

      return { st0, st1, st2, st3, hasGap, crushDealt, hasToppleScar, dtbProtected, wasInside, minAlpha: +minAlpha.toFixed(2), exited, breaches };
    });
    assert(destr.st0 === 0 && destr.st1 === 1 && destr.st2 === 2 && destr.st3 === 3 && destr.hasGap, '4-stage collapse failed: ' + JSON.stringify(destr));
    assert(destr.crushDealt === 120 && destr.hasToppleScar, 'Tower topple crush/scar failed: ' + JSON.stringify(destr));
    assert(destr.dtbProtected && destr.wasInside && destr.minAlpha < 0.5 && destr.exited && destr.breaches >= 2, 'Protected Drive-Thru failed: ' + JSON.stringify(destr));
    pass('4-Stage Collapse, Toppling Tower (120 dmg), Protected Drive-Thru & Scars', JSON.stringify(destr));

    // 5. Staggered Chain-Reaction Fuse Queue (M2 Silo Canyon: max 4/tick, max 6 hops, multi-tick cascade)
    const fuseRes = await page.evaluate(() => {
      window.OUTPOST.selectVehicle('heli');
      window.OUTPOST.startGame('solo', 1, 0); // M2 Scorched Refinery
      const sim = window.OUTPOST.sim;
      const firstSilo = sim.structures.find(s => s.kind === 'explosive' && s.sub === 'silo');
      sim.damageStructure(firstSilo, 999, 0);
      let maxPerTick = sim.lastTickFuseDets;
      let ticksWithDets = sim.lastTickFuseDets > 0 ? 1 : 0;
      for (let i = 0; i < 80; i++) {
        sim.step(1 / 60);
        if (sim.lastTickFuseDets > maxPerTick) maxPerTick = sim.lastTickFuseDets;
        if (sim.lastTickFuseDets > 0) ticksWithDets++;
      }
      const detCount = sim.structures.filter(s => s.kind === 'explosive' && s.destroyed).length;
      return { detCount, maxPerTick, ticksWithDets, maxDepth: sim.maxFuseDepthSeen, remainingQueue: sim.fuseQueue.length };
    });
    assert(fuseRes.detCount >= 4 && fuseRes.ticksWithDets >= 2 && fuseRes.maxPerTick <= 4 && fuseRes.maxDepth <= 6 && fuseRes.remainingQueue === 0, 'Fuse queue failed: ' + JSON.stringify(fuseRes));
    pass('Staggered Chain-Reaction Fuse Queue (M2 Silo Canyon)', JSON.stringify(fuseRes));

    // 6. Destructible Flank Bridges (0.55x shallow ford) vs Indestructible Spine Bridge
    const bridgeRes = await page.evaluate(() => {
      window.OUTPOST.selectVehicle('tank');
      window.OUTPOST.startGame('solo', 0, 0);
      const sim = window.OUTPOST.sim;
      const spine = sim.bridges.find(b => b.spine);
      const flank = sim.bridges.find(b => !b.spine);
      sim.damageBridge(spine, 99999, 0);
      const spineIntact = spine.state === 'intact';
      sim.damageBridge(flank, 9999, 0);
      const flankFord = flank.state === 'ford';

      // Measure tank speed on normal road vs on collapsed shallow ford
      const p = sim.players[0];
      p.x = sim.centerX; p.y = sim.startY - 300;
      sim.inputs[0] = { mx: 0, my: -1, aimX: sim.centerX, aimY: sim.startY - 500, fire: false, special: false, boost: false, swap: false };
      sim.step(1 / 60);
      const normalSpd = Math.abs(p.vy);

      p.x = flank.x + flank.w * 0.5; p.y = flank.y + flank.h * 0.5;
      sim.step(1 / 60);
      const fordSpd = Math.abs(p.vy);
      const ratio = +(fordSpd / normalSpd).toFixed(2);
      return { spineIntact, flankFord, normalSpd: Math.round(normalSpd), fordSpd: Math.round(fordSpd), ratio };
    });
    assert(bridgeRes.spineIntact && bridgeRes.flankFord && Math.abs(bridgeRes.ratio - 0.55) <= 0.02, 'Bridge/Ford check failed: ' + JSON.stringify(bridgeRes));
    pass('Destructible Flank Bridges (0.55x Ford) & Indestructible Spine', JSON.stringify(bridgeRes));

    // 7. Mission 3 Power Transformers (Blackout Searchlights & Stun Turrets within 420px for 6s)
    const xfRes = await page.evaluate(() => {
      window.OUTPOST.selectVehicle('heli');
      window.OUTPOST.startGame('solo', 2, 0); // M3 Iron Citadel
      const sim = window.OUTPOST.sim;
      const xf = sim.structures.find(s => s.sub === 'transformer');
      const cx = xf.x + xf.w * 0.5, cy = xf.y + xf.h * 0.5;
      const nearTurret = sim.spawnEnemy('aa', cx + 150, cy);
      const farTurret = sim.spawnEnemy('aa', cx + 700, cy);
      sim.damageStructure(xf, 999, 0);
      const disabledLights = sim.searchlights.filter(sl => sl.disabledTimer >= 5.5).length;
      return {
        blackoutTimer: +sim.blackoutTimer.toFixed(1),
        disabledLights,
        nearStun: +nearTurret.stunTimer.toFixed(1),
        farStun: +farTurret.stunTimer.toFixed(1),
      };
    });
    assert(xfRes.blackoutTimer >= 5.5 && xfRes.disabledLights >= 1 && xfRes.nearStun >= 5.5 && xfRes.farStun === 0, 'Transformer blackout failed: ' + JSON.stringify(xfRes));
    pass('M3 Power Transformer Blackout & 420px Turret Stun (6s)', JSON.stringify(xfRes));

    // 8. Blitz Tank Siege Mode (double-tap BOOST -> artillery + Spider Mines + directional armor)
    const tankRes = await page.evaluate(() => {
      window.OUTPOST.selectVehicle('tank');
      window.OUTPOST.startGame('solo', 0, 0);
      const sim = window.OUTPOST.sim;
      const p = sim.players[0];
      p.invuln = 0; p.shield = 0;
      p.hullAngle = -Math.PI / 2; // facing North

      // Directional armor: front hit (-30%) vs rear hit (+25%)
      const hp0 = p.hp;
      sim.damagePlayer(p, 50, p.x, p.y - 100); // front
      const frontDmg = hp0 - p.hp;
      const hp1 = p.hp;
      sim.damagePlayer(p, 50, p.x, p.y + 100); // rear
      const rearDmg = hp1 - p.hp;

      // Double-tap BOOST to engage Siege Mode
      sim.inputs[0] = { mx: 0, my: -1, aimX: p.x, aimY: p.y - 400, fire: false, special: false, boost: true, swap: false };
      sim.step(1 / 60);
      sim.inputs[0].boost = false;
      sim.step(1 / 60);
      sim.inputs[0].boost = true; // 2nd tap within window!
      sim.step(1 / 60);
      sim.inputs[0].boost = false;
      const deploying = p.siegeMode === 1;
      for (let i = 0; i < 90; i++) sim.step(1 / 60); // wait 1.5s -> sieged + first Spider Mine deployed!
      const sieged = p.siegeMode === 2;
      const yLocked0 = p.y;
      sim.inputs[0].my = -1;
      sim.inputs[0].fire = true;
      for (let i = 0; i < 10; i++) sim.step(1 / 60);
      const immobilized = Math.abs(p.y - yLocked0) < 0.1;
      const hasSiegeShell = sim.projectiles.some(pr => pr.kind === 'mortar' && pr.isMortar && pr.groundOnly);
      const minesCount = sim.mines.length;

      // Spawn ground enemy near mine to verify Spider Mine seeks & detonates
      const mine = sim.mines[0];
      const flanker = sim.spawnEnemy('jeep', mine.x + 60, mine.y);
      const fHp0 = flanker.hp;
      sim.inputs[0].fire = false;
      for (let i = 0; i < 90; i++) sim.step(1 / 60);
      const mineHit = !sim.enemies.includes(flanker) || flanker.hp < fHp0;

      return { frontDmg: +frontDmg.toFixed(1), rearDmg: +rearDmg.toFixed(1), deploying, sieged, immobilized, hasSiegeShell, minesCount, mineHit };
    });
    assert(tankRes.frontDmg < tankRes.rearDmg * 0.65 && tankRes.deploying && tankRes.sieged && tankRes.immobilized && tankRes.hasSiegeShell && tankRes.minesCount >= 1 && tankRes.mineHit, 'Tank Siege/Mines/Armor failed: ' + JSON.stringify(tankRes));
    pass('Blitz Tank Siege Mode, Auto Spider Mines & Directional Armor', JSON.stringify(tankRes));

    // 9. Valkyrie VTOL 6-Target Lock-On Salvo + Co-op Paint & Detonate (+60%)
    const vtolRes = await page.evaluate(() => {
      const sim = window.OUTPOST.sim;
      sim.reset(0, 'vtol', [
        { slot: 0, vehicle: 'vtol', name: 'P1' },
        { slot: 1, vehicle: 'tank', name: 'P2' },
      ]);
      const p1 = sim.players[0];
      // Spawn 6 enemies in VTOL's forward cone
      const targets = [];
      for (let i = 0; i < 6; i++) {
        targets.push(sim.spawnEnemy('walker', p1.x + (i - 2.5) * 45, p1.y - 320));
      }
      sim.inputs[0] = { mx: 0, my: 0, aimX: p1.x, aimY: p1.y - 400, fire: false, special: false, boost: false, swap: false };
      for (let i = 0; i < 25; i++) sim.step(1 / 60);
      const lockedCount = p1.locks.length;
      const paintedCount = targets.filter(t => t.paintTimer > 0 && t.paintedBy === 0).length;

      // Fire Lock-On Salvo
      sim.triggerPlayerSpecial(p1);
      const salvoMissiles = sim.projectiles.filter(pr => pr.kind === 'missile' && pr.targetId).length;

      // Co-op Paint & Detonate: P2 (teammate) heavy hit deals +60% bonus!
      const tgt = targets[0];
      const hpBefore = tgt.hp;
      sim.damageEnemy(tgt, 100, 1, { isHeavy: true }); // ownerSlot=1 !== paintedBy=0
      const dealt = Math.round(hpBefore - tgt.hp);
      return { lockedCount, paintedCount, salvoMissiles, coopPaintDmg: dealt };
    });
    assert(vtolRes.lockedCount === 6 && vtolRes.paintedCount === 6 && vtolRes.salvoMissiles === 6 && vtolRes.coopPaintDmg === 160, 'VTOL Lock-On / Paint failed: ' + JSON.stringify(vtolRes));
    pass('Valkyrie VTOL 6-Target Lock-On Salvo & Co-op Paint (+60%)', JSON.stringify(vtolRes));

    // 10. Titan Mech Heat + Alpha Strike (double-tap BOMB) + Jump-Jet Coolant Vent
    const mechRes = await page.evaluate(() => {
      window.OUTPOST.selectVehicle('mech');
      window.OUTPOST.startGame('solo', 0, 0);
      const sim = window.OUTPOST.sim;
      const p = sim.players[0];

      // Double-tap BOMB -> Alpha Strike!
      sim.inputs[0] = { mx: 0, my: 0, aimX: p.x, aimY: p.y - 300, fire: false, special: true, boost: false, swap: false };
      sim.step(1 / 60);
      sim.inputs[0].special = false;
      sim.step(1 / 60);
      sim.inputs[0].special = true; // 2nd tap -> Alpha Strike!
      sim.step(1 / 60);
      sim.inputs[0].special = false;
      const heatAfterAlpha = Math.round(p.heat);
      const alphaProjs = sim.projectiles.length;

      // Push heat to 100 -> Overheat
      sim._addMechHeat(p, 80);
      const overheated = p.overheatTimer > 1.5;

      // Jump-Jet launch & landing vents coolant (-30 heat)
      p.overheatTimer = 0; p.heat = 60;
      sim.triggerPlayerBoost(p);
      for (let i = 0; i < 45; i++) sim.step(1 / 60); // 0.75s > 0.65s boostDur
      const heatAfterJump = Math.round(p.heat);
      return { heatAfterAlpha, alphaProjs, overheated, heatAfterJump };
    });
    assert(mechRes.heatAfterAlpha >= 60 && mechRes.alphaProjs >= 14 && mechRes.overheated && mechRes.heatAfterJump <= 30, 'Mech Heat/Alpha/Vent failed: ' + JSON.stringify(mechRes));
    pass('Titan Mech Heat, Alpha Strike (2x BOMB) & Jump-Jet Coolant Vent', JSON.stringify(mechRes));

    // 11. Boss Subsystems -> x2.5 Reactor Vent
    const bossSubRes = await page.evaluate(() => {
      window.OUTPOST.selectVehicle('heli');
      window.OUTPOST.startGame('solo', 2, 0); // M3 Dreadnought
      const sim = window.OUTPOST.sim;
      const boss = sim.spawnStageBoss();
      const subCount = boss.subsystems.length;
      // Destroy all 6 gun emplacements
      for (const sb of boss.subsystems) {
        boss.phaseTransitionTimer = 0;
        sim.damageEnemy(boss, sb.maxHp + 10, 0, { subId: sb.id });
      }
      boss.phaseTransitionTimer = 0;
      const allDown = boss.subsystems.every(sb => sb.destroyed);
      const ventOpen = boss.ventOpen;
      const hpBefore = boss.hp;
      sim.damageEnemy(boss, 100, 0);
      const ventDmg = Math.round(hpBefore - boss.hp);
      return { subCount, allDown, ventOpen, ventDmg };
    });
    assert(bossSubRes.subCount === 6 && bossSubRes.allDown && bossSubRes.ventOpen && bossSubRes.ventDmg === 250, 'Boss Subsystems failed: ' + JSON.stringify(bossSubRes));
    pass('Boss Subsystems & x2.5 Reactor Vent', JSON.stringify(bossSubRes));

    // 12. Co-op Net v3: Proto check, Out-of-order drop, Ghost Fix, <= 4 KB Snapshot, Full Guest Parity, Guest Restart/Next
    const netRes = await page.evaluate(() => {
      const net = window.OUTPOST.net;
      const match = net.simulateLoopbackHandshake({});
      const badBuild = net.simulateLoopbackHandshake({ hostBuild: '11111111', guestBuild: '22222222' });
      const badProto = net.simulateLoopbackHandshake({ hostProto: 3, guestProto: 2 });

      // Ghost teammate fix: pending unready peer must NOT be added to sim.players on host launch
      net.role = 'host';
      net.peers.set(2, { pc: { close() {} }, dc: { readyState: 'connecting' }, slot: 2, vehicle: 'tank', ready: false });
      window.OUTPOST.startGame('host', 0, 0);
      const ghostCount = window.OUTPOST.sim.players.length;
      net.disconnect();

      // Heavy 4-player combat snapshot size check (<= 4096 bytes)
      const hSim = new OutpostSim(1);
      hSim.reset(1, 'heli', [
        { slot: 0, vehicle: 'heli', name: 'P1' },
        { slot: 1, vehicle: 'vtol', name: 'P2' },
        { slot: 2, vehicle: 'tank', name: 'P3' },
        { slot: 3, vehicle: 'mech', name: 'P4' },
      ]);
      for (let i = 0; i < 4; i++) hSim.inputs[i] = { mx: 0, my: -1, aimX: hSim.centerX, aimY: hSim.startY - 500, fire: true, special: false, boost: false, swap: false };
      for (let k = 0; k < 16; k++) hSim.spawnEnemy('tank', hSim.centerX - 490 + (k % 8) * 140, hSim.startY - 400 - Math.floor(k / 8) * 120);
      for (let i = 0; i < 25; i++) hSim.step(1 / 60);
      const heavySnapBytes = JSON.stringify({ t: 'snap', d: hSim.getSnapshot() }).length;

      // Full Host vs Guest parity + Out-of-order snapshot drop!
      const host = new OutpostSim(0);
      host.reset(0, 'tank', [{ slot: 0, vehicle: 'tank', name: 'P1' }, { slot: 1, vehicle: 'heli', name: 'P2' }]);
      const guest = new OutpostSim(0);
      guest.reset(0, 'tank', [{ slot: 0, vehicle: 'tank', name: 'P1' }]);
      guest.applySnapshot(JSON.parse(JSON.stringify(host.getSnapshot())));

      // Trigger: 4-stage solid collapse, Drive-Thru breach + interior prop, crushed tree, flank bridge ford, checkpoint, mission clear
      const solid = host.structures.find(s => s.kind === 'solid' && !s.destroyed);
      host.damageStructure(solid, solid.maxHp * 0.4, 0); // stage 1
      const dtb = host.structures.find(s => s.kind === 'drive_through');
      const p0 = host.players[0];
      p0.x = dtb.x + 20; p0.y = dtb.y + dtb.h * 0.5;
      host.inputs[0] = { mx: 1, my: 0, aimX: p0.x + 100, aimY: p0.y, fire: false, special: false, boost: false, swap: false };
      for (let i = 0; i < 30; i++) host.step(1 / 60);
      const tr0 = host.trees[0];
      p0.x = tr0.x; p0.y = tr0.y;
      host.step(1 / 60);
      const flank = host.bridges.find(b => !b.spine);
      host.damageBridge(flank, 9999, 0);
      const cpPad = host.pads.find(pd => !pd.isExtract && pd.y < host.startY);
      p0.x = cpPad.x; p0.y = cpPad.y;
      host.step(1 / 60);
      const snapMid = JSON.parse(JSON.stringify(host.getSnapshot()));
      guest.applySnapshot(snapMid);

      // Out-of-order stale snapshot must be dropped!
      const staleSnap = JSON.parse(JSON.stringify(snapMid));
      staleSnap.t = snapMid.t - 10;
      const staleApplied = guest.applySnapshot(staleSnap); const tickAfterStale = guest.tick;

      // Mission clear synced to guest (raises mission_clear event on guest!)
      host.extractActive = true;
      const ext = host.pads.find(pd => pd.isExtract);
      p0.x = ext.x; p0.y = ext.y;
      host.step(1 / 60);
      guest.events = [];
      guest.applySnapshot(JSON.parse(JSON.stringify(host.getSnapshot())));
      const guestClearEv = guest.events.some(ev => ev.type === 'mission_clear');

      // Guest Restart / Next Mission stays in role='guest' (sends cmd, never disconnects to solo)
      net.role = 'guest';
      const sentCmds = [];
      net.guestDc = { readyState: 'open', send(s) { sentCmds.push(JSON.parse(s)); } };
      document.getElementById('btnRestart').click();
      document.getElementById('btnNextMission').click();
      const stayedGuest = net.role === 'guest' && sentCmds.some(c => c.cmd === 'restart') && sentCmds.some(c => c.cmd === 'next_mission');
      net.guestDc = null;
      net.role = 'solo';

      return {
        matchOk: match.connected && match.missionSynced && match.p2Moved,
        badBuildRejected: !badBuild.connected && badBuild.reason === 'version_mismatch',
        badProtoRejected: !badProto.connected && badProto.reason === 'version_mismatch',
        ghostCount,
        heavySnapBytes,
        stageParity: guest.structures.find(s => s.id === solid.id).stage === solid.stage,
        breachParity: guest.structures.find(s => s.id === dtb.id).breaches.length === dtb.breaches.length && dtb.breaches.length > 0,
        treeParity: guest.trees.find(t => t.id === tr0.id).crushed === true,
        bridgeParity: guest.bridges.find(b => b.id === flank.id).state === 'ford',
        cpParity: guest.checkpointY === host.checkpointY,
        staleDropped: !staleApplied && tickAfterStale === snapMid.t,
        guestClearEv,
        stayedGuest,
      };
    });
    assert(netRes.matchOk && netRes.badBuildRejected && netRes.badProtoRejected, 'Net v3 version/proto check failed: ' + JSON.stringify(netRes));
    assert(netRes.ghostCount === 1, 'Ghost peer leaked into host players: ' + netRes.ghostCount);
    assert(netRes.heavySnapBytes <= 4096, 'Heavy 4P snapshot exceeded 4 KB: ' + netRes.heavySnapBytes);
    assert(netRes.stageParity && netRes.breachParity && netRes.treeParity && netRes.bridgeParity && netRes.cpParity && netRes.staleDropped && netRes.guestClearEv && netRes.stayedGuest, 'Guest parity/cmd failed: ' + JSON.stringify(netRes));
    pass('Co-op v4 Parity, Stale Drop, Ghost Fix & <=4KB Snap', '4P heavy snap=' + netRes.heavySnapBytes + ' B');

    // 13. Core QA Fixes: Air shots over roofs, Audio limiter/voice cap/saved mute, Pause->Restart vehicle, Infinite 3.5s respawn
    const qaRes = await page.evaluate(() => {
      // A. Air unit shots pass over solid building roof to hit enemy on the other side
      window.OUTPOST.selectVehicle('heli');
      window.OUTPOST.startGame('solo', 0, 0);
      const sim = window.OUTPOST.sim;
      const p = sim.players[0];
      const solid = sim.structures.find(s => s.kind === 'solid' && !s.destroyed);
      p.x = solid.x - 40; p.y = solid.y + solid.h * 0.5;
      const enemy = sim.spawnEnemy('tank', solid.x + solid.w + 40, solid.y + solid.h * 0.5);
      const eHp0 = enemy.hp;
      const sHp0 = solid.hp;
      sim.inputs[0] = { mx: 0, my: 0, aimX: enemy.x, aimY: enemy.y, fire: true, special: false, boost: false, swap: false };
      for (let i = 0; i < 30; i++) sim.step(1 / 60);
      const airHitEnemy = enemy.hp < eHp0;
      const roofUntouched = solid.hp === sHp0;

      // B. Pause -> Restart keeps swapped vehicle
      window.OUTPOST.selectVehicle('tank');
      window.OUTPOST.startGame('solo', 0, 0);
      sim.switchPlayerVehicle(0, 'mech');
      document.getElementById('btnRestart').click();
      const restartKeptMech = window.OUTPOST.sim.players[0].vehicle === 'mech';

      // C. Infinite 3.5s respawn still works (no gameOver)
      const pm = window.OUTPOST.sim.players[0];
      pm.invuln = 0; pm.shield = 0;
      window.OUTPOST.sim.damagePlayer(pm, 9999);
      const deadAt35 = !pm.alive && Math.abs(pm.respawnTimer - 3.5) < 0.05 && !window.OUTPOST.sim.gameOver;
      for (let i = 0; i < 220; i++) window.OUTPOST.sim.step(1 / 60);
      const respawned = pm.alive && !window.OUTPOST.sim.gameOver;

      // D. Audio limiter + voice cap + saved mute
      SFX.init();
      const hasCompressor = !!SFX.compressor;
      const hasVoiceCap = SFX.maxVoices >= 12 && SFX.maxVoices <= 16;
      SFX.setMuted(true);
      const savedMute = localStorage.getItem('outpostx_muted') === '1';

      return { airHitEnemy, roofUntouched, restartKeptMech, deadAt35, respawned, hasCompressor, hasVoiceCap, savedMute };
    });
    assert(qaRes.airHitEnemy && qaRes.roofUntouched, 'Air shots over roof failed: ' + JSON.stringify(qaRes));
    assert(qaRes.restartKeptMech, 'Pause->Restart reverted swapped vehicle');
    assert(qaRes.deadAt35 && qaRes.respawned, 'Infinite 3.5s respawn broken');
    assert(qaRes.hasCompressor && qaRes.hasVoiceCap && qaRes.savedMute, 'Audio QA fix failed: ' + JSON.stringify(qaRes));
    pass('QA Fixes: Air Shots Over Roofs, Audio Limiter/Mute, Restart Vehicle & 3.5s Respawn', JSON.stringify(qaRes));

    // Verify mute persists across real page reload!
    await page.reload({ waitUntil: 'networkidle' });
    const persistedMute = await page.evaluate(() => ({
      muted: SFX.muted,
      btnText: document.getElementById('btnMute').textContent,
    }));
    assert(persistedMute.muted && persistedMute.btnText === 'MUTED', 'Mute did not persist across reload: ' + JSON.stringify(persistedMute));
    await page.evaluate(() => SFX.setMuted(false));
    pass('Audio Mute Persistence Across Reload', 'MUTED restored cleanly');

    // 14. Pixel Landscape (915x412): DPR cap, Boss Camera Framing & PAUSE Button Not Blocked by Touch Buttons!
    await page.setViewportSize({ width: 915, height: 412 });
    const landRes = await page.evaluate(() => {
      window.dispatchEvent(new Event('resize'));
      window.OUTPOST.selectVehicle('heli');
      window.OUTPOST.startGame('solo', 2, 0); // M3 Dreadnought
      const sim = window.OUTPOST.sim;
      const p = sim.players[0];
      p.x = sim.centerX; p.y = sim.bossTriggerY - 5;
      const boss = sim.spawnStageBoss();
      for (let i = 0; i < 40; i++) window.OUTPOST.renderer.render(sim, 0);
      const bossScreen = window.OUTPOST.renderer.worldToScreen(boss.x, boss.y);
      // Force touch layer active to check PAUSE hit test
      document.getElementById('touchLayer').classList.add('active');
      const pauseRect = document.getElementById('btnPause').getBoundingClientRect();
      const topEl = document.elementFromPoint(pauseRect.left + pauseRect.width / 2, pauseRect.top + pauseRect.height / 2);
      return {
        dpr: window.OUTPOST.renderer.dpr,
        camZoom: +window.OUTPOST.renderer.camZoom.toFixed(2),
        bossScreenY: Math.round(bossScreen.y),
        pauseTopId: topEl ? topEl.id : null,
        overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      };
    });
    assert(!landRes.overflow && landRes.dpr <= 1.5 && landRes.camZoom >= 0.44 && landRes.pauseTopId === 'btnPause', 'Pixel landscape framing/touch failed: ' + JSON.stringify(landRes));
    pass('Pixel Landscape (915x412): DPR Cap, Subtle Boss Zoom & PAUSE Unblocked', JSON.stringify(landRes));

    // 15. Pixel Portrait (412x915) & iPad mini (768x1024)
    await page.setViewportSize({ width: 412, height: 915 });
    await page.evaluate(() => { window.dispatchEvent(new Event('resize')); window.OUTPOST.renderer.render(window.OUTPOST.sim, 0); });
    const pxOv = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert(!pxOv, 'Pixel portrait overflowed');
    pass('Pixel 9 Pro XL Portrait (412x915)', '0 overflow');

    await page.setViewportSize({ width: 768, height: 1024 });
    await page.evaluate(() => { window.dispatchEvent(new Event('resize')); window.OUTPOST.renderer.render(window.OUTPOST.sim, 0); });
    const ipadOv = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert(!ipadOv, 'iPad mini overflowed');
    pass('iPad mini (768x1024)', '0 overflow');

    // 16. CN-36 P1: Co-op guest receives Mission Clear on every tick phase (tick % 3 == 0, 1, 2) via the real host loop
    await page.setViewportSize({ width: 1280, height: 800 });
    const clearRes = await page.evaluate(async () => {
      const sim = window.OUTPOST.sim;
      const net = window.OUTPOST.net;
      const out = [];
      const waitFrames = (n) => new Promise(res => { let k = 0; const f = () => (++k >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); });
      const origBroadcast = net.broadcastSnapshot;
      for (const phase of [0, 1, 2]) {
        window.OUTPOST.startGame('host', 0, 0);
        net.role = 'host';
        const sent = [];
        net.broadcastSnapshot = (snap) => { sent.push(JSON.parse(JSON.stringify(snap))); };
        const guest = new OutpostSim(0);
        guest.reset(0, 'tank', [{ slot: 0, vehicle: 'tank', name: 'P1' }, { slot: 1, vehicle: 'heli', name: 'P2' }]);
        await waitFrames(10);
        sim.extractActive = true;
        const ext = sim.pads.find(pd => pd.isExtract);
        let clearTick = -1;
        const origStep = sim.step;
        sim.step = function (dt) {
          if (clearTick < 0 && !this.missionCleared && (this.tick + 1) % 3 === phase) {
            const p0 = this.players[0];
            p0.x = ext.x; p0.y = ext.y;
          }
          const r = origStep.call(this, dt);
          if (this.missionCleared && clearTick < 0) clearTick = this.tick;
          return r;
        };
        for (let k = 0; k < 120 && clearTick < 0; k++) await waitFrames(1);
        await waitFrames(20);
        sim.step = origStep;
        guest.events = [];
        for (const snap of sent) guest.applySnapshot(snap);
        const guestClearEv = guest.events.some(ev => ev.type === 'mission_clear');
        const clearOverlay = document.getElementById('clearOverlay').classList.contains('active');
        // Same-tick final snapshot carrying clear must not be dropped as a duplicate.
        const g2 = new OutpostSim(0);
        g2.reset(0, 'tank', [{ slot: 0, vehicle: 'tank', name: 'P1' }]);
        const preClear = sent.filter(sn => !((sn.fl || 0) & 8)).pop();
        const postClear = sent.find(sn => ((sn.fl || 0) & 8));
        let sameTickOk = null;
        if (preClear && postClear) {
          const a = JSON.parse(JSON.stringify(postClear)); a.t = preClear.t;
          g2.applySnapshot(preClear);
          g2.events = [];
          const applied = g2.applySnapshot(a);
          sameTickOk = applied && g2.missionCleared && g2.events.some(ev => ev.type === 'mission_clear');
          const stale = JSON.parse(JSON.stringify(preClear)); stale.t = preClear.t - 1; // stay > 5 so the rid mismatch isn't read as a new session
          sameTickOk = sameTickOk && g2.applySnapshot(stale) === false;
        }
        out.push({ phase, clearTick, clearMod: clearTick < 0 ? -1 : clearTick % 3, sentClear: sent.some(sn => ((sn.fl || 0) & 8)), guestCleared: guest.missionCleared, guestClearEv, clearOverlay, sameTickOk });
        net.broadcastSnapshot = origBroadcast;
        net.role = 'solo';
      }
      return out;
    });
    assert(clearRes.every(r => r.clearTick > 0 && r.clearMod === r.phase && r.sentClear && r.guestCleared && r.guestClearEv && r.sameTickOk !== false), 'Guest mission clear per tick phase failed: ' + JSON.stringify(clearRes));
    assert(clearRes.some(r => r.sameTickOk === true), 'Same-tick clear snapshot case not exercised: ' + JSON.stringify(clearRes));
    pass('Co-op Guest Mission Clear on tick % 3 == 0/1/2 (+ same-tick clear accepted)', JSON.stringify(clearRes.map(r => 'p' + r.phase + ':t' + r.clearTick + (r.guestClearEv ? ':ok' : ':MISS'))));

    // 17. CN-36 P1: Co-op guest double-tap / Q / F edge flags are sent once and cleared (no repeat spam)
    const edgeRes = await page.evaluate(async () => {
      const net = window.OUTPOST.net;
      const waitFrames = (n) => new Promise(res => { let k = 0; const f = () => (++k >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); });
      const out = {};
      const mkGuest = (veh) => {
        window.OUTPOST.selectVehicle(veh);
        window.OUTPOST.startGame('guest', 0, 0);
        net.role = 'guest';
        const sent = [];
        net.guestDc = { readyState: 'open', send(s) { const m = JSON.parse(s); if (m.t === 'inp') sent.push(m.d); } };
        return sent;
      };
      for (const [code, field, veh] of [['KeyQ', 'doubleBoost', 'tank'], ['KeyF', 'doubleSpecial', 'mech']]) {
        const sent = mkGuest(veh);
        await waitFrames(3);
        sent.length = 0;
        window.dispatchEvent(new KeyboardEvent('keydown', { code }));
        await waitFrames(12);
        window.dispatchEvent(new KeyboardEvent('keyup', { code }));
        out[code] = { packets: sent.length, withFlag: sent.filter(d => d[field]).length };
        net.guestDc = null;
      }
      {
        const sent = mkGuest('tank');
        await waitFrames(3);
        sent.length = 0;
        const btn = document.getElementById('tBoostBtn');
        const tap = () => { btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 7 })); btn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7 })); };
        tap();
        await new Promise(r => setTimeout(r, 380));
        tap();
        await waitFrames(12);
        out.touchBoost = { packets: sent.length, withFlag: sent.filter(d => d.doubleBoost).length };
        net.guestDc = null;
      }
      {
        const host = new OutpostSim(0);
        host.reset(0, 'tank', [{ slot: 0, vehicle: 'heli', name: 'P1' }, { slot: 1, vehicle: 'tank', name: 'P2' }]);
        const t = host.players[1];
        host.inputs[1] = { mx: 0, my: 0, aimX: t.x, aimY: t.y - 100, fire: false, special: false, boost: false, swap: false, doubleBoost: true, doubleSpecial: false };
        let changes = 0; let prev = t.siegeMode;
        for (let i = 0; i < 30; i++) { host.step(1 / 60); if (t.siegeMode !== prev) changes++; prev = t.siegeMode; }
        out.hostStored = { changes, flagLeft: !!host.inputs[1].doubleBoost };
      }
      net.role = 'solo';
      window.OUTPOST.selectVehicle('heli');
      return out;
    });
    assert(edgeRes.KeyQ.packets > 3 && edgeRes.KeyQ.withFlag === 1, 'Guest Q flag repeated: ' + JSON.stringify(edgeRes));
    assert(edgeRes.KeyF.packets > 3 && edgeRes.KeyF.withFlag === 1, 'Guest F flag repeated: ' + JSON.stringify(edgeRes));
    assert(edgeRes.touchBoost.withFlag === 1, 'Guest touch double-tap flag repeated/missed: ' + JSON.stringify(edgeRes));
    assert(edgeRes.hostStored.changes === 1 && !edgeRes.hostStored.flagLeft, 'Stored guest flag re-triggered on host: ' + JSON.stringify(edgeRes));
    pass('Co-op Guest Edge Flags (Q / F / touch double-tap) Sent Once & Cleared', JSON.stringify(edgeRes));


    // 19. P1 regression: solo + co-op host touch double-tap and Q/F hold trigger exactly once
    const soloHostEdge = await page.evaluate(async () => {
      const net = window.OUTPOST.net;
      const sim = window.OUTPOST.sim;
      const waitFrames = (n) => new Promise(res => { let k = 0; const f = () => (++k >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); });
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const out = {};
      let siegeCalls = 0, alphaCalls = 0;
      const oSiege = sim.toggleTankSiege.bind(sim), oAlpha = sim.triggerMechAlphaStrike.bind(sim);
      sim.toggleTankSiege = (p) => { const r = oSiege(p); if (r !== false) siegeCalls++; return r; };
      sim.triggerMechAlphaStrike = (p) => { const r = oAlpha(p); if (r !== false) alphaCalls++; return r; };
      const tap = (id) => { const b = document.getElementById(id); b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 9 })); b.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 9 })); };
      const dblTap = async (id) => { tap(id); await sleep(150); tap(id); };
      const holdKey = async (code, repeat) => {
        window.dispatchEvent(new KeyboardEvent('keydown', { code }));
        for (let i = 0; i < 6; i++) { await waitFrames(1); if (repeat) window.dispatchEvent(new KeyboardEvent('keydown', { code, repeat: true })); }
        await waitFrames(6);
        window.dispatchEvent(new KeyboardEvent('keyup', { code }));
        await waitFrames(2);
      };
      const local = () => sim.players.find(p => p.slot === net.localSlot);
      for (const mode of ['solo', 'host']) {
        const r = {};
        const start = (veh) => { window.OUTPOST.selectVehicle(veh); window.OUTPOST.startGame(mode, 0, 0); net.role = mode; };
        // touch double-tap BOOST on tank -> siege toggled once
        start('tank'); await waitFrames(3); siegeCalls = 0;
        await dblTap('tBoostBtn'); await waitFrames(30);
        r.touchBoostTank = siegeCalls;
        // second double-tap later should toggle once more (flag not stuck/blocked)
        siegeCalls = 0; await sleep(500); await dblTap('tBoostBtn'); await waitFrames(30);
        r.touchBoostTankAgain = siegeCalls;
        // Q held ~ multi-frame incl. OS auto-repeat
        start('tank'); await waitFrames(3); siegeCalls = 0;
        await holdKey('KeyQ', false); r.keyQHold = siegeCalls;
        start('tank'); await waitFrames(3); siegeCalls = 0;
        await holdKey('KeyQ', true); r.keyQHoldRepeat = siegeCalls;
        // touch double-tap BOMB on mech -> alpha once
        start('mech'); await waitFrames(3); alphaCalls = 0;
        await dblTap('tSpecialBtn'); await waitFrames(30);
        r.touchBombMech = alphaCalls;
        // F held
        start('mech'); await waitFrames(3); alphaCalls = 0;
        await holdKey('KeyF', true); r.keyFHoldRepeat = alphaCalls;
        // dead/respawning: double-tap while dead must not fire later on respawn
        start('tank'); await waitFrames(3); siegeCalls = 0;
        const p = local(); p.alive = false; p.hp = 0; p.respawnTimer = 0.6;
        await dblTap('tBoostBtn');
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyQ' }));
        await waitFrames(4);
        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyQ' }));
        await waitFrames(90);
        r.deadRespawned = p.alive; r.deadSiegeCalls = siegeCalls;
        // after respawn a fresh double-tap still works once
        siegeCalls = 0; await sleep(500); await dblTap('tBoostBtn'); await waitFrames(30);
        r.afterRespawnTouch = siegeCalls;
        out[mode] = r;
      }
      sim.toggleTankSiege = oSiege; sim.triggerMechAlphaStrike = oAlpha;
      net.role = 'solo';
      window.OUTPOST.selectVehicle('heli');
      return out;
    });
    for (const mode of ['solo', 'host']) {
      const r = soloHostEdge[mode];
      assert(r.touchBoostTank === 1, mode + ' touch double-tap BOOST not single-shot: ' + JSON.stringify(soloHostEdge));
      assert(r.touchBoostTankAgain === 1, mode + ' second touch double-tap BOOST not single-shot: ' + JSON.stringify(soloHostEdge));
      assert(r.keyQHold === 1 && r.keyQHoldRepeat === 1, mode + ' Q hold not single-shot: ' + JSON.stringify(soloHostEdge));
      assert(r.touchBombMech === 1, mode + ' touch double-tap BOMB not single-shot: ' + JSON.stringify(soloHostEdge));
      assert(r.keyFHoldRepeat === 1, mode + ' F hold not single-shot: ' + JSON.stringify(soloHostEdge));
      assert(r.deadRespawned && r.deadSiegeCalls === 0, mode + ' edge while dead leaked to respawn: ' + JSON.stringify(soloHostEdge));
      assert(r.afterRespawnTouch === 1, mode + ' double-tap after respawn broken: ' + JSON.stringify(soloHostEdge));
    }
    pass('Solo + Co-op Host Edge Flags (touch double-tap / Q / F hold / dead) Trigger Once', JSON.stringify(soloHostEdge));

    // 18. CN-36 P2: Boss x2.5 only after all subsystems broken; subsystems targetable during post-volley vent
    const ventRes = await page.evaluate(() => {
      window.OUTPOST.startGame('solo', 2, 0);
      const sim = window.OUTPOST.sim;
      const boss = sim.spawnStageBoss();
      boss.ventOpen = true; boss.ventTimer = 2.5;
      let hp0 = boss.hp;
      sim.damageEnemy(boss, 100, 0);
      const hullDuringVentAlive = Math.round(hp0 - boss.hp);
      const sb = boss.subsystems.find(s => !s.destroyed);
      const sbHp0 = sb.hp;
      sim.damageEnemy(boss, 20, 0, { subId: sb.id });
      const subDmgDuringVent = sbHp0 - sb.hp;
      for (const s of boss.subsystems) if (!s.destroyed) sim.damageEnemy(boss, s.maxHp + 50, 0, { subId: s.id });
      const allDown = boss.subsystems.every(s => s.destroyed);
      hp0 = boss.hp;
      sim.damageEnemy(boss, 100, 0);
      const hullAfterAllDown = Math.round(hp0 - boss.hp);
      return { hullDuringVentAlive, subDmgDuringVent, allDown, hullAfterAllDown };
    });
    assert(ventRes.hullDuringVentAlive === 100 && ventRes.subDmgDuringVent === 20 && ventRes.allDown && ventRes.hullAfterAllDown === 250, 'Boss vent multiplier gating failed: ' + JSON.stringify(ventRes));
    pass('Boss x2.5 Vent Only After Subsystems Broken', JSON.stringify(ventRes));


    // 23. v0.4.0 Tank Hull Rotation, trackPhase, turretAngle, recoilOffset & Siege Lock (+ zero p.bodyAngle in render.js)
    const hullRes = await page.evaluate(() => {
      window.OUTPOST.selectVehicle('tank'); window.OUTPOST.startGame('solo', 0); // Blitz Tank
      const sim = window.OUTPOST.sim;
      const p = sim.players[0];
      p.x = sim.centerX; p.y = sim.startY - 200;
      const startTrack = p.trackPhase;
      // Drive east while aiming north
      for (let i = 0; i < 40; i++) {
        sim.inputs[0] = { mx: 1, my: 0, aimX: p.x, aimY: p.y - 300, fire: false, special: false, boost: false, swap: false };
        sim.step(1 / 60);
      }
      const eastHull = +p.hullAngle.toFixed(2);
      const eastTurret = +p.turretAngle.toFixed(2);
      const trackAfterEast = p.trackPhase;
      // Drive south while aiming east
      sim.inputs[0] = { mx: 0, my: 1, aimX: p.x + 300, aimY: p.y, fire: false, special: false, boost: false, swap: false };
      for (let i = 0; i < 50; i++) sim.step(1 / 60);
      const southHull = +p.hullAngle.toFixed(2);
      // Fire cannon -> recoilOffset spikes then decays
      sim.inputs[0] = { mx: 0, my: 0, aimX: p.x + 300, aimY: p.y, fire: true, special: false, boost: false, swap: false };
      sim.step(1 / 60);
      const recoilPeak = +p.recoilOffset.toFixed(2);
      sim.inputs[0].fire = false;
      for (let i = 0; i < 25; i++) sim.step(1 / 60);
      const recoilDecayed = +p.recoilOffset.toFixed(2);
      // Engage Siege Mode -> hullAngle locks even when aiming around
      sim.toggleTankSiege(p);
      for (let i = 0; i < 50; i++) sim.step(1 / 60);
      const lockedHull0 = p.hullAngle;
      sim.inputs[0] = { mx: 1, my: -1, aimX: p.x - 300, aimY: p.y - 200, fire: false, special: false, boost: false, swap: false };
      for (let i = 0; i < 20; i++) sim.step(1 / 60);
      const hullLocked = Math.abs(p.hullAngle - lockedHull0) < 0.001;
      return { eastHull, eastTurret, trackAdvanced: trackAfterEast > startTrack + 20, southHull, recoilPeak, recoilDecayed, hullLocked };
    });
    const renderSrc = fs.readFileSync(path.join(ROOT, 'src', 'render.js'), 'utf8');
    assert(!renderSrc.includes('p.bodyAngle'), 'render.js still references p.bodyAngle');
    assert(Math.abs(hullRes.eastHull) < 0.25 && Math.abs(hullRes.eastTurret + Math.PI / 2) < 0.25 && hullRes.trackAdvanced && Math.abs(hullRes.southHull - Math.PI / 2) < 0.3 && hullRes.recoilPeak >= 0.9 && hullRes.recoilDecayed < 0.15 && hullRes.hullLocked, 'Tank hull/track/recoil/siege lock failed: ' + JSON.stringify(hullRes));
    pass('v0.4.0 Tank hullAngle, trackPhase, turretAngle, recoilOffset & Siege Lock', JSON.stringify(hullRes));

    // 24. v0.4.0 Ballistic Siege Mortar: Arc, Wall-Bypass, Ground-Only Splash (Strictly Ignores e.isAir incl. boss_harbor)
    const mortarRes = await page.evaluate(() => {
      window.OUTPOST.selectVehicle('tank'); window.OUTPOST.startGame('solo', 0); // M1 Tank
      const sim = window.OUTPOST.sim;
      const p = sim.players[0];
      p.x = sim.centerX; p.y = 4500;
      p.siegeMode = 2; p.siegeTarget = 2; p.siegeTimer = 0; p.fireCd = 0; p.coaxCd = 99;
      const wall = { id: 99991, kind: 'wall', sub: 'concrete', x: p.x - 60, y: p.y - 200, w: 120, h: 30, extH: 18, hp: 300, maxHp: 300, destroyed: false, stage: 0, breaches: [], interiorProps: [] };
      sim.structures.push(wall);
      const bandIdx = Math.floor(wall.y / sim.bandH);
      if (sim.spatialBands[bandIdx]) sim.spatialBands[bandIdx].structures.push(wall);
      const tx = p.x, ty = p.y - 360;
      const gTank = sim.spawnEnemy('tank', tx, ty);
      const aGun = sim.spawnEnemy('gunship', tx, ty);
      const harborBoss = sim.spawnEnemy('boss_harbor', tx, ty);
      const gHp0 = gTank.hp, aHp0 = aGun.hp, bHp0 = harborBoss.hp;

      sim.inputs[0] = { mx: 0, my: 0, aimX: tx, aimY: ty, fire: true, special: false, boost: false, swap: false };
      sim.step(1 / 60);
      sim.inputs[0].fire = false;
      const mt = sim.projectiles.find(pr => pr.isMortar && pr.kind === 'mortar');
      const launched = !!mt && mt.groundOnly === true;
      let maxZ = 0, wallUntouchedMidFlight = true;
      for (let i = 0; i < (mt ? mt.flightTicks + 5 : 80); i++) {
        sim.step(1 / 60);
        if (mt && sim.projectiles.includes(mt)) {
          if (mt.z > maxZ) maxZ = mt.z;
          if (mt.arcT > 0.3 && mt.arcT < 0.7 && wall.hp < 300) wallUntouchedMidFlight = false;
        }
      }
      return {
        launched,
        maxZ: Math.round(maxZ),
        wallUntouchedMidFlight,
        groundHit: !sim.enemies.includes(gTank) || gTank.hp < gHp0,
        airGunshipUntouched: aGun.hp === aHp0,
        harborBossUntouched: harborBoss.hp === bHp0,
      };
    });
    assert(mortarRes.launched && mortarRes.maxZ >= 60 && mortarRes.wallUntouchedMidFlight && mortarRes.groundHit && mortarRes.airGunshipUntouched && mortarRes.harborBossUntouched, 'Ballistic mortar failed: ' + JSON.stringify(mortarRes));
    pass('v0.4.0 Ballistic Siege Mortar (Wall-Bypass + Strictly Ground-Only vs Air/boss_harbor)', JSON.stringify(mortarRes));

    // 25. v0.4.0 Corridor Dimensions (2200x10800, 2200x12000, 2400x12800), 6 Sectors, 4 Checkpoints, Mini-Boss, Convoy, Spatial Index & Enemy Sleep
    const levelRes = await page.evaluate(() => {
      const sim = window.OUTPOST.sim;
      const dims = [];
      for (let m = 0; m < 3; m++) {
        sim.reset(m, 'tank');
        const midPads = sim.pads.filter(pd => !pd.isExtract && pd.y !== sim.startY).length;
        const spineCount = sim.bridges.filter(b => b.spine === true).length;
        dims.push({ code: sim.mission.code, w: sim.worldW, h: sim.worldH, sectors: sim.sectors.length, midPads, bands: sim.spatialBands.length, spineCount });
      }
      sim.reset(0, 'tank');
      const p = sim.players[0];
      const mbEnc = sim.encounters.find(e => e.isMiniBoss); p.x = sim.centerX; p.y = (mbEnc ? mbEnc.triggerY : 9500) - 20;
      sim.step(1 / 60);
      const mbSpawned = sim.miniBossSpawned && sim.enemies.some(e => e.isMiniBoss && !e.isBoss);
      const mb = sim.enemies.find(e => e.isMiniBoss);
      if (mb) sim.damageEnemy(mb, 99999, 0);
      const miniBossClean = mbSpawned && sim.miniBossDefeated && !sim.bossDefeated && !sim.extractActive && !sim.missionCleared;

      sim.reset(0, 'heli');
      const cvEnc = sim.encounters.find(e => e.isConvoy || e.isConvoyAmbush); sim.players[0].y = (cvEnc ? cvEnc.triggerY : 12200) - 20;
      sim.step(1 / 60);
      const convoyTriggered = sim.convoyActive && sim.enemies.some(e => e.type === 'convoy' && e.convoyRoute === 'north');

      const farEnemy = sim.spawnEnemy('tank', sim.centerX, 2000);
      sim.step(1 / 60);
      const sleptWhenFar = farEnemy.sleeping === true;
      sim.damageEnemy(farEnemy, 10, 0);
      const wokeOnDamage = farEnemy.sleeping === false;

      return { dims, miniBossClean, convoyTriggered, sleptWhenFar, wokeOnDamage };
    });
    assert(
      levelRes.dims[0].w === 2200 && levelRes.dims[0].h === 18400 && levelRes.dims[0].sectors === 8 && levelRes.dims[0].midPads === 7 &&
      levelRes.dims[1].w === 2200 && levelRes.dims[1].h === 21200 && levelRes.dims[1].sectors === 9 && levelRes.dims[1].midPads === 8 &&
      levelRes.dims[2].w === 2400 && levelRes.dims[2].h === 23600 && levelRes.dims[2].sectors === 10 && levelRes.dims[2].midPads === 9 &&
      levelRes.miniBossClean && levelRes.convoyTriggered && levelRes.sleptWhenFar && levelRes.wokeOnDamage,
      'Level/mini-boss/convoy/sleep failed: ' + JSON.stringify(levelRes)
    );
    pass('v0.5.0 Corridors (2200x18400/21200, 2400x23600), 8/9/10 Sectors, 7/8/9 Checkpoints, Mini-Boss, Convoy & Sleep', JSON.stringify(levelRes.dims.map(d => d.code + ':' + d.w + 'x' + d.h + '/' + d.sectors + 'sec/' + d.midPads + 'cp')));

    // 26. v0.4.0 Sustained 4P Snapshot Budget <= 4,096 B across M1/M2/M3 + Guest Mortar & Scar-Log Sync
    const coop4Res = await page.evaluate(() => {
      const peaks = {};
      for (let m = 0; m < 3; m++) {
        const hSim = new OutpostSim(m);
        hSim.reset(m, 'tank', [
          { slot: 0, vehicle: 'tank', name: 'P1' },
          { slot: 1, vehicle: 'heli', name: 'P2' },
          { slot: 2, vehicle: 'vtol', name: 'P3' },
          { slot: 3, vehicle: 'mech', name: 'P4' },
        ]);
        const gSim = new OutpostSim(m);
        gSim.reset(m, 'tank');
        hSim.players[0].siegeMode = 2; hSim.players[0].siegeTarget = 2;
        for (let k = 0; k < 24; k++) {
          hSim.spawnEnemy(k % 2 ? 'tank' : 'jeep', hSim.centerX - 600 + (k % 8) * 170, hSim.startY - 380 - Math.floor(k / 8) * 130);
        }
        let maxB = 0;
        let mortarSynced = false;
        let mortarErrPx = 999;
        for (let tick = 0; tick < 120; tick++) {
          for (let i = 0; i < 4; i++) {
            const pl = hSim.players[i];
            hSim.inputs[i] = { mx: (i - 1.5) * 0.2, my: -1, aimX: pl.x + (i - 1.5) * 40, aimY: pl.y - 360, fire: true, special: tick === 30, boost: tick === 60, swap: false };
          }
          hSim.step(1 / 60);
          if (tick % 3 === 0) {
            const snap = hSim.getSnapshot();
            const b = JSON.stringify({ t: 'snap', d: snap }).length;
            if (b > maxB) maxB = b;
            gSim.applySnapshot(snap);
            if (snap.mt && snap.mt.length) {
              const hMt = hSim.projectiles.find(pr => pr.isMortar && pr.id === snap.mt[0][0]);
              const gMt = gSim.projectiles.find(pr => pr.isMortar && pr.id === snap.mt[0][0]);
              if (hMt && gMt) {
                mortarSynced = true;
                mortarErrPx = Math.min(mortarErrPx, Math.hypot(hMt.x - gMt.x, hMt.y - gMt.y) + Math.abs((hMt.z || 0) - (gMt.z || 0)));
              }
            }
          }
        }
        peaks['M' + (m + 1)] = { peakBytes: maxB, mortarSynced, mortarErrPx: +mortarErrPx.toFixed(2), guestScarLog: gSim.scarLog.length };
      }
      return peaks;
    });
    assert(
      coop4Res.M1.peakBytes <= 4096 && coop4Res.M2.peakBytes <= 4096 && coop4Res.M3.peakBytes <= 4096 &&
      coop4Res.M1.mortarSynced && coop4Res.M1.mortarErrPx <= 1.5 && coop4Res.M1.guestScarLog > 0,
      '4P snapshot/mortar/scar sync failed: ' + JSON.stringify(coop4Res)
    );
    pass('v0.4.0 Sustained 4P Snapshot <= 4096 B (M1/M2/M3) + Guest Mortar & Scar-Log Sync', JSON.stringify(coop4Res));

    // 27. v0.4.0 Arcade Juice: Medals + Chain Bonus, Raiden Weapon Archetypes, Ricochet FX, Camera Deadzone + Ally Markers & Scar Chunk Cap
    const juiceRes = await page.evaluate(() => {
      window.OUTPOST.selectVehicle('tank'); window.OUTPOST.startGame('solo', 0); // Tank
      const sim = window.OUTPOST.sim;
      const ren = window.OUTPOST.renderer;
      const p = sim.players[0];
      p.x = sim.centerX; p.y = sim.startY - 250;
      const score0 = sim.score;
      sim.applyPowerup(p, 'medal_gold');
      sim.applyPowerup(p, 'medal_blue');
      sim.applyPowerup(p, 'medal_miclus');
      const medalGain = sim.score - score0;
      const medalChain = p.medalChain;

      sim.applyPowerup(p, 'weapon_up');
      sim.inputs[0] = { mx: 0, my: 0, aimX: p.x, aimY: p.y - 300, fire: true, special: false, boost: false, swap: false };
      sim.step(1 / 60);
      const projArch = sim.projectiles.some(pr => pr.archetype === 'spread' && pr.weaponLv === 2);

      p.invuln = 0; p.hullAngle = -Math.PI / 2;
      sim.drainFxEvents();
      sim.damagePlayer(p, 20, p.x, p.y - 120);
      const fxAfterHit = sim.drainFxEvents();
      const gotRicochetFx = fxAfterHit.some(f => f.kind === 'ricochet');
      const gotRicochetPopup = sim.popups.some(pp => pp.text === 'RICOCHET!');

      sim.addPlayer(1, 'heli', 'P2');
      sim.players[1].x = 120; sim.players[1].y = p.y;
      p.x = sim.centerX; p.vx = 0; p.vy = 0;
      ren.camX = sim.centerX; ren.camFocusX = sim.centerX; ren.camLeadX = 0;
      ren.render(sim, 0);
      const camX0 = ren.camX;
      p.x = sim.centerX + 30;
      ren.render(sim, 0);
      const camXInsideDead = ren.camX;
      p.x = sim.centerX + 260;
      for (let i = 0; i < 15; i++) ren.render(sim, 0);
      const camXOutsideDead = ren.camX;
      const allyMarkers = ren.lastAllyMarkers.length;
      const scarCapOk = ren.scarScale === 0.5 && ren.scarChunks.size <= ren.scarMaxChunks && ren.scarMaxChunks <= 36;

      return { medalGain, medalChain, projArch, gotRicochetFx, gotRicochetPopup, deadzoneStable: Math.abs(camXInsideDead - camX0) < 12, pannedEast: camXOutsideDead > camX0 + 40, allyMarkers, scarCapOk };
    });
    assert(
      juiceRes.medalGain === 10000 && juiceRes.medalChain === 3 && juiceRes.projArch &&
      juiceRes.gotRicochetFx && juiceRes.gotRicochetPopup && juiceRes.pannedEast &&
      juiceRes.allyMarkers >= 1 && juiceRes.scarCapOk,
      'v0.4.0 arcade juice / camera / scar cap failed: ' + JSON.stringify(juiceRes)
    );
    pass('v0.4.0 Medals + Chain, Weapon Archetypes, Ricochet FX, H+V Camera Deadzone, Ally Markers & 0.5x Scar Cap', JSON.stringify(juiceRes));

    // 28. v0.4.0 QA P1: Hidden medal crates release their medal on every destruction path (bullets, crush, mortar, explosion) incl. Miclus in M1/M2/M3
    const crateRes = await page.evaluate(() => {
      const methods = ['bullets', 'crush', 'mortar', 'explosion'];
      const out = { missions: {}, failures: [] };
      const medalCount = (sim, type, cx, cy) => sim.pickups.filter(pk => pk.type === type && Math.hypot(pk.x - cx, pk.y - cy) < 80).length;
      const idle = (cx, cy) => ({ mx: 0, my: 0, aimX: cx, aimY: cy - 400, fire: false, special: false, boost: false, swap: false });
      const destroyBy = (sim, p, s, cx, cy, method) => {
        sim.enemies.length = 0;
        p.invuln = 999;
        if (method === 'bullets') {
          p.x = cx; p.y = cy + 140;
          for (let shot = 0; shot < 12 && !s.destroyed; shot++) {
            sim.projectiles.push({ id: sim.nextEntId++, fromPlayer: true, ownerSlot: 0, isAir: false, isHeavy: false,
              x: cx, y: cy + 60, vx: 0, vy: -500, dmg: 12, radius: 5, splash: 0, homing: false, life: 1.0, color: '#fbbf24', kind: 'bullet' });
            for (let k = 0; k < 12; k++) sim.step(1 / 60);
          }
        } else if (method === 'crush') {
          p.x = cx; p.y = cy + 70; p.vx = 0; p.vy = 0;
          sim.inputs[0] = { mx: 0, my: -1, aimX: cx, aimY: cy - 400, fire: false, special: false, boost: false, swap: false };
          for (let k = 0; k < 60 && !s.destroyed; k++) sim.step(1 / 60);
          sim.inputs[0] = idle(cx, cy);
        } else if (method === 'mortar') {
          p.x = cx + 300; p.y = cy + 300;
          sim.explodeGround(cx, cy, 120, 400, 0, '#fb923c');
        } else {
          p.x = cx + 300; p.y = cy + 300;
          sim.explode(cx, cy, 120, 400, 0, true, '#fb923c');
        }
      };
      const freshTank = (m) => { window.OUTPOST.selectVehicle('tank'); window.OUTPOST.startGame('solo', m); return window.OUTPOST.sim; };
      const tryCollect = (sim, p, type, cx, cy) => {
        const pk = sim.pickups.find(q => q.type === type && Math.hypot(q.x - cx, q.y - cy) < 80);
        const c0 = p.medalsCollected || 0;
        const score0 = sim.score;
        if (pk) { p.x = pk.x; p.y = pk.y; p.vx = 0; p.vy = 0; }
        for (let k = 0; k < 3; k++) sim.step(1 / 60);
        return !!pk && (p.medalsCollected || 0) > c0 && sim.score > score0 && !sim.pickups.includes(pk);
      };
      for (let m = 0; m < 3; m++) {
        let sim = freshTank(m);
        const crates = sim.structures.filter(s => s.kind === 'crushable' && s.medalDrop).map(s => ({ id: s.id, type: s.medalDrop }));
        const mres = { crates: crates.length, types: crates.map(c => c.type), cases: [], miclusMethods: [] };
        crates.forEach((c, ci) => {
          const method = methods[ci % methods.length];
          sim = freshTank(m);
          const p = sim.players[0];
          const s = sim.structures.find(st => st.id === c.id);
          const cx = s.x + s.w * 0.5, cy = s.y + s.h * 0.5;
          const before = medalCount(sim, c.type, cx, cy);
          destroyBy(sim, p, s, cx, cy, method);
          // Crushing drives the tank onto the crate, so the revealed medal can be collected on the spot
          const crushGot = method === 'crush' && (p.medalsCollected || 0) > 0;
          const after = medalCount(sim, c.type, cx, cy) + (crushGot ? 1 : 0);
          sim.damageStructure(s, 999, 0, cx, cy);
          sim.explodeGround(cx, cy, 120, 400, 0, '#fb923c');
          sim.explode(cx, cy, 120, 400, 0, true, '#fb923c');
          const afterRepeat = medalCount(sim, c.type, cx, cy) + (crushGot ? 1 : 0);
          const guest = new OutpostSim(m);
          guest.reset(m, 'tank', [{ slot: 0, vehicle: 'tank', name: 'P1' }, { slot: 1, vehicle: 'heli', name: 'P2' }]);
          guest.applySnapshot(JSON.parse(JSON.stringify(sim.getSnapshot())));
          // If the crushing tank already collected it, the guest must instead see the synced score gain
          const guestSees = crushGot ? (guest.score === sim.score && sim.score > 0) : medalCount(guest, c.type, cx, cy) >= 1;
          const collected = crushGot || tryCollect(sim, p, c.type, cx, cy);
          const r = { mission: m + 1, type: c.type, method, destroyed: !!s.destroyed, before, after, afterRepeat, guestSees, collected };
          mres.cases.push(r);
          if (!(r.destroyed && after === before + 1 && afterRepeat === after && guestSees && collected)) out.failures.push(r);
        });
        const mic = crates.find(c => c.type === 'medal_miclus');
        mres.miclus = !!mic;
        if (!mic) out.failures.push({ mission: m + 1, missingMiclusCrate: true });
        for (const method of (mic ? methods : [])) {
          sim = freshTank(m);
          const p = sim.players[0];
          const s = sim.structures.find(st => st.id === mic.id);
          const cx = s.x + s.w * 0.5, cy = s.y + s.h * 0.5;
          const before = medalCount(sim, 'medal_miclus', cx, cy);
          destroyBy(sim, p, s, cx, cy, method);
          const crushGot = method === 'crush' && (p.medalsCollected || 0) > 0;
          const dropped = medalCount(sim, 'medal_miclus', cx, cy) - before + (crushGot ? 1 : 0);
          sim.damageStructure(s, 999, 0, cx, cy);
          sim.explodeGround(cx, cy, 120, 400, 0, '#fb923c');
          const repeat = medalCount(sim, 'medal_miclus', cx, cy) - before + (crushGot ? 1 : 0);
          const guest = new OutpostSim(m);
          guest.reset(m, 'tank', [{ slot: 0, vehicle: 'tank', name: 'P1' }, { slot: 1, vehicle: 'heli', name: 'P2' }]);
          guest.applySnapshot(JSON.parse(JSON.stringify(sim.getSnapshot())));
          const guestSees = crushGot ? (guest.score === sim.score && sim.score > 0) : medalCount(guest, 'medal_miclus', cx, cy) >= 1;
          const collected = crushGot || tryCollect(sim, p, 'medal_miclus', cx, cy);
          const r = { method, destroyed: !!s.destroyed, dropped, repeat, guestSees, collected };
          mres.miclusMethods.push(r);
          if (!(r.destroyed && dropped === 1 && repeat === 1 && guestSees && collected)) out.failures.push(Object.assign({ mission: m + 1, type: 'medal_miclus' }, r));
        }
        out.missions['M' + (m + 1)] = mres;
      }
      return out;
    });
    assert(crateRes.failures.length === 0, 'Medal crate drop regression: ' + JSON.stringify(crateRes.failures));
    pass('v0.4.0 QA P1 Medal Crates Drop Medal (bullets / crush / mortar / explosion, Miclus M1-M3, no double-spawn, guest snapshot, collectible)',
      JSON.stringify(Object.fromEntries(Object.entries(crateRes.missions).map(([k, v]) => [k, {
        crates: v.crates,
        cases: v.cases.map(c => c.type + '/' + c.method + ':' + (c.after - c.before) + (c.collected ? '/got' : '/miss') + (c.guestSees ? '/guest' : '/noguest')),
        miclus: v.miclusMethods.map(r => r.method + ':' + r.dropped + (r.collected ? '/got' : '/miss') + (r.guestSees ? '/guest' : '/noguest')),
      }]))));

    // 29. v0.4.0 QA P2: Ricochet SFX throttled to the 0.35 s popup cadence under sustained front-armor hits
    const ricoRes = await page.evaluate(() => {
      window.OUTPOST.selectVehicle('tank'); window.OUTPOST.startGame('solo', 0);
      const sim = window.OUTPOST.sim;
      const p = sim.players[0];
      p.x = sim.centerX; p.y = sim.startY - 250;
      p.hullAngle = -Math.PI / 2;
      sim.enemies.length = 0;
      sim.events = [];
      let hits = 0, sfx = 0, popups = 0;
      const origAddPopup = sim.addPopup;
      sim.addPopup = function (x, y, text) { if (text === 'RICOCHET!') popups++; return origAddPopup.apply(this, arguments); };
      for (let f = 0; f < 60; f++) {
        p.invuln = 0; p.alive = true; p.hp = p.maxHp; p.shield = 0;
        sim.damagePlayer(p, 4, p.x, p.y - 120); // front hit every frame (60 hits / 1 s)
        hits++;
        sim.step(1 / 60);
        for (const ev of sim.events) if (ev.type === 'sfx' && ev.data === 'ricochet') sfx++;
        sim.events = [];
      }
      return { hits, sfx, popups };
    });
    assert(ricoRes.hits === 60 && ricoRes.sfx === ricoRes.popups && ricoRes.sfx >= 2 && ricoRes.sfx <= 4,
      'Ricochet SFX throttle failed: ' + JSON.stringify(ricoRes));
    pass('v0.4.0 QA P2 Ricochet SFX Throttled To 0.35 s Popup Cadence', JSON.stringify(ricoRes));


    // 30. v0.5.0 Boss Camera Overhaul: player-centered subtle zoom (~0.85x) + lastBossMarkers when boss off-screen
    const bossCamRes = await page.evaluate(() => {
      window.OUTPOST.selectVehicle('heli');
      window.OUTPOST.startGame('solo', 0);
      const sim = window.OUTPOST.sim;
      const ren = window.OUTPOST.renderer;
      const p = sim.players[0];
      p.x = sim.centerX; p.y = 2200;
      for (let i = 0; i < 45; i++) ren.render(sim, 0);
      const normalZoom = ren.camZoom;
      const boss = sim.spawnStageBoss(); // boss at y=620, well north (off-screen)
      for (let i = 0; i < 60; i++) ren.render(sim, 0);
      const bossZoom = ren.camZoom;
      const camDeltaY = Math.abs(ren.camY - (p.y - Math.min(90, (ren.viewH / bossZoom) * 0.1)));
      const markers = (ren.lastBossMarkers || []).length;
      const m0 = ren.lastBossMarkers && ren.lastBossMarkers[0] ? { phase: ren.lastBossMarkers[0].phase, hpFrac: ren.lastBossMarkers[0].hpFrac, hasName: !!ren.lastBossMarkers[0].name } : null;
      return { normalZoom: +normalZoom.toFixed(3), bossZoom: +bossZoom.toFixed(3), ratio: +(bossZoom / normalZoom).toFixed(2), camDeltaY: Math.round(camDeltaY), markers, m0 };
    });
    assert(
      bossCamRes.bossZoom >= 0.45 && bossCamRes.ratio >= 0.80 && bossCamRes.ratio <= 0.90 &&
      bossCamRes.camDeltaY <= 120 && bossCamRes.markers >= 1 && bossCamRes.m0 && bossCamRes.m0.phase === 1 && bossCamRes.m0.hasName,
      'v0.5.0 boss camera / lastBossMarkers failed: ' + JSON.stringify(bossCamRes)
    );
    pass('v0.5.0 Boss Camera (Player-Centered, ~0.85x Relative Zoom & Off-Screen lastBossMarkers)', JSON.stringify(bossCamRes));

    // 31. v0.5.0 Multi-Stage Bosses: 4-6 emplacements, 66%/33% hard gates discard overflow + 1.6s invuln + bullet clear, 1-4P HP scaling, super 18% cap & solo TTK pacing
    const bossStageRes = await page.evaluate(() => {
      const counts = [];
      for (let m = 0; m < 3; m++) {
        window.OUTPOST.startGame('solo', m);
        const b = window.OUTPOST.sim.spawnStageBoss();
        counts.push(b.subsystems.length);
      }
      // 1P vs 4P HP scaling
      window.OUTPOST.startGame('solo', 0);
      const sim = window.OUTPOST.sim;
      const b1 = sim.spawnStageBoss();
      const hp1P = b1.maxHp;
      // Add 3 more players for 4P scaling check
      sim.reset(0, 'heli', [
        { slot: 0, vehicle: 'heli', name: 'P1' },
        { slot: 1, vehicle: 'tank', name: 'P2' },
        { slot: 2, vehicle: 'vtol', name: 'P3' },
        { slot: 3, vehicle: 'mech', name: 'P4' },
      ]);
      const b4 = sim.spawnStageBoss();
      const hp4P = b4.maxHp;
      const scale4P = +(hp4P / hp1P).toFixed(2);

      // Phase gate overflow discard + 1.6s invuln + bullet clear + super 18% cap
      window.OUTPOST.startGame('solo', 0);
      const s = window.OUTPOST.sim;
      const boss = s.spawnStageBoss();
      // Super cap check: 99999 super damage should be capped to ~18% of phase pool
      const hpStart = boss.hp;
      s.damageEnemy(boss, 99999, 0, { isSuper: true });
      const superDealt = Math.round(hpStart - boss.hp);
      const maxExpectedSuper = Math.round((boss.maxHp / 3) * 0.18) + 2;

      // Spawn enemy bullets near boss, then trigger P1 -> P2 gate with huge overkill
      s.projectiles.push({ id: 99901, fromPlayer: false, x: boss.x + 80, y: boss.y + 80, vx: 0, vy: 100, dmg: 10, radius: 5, life: 2, color: '#f87171', kind: 'bullet' });
      const enBulletsBefore = s.projectiles.filter(pr => !pr.fromPlayer).length;
      s.damageEnemy(boss, 50000, 0); // overkill past 66% gate
      const phaseAfterGate1 = boss.phase;
      const hpAtGate1 = boss.hp;
      const expectedGate1 = boss.phaseGates[0];
      const invulnAtGate1 = +boss.phaseTransitionTimer.toFixed(2);
      const enBulletsAfter = s.projectiles.filter(pr => !pr.fromPlayer).length;
      // Damage during invuln is ignored
      s.damageEnemy(boss, 5000, 0);
      const hpAfterInvulnHit = boss.hp;
      // Clear invuln, trigger P2 -> P3 gate
      boss.phaseTransitionTimer = 0;
      s.damageEnemy(boss, 50000, 0);
      const phaseAfterGate2 = boss.phase;
      const hpAtGate2 = boss.hp;
      const expectedGate2 = boss.phaseGates[1];
      // Solo TTK sanity: 3s of sustained 300 DPS (900 dmg) cannot kill a 12,000 HP boss
      const soloTtkSec = Math.round(hp1P / 180);
      return { counts, hp1P, hp4P, scale4P, superDealt, maxExpectedSuper, phaseAfterGate1, hpAtGate1, expectedGate1, invulnAtGate1, enBulletsBefore, enBulletsAfter, hpAfterInvulnHit, phaseAfterGate2, hpAtGate2, expectedGate2, soloTtkSec };
    });
    assert(
      bossStageRes.counts[0] === 4 && bossStageRes.counts[1] === 5 && bossStageRes.counts[2] === 6 &&
      bossStageRes.scale4P >= 2.65 && bossStageRes.scale4P <= 2.75 &&
      bossStageRes.superDealt <= bossStageRes.maxExpectedSuper &&
      bossStageRes.phaseAfterGate1 === 2 && bossStageRes.hpAtGate1 === bossStageRes.expectedGate1 &&
      bossStageRes.invulnAtGate1 >= 1.5 && bossStageRes.enBulletsBefore > 0 && bossStageRes.enBulletsAfter === 0 &&
      bossStageRes.hpAfterInvulnHit === bossStageRes.hpAtGate1 &&
      bossStageRes.phaseAfterGate2 === 3 && bossStageRes.hpAtGate2 === bossStageRes.expectedGate2 &&
      bossStageRes.soloTtkSec >= 60,
      'v0.5.0 multi-stage boss failed: ' + JSON.stringify(bossStageRes)
    );
    pass('v0.5.0 Multi-Stage Bosses (4/5/6 Emplacements, 66%/33% Gates, 1.6s Invuln, Bullet Clear, 4P Scaling & 18% Super Cap)', JSON.stringify(bossStageRes));

    // 32. v0.5.0 Enemy Density (130-220), <=36 Awake Cap, Straggler Retire, M1 Coastal Ships & M2/M3 6-Car Armored Train
    const setpieceRes = await page.evaluate(() => {
      const sim = window.OUTPOST.sim;
      const totals = [];
      for (let m = 0; m < 3; m++) {
        window.OUTPOST.startGame('solo', m);
        totals.push(sim.encounters.reduce((a, e) => a + e.enemies.length, 0));
      }
      // Test <=36 awake cap via spawnQueue & straggler retire (>1400 px behind player)
      window.OUTPOST.startGame('solo', 0);
      const p = sim.players[0];
      p.x = sim.centerX; p.y = 14000;
      for (let i = 0; i < 60; i++) sim.spawnQueue.push({ spawnAt: 0, spec: { type: 'jeep', x: sim.centerX + (i % 5) * 40, y: 13800 } });
      for (let i = 0; i < 25; i++) sim.step(1 / 60);
      const awakeCount = sim.enemies.filter(e => !e.sleeping && !e.isBoss && !e.isMiniBoss && e.domain !== 'water').length;
      const queuedLeft = sim.spawnQueue.length;
      // Move player north >1600 px so stragglers retire
      p.y = 11500;
      sim.step(1 / 60);
      const afterRetire = sim.enemies.filter(e => e.type === 'jeep').length;

      // M1 Coastal Ships: gunboat_patrol & gunboat_heavy constrained to West ocean strip x=0..420
      const gb = sim.spawnEnemy('gunboat_patrol', 210, 14000, { waterZoneIdx: 0, patrolDir: 1 });
      const fr = sim.spawnEnemy('gunboat_heavy', 210, 3500, { waterZoneIdx: 1, patrolDir: 1 });
      for (let i = 0; i < 30; i++) sim.step(1 / 60);
      const shipsInWater = gb.x >= 0 && gb.x <= 420 && fr.x >= 0 && fr.x <= 420 && fr.subsystems && fr.subsystems.length === 2;

      // M2 6-Car Armored Train: volatile ammo car chain + pass-through breach + flank underpass
      window.OUTPOST.selectVehicle('tank');
      window.OUTPOST.startGame('solo', 1);
      const tr = sim._spawnTrainFromTrack(sim.railTracks[0]);
      tr.warningTimer = 0;
      sim.step(1 / 60); // becomes active
      tr.x = sim.centerX + 320;
      sim.step(1 / 60);
      const carCount = tr.cars.length;
      const ammoCar = tr.cars.find(c => c.kind === 'supply');
      const prevAdjHp = tr.cars[ammoCar.idx - 1].hp;
      sim._damageTrainCar(tr, ammoCar, ammoCar.maxHp + 10, 0);
      const chainDamaged = tr.cars[ammoCar.idx - 1].hp < prevAdjHp;
      // Ground player passes cleanly through flank underpass even while train is active
      const tp = sim.players[0];
      tp.x = tr.underpassX + tr.underpassW * 0.5;
      tp.y = tr.y;
      const yBeforeUnderpass = tp.y;
      sim.step(1 / 60);
      const underpassClear = Math.abs(tp.y - yBeforeUnderpass) < 12;
      return { totals, awakeCount, queuedLeft, afterRetire, shipsInWater, carCount, chainDamaged, underpassClear };
    });
    assert(
      setpieceRes.totals[0] >= 130 && setpieceRes.totals[1] >= 150 && setpieceRes.totals[2] >= 180 &&
      setpieceRes.awakeCount <= 36 && setpieceRes.queuedLeft > 0 && setpieceRes.afterRetire === 0 &&
      setpieceRes.shipsInWater && setpieceRes.carCount === 6 && setpieceRes.chainDamaged && setpieceRes.underpassClear,
      'v0.5.0 density/ships/train failed: ' + JSON.stringify(setpieceRes)
    );
    pass('v0.5.0 Density (136/170/191), <=36 Awake Cap, Straggler Retire, M1 Coastal Ships & 6-Car Armored Train', JSON.stringify(setpieceRes));

    // 33. v0.5.0 Aircraft Ground-Strike Ordnance destroys buildings & medal crates while primary guns still pass over roofs
    const airGroundRes = await page.evaluate(() => {
      const sim = window.OUTPOST.sim;
      window.OUTPOST.selectVehicle('heli');
      window.OUTPOST.startGame('solo', 0);
      const hangar = sim.structures.find(s => s.kind === 'drive_through');
      const crate = sim.structures.find(s => s.medalDrop);
      const flagsOk = !!(hangar && hangar.breachable && hangar.destructible && crate && crate.destructible && !crate.breachable);
      const p = sim.players[0];
      // 1) Primary bullet (hitsGroundStructures: false) passes cleanly over hangar roof
      const hpHangar0 = hangar.hp;
      sim.projectiles.push({
        id: 88001, fromPlayer: true, ownerSlot: 0, isAir: true, hitsGroundStructures: false,
        x: hangar.x + hangar.w * 0.5, y: hangar.y + hangar.h * 0.5, vx: 0, vy: -10, dmg: 100, radius: 5, life: 1, color: '#fde047', splash: 0, kind: 'bullet',
      });
      sim.step(1 / 60);
      const primaryPassedOver = hangar.hp === hpHangar0;
      // 2) Ground-strike rocket (hitsGroundStructures: true) damages hangar & breaks medal crate
      sim.projectiles.push({
        id: 88002, fromPlayer: true, ownerSlot: 0, isAir: true, hitsGroundStructures: true,
        x: hangar.x + hangar.w * 0.5, y: hangar.y + hangar.h * 0.5, vx: 0, vy: -10, dmg: 120, radius: 6, life: 1, color: '#fb923c', splash: 0, kind: 'a2g_rocket',
      });
      sim.projectiles.push({
        id: 88003, fromPlayer: true, ownerSlot: 0, isAir: true, hitsGroundStructures: true,
        x: crate.x + crate.w * 0.5, y: crate.y + crate.h * 0.5, vx: 0, vy: -10, dmg: 120, radius: 6, life: 1, color: '#fb923c', splash: 0, kind: 'a2g_rocket',
      });
      sim.step(1 / 60);
      return { flagsOk, primaryPassedOver, hangarDamaged: hangar.hp < hpHangar0, crateDestroyed: !!crate.destroyed };
    });
    assert(airGroundRes.flagsOk && airGroundRes.primaryPassedOver && airGroundRes.hangarDamaged && airGroundRes.crateDestroyed, 'Aircraft ground-strike failed: ' + JSON.stringify(airGroundRes));
    pass('v0.5.0 Aircraft Ground-Strike Ordnance (Destroys Buildings & Crates; Primary Guns Pass Over Roofs)', JSON.stringify(airGroundRes));

    // 34. v0.5.0 Customizable 3-Charge Super Weapons (starts 1/3, max 3, Super Resupply, Tank Mortar/AA toggle, Heli Hellfire, VTOL Cluster, Mech Plasma Beam + Heat + Scorch Trench)
    const superRes = await page.evaluate(() => {
      const sim = window.OUTPOST.sim;
      // Tank: starts 1/3, resupply up to 3, toggle Mortar <-> AA Missile
      window.OUTPOST.selectVehicle('tank'); window.OUTPOST.startGame('solo', 0);
      const pt = sim.players[0];
      const startChg = pt.specialCharges;
      sim.applyPowerup(pt, 'super_resupply');
      sim.applyPowerup(pt, 'super_resupply');
      sim.applyPowerup(pt, 'super_resupply'); // capped at 3
      const cappedChg = pt.specialCharges;
      sim.triggerPlayerSpecial(pt); // fires tank_mortar
      const hasMortarSuper = sim.projectiles.some(pr => pr.isMortar && pr.isSuper);
      pt.specialCd = 0;
      sim.toggleTankLoadout(0);
      const loadoutAfterToggle = pt.tankLoadout;
      sim.triggerPlayerSpecial(pt); // fires tank_aa
      const hasAaMissile = sim.projectiles.some(pr => pr.kind === 'aa_missile');

      // Heli: Hellfire Barrage
      window.OUTPOST.selectVehicle('heli'); window.OUTPOST.startGame('solo', 0);
      sim.triggerPlayerSpecial(sim.players[0]);
      const hellfireCount = sim.projectiles.filter(pr => pr.kind === 'hellfire').length;

      // VTOL: Giant Cluster Bomb -> 14 bomblets
      window.OUTPOST.selectVehicle('vtol'); window.OUTPOST.startGame('solo', 0);
      sim.triggerPlayerSpecial(sim.players[0]);
      const hasClusterCan = sim.projectiles.some(pr => pr.kind === 'cluster_canister');
      for (let i = 0; i < 45; i++) sim.step(1 / 60);
      const clusterBomblets = sim.pendingClusters.length;

      // Mech: Giant Plasma Beam + heat + scorch trench
      window.OUTPOST.selectVehicle('mech'); window.OUTPOST.startGame('solo', 0);
      const pm = sim.players[0];
      const scarsBefore = sim.scarLog.length;
      sim.triggerPlayerSpecial(pm);
      const heatAfterBeam = Math.round(pm.heat);
      const hasActiveBeam = sim.activeBeams.length >= 1;
      for (let i = 0; i < 12; i++) sim.step(1 / 60);
      const scorchAdded = sim.scarLog.length > scarsBefore;

      return { startChg, cappedChg, hasMortarSuper, loadoutAfterToggle, hasAaMissile, hellfireCount, hasClusterCan, clusterBomblets, heatAfterBeam, hasActiveBeam, scorchAdded };
    });
    assert(
      superRes.startChg === 1 && superRes.cappedChg === 3 && superRes.hasMortarSuper &&
      superRes.loadoutAfterToggle === 'tank_aa' && superRes.hasAaMissile &&
      superRes.hellfireCount === 8 && superRes.hasClusterCan && superRes.clusterBomblets >= 10 &&
      superRes.heatAfterBeam >= 50 && superRes.hasActiveBeam && superRes.scorchAdded,
      'v0.5.0 super weapons failed: ' + JSON.stringify(superRes)
    );
    pass('v0.5.0 Customizable 3-Charge Super Weapons (1/3 Start, Resupply, Tank Mortar/AA, Hellfire, Cluster, Plasma Beam)', JSON.stringify(superRes));

    // 35. v0.5.0 Raptor-Style Salvage Scrap + Magnet + Supply Pad Auto-Upgrades (Phase Shield, Turret Pod, Missile Pod)
    const salvageRes = await page.evaluate(() => {
      const sim = window.OUTPOST.sim;
      window.OUTPOST.selectVehicle('tank'); window.OUTPOST.startGame('solo', 0);
      const p = sim.players[0];
      const e = sim.spawnEnemy('jeep', p.x + 120, p.y - 40);
      sim.damageEnemy(e, 999, 0);
      const scrapDropped = sim.pickups.filter(pk => pk.type === 'scrap').length;
      sim.step(1 / 60);
      const arcing = sim.pickups.some(pk => pk.type === 'scrap' && pk.z > 0);
      // Give player scrap and place on Supply Pad to verify auto-upgrade of all 3 tracks
      p.scrap = 200;
      const pad = sim.pads[0];
      p.x = pad.x; p.y = pad.y;
      for (let i = 0; i < 200; i++) sim.step(1 / 60);
      return { scrapDropped, arcing, upgrades: Object.assign({}, p.upgrades), scrapLeft: p.scrap };
    });
    assert(
      salvageRes.scrapDropped >= 2 && salvageRes.arcing &&
      salvageRes.upgrades.phase_shield >= 1 && salvageRes.upgrades.turret_pod >= 1 && salvageRes.upgrades.missile_pod >= 1,
      'v0.5.0 salvage/supply upgrades failed: ' + JSON.stringify(salvageRes)
    );
    pass('v0.5.0 Salvage Scrap Drops, Arcing Trajectory & Supply Pad Auto-Upgrades', JSON.stringify(salvageRes));

    // 36. v0.5.0 Net v5 Protocol Rejects v4 + 4P Stress Snapshot <= 4096 B (Boss + Train/Ships + Supers + Scrap) + Scar Cap <= 24 + Guest Clutter Parity
    const netV5Res = await page.evaluate(() => {
      const rejectV4 = !window.OUTPOST.net.checkVersion(window.OUTPOST.buildId, '0.5.0', 4).ok;
      const peaks = {};
      for (let m = 0; m < 3; m++) {
        const host = new window.OUTPOST.sim.constructor(m);
        host.reset(m, 'heli', [
          { slot: 0, vehicle: 'heli', name: 'P1' },
          { slot: 1, vehicle: 'tank', name: 'P2' },
          { slot: 2, vehicle: 'vtol', name: 'P3' },
          { slot: 3, vehicle: 'mech', name: 'P4' },
        ]);
        const boss = host.spawnStageBoss();
        if (host.railTracks.length) {
          const tr = host._spawnTrainFromTrack(host.railTracks[0]);
          tr.warningTimer = 0;
        }
        for (let k = 0; k < 28; k++) host.spawnEnemy(k % 3 === 0 ? 'gunship' : 'tank', host.centerX + (k - 14) * 35, host.bossY + 240);
        for (let k = 0; k < 12; k++) host._spawnArcingScrap(host.centerX, host.bossY + 200, 2);
        let peak = 0;
        for (let t = 0; t < 20; t++) {
          if (t === 2) {
            host.triggerPlayerSpecial(host.players[1]); // tank mortar
            host.triggerPlayerSpecial(host.players[3]); // mech plasma beam
          }
          host.step(1 / 60);
          const bytes = JSON.stringify({ t: 'snap', d: host.getSnapshot() }).length;
          if (bytes > peak) peak = bytes;
        }
        peaks['M' + (m + 1)] = peak;
      }
      // Guest clutter parity (mortar casing + crashing plane on air enemy disappear)
      const h = new window.OUTPOST.sim.constructor(0);
      h.reset(0, 'tank', [{ slot: 0, vehicle: 'tank', name: 'P1' }, { slot: 1, vehicle: 'heli', name: 'P2' }]);
      const g = new window.OUTPOST.sim.constructor(0);
      g.reset(0, 'tank', [{ slot: 0, vehicle: 'tank', name: 'P1' }, { slot: 1, vehicle: 'heli', name: 'P2' }]);
      const gs = h.spawnEnemy('gunship', h.centerX, h.startY - 220);
      gs.id = 2; // id % 10 < 5 deterministic guest crash trigger
      h.triggerPlayerSpecial(h.players[0]); // tank mortar
      h.step(1 / 60);
      g.applySnapshot(h.getSnapshot());
      const guestCasings = g.clutter.casings.length;
      h.damageEnemy(gs, 999, 0);
      h.step(1 / 60);
      g.applySnapshot(h.getSnapshot());
      const guestCrashes = g.clutter.crashes.length;
      const scarCap = window.OUTPOST.renderer.scarChunks.size <= 24;
      return { rejectV4, peaks, guestCasings, guestCrashes, scarCap };
    });
    assert(
      netV5Res.rejectV4 &&
      netV5Res.peaks.M1 <= 4096 && netV5Res.peaks.M2 <= 4096 && netV5Res.peaks.M3 <= 4096 &&
      netV5Res.guestCasings >= 1 && netV5Res.guestCrashes >= 1 && netV5Res.scarCap,
      'v0.5.0 net v5 / 4P stress / guest clutter failed: ' + JSON.stringify(netV5Res)
    );
    pass('v0.5.0 Net v5, 4P Stress Snapshots <= 4096 B (M1/M2/M3), Scar Cap <= 24 & Guest Clutter Parity', JSON.stringify(netV5Res));

    assert(errors.length === 0, 'Console/Page errors: ' + errors.join('; '));
    pass('Zero Console & Page Errors', 'clean run');

    console.log('\nALL ' + results.length + ' v0.5.0 CHECKS PASSED!');
  } finally {
    await browser.close();
    server.close();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
