'use strict';

(function () {
  const UI_SCALES = { normal: 0.88, large: 1.12, xl: 1.32 };
  const SCALE_ORDER = ['normal', 'large', 'xl'];
  let currentScale = localStorage.getItem('outpostx_ui_scale') || 'large';
  if (!UI_SCALES[currentScale]) currentScale = 'large';

  let selectedVehicle = 'heli';
  let screen = 'title'; // 'title' | 'coop' | 'playing' | 'paused'
  let touchForced = null; // null = auto

  const canvas = document.getElementById('gameCanvas');
  const mmCanvas = document.getElementById('minimap');
  const hudEl = document.getElementById('hud');
  const titleOverlay = document.getElementById('titleOverlay');
  const coopOverlay = document.getElementById('coopOverlay');
  const pauseOverlay = document.getElementById('pauseOverlay');
  const touchLayer = document.getElementById('touchLayer');
  const toastEl = document.getElementById('toast');
  const versionTag = document.getElementById('versionTag');

  versionTag.textContent = 'v' + GAME_VERSION + ' BUILD ' + BUILD_ID;

  const sim = new OutpostSim(1337);
  const renderer = new OutpostRenderer(canvas, mmCanvas);

  let toastTimer = null;
  function showToast(msg, dur = 3200) {
    toastEl.textContent = msg;
    toastEl.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.style.display = 'none'; }, dur);
  }

  function applyScale(name) {
    if (!UI_SCALES[name]) return;
    currentScale = name;
    document.documentElement.style.setProperty('--ui', String(UI_SCALES[name]));
    localStorage.setItem('outpostx_ui_scale', name);
    document.querySelectorAll('[data-scale]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.scale === name);
    });
    const label = name === 'normal' ? 'UI: N' : (name === 'large' ? 'UI: L' : 'UI: XL');
    document.getElementById('btnCycleScale').textContent = label;
  }
  applyScale(currentScale);

  // Build Vehicle Picker Cards
  const vehGrid = document.getElementById('vehGrid');
  function renderVehicleCards() {
    vehGrid.innerHTML = '';
    for (const id of VEHICLE_ORDER) {
      const v = VEHICLES[id];
      const btn = document.createElement('button');
      btn.className = 'veh-card' + (selectedVehicle === id ? ' selected' : '');
      btn.dataset.vehicle = id;
      btn.innerHTML =
        '<div class="veh-head"><span style="color:' + v.color + '">' + v.name + '</span><span class="veh-badge">' + v.badge + '</span></div>' +
        '<div style="font-size:calc(11px * var(--ui)); font-weight:800; color:#94a3b8; margin-top:2px;">' + v.role + ' • HP ' + v.maxHp + '</div>' +
        '<div class="veh-desc">' + v.desc + '</div>';
      btn.addEventListener('click', () => {
        selectedVehicle = id;
        renderVehicleCards();
      });
      vehGrid.appendChild(btn);
    }
  }
  renderVehicleCards();

  // Co-op Networking
  const net = new CoopNetManager((ev, data) => {
    if (ev === 'peer_connected') {
      sim.addPlayer(data.slot, data.vehicle || 'tank', 'P' + (data.slot + 1));
      showCoopOk('PLAYER P' + (data.slot + 1) + ' CONNECTED! Ready to launch.');
      showToast('P' + (data.slot + 1) + ' JOINED THE SQUAD!');
    } else if (ev === 'peer_disconnected') {
      sim.players = sim.players.filter(p => p.slot !== data.slot);
      showToast('P' + (data.slot + 1) + ' DISCONNECTED');
    } else if (ev === 'remote_input') {
      sim.inputs[data.slot] = Object.assign(sim.inputs[data.slot], data.input);
    } else if (ev === 'guest_connected') {
      showCoopOk('CONNECTED TO HOST AS P' + (data.slot + 1) + '!');
      startGame('guest');
    } else if (ev === 'snapshot') {
      sim.applySnapshot(data);
    } else if (ev === 'version_mismatch') {
      showCoopWarn(data.msg || 'DIFFERENT GAME VERSIONS!');
    } else if (ev === 'host_disconnected') {
      showToast('LOST CONNECTION TO HOST');
    }
  });

  function showCoopWarn(msg) {
    const el = document.getElementById('coopWarn');
    el.textContent = msg;
    el.classList.add('active');
  }
  function clearCoopWarn() {
    document.getElementById('coopWarn').classList.remove('active');
  }
  function showCoopOk(msg) {
    const el = document.getElementById('coopOk');
    el.textContent = msg;
    el.classList.add('active');
  }

  function updateTouchVisibility() {
    const hasTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0) || window.innerWidth <= 820;
    const show = screen === 'playing' && (touchForced === null ? hasTouch : touchForced);
    touchLayer.classList.toggle('active', show);
  }

  function setScreen(s) {
    screen = s;
    titleOverlay.classList.toggle('active', s === 'title');
    coopOverlay.classList.toggle('active', s === 'coop');
    pauseOverlay.classList.toggle('active', s === 'paused');
    hudEl.classList.toggle('active', s === 'playing' || s === 'paused');
    sim.paused = (s !== 'playing');
    updateTouchVisibility();
  }

  function startGame(mode = 'solo') {
    SFX.unlock();
    if (mode === 'solo') {
      net.disconnect();
      sim.reset(1337, selectedVehicle, [{ slot: 0, vehicle: selectedVehicle, name: 'P1' }]);
    } else if (mode === 'host') {
      const slots = [{ slot: 0, vehicle: selectedVehicle, name: 'P1' }];
      for (const [slot, peer] of net.peers.entries()) {
        slots.push({ slot, vehicle: peer.vehicle || 'tank', name: 'P' + (slot + 1) });
      }
      sim.reset(1337, selectedVehicle, slots);
      net.startHiddenTabTicker(() => {
        if (screen === 'playing' && net.role === 'host') {
          sim.step(FIXED_DT);
          if (sim.tick % 3 === 0) net.broadcastSnapshot(sim.getSnapshot());
        }
      });
    } else if (mode === 'guest') {
      sim.reset(1337, selectedVehicle, [{ slot: 0, vehicle: 'heli', name: 'P1' }, { slot: net.localSlot, vehicle: selectedVehicle, name: 'P' + (net.localSlot + 1) }]);
    }
    setScreen('playing');
  }

  // UI Event Bindings
  document.querySelectorAll('[data-scale]').forEach(btn => {
    btn.addEventListener('click', () => applyScale(btn.dataset.scale));
  });
  document.getElementById('btnCycleScale').addEventListener('click', () => {
    const idx = (SCALE_ORDER.indexOf(currentScale) + 1) % SCALE_ORDER.length;
    applyScale(SCALE_ORDER[idx]);
  });
  document.getElementById('btnToggleTouch').addEventListener('click', () => {
    touchForced = touchLayer.classList.contains('active') ? false : true;
    updateTouchVisibility();
  });
  document.getElementById('btnMute').addEventListener('click', () => {
    SFX.setMuted(!SFX.muted);
    document.getElementById('btnMute').textContent = SFX.muted ? 'MUTED' : 'SFX';
  });
  document.getElementById('btnPause').addEventListener('click', () => {
    if (screen === 'playing') setScreen('paused');
    else if (screen === 'paused') setScreen('playing');
  });
  document.getElementById('btnPlaySolo').addEventListener('click', () => startGame('solo'));
  document.getElementById('btnOpenCoop').addEventListener('click', () => { clearCoopWarn(); setScreen('coop'); });
  document.getElementById('btnCoopBack').addEventListener('click', () => setScreen('title'));
  document.getElementById('btnResume').addEventListener('click', () => setScreen('playing'));
  document.getElementById('btnRestart').addEventListener('click', () => startGame(net.role === 'host' ? 'host' : 'solo'));
  document.getElementById('btnQuitTitle').addEventListener('click', () => { net.disconnect(); setScreen('title'); });

  // Co-op Buttons
  document.getElementById('btnCoopHost').addEventListener('click', async () => {
    clearCoopWarn();
    document.getElementById('coopHostPane').style.display = 'block';
    document.getElementById('coopJoinPane').style.display = 'none';
    const res = await net.hostCreateOffer();
    if (res.ok) document.getElementById('hostOfferBox').value = res.code;
    else showCoopWarn(res.msg);
  });
  document.getElementById('btnCoopJoin').addEventListener('click', () => {
    clearCoopWarn();
    document.getElementById('coopHostPane').style.display = 'none';
    document.getElementById('coopJoinPane').style.display = 'block';
  });
  document.getElementById('btnCopyOffer').addEventListener('click', () => {
    navigator.clipboard?.writeText(document.getElementById('hostOfferBox').value).catch(() => {});
    showCoopOk('HOST CODE COPIED!');
  });
  document.getElementById('btnHostAccept').addEventListener('click', async () => {
    clearCoopWarn();
    const res = await net.hostAcceptAnswer(document.getElementById('hostAnswerIn').value);
    if (!res.ok) showCoopWarn(res.msg);
    else showCoopOk('REPLY ACCEPTED — CONNECTING P' + (res.slot + 1) + '...');
  });
  document.getElementById('btnHostStart').addEventListener('click', () => startGame('host'));
  document.getElementById('btnGuestAccept').addEventListener('click', async () => {
    clearCoopWarn();
    const res = await net.guestAcceptOffer(document.getElementById('guestOfferIn').value, selectedVehicle);
    if (!res.ok) showCoopWarn(res.msg);
    else {
      document.getElementById('guestAnswerBox').value = res.code;
      showCoopOk('REPLY CODE READY — SEND IT TO THE HOST!');
    }
  });
  document.getElementById('btnCopyAnswer').addEventListener('click', () => {
    navigator.clipboard?.writeText(document.getElementById('guestAnswerBox').value).catch(() => {});
    showCoopOk('REPLY CODE COPIED!');
  });

  // Keyboard & Mouse Input
  const keys = new Set();
  const mouse = { x: window.innerWidth * 0.6, y: window.innerHeight * 0.4, down: false, rdown: false };

  window.addEventListener('keydown', (e) => {
    const code = e.code;
    keys.add(code);
    if (screen === 'title') {
      if (code === 'Digit1') { selectedVehicle = 'heli'; renderVehicleCards(); }
      if (code === 'Digit2') { selectedVehicle = 'vtol'; renderVehicleCards(); }
      if (code === 'Digit3') { selectedVehicle = 'tank'; renderVehicleCards(); }
      if (code === 'Digit4') { selectedVehicle = 'mech'; renderVehicleCards(); }
      if (code === 'Enter') startGame('solo');
    } else if (screen === 'playing' || screen === 'paused') {
      if (code === 'KeyP' || code === 'Escape') {
        setScreen(screen === 'playing' ? 'paused' : 'playing');
      } else if (code === 'KeyM') {
        SFX.setMuted(!SFX.muted);
        document.getElementById('btnMute').textContent = SFX.muted ? 'MUTED' : 'SFX';
      }
    }
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));

  canvas.addEventListener('mousemove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; });
  canvas.addEventListener('mousedown', (e) => {
    SFX.unlock();
    if (e.button === 0) mouse.down = true;
    if (e.button === 2) mouse.rdown = true;
  });
  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) mouse.down = false;
    if (e.button === 2) mouse.rdown = false;
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  // Clickable HUD pills
  document.getElementById('specPill').addEventListener('click', () => {
    const p = sim.players.find(pl => pl.slot === net.localSlot);
    if (p && screen === 'playing') sim.triggerPlayerSpecial(p);
  });
  document.getElementById('boostPill').addEventListener('click', () => {
    const p = sim.players.find(pl => pl.slot === net.localSlot);
    if (p && screen === 'playing') sim.triggerPlayerBoost(p);
  });
  document.getElementById('swapPill').addEventListener('click', () => {
    const p = sim.players.find(pl => pl.slot === net.localSlot);
    if (p && p.onPadId && screen === 'playing') {
      const nextIdx = (VEHICLE_ORDER.indexOf(p.vehicle) + 1) % VEHICLE_ORDER.length;
      sim.switchPlayerVehicle(p.slot, VEHICLE_ORDER[nextIdx]);
    }
  });

  // Dual Virtual Joysticks
  const touchState = { mx: 0, my: 0, ax: 0, ay: 0, firing: false, special: false, boost: false, swap: false };

  function bindStick(zoneId, knobId, onVec) {
    const zone = document.getElementById(zoneId);
    const knob = document.getElementById(knobId);
    let pid = null;
    const maxR = 44;
    function update(clientX, clientY) {
      const r = zone.getBoundingClientRect();
      const cx = r.left + r.width * 0.5, cy = r.top + r.height * 0.5;
      let dx = clientX - cx, dy = clientY - cy;
      const d = Math.hypot(dx, dy);
      if (d > maxR) { dx = (dx / d) * maxR; dy = (dy / d) * maxR; }
      knob.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
      onVec(dx / maxR, dy / maxR, true);
    }
    zone.addEventListener('pointerdown', (e) => {
      SFX.unlock();
      pid = e.pointerId;
      zone.setPointerCapture(pid);
      update(e.clientX, e.clientY);
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId === pid) update(e.clientX, e.clientY);
    });
    const end = (e) => {
      if (e.pointerId !== pid) return;
      pid = null;
      knob.style.transform = 'translate(0,0)';
      onVec(0, 0, false);
    };
    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);
  }

  bindStick('moveStick', 'moveKnob', (x, y) => { touchState.mx = x; touchState.my = y; });
  bindStick('aimStick', 'aimKnob', (x, y, active) => {
    touchState.ax = x; touchState.ay = y;
    touchState.firing = active && Math.hypot(x, y) > 0.22;
  });

  function bindTouchBtn(id, field) {
    const el = document.getElementById(id);
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); SFX.unlock(); touchState[field] = true; });
    el.addEventListener('pointerup', () => { touchState[field] = false; });
    el.addEventListener('pointercancel', () => { touchState[field] = false; });
  }
  bindTouchBtn('tSpecialBtn', 'special');
  bindTouchBtn('tBoostBtn', 'boost');
  bindTouchBtn('tSwapBtn', 'swap');

  function gatherLocalInput() {
    let mx = 0, my = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) my -= 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) my += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) mx -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) mx += 1;
    if (Math.hypot(touchState.mx, touchState.my) > 0.1) { mx = touchState.mx; my = touchState.my; }

    const p = sim.players.find(pl => pl.slot === net.localSlot) || sim.players[0];
    let aimWorld = renderer.screenToWorld(mouse.x, mouse.y);
    if (touchState.firing && p) {
      aimWorld = { x: p.x + touchState.ax * 220, y: p.y + touchState.ay * 220 };
    }

    return {
      mx, my,
      aimX: Math.round(aimWorld.x),
      aimY: Math.round(aimWorld.y),
      fire: mouse.down || touchState.firing,
      special: keys.has('Space') || mouse.rdown || touchState.special,
      boost: keys.has('ShiftLeft') || keys.has('ShiftRight') || touchState.boost,
      swap: keys.has('KeyE') || touchState.swap,
    };
  }

  function updateHud() {
    const p = sim.players.find(pl => pl.slot === net.localSlot) || sim.players[0];
    if (!p) return;
    const v = VEHICLES[p.vehicle];
    document.getElementById('hudVehName').textContent = v.name;
    document.getElementById('hudVehName').style.color = v.color;
    document.getElementById('hudWpnLv').textContent = 'LV ' + p.weaponLv;
    document.getElementById('hpText').textContent = Math.ceil(p.hp) + ' / ' + p.maxHp;
    document.getElementById('hpFill').style.width = clamp((p.hp / p.maxHp) * 100, 0, 100) + '%';
    document.getElementById('shdText').textContent = Math.ceil(p.shield);
    document.getElementById('shdFill').style.width = clamp((p.shield / p.maxShield) * 100, 0, 100) + '%';

    // Active powerup chips
    const chips = [];
    for (const k of Object.keys(p.mods)) {
      const def = POWERUPS[k];
      if (def) chips.push('<span class="mod-chip" style="border-color:' + def.color + ';color:' + def.color + '">' + def.short + (p.mods[k] > 1 ? ' x' + p.mods[k] : '') + '</span>');
    }
    if (p.rapidTimer > 0) chips.push('<span class="mod-chip">RAPID ' + Math.ceil(p.rapidTimer) + 's</span>');
    if (p.turboTimer > 0) chips.push('<span class="mod-chip">TURBO ' + Math.ceil(p.turboTimer) + 's</span>');
    if (p.magnetTimer > 0) chips.push('<span class="mod-chip">MAG ' + Math.ceil(p.magnetTimer) + 's</span>');
    document.getElementById('modsRow').innerHTML = chips.join('');

    document.getElementById('hudWave').textContent = 'WAVE ' + sim.wave;
    document.getElementById('hudScore').textContent = 'SCORE ' + sim.score.toLocaleString() + (sim.combo > 1 ? '  •  x' + sim.combo : '');
    const objLabel = sim.objectives[0] ? sim.objectives[0].label : 'FREE ROAM';
    document.getElementById('hudObj').textContent = objLabel;

    // Boss bar
    const boss = sim.enemies.find(e => e.type === 'boss');
    const bossWrap = document.getElementById('bossBarWrap');
    if (boss) {
      bossWrap.classList.add('active');
      const pct = Math.ceil((boss.hp / boss.maxHp) * 100);
      document.getElementById('bossHpText').textContent = pct + '%';
      document.getElementById('bossFill').style.width = pct + '%';
    } else {
      bossWrap.classList.remove('active');
    }

    // Ability pills
    const specPill = document.getElementById('specPill');
    const specReady = p.specialCd <= 0 || p.specialCharges > 0;
    specPill.classList.toggle('ready', specReady);
    specPill.textContent = 'SPACE: ' + v.specialName + (p.specialCd > 0 ? ' (' + Math.ceil(p.specialCd) + 's | ' + p.specialCharges + ')' : ' [READY]');

    const boostPill = document.getElementById('boostPill');
    boostPill.classList.toggle('boost-ready', p.boostCd <= 0);
    boostPill.textContent = 'SHIFT: ' + v.boostName + (p.boostCd > 0 ? ' (' + Math.ceil(p.boostCd) + 's)' : ' [READY]');

    const onPad = !!p.onPadId;
    document.getElementById('swapPill').style.display = onPad ? 'inline-block' : 'none';
    document.getElementById('tSwapBtn').style.display = onPad ? 'block' : 'none';
  }

  function drainEvents() {
    while (sim.events.length) {
      const ev = sim.events.shift();
      if (ev.type === 'sfx') SFX.play(ev.data);
      else if (ev.type === 'toast') showToast(ev.data);
    }
  }

  function onResize() {
    renderer.resize(window.innerWidth, window.innerHeight);
    updateTouchVisibility();
  }
  window.addEventListener('resize', onResize);
  onResize();

  // Main fixed-timestep loop
  let lastTs = performance.now();
  let accum = 0;

  function frame(now) {
    const dt = Math.min(0.08, (now - lastTs) / 1000);
    lastTs = now;

    if (screen === 'playing') {
      const localInp = gatherLocalInput();
      if (net.role === 'guest') {
        net.sendGuestInput(localInp);
      } else {
        sim.inputs[net.localSlot] = localInp;
        accum += dt;
        while (accum >= FIXED_DT) {
          sim.step(FIXED_DT);
          accum -= FIXED_DT;
          if (net.role === 'host' && sim.tick % 3 === 0) {
            net.broadcastSnapshot(sim.getSnapshot());
          }
        }
      }
      drainEvents();
      updateHud();
    }

    renderer.render(sim, net.localSlot);
    requestAnimationFrame(frame);
  }

  // Initialize title backdrop preview
  sim.reset(1337, 'heli', [{ slot: 0, vehicle: 'heli', name: 'P1' }]);
  sim.paused = true;
  requestAnimationFrame(frame);

  // Expose clean debug & automated QA API
  window.OUTPOST = {
    version: GAME_VERSION,
    buildId: BUILD_ID,
    sim,
    renderer,
    net,
    startGame,
    setScreen,
    applyScale,
    getScale: () => currentScale,
    selectVehicle: (id) => { selectedVehicle = id; renderVehicleCards(); },
  };
})();
