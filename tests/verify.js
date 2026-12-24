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
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function assert(cond, msg) {
  if (!cond) throw new Error('ASSERT FAILED: ' + msg);
}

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

    // 1. Version, Build ID & UI Scale default
    const meta = await page.evaluate(() => ({
      ver: window.OUTPOST.version,
      build: window.OUTPOST.buildId,
      scale: window.OUTPOST.getScale(),
      tag: document.getElementById('versionTag').textContent,
    }));
    assert(meta.ver === '0.1.0', 'Expected version 0.1.0, got ' + meta.ver);
    assert(/^[0-9a-f]{8}$/.test(meta.build), 'Expected 8-char hex buildId, got ' + meta.build);
    assert(meta.scale === 'large', 'Expected default UI scale large, got ' + meta.scale);
    assert(meta.tag.includes(meta.build), 'Version tag should show build ID');
    pass('Title & Build ID', 'v' + meta.ver + ' BUILD ' + meta.build + ' (default UI: ' + meta.scale + ')');

    // UI Scale toggle
    await page.click('[data-scale="xl"]');
    assert(await page.evaluate(() => window.OUTPOST.getScale()) === 'xl', 'Scale should switch to xl');
    await page.click('[data-scale="normal"]');
    assert(await page.evaluate(() => window.OUTPOST.getScale()) === 'normal', 'Scale should switch to normal');
    await page.click('[data-scale="large"]');
    assert(await page.evaluate(() => window.OUTPOST.getScale()) === 'large', 'Scale should switch back to large');
    pass('UI Scale Toggle', 'normal / large / xl verified');

    // 2. All 4 vehicles spawn, move, fire, Shift boost/jump, Space special
    const vehResults = await page.evaluate(() => {
      const out = {};
      for (const vid of ['heli', 'vtol', 'tank', 'mech']) {
        window.OUTPOST.selectVehicle(vid);
        window.OUTPOST.startGame('solo');
        const sim = window.OUTPOST.sim;
        const p = sim.players[0];
        const x0 = p.x, y0 = p.y;
        sim.inputs[0] = { mx: 1, my: 0, aimX: p.x + 200, aimY: p.y, fire: true, special: false, boost: false, swap: false };
        for (let i = 0; i < 20; i++) sim.step(1 / 60);
        const moved = Math.hypot(p.x - x0, p.y - y0);
        const firedCount = sim.projectiles.length;
        const boostOk = sim.triggerPlayerBoost(p);
        for (let i = 0; i < 10; i++) sim.step(1 / 60);
        const jumpedOrBoosted = p.boostTimer > 0 || p.jumpZ > 0 || p.boostCd > 0;
        const specOk = sim.triggerPlayerSpecial(p);
        out[vid] = { moved: Math.round(moved), firedCount, boostOk, jumpedOrBoosted, specOk };
      }
      return out;
    });
    for (const vid of ['heli', 'vtol', 'tank', 'mech']) {
      const r = vehResults[vid];
      assert(r.moved > 30, vid + ' did not move: ' + JSON.stringify(r));
      assert(r.firedCount > 0, vid + ' did not fire: ' + JSON.stringify(r));
      assert(r.boostOk && r.jumpedOrBoosted, vid + ' boost failed: ' + JSON.stringify(r));
      assert(r.specOk, vid + ' special failed: ' + JSON.stringify(r));
    }
    pass('All 4 Vehicles Core Mechanics', JSON.stringify(vehResults));

    // 3. Destructible walls, Tank/Mech crushing & Drive-Through building (roof cutaway + breach), Air flying over
    const destr = await page.evaluate(() => {
      const sim = window.OUTPOST.sim;
      window.OUTPOST.selectVehicle('tank');
      window.OUTPOST.startGame('solo');
      const p = sim.players[0];

      // 3a. Wall takes damage & breaks
      const wall = sim.structures.find(s => s.kind === 'wall' && !s.destroyed);
      const wallHp0 = wall.hp;
      sim.damageStructure(wall, 60, 0);
      const wallDamaged = wall.hp < wallHp0 && !wall.destroyed;
      sim.damageStructure(wall, 300, 0);
      const wallBroken = wall.destroyed;

      // 3b. Tank crushes a crushable obstacle on contact
      const crush = sim.structures.find(s => s.kind === 'crushable' && !s.destroyed);
      p.x = crush.x - 10; p.y = crush.y + crush.h * 0.5;
      sim.inputs[0] = { mx: 1, my: 0, aimX: p.x + 200, aimY: p.y, fire: false, special: false, boost: false, swap: false };
      for (let i = 0; i < 20; i++) sim.step(1 / 60);
      const crushed = crush.destroyed;

      // 3c. Tank drives straight THROUGH a drive-through warehouse (roof cutaway + breach + interior props!)
      const dtb = sim.structures.find(s => s.kind === 'drive_through' && !s.destroyed);
      p.x = dtb.x - 36; p.y = dtb.y + dtb.h * 0.5;
      sim.inputs[0] = { mx: 1, my: 0, aimX: dtb.x + dtb.w + 100, aimY: p.y, fire: false, special: false, boost: false, swap: false };
      let minRoofAlpha = 1;
      let wasInside = false;
      for (let i = 0; i < 120; i++) {
        sim.step(1 / 60);
        if (p.insideBuildingId === dtb.id) wasInside = true;
        if (dtb.roofAlpha < minRoofAlpha) minRoofAlpha = dtb.roofAlpha;
      }
      const tankExitedOtherSide = p.x > dtb.x + dtb.w;
      const tankBreaches = dtb.breaches.length;

      // 3d. Heli flies right OVER a solid building cleanly
      window.OUTPOST.selectVehicle('heli');
      window.OUTPOST.startGame('solo');
      const ph = sim.players[0];
      const solid = sim.structures.find(s => s.kind === 'solid' && !s.destroyed);
      ph.x = solid.x - 35; ph.y = solid.y + solid.h * 0.5;
      sim.inputs[0] = { mx: 1, my: 0, aimX: solid.x + solid.w + 100, aimY: ph.y, fire: false, special: false, boost: false, swap: false };
      for (let i = 0; i < 75; i++) sim.step(1 / 60);
      const heliFlewOver = ph.x > solid.x + solid.w * 0.5;

      return { wallDamaged, wallBroken, crushed, wasInside, minRoofAlpha: +minRoofAlpha.toFixed(2), tankExitedOtherSide, tankBreaches, heliFlewOver };
    });
    assert(destr.wallDamaged && destr.wallBroken, 'Wall destruction failed: ' + JSON.stringify(destr));
    assert(destr.crushed, 'Tank crush failed: ' + JSON.stringify(destr));
    assert(destr.wasInside && destr.minRoofAlpha < 0.5 && destr.tankExitedOtherSide && destr.tankBreaches >= 2, 'Drive-through failed: ' + JSON.stringify(destr));
    assert(destr.heliFlewOver, 'Heli fly-over failed: ' + JSON.stringify(destr));
    pass('Destruction, Crushing, Drive-Through & Air Fly-Over', JSON.stringify(destr));

    // 4. Powerups (Heli Wingman, Weapon Lv+, Shield, Repair, VTOL Railgun, Tank Dozer, Mech Tesla)
    const pow = await page.evaluate(() => {
      const sim = window.OUTPOST.sim;
      window.OUTPOST.selectVehicle('heli');
      window.OUTPOST.startGame('solo');
      const p = sim.players[0];
      p.hp = 60;
      const shd0 = p.shield;
      sim.applyPowerup(p, 'wingman');
      sim.applyPowerup(p, 'wingman');
      sim.applyPowerup(p, 'weapon_up');
      sim.applyPowerup(p, 'shield');
      sim.applyPowerup(p, 'repair');
      const heliRes = { wingmen: p.wingmen, weaponLv: p.weaponLv, shieldGain: p.shield > shd0, hpRepaired: p.hp > 60 };

      sim.switchPlayerVehicle(0, 'vtol');
      sim.applyPowerup(p, 'railgun');
      sim.firePlayerPrimary(p);
      const vtolRailBeams = sim.beams.length;

      sim.switchPlayerVehicle(0, 'tank');
      sim.applyPowerup(p, 'dozer');
      const tankDozer = !!p.mods.dozer;

      sim.switchPlayerVehicle(0, 'mech');
      sim.applyPowerup(p, 'tesla');
      const mechTesla = !!p.mods.tesla;

      return { heliRes, vtolRailBeams, tankDozer, mechTesla };
    });
    assert(pow.heliRes.wingmen === 2 && pow.heliRes.weaponLv === 2 && pow.heliRes.shieldGain && pow.heliRes.hpRepaired, 'Heli powerups failed: ' + JSON.stringify(pow));
    assert(pow.vtolRailBeams > 0 && pow.tankDozer && pow.mechTesla, 'Class powerups failed: ' + JSON.stringify(pow));
    pass('Powerups (Universal & Per-Vehicle)', JSON.stringify(pow));

    // 5. Simulated 2-Player Co-op Handshake & Build ID Check
    const netRes = await page.evaluate(() => {
      const match = window.OUTPOST.net.simulateLoopbackHandshake({});
      const mismatch = window.OUTPOST.net.simulateLoopbackHandshake({ hostBuild: 'aaaaaaaa', guestBuild: 'bbbbbbbb' });
      return { match, mismatch };
    });
    assert(netRes.match.connected && netRes.match.syncedPlayers === 2 && netRes.match.p2Moved, 'Matching co-op handshake failed: ' + JSON.stringify(netRes.match));
    assert(!netRes.mismatch.connected && netRes.mismatch.reason === 'version_mismatch', 'Mismatched build should be rejected: ' + JSON.stringify(netRes.mismatch));
    pass('Co-op Handshake, State Sync & Build ID Check', 'match=connected(2P synced), mismatch=rejected');

    // 6. Desktop Gameplay Screenshot (Tank smashing into Forward Warehouse + explosions + powerups)
    await page.evaluate(() => {
      const sim = window.OUTPOST.sim;
      window.OUTPOST.selectVehicle('tank');
      window.OUTPOST.startGame('solo');
      const p = sim.players[0];
      sim.applyPowerup(p, 'dozer');
      sim.applyPowerup(p, 'twin_barrel');
      const dtb = sim.structures.find(s => s.kind === 'drive_through');
      p.x = dtb.x - 10; p.y = dtb.y + dtb.h * 0.5;
      sim.spawnEnemy('tank', dtb.x + dtb.w + 90, dtb.y + 40);
      sim.spawnEnemy('jeep', dtb.x + dtb.w + 60, dtb.y + 130);
      sim.spawnPickup(dtb.x + dtb.w + 30, dtb.y - 30, 'mortar');
      sim.inputs[0] = { mx: 1, my: 0, aimX: dtb.x + dtb.w + 100, aimY: dtb.y + 50, fire: true, special: false, boost: false, swap: false };
      for (let i = 0; i < 42; i++) sim.step(1 / 60);
      sim.explode(dtb.x + dtb.w + 55, dtb.y + 90, 95, 40, 0, true, '#fb923c');
      sim.paused = true;
      window.OUTPOST.renderer.camX = p.x + 40;
      window.OUTPOST.renderer.camY = p.y;
      window.OUTPOST.renderer.render(sim, 0);
    });
    await page.waitForTimeout(150);
    const deskOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert(!deskOverflow, 'Desktop layout overflowed horizontally');
    await page.screenshot({ path: path.join(SHOTS, 'gameplay_desktop.png') });
    pass('Desktop (1280x800) Layout & Screenshot', 'screenshots/gameplay_desktop.png');

    // 7. Heli Action Screenshot (Tiger Heli with 2 Wingman Drones & Carpet Bomb)
    await page.evaluate(() => {
      const sim = window.OUTPOST.sim;
      window.OUTPOST.selectVehicle('heli');
      window.OUTPOST.startGame('solo');
      const p = sim.players[0];
      p.x = 1520; p.y = 1540;
      sim.applyPowerup(p, 'wingman');
      sim.applyPowerup(p, 'wingman');
      sim.applyPowerup(p, 'rotary5');
      sim.spawnEnemy('tank', 1700, 1480);
      sim.spawnEnemy('gunship', 1660, 1660);
      sim.inputs[0] = { mx: 0.5, my: -0.2, aimX: 1700, aimY: 1480, fire: true, special: false, boost: false, swap: false };
      for (let i = 0; i < 18; i++) sim.step(1 / 60);
      sim.explode(1690, 1485, 130, 50, 0, true, '#facc15');
      sim.paused = true;
      window.OUTPOST.renderer.camX = p.x + 60;
      window.OUTPOST.renderer.camY = p.y;
      window.OUTPOST.renderer.render(sim, 0);
    });
    await page.waitForTimeout(120);
    await page.screenshot({ path: path.join(SHOTS, 'gameplay_heli_desktop.png') });
    pass('Heli Action Screenshot', 'screenshots/gameplay_heli_desktop.png');

    // 8. Pixel 9 Pro XL portrait (412x915)
    await page.setViewportSize({ width: 412, height: 915 });
    await page.evaluate(() => {
      window.dispatchEvent(new Event('resize'));
      window.OUTPOST.sim.paused = false;
      window.OUTPOST.setScreen('playing');
      window.OUTPOST.sim.paused = true;
      window.OUTPOST.renderer.render(window.OUTPOST.sim, 0);
    });
    await page.waitForTimeout(150);
    const pixelCheck = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      touchVisible: document.getElementById('touchLayer').classList.contains('active'),
    }));
    assert(!pixelCheck.overflow, 'Pixel 9 Pro XL portrait overflowed');
    assert(pixelCheck.touchVisible, 'Touch controls should auto-show on Pixel portrait');
    await page.screenshot({ path: path.join(SHOTS, 'gameplay_mobile.png') });
    pass('Pixel 9 Pro XL Portrait (412x915)', 'no overflow, touch controls active, screenshots/gameplay_mobile.png');

    // 9. iPad mini (768x1024)
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.evaluate(() => {
      window.dispatchEvent(new Event('resize'));
      window.OUTPOST.renderer.render(window.OUTPOST.sim, 0);
    });
    await page.waitForTimeout(120);
    const ipadOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert(!ipadOverflow, 'iPad mini layout overflowed');
    pass('iPad mini (768x1024) Layout', 'no overflow');

    assert(errors.length === 0, 'Console/Page errors occurred: ' + errors.join('; '));
    pass('Zero Console & Page Errors', 'clean run');

    console.log('\nALL ' + results.length + ' CHECKS PASSED!');
  } finally {
    await browser.close();
    server.close();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
