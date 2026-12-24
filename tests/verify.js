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
    await page.waitForTimeout(250);

    // 1. Version 0.2.0, Build ID & Default UI Scale
    const meta = await page.evaluate(() => ({
      ver: window.OUTPOST.version,
      build: window.OUTPOST.buildId,
      scale: window.OUTPOST.getScale(),
      tag: document.getElementById('versionTag').textContent,
    }));
    assert(meta.ver === '0.2.0', 'Expected v0.2.0, got ' + meta.ver);
    assert(/^[0-9a-f]{8}$/.test(meta.build), 'Expected 8-char hex buildId, got ' + meta.build);
    assert(meta.scale === 'large', 'Expected default UI scale large');
    assert(meta.tag.includes(meta.build), 'Version tag missing buildId');
    pass('Title, v0.2.0 & Build ID', 'v' + meta.ver + ' BUILD ' + meta.build);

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
          name: sim.mission.name,
          structs: sim.structures.length,
          searchlights: sim.searchlights.length,
          advancedNorth: p.y < y0 - 150,
          progressPct: sim.progressPct,
        });
      }
      return out;
    });
    assert(missionChecks.length === 3 && missionChecks.every(m => m.advancedNorth && m.structs > 15 && m.progressPct > 0), 'Mission corridor check failed: ' + JSON.stringify(missionChecks));
    assert(missionChecks[2].searchlights >= 6, 'Mission 3 should have sweeping searchlights');
    pass('All 3 Corridor Missions', JSON.stringify(missionChecks.map(m => m.code + ':' + m.structs + 'st/' + m.searchlights + 'sl')));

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

    // 4. Destruction, Tree Crushing, Drive-Thru Hangar (roof cutaway + breaches) & Air Fly-Over
    const destr = await page.evaluate(() => {
      const sim = window.OUTPOST.sim;
      window.OUTPOST.selectVehicle('tank');
      window.OUTPOST.startGame('solo', 0, 0);
      const p = sim.players[0];

      // Wall damage & break
      const wall = sim.structures.find(s => s.kind === 'wall' && !s.destroyed);
      sim.damageStructure(wall, 60, 0);
      const wallDamaged = wall.hp < wall.maxHp && !wall.destroyed;
      sim.damageStructure(wall, 300, 0);
      const wallBroken = wall.destroyed;

      // Tree crushing
      const tree = sim.trees[0];
      p.x = tree.x - 10; p.y = tree.y;
      sim.inputs[0] = { mx: 1, my: 0, aimX: p.x + 100, aimY: p.y, fire: false, special: false, boost: false, swap: false };
      for (let i = 0; i < 15; i++) sim.step(1 / 60);
      const treeCrushed = tree.crushed;

      // Crushable barricade
      const crush = sim.structures.find(s => s.kind === 'crushable' && !s.destroyed);
      p.x = crush.x - 12; p.y = crush.y + crush.h * 0.5;
      for (let i = 0; i < 20; i++) sim.step(1 / 60);
      const crushed = crush.destroyed;

      // Drive straight through Drive-Thru Boat Hangar!
      const dtb = sim.structures.find(s => s.kind === 'drive_through' && !s.destroyed);
      p.x = dtb.x - 36; p.y = dtb.y + dtb.h * 0.5;
      let wasInside = false, minAlpha = 1;
      for (let i = 0; i < 120; i++) {
        sim.step(1 / 60);
        if (p.insideBuildingId === dtb.id) wasInside = true;
        if (dtb.roofAlpha < minAlpha) minAlpha = dtb.roofAlpha;
      }
      const exited = p.x > dtb.x + dtb.w;
      const breaches = dtb.breaches.length;

      // Heli flies over solid building
      window.OUTPOST.selectVehicle('heli');
      window.OUTPOST.startGame('solo', 0, 0);
      const ph = sim.players[0];
      const solid = sim.structures.find(s => s.kind === 'solid' && !s.destroyed);
      ph.x = solid.x - 35; ph.y = solid.y + solid.h * 0.5;
      sim.inputs[0] = { mx: 1, my: 0, aimX: solid.x + solid.w + 100, aimY: ph.y, fire: false, special: false, boost: false, swap: false };
      for (let i = 0; i < 70; i++) sim.step(1 / 60);
      const heliOver = ph.x > solid.x + solid.w * 0.5;

      return { wallDamaged, wallBroken, treeCrushed, crushed, wasInside, minAlpha: +minAlpha.toFixed(2), exited, breaches, heliOver };
    });
    assert(destr.wallDamaged && destr.wallBroken && destr.treeCrushed && destr.crushed, 'Destruction/crush failed: ' + JSON.stringify(destr));
    assert(destr.wasInside && destr.minAlpha < 0.5 && destr.exited && destr.breaches >= 2 && destr.heliOver, 'Drive-thru/fly-over failed: ' + JSON.stringify(destr));
    pass('Destruction, Tree Crush, Drive-Thru & Fly-Over', JSON.stringify(destr));

    // 5. Powerups (Wingmen, Railgun, Dozer, Arc Tesla)
    const pow = await page.evaluate(() => {
      const sim = window.OUTPOST.sim;
      window.OUTPOST.selectVehicle('heli');
      window.OUTPOST.startGame('solo', 0, 0);
      const p = sim.players[0];
      sim.applyPowerup(p, 'wingman'); sim.applyPowerup(p, 'wingman'); sim.applyPowerup(p, 'weapon_up');
      const wingmen = p.wingmen, wpnLv = p.weaponLv;
      sim.switchPlayerVehicle(0, 'vtol'); sim.applyPowerup(p, 'railgun'); sim.firePlayerPrimary(p);
      const railBeams = sim.beams.length;
      sim.switchPlayerVehicle(0, 'tank'); sim.applyPowerup(p, 'dozer');
      const dozer = !!p.mods.dozer;
      sim.switchPlayerVehicle(0, 'mech'); sim.applyPowerup(p, 'tesla');
      const tesla = !!p.mods.tesla;
      return { wingmen, wpnLv, railBeams, dozer, tesla };
    });
    assert(pow.wingmen === 2 && pow.wpnLv === 2 && pow.railBeams > 0 && pow.dozer && pow.tesla, 'Powerups failed: ' + JSON.stringify(pow));
    pass('Powerups (Universal & Per-Vehicle)', JSON.stringify(pow));

    // 6. Stage Boss Spawn, Defeat -> Extraction Pad -> Mission Clear -> Next Mission Transition
    const bossFlow = await page.evaluate(() => {
      const sim = window.OUTPOST.sim;
      window.OUTPOST.selectVehicle('heli');
      window.OUTPOST.startGame('solo', 0, 0);
      const boss = sim.spawnStageBoss();
      const spawned = !!boss && sim.bossSpawned;
      sim.damageEnemy(boss, 99999, 0);
      const defeated = sim.bossDefeated && sim.extractActive;
      // Fly onto Extraction Pad
      const ext = sim.pads.find(pd => pd.isExtract);
      sim.players[0].x = ext.x; sim.players[0].y = ext.y;
      sim.step(1 / 60);
      return { spawned, defeated, cleared: sim.missionCleared };
    });
    await page.waitForTimeout(120);
    const clearOverlayActive = await page.evaluate(() => document.getElementById('clearOverlay').classList.contains('active'));
    await page.click('#btnNextMission');
    await page.waitForTimeout(120);
    const nextMissionIdx = await page.evaluate(() => window.OUTPOST.sim.missionIdx);
    assert(bossFlow.spawned && bossFlow.defeated && bossFlow.cleared && clearOverlayActive && nextMissionIdx === 1, 'Boss->Clear->NextMission failed: ' + JSON.stringify({ bossFlow, clearOverlayActive, nextMissionIdx }));
    pass('Stage Boss -> Extraction -> Mission Clear -> M2 Transition', 'M1 cleared -> M2 launched');

    // 7. Simulated 2-Player Co-op Handshake, Mission Sync & Build ID Check
    const netRes = await page.evaluate(() => ({
      match: window.OUTPOST.net.simulateLoopbackHandshake({}),
      mismatch: window.OUTPOST.net.simulateLoopbackHandshake({ hostBuild: '11111111', guestBuild: '22222222' }),
    }));
    assert(netRes.match.connected && netRes.match.missionSynced && netRes.match.syncedPlayers === 2 && netRes.match.p2Moved, 'Co-op match failed: ' + JSON.stringify(netRes.match));
    assert(!netRes.mismatch.connected && netRes.mismatch.reason === 'version_mismatch', 'Co-op mismatch should fail');
    pass('Co-op Handshake, Mission Sync & Build ID Check', '2P synced on M2, mismatch rejected');

    // 8. Capture 3 Gritty Tactical Modern Screenshots!
    // Shot 1: Mission 1 Blackwater Landing (Tiger Heli + Wingmen over harbor/beachhead)
    await page.evaluate(() => {
      const sim = window.OUTPOST.sim;
      window.OUTPOST.selectVehicle('heli');
      window.OUTPOST.startGame('solo', 0, 0);
      const p = sim.players[0];
      p.x = 760; p.y = 4820;
      sim.applyPowerup(p, 'wingman'); sim.applyPowerup(p, 'wingman'); sim.applyPowerup(p, 'rotary5');
      sim.inputs[0] = { mx: 0.2, my: -0.8, aimX: 820, aimY: 4540, fire: true, special: false, boost: false, swap: false };
      for (let i = 0; i < 24; i++) sim.step(1 / 60);
      sim.explode(660, 4690, 145, 70, 0, true, '#fb923c');
      sim.addSmoke(940, 4680, 5, 18, 34, 2.5, 4.0, true);
      sim.paused = true;
      window.OUTPOST.renderer.camX = 800; window.OUTPOST.renderer.camY = 4720;
      window.OUTPOST.renderer.render(sim, 0);
    });
    await page.waitForTimeout(120);
    await page.screenshot({ path: path.join(SHOTS, 'v2_mission1_coastal.png') });
    pass('Screenshot 1 (M1 Coastal)', 'screenshots/v2_mission1_coastal.png');

    // Shot 2: Mission 2 Scorched Refinery (Blitz Tank smashing through Drive-Thru Motor Pool + Fuel Silo blasts!)
    await page.evaluate(() => {
      const sim = window.OUTPOST.sim;
      window.OUTPOST.selectVehicle('tank');
      window.OUTPOST.startGame('solo', 1, 1850);
      const p = sim.players[0];
      sim.applyPowerup(p, 'dozer'); sim.applyPowerup(p, 'twin_barrel');
      const dtb = sim.structures.find(s => s.kind === 'drive_through' && s.y < 4300);
      p.x = dtb.x - 10; p.y = dtb.y + dtb.h * 0.5;
      sim.spawnEnemy('tank', dtb.x + dtb.w + 130, dtb.y + 70);
      sim.inputs[0] = { mx: 1, my: 0, aimX: dtb.x + dtb.w + 140, aimY: dtb.y + 70, fire: true, special: false, boost: false, swap: false };
      for (let i = 0; i < 40; i++) sim.step(1 / 60);
      sim.explode(760, 4200, 160, 90, 0, true, '#f97316');
      sim.paused = true;
      window.OUTPOST.renderer.camX = p.x + 140; window.OUTPOST.renderer.camY = p.y;
      window.OUTPOST.renderer.render(sim, 0);
    });
    await page.waitForTimeout(120);
    await page.screenshot({ path: path.join(SHOTS, 'v2_mission2_breach.png') });
    pass('Screenshot 2 (M2 Refinery Breach)', 'screenshots/v2_mission2_breach.png');

    // Shot 3: Mission 3 Iron Citadel (Titan Mech + Arc Tesla + Sweeping Searchlights + Boss Dreadnought!)
    await page.evaluate(() => {
      const sim = window.OUTPOST.sim;
      window.OUTPOST.selectVehicle('mech');
      window.OUTPOST.startGame('solo', 2, 5400);
      const p = sim.players[0];
      p.x = 740; p.y = 1040;
      sim.applyPowerup(p, 'tesla'); sim.applyPowerup(p, 'vulcan');
      sim.spawnStageBoss();
      sim.spawnEnemy('walker', 600, 960);
      sim.spawnEnemy('gunship', 940, 920);
      sim.inputs[0] = { mx: 0.2, my: -0.6, aimX: 800, aimY: 600, fire: true, special: false, boost: false, swap: false };
      for (let i = 0; i < 20; i++) sim.step(1 / 60);
      sim.addBeam(p.x, p.y, 600, 960, '#38bdf8', 5, 0.3, true);
      sim.explode(820, 740, 150, 40, 0, true, '#f43f5e');
      sim.paused = true;
      window.OUTPOST.renderer.camX = 800; window.OUTPOST.renderer.camY = 880;
      window.OUTPOST.renderer.render(sim, 0);
    });
    await page.waitForTimeout(120);
    const deskOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert(!deskOverflow, 'Desktop layout overflowed');
    await page.screenshot({ path: path.join(SHOTS, 'v2_mission3_citadel.png') });
    pass('Screenshot 3 (M3 Iron Citadel + Desktop Layout)', 'screenshots/v2_mission3_citadel.png');

    // 9. Pixel 9 Pro XL portrait (412x915) & iPad mini (768x1024)
    await page.setViewportSize({ width: 412, height: 915 });
    await page.evaluate(() => { window.dispatchEvent(new Event('resize')); window.OUTPOST.renderer.render(window.OUTPOST.sim, 0); });
    await page.waitForTimeout(120);
    const px = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      touch: document.getElementById('touchLayer').classList.contains('active'),
    }));
    assert(!px.overflow && px.touch, 'Pixel portrait check failed: ' + JSON.stringify(px));
    pass('Pixel 9 Pro XL Portrait (412x915)', '0 overflow, touch controls active');

    await page.setViewportSize({ width: 768, height: 1024 });
    await page.evaluate(() => { window.dispatchEvent(new Event('resize')); window.OUTPOST.renderer.render(window.OUTPOST.sim, 0); });
    await page.waitForTimeout(100);
    const ipadOv = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert(!ipadOv, 'iPad mini overflowed');
    pass('iPad mini (768x1024)', '0 overflow');

    assert(errors.length === 0, 'Console/Page errors: ' + errors.join('; '));
    pass('Zero Console & Page Errors', 'clean run');

    console.log('\nALL ' + results.length + ' v0.2.0 CHECKS PASSED!');
  } finally {
    await browser.close();
    server.close();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
