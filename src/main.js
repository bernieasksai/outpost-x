'use strict';

(function () {
  const UI_SCALES = { normal: 1.0, large: 1.25, xl: 1.5 };
  const SCALE_ORDER = ['normal', 'large', 'xl'];
  let currentScale = localStorage.getItem('outpostx_ui_scale') || 'large';
  if (!UI_SCALES[currentScale]) currentScale = 'large';

  let selectedVehicle = 'heli';
  let selectedMission = 0;
  let screen = 'title'; // 'title' | 'coop' | 'playing' | 'paused' | 'clear'
  let touchForced = null;

  const canvas = document.getElementById('gameCanvas');
  const mmCanvas = document.getElementById('minimap');
  const hudEl = document.getElementById('hud');
  const titleOverlay = document.getElementById('titleOverlay');
  const clearOverlay = document.getElementById('clearOverlay');
  const coopOverlay = document.getElementById('coopOverlay');
  const pauseOverlay = document.getElementById('pauseOverlay');
  const touchLayer = document.getElementById('touchLayer');
  const toastEl = document.getElementById('toast');
  const versionTag = document.getElementById('versionTag');

  versionTag.textContent = 'v' + GAME_VERSION + ' BUILD ' + BUILD_ID;
  document.getElementById('btnMute').textContent = SFX.muted ? 'MUTED' : 'SFX';

  const sim = new OutpostSim(0);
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
    document.documentElement.setAttribute('data-ui', name);
    localStorage.setItem('outpostx_ui_scale', name);
    document.querySelectorAll('[data-scale]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.scale === name);
    });
    const label = name === 'normal' ? 'UI: N' : (name === 'large' ? 'UI: L' : 'UI: XL');
    document.getElementById('btnCycleScale').textContent = label;
  }
  applyScale(currentScale);

  // Mission Selector Cards
  const missionGrid = document.getElementById('missionGrid');
  function renderMissionCards() {
    missionGrid.innerHTML = '';
    for (const m of MISSIONS) {
      const btn = document.createElement('button');
      btn.className = 'mission-card' + (selectedMission === m.id ? ' selected' : '');
      btn.dataset.mission = String(m.id);
      btn.innerHTML =
        '<div class="mission-strip" style="background:' + m.accent + '"></div>' +
        '<div class="m-body">' +
          '<div class="veh-head"><span style="color:' + m.accent + '">' + m.code + ': ' + m.name + '</span></div>' +
          '<div style="font-size:clamp(11px, calc(10.5px * var(--ui)), 14px); font-weight:800; color:#94a3b8; margin-top:2px;">' + m.subtitle + '</div>' +
          '<div class="veh-desc">' + m.brief + '</div>' +
        '</div>';
      btn.addEventListener('click', () => {
        selectedMission = m.id;
        renderMissionCards();
        sim.reset(selectedMission, selectedVehicle, [{ slot: 0, vehicle: selectedVehicle, name: 'P1' }]);
        sim.paused = true;
      });
      missionGrid.appendChild(btn);
    }
  }
  renderMissionCards();

  // Vehicle Selector Cards (both Title and Mission Clear screens)
  function renderVehicleGridInto(containerId) {
    const grid = document.getElementById(containerId);
    if (!grid) return;
    grid.innerHTML = '';
    for (const id of VEHICLE_ORDER) {
      const v = VEHICLES[id];
      const btn = document.createElement('button');
      btn.className = 'veh-card' + (selectedVehicle === id ? ' selected' : '');
      btn.dataset.vehicle = id;
      btn.innerHTML =
        '<div class="veh-preview-row">' +
          '<canvas class="veh-preview" width="116" height="88"></canvas>' +
          '<div style="flex:1;min-width:0;">' +
            '<div class="veh-head"><span style="color:' + v.color + '">' + v.name + '</span><span class="veh-badge">' + v.badge + '</span></div>' +
            '<div style="font-size:clamp(11px, calc(10.5px * var(--ui)), 14px); font-weight:800; color:#94a3b8; margin-top:2px;">' + v.role + ' • HP ' + v.maxHp + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="veh-desc">' + v.desc + '</div>';
      btn.addEventListener('click', () => {
        selectedVehicle = id;
        renderVehicleCards();
      });
      grid.appendChild(btn);
      renderer.drawVehiclePreview(btn.querySelector('canvas.veh-preview'), id);
    }
  }
  function renderVehicleCards() {
    renderVehicleGridInto('vehGrid');
    renderVehicleGridInto('clearVehGrid');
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
      startGame('guest', selectedMission);
    } else if (ev === 'guest_command') {
      if (net.role === 'host') {
        if (data.cmd === 'restart') {
          startGame('host', sim.missionIdx, 0);
          net.broadcastSnapshot(sim.getSnapshot());
        } else if (data.cmd === 'next_mission') {
          const nextIdx = (sim.missionIdx + 1) % MISSIONS.length;
          startGame('host', nextIdx, nextIdx === 0 ? 0 : sim.score);
          net.broadcastSnapshot(sim.getSnapshot());
        } else if (data.cmd === 'super_select' && data.superId) {
          const targetSlot = data.slot != null ? data.slot : 1;
          sim.setPlayerSuper(targetSlot, data.superId);
          net.broadcastSnapshot(sim.getSnapshot());
        }
      }
    } else if (ev === 'snapshot') {
      const applied = sim.applySnapshot(data);
      if (applied && (screen === 'clear' || screen === 'paused') && !sim.missionCleared && sim.tick <= 12) {
        setScreen('playing');
      }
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
  function clearCoopWarn() { document.getElementById('coopWarn').classList.remove('active'); }
  function showCoopOk(msg) {
    const el = document.getElementById('coopOk');
    el.textContent = msg;
    el.classList.add('active');
  }

  function updateTouchVisibility() {
    const hasTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0) || (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || window.innerWidth <= 820;
    const useTouch = touchForced === null ? hasTouch : touchForced;
    document.body.classList.toggle('is-touch', !!useTouch);
    const show = screen === 'playing' && !!useTouch;
    touchLayer.classList.toggle('active', show);
  }

  function setScreen(s) {
    screen = s;
    titleOverlay.classList.toggle('active', s === 'title');
    clearOverlay.classList.toggle('active', s === 'clear');
    coopOverlay.classList.toggle('active', s === 'coop');
    pauseOverlay.classList.toggle('active', s === 'paused');
    hudEl.classList.toggle('active', s === 'playing' || s === 'paused');
    document.body.classList.toggle('in-game', s === 'playing' || s === 'paused');
    sim.paused = (s !== 'playing');
    updateTouchVisibility();
  }

  function showMissionClear(data) {
    const isFinal = data.missionIdx >= MISSIONS.length - 1;
    document.getElementById('clearTitle').textContent = isFinal
      ? 'CAMPAIGN VICTORY — OUTPOST X LIBERATED!'
      : (MISSIONS[data.missionIdx].code + ' COMPLETE — ' + MISSIONS[data.missionIdx].name + '!');
    document.getElementById('clearStats').textContent =
      'MISSION BONUS +' + data.bonus.toLocaleString() + '  •  TOTAL SCORE ' + data.score.toLocaleString();
    const nextBtn = document.getElementById('btnNextMission');
    nextBtn.textContent = isFinal
      ? '↻ PLAY CAMPAIGN AGAIN (M1)'
      : ('▶ LAUNCH ' + MISSIONS[data.missionIdx + 1].code + ': ' + MISSIONS[data.missionIdx + 1].name);
    renderVehicleCards();
    setScreen('clear');
  }

  function startGame(mode = 'solo', missionIdx = selectedMission, keepScore = 0) {
    SFX.unlock();
    selectedMission = clamp(missionIdx, 0, MISSIONS.length - 1);
    renderMissionCards();
    if (mode === 'solo') {
      net.disconnect();
      sim.reset(selectedMission, selectedVehicle, [{ slot: 0, vehicle: selectedVehicle, name: 'P1' }], keepScore);
    } else if (mode === 'host') {
      net.prunePendingPeers();
      const slots = [{ slot: 0, vehicle: selectedVehicle, name: 'P1' }];
      for (const peer of net.getReadyPeers()) {
        slots.push({ slot: peer.slot, vehicle: peer.vehicle || 'tank', name: 'P' + (peer.slot + 1) });
      }
      sim.reset(selectedMission, selectedVehicle, slots, keepScore);
      net.startHiddenTabTicker(() => {
        if (net.role !== 'host') return;
        if (screen === 'playing') {
          sim.step(FIXED_DT);
          hostBroadcastAfterStep();
        } else if (screen === 'clear') {
          hostResendClearSnapshot(FIXED_DT);
        }
      });
    } else if (mode === 'guest') {
      sim.reset(selectedMission, selectedVehicle, [
        { slot: 0, vehicle: 'heli', name: 'P1' },
        { slot: net.localSlot, vehicle: selectedVehicle, name: 'P' + (net.localSlot + 1) },
      ], keepScore);
    }
    renderer.camX = sim.players[0].x;
    renderer.camY = sim.players[0].y - 80;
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
  document.getElementById('btnPlaySolo').addEventListener('click', () => startGame('solo', selectedMission, 0));
  document.getElementById('btnOpenCoop').addEventListener('click', () => { clearCoopWarn(); setScreen('coop'); });
  document.getElementById('btnCoopBack').addEventListener('click', () => setScreen('title'));
  document.getElementById('btnResume').addEventListener('click', () => setScreen('playing'));
  document.getElementById('btnRestart').addEventListener('click', () => {
    const curP = sim.players.find(pl => pl.slot === net.localSlot) || sim.players[0];
    if (curP && curP.vehicle) selectedVehicle = curP.vehicle;
    if (net.role === 'guest') {
      net.sendGuestCommand('restart', { missionIdx: sim.missionIdx });
      showToast('REQUESTED MISSION RESTART FROM HOST...');
      setScreen('playing');
      return;
    }
    startGame(net.role === 'host' ? 'host' : 'solo', sim.missionIdx, 0);
  });
  document.getElementById('btnQuitTitle').addEventListener('click', () => { net.disconnect(); setScreen('title'); });
  document.getElementById('btnClearTitle').addEventListener('click', () => { net.disconnect(); setScreen('title'); });
  document.getElementById('btnNextMission').addEventListener('click', () => {
    if (net.role === 'guest') {
      net.sendGuestCommand('next_mission', { missionIdx: (sim.missionIdx + 1) % MISSIONS.length });
      showToast('REQUESTED NEXT MISSION FROM HOST...');
      return;
    }
    const nextIdx = (sim.missionIdx + 1) % MISSIONS.length;
    startGame(net.role === 'host' ? 'host' : 'solo', nextIdx, nextIdx === 0 ? 0 : sim.score);
  });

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
  document.getElementById('btnHostStart').addEventListener('click', () => startGame('host', selectedMission, 0));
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

  // Keyboard & Mouse
  const keys = new Set();
  const mouse = { x: window.innerWidth * 0.5, y: window.innerHeight * 0.35, down: false, rdown: false };

  window.addEventListener('keydown', (e) => {
    const code = e.code;
    // OS key auto-repeat must not re-arm one-shot Q / F / R edge flags while held.
    if (e.repeat && (code === 'KeyQ' || code === 'KeyF' || code === 'KeyR')) return;
    keys.add(code);
    if (code === 'KeyR' && (screen === 'playing' || screen === 'paused' || screen === 'title')) {
      const slot = net.role === 'guest' ? net.localSlot : 0;
      const p = sim.players.find(pl => pl.slot === slot);
      if (p && p.vehicle === 'tank') {
        const nextId = (p.tankLoadout === 'tank_aa') ? 'tank_mortar' : 'tank_aa';
        if (net.role === 'guest') net.sendGuestCommand('super_select', { slot, superId: nextId });
        else sim.setPlayerSuper(slot, nextId);
      }
    }
    if (screen === 'title') {
      if (code === 'Digit1') { selectedVehicle = 'heli'; renderVehicleCards(); }
      if (code === 'Digit2') { selectedVehicle = 'vtol'; renderVehicleCards(); }
      if (code === 'Digit3') { selectedVehicle = 'tank'; renderVehicleCards(); }
      if (code === 'Digit4') { selectedVehicle = 'mech'; renderVehicleCards(); }
      if (code === 'Enter') startGame('solo', selectedMission, 0);
    } else if (screen === 'playing' || screen === 'paused') {
      if (code === 'KeyP' || code === 'Escape') setScreen(screen === 'playing' ? 'paused' : 'playing');
      else if (code === 'KeyM') {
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
  const touchState = { mx: 0, my: 0, ax: 0, ay: 0, firing: false, special: false, boost: false, swap: false, doubleBoost: false, doubleSpecial: false };

  function bindStick(zoneId, knobId, onVec) {
    const zone = document.getElementById(zoneId);
    const knob = document.getElementById(knobId);
    let pid = null;
    function update(clientX, clientY) {
      const r = zone.getBoundingClientRect();
      const maxR = Math.max(36, r.width * 0.34);
      const cx = r.left + r.width * 0.5, cy = r.top + r.height * 0.5;
      let dx = clientX - cx, dy = clientY - cy;
      const d = Math.hypot(dx, dy);
      if (d > maxR) { dx = (dx / d) * maxR; dy = (dy / d) * maxR; }
      knob.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
      onVec(dx / maxR, dy / maxR, true);
    }
    zone.addEventListener('pointerdown', (e) => { SFX.unlock(); pid = e.pointerId; zone.setPointerCapture(pid); zone.classList.add('engaged'); update(e.clientX, e.clientY); });
    zone.addEventListener('pointermove', (e) => { if (e.pointerId === pid) update(e.clientX, e.clientY); });
    const end = (e) => { if (e.pointerId !== pid) return; pid = null; zone.classList.remove('engaged'); knob.style.transform = 'translate(0,0)'; onVec(0, 0, false); };
    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);
  }

  bindStick('moveStick', 'moveKnob', (x, y) => { touchState.mx = x; touchState.my = y; });
  bindStick('aimStick', 'aimKnob', (x, y, active) => { touchState.ax = x; touchState.ay = y; touchState.firing = active && Math.hypot(x, y) > 0.22; });

  function bindTouchBtn(id, field, doubleField) {
    const el = document.getElementById(id);
    let lastTap = 0;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      SFX.unlock();
      if (navigator.vibrate) { try { navigator.vibrate(15); } catch (_) {} }
      const now = performance.now();
      if (doubleField && (now - lastTap) < 420) {
        touchState[doubleField] = true;
        lastTap = 0;
      } else {
        lastTap = now;
      }
      touchState[field] = true;
    });
    el.addEventListener('pointerup', () => { touchState[field] = false; });
    el.addEventListener('pointercancel', () => { touchState[field] = false; });
  }
  bindTouchBtn('tSpecialBtn', 'special', 'doubleSpecial');
  bindTouchBtn('tBoostBtn', 'boost', 'doubleBoost');
  bindTouchBtn('tSwapBtn', 'swap', null);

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
      const touchR = (p.vehicle === 'tank' && p.siegeMode === 2) ? 480 : 220;
      aimWorld = { x: p.x + touchState.ax * touchR, y: p.y + touchState.ay * touchR };
    }

    return {
      mx, my,
      aimX: Math.round(aimWorld.x),
      aimY: Math.round(aimWorld.y),
      fire: mouse.down || touchState.firing,
      special: keys.has('Space') || mouse.rdown || touchState.special,
      boost: keys.has('ShiftLeft') || keys.has('ShiftRight') || touchState.boost,
      swap: keys.has('KeyE') || touchState.swap,
      doubleBoost: keys.has('KeyQ') || touchState.doubleBoost,
      doubleSpecial: keys.has('KeyF') || touchState.doubleSpecial,
    };
  }

  const SLOT_SHAPES = ['●', '◆', '▲', '■'];
  let bossTrailPct = 100;

  function updateHud() {
    const p = sim.players.find(pl => pl.slot === net.localSlot) || sim.players[0];
    if (!p) return;
    const v = VEHICLES[p.vehicle];
    document.getElementById('hudVehName').textContent = v.name;
    document.getElementById('hudVehName').style.color = v.color;
    document.getElementById('hudWpnLv').textContent = 'LV ' + p.weaponLv;
    const hpPct = clamp((p.hp / p.maxHp) * 100, 0, 100);
    document.getElementById('hpText').textContent = Math.ceil(p.hp) + ' / ' + p.maxHp;
    const hpFill = document.getElementById('hpFill');
    hpFill.style.width = hpPct + '%';
    hpFill.classList.toggle('warn', hpPct < 50 && hpPct >= 25);
    hpFill.classList.toggle('crit', hpPct < 25);
    document.getElementById('shdText').textContent = Math.ceil(p.shield) + ' / ' + p.maxShield;
    document.getElementById('shdFill').style.width = clamp((p.shield / Math.max(1, p.maxShield)) * 100, 0, 100) + '%';

    // Co-op Ally Status Cards
    const allyPanel = document.getElementById('allyPanel');
    const allies = sim.players.filter(pl => pl.slot !== p.slot);
    if (allies.length > 0) {
      allyPanel.classList.add('active');
      allyPanel.innerHTML = allies.map(al => {
        const av = VEHICLES[al.vehicle] || VEHICLES.tank;
        const col = PLAYER_COLORS[al.slot] || '#38bdf8';
        const mark = SLOT_SHAPES[al.slot] || '●';
        const ahp = clamp((al.hp / Math.max(1, al.maxHp)) * 100, 0, 100);
        const ashd = clamp((al.shield / Math.max(1, al.maxShield)) * 100, 0, 100);
        const status = !al.alive ? ('DOWN ' + Math.ceil(al.respawnTimer || 0) + 's') : av.name.split(' ')[1] || av.name;
        return '<div class="ally-card' + (!al.alive ? ' down' : '') + '">' +
          '<span class="ally-mark" style="color:' + col + '">' + mark + '</span>' +
          '<div class="ally-info">' +
            '<div class="ally-head"><span style="color:' + col + '">P' + (al.slot + 1) + '</span><span>' + status + '</span></div>' +
            '<div class="ally-bars">' +
              '<div class="ally-bar"><i style="width:' + ahp + '%;background:#4ade80"></i></div>' +
              '<div class="ally-bar"><i style="width:' + ashd + '%;background:#38bdf8"></i></div>' +
            '</div>' +
          '</div>' +
        '</div>';
      }).join('');
    } else {
      allyPanel.classList.remove('active');
    }

    const chips = [];
    for (const k of Object.keys(p.mods)) {
      const def = POWERUPS[k];
      if (def) chips.push('<span class="mod-chip" style="border-color:' + def.color + ';color:' + def.color + '">' + def.short + (p.mods[k] > 1 ? ' x' + p.mods[k] : '') + '</span>');
    }
    if (p.rapidTimer > 0) chips.push('<span class="mod-chip">RAPID ' + Math.ceil(p.rapidTimer) + 's</span>');
    if (p.turboTimer > 0) chips.push('<span class="mod-chip">TURBO ' + Math.ceil(p.turboTimer) + 's</span>');
    if (p.magnetTimer > 0) chips.push('<span class="mod-chip">MAG ' + Math.ceil(p.magnetTimer) + 's</span>');
    if (p.vehicle === 'tank' && p.siegeMode > 0) chips.push('<span class="mod-chip" style="border-color:#fb923c;color:#fb923c">' + (p.siegeMode === 2 ? 'SIEGE LOCKED' : 'SIEGE...') + '</span>');
    if (p.vehicle === 'mech' && p.heat > 0) chips.push('<span class="mod-chip" style="border-color:#ef4444;color:#fbbf24">' + (p.overheatTimer > 0 ? 'OVERHEAT!' : 'HEAT ' + Math.round(p.heat) + '%') + '</span>');
    if (p.vehicle === 'vtol' && p.locks && p.locks.length) chips.push('<span class="mod-chip" style="border-color:#a78bfa;color:#a78bfa">LOCKS ' + p.locks.length + '</span>');
    document.getElementById('modsRow').innerHTML = chips.join('');

    document.getElementById('hudMission').textContent = sim.mission.code + ': ' + sim.mission.name;
    document.getElementById('hudScore').textContent = 'SCORE ' + sim.score.toLocaleString() + (sim.combo > 1 ? '  •  x' + sim.combo : '');
    document.getElementById('progText').textContent = sim.progressPct + '%';
    document.getElementById('progFill').style.width = sim.progressPct + '%';
    document.getElementById('hudObj').textContent = sim.getObjectiveText();

    const boss = sim.enemies.find(e => e.isBoss) || sim.enemies.find(e => e.isMiniBoss && Math.abs(e.y - renderer.camY) < (renderer.viewH / Math.max(0.3, renderer.camZoom)) * 0.75);
    const bossWrap = document.getElementById('bossBarWrap');
    if (boss) {
      bossWrap.classList.add('active');
      document.getElementById('bossNameLbl').textContent = boss.isBoss ? sim.mission.bossName : (ENEMY_TYPES[boss.type] ? ENEMY_TYPES[boss.type].name : sim.mission.miniBossName);
      const pct = clamp((boss.hp / boss.maxHp) * 100, 0, 100);
      if (pct > bossTrailPct) bossTrailPct = pct;
      else bossTrailPct += (pct - bossTrailPct) * 0.08;
      document.getElementById('bossHpText').textContent = Math.ceil(pct) + '%';
      document.getElementById('bossFill').style.width = pct.toFixed(1) + '%';
      document.getElementById('bossTrail').style.width = bossTrailPct.toFixed(1) + '%';
      bossWrap.classList.toggle('low-hp', pct < 15);
    } else {
      bossWrap.classList.remove('active');
      bossWrap.classList.remove('low-hp');
      bossTrailPct = 100;
    }

    const specPill = document.getElementById('specPill');
    const specReady = p.specialCd <= 0 || p.specialCharges > 0;
    specPill.classList.toggle('ready', specReady);
    specPill.textContent = 'SPACE: ' + v.specialName + (p.specialCd > 0 ? ' (' + Math.ceil(p.specialCd) + 's | ' + p.specialCharges + ')' : ' [READY]');

    const boostPill = document.getElementById('boostPill');
    boostPill.classList.toggle('boost-ready', p.boostCd <= 0);
    boostPill.textContent = 'SHIFT: ' + v.boostName + (p.boostCd > 0 ? ' (' + Math.ceil(p.boostCd) + 's)' : ' [READY]');

    // Update Touch Action Buttons: real ability names + radial cooldown rings
    const tSpec = document.getElementById('tSpecialBtn');
    const specCdPct = specReady ? 100 : clamp((1 - p.specialCd / Math.max(0.1, v.specialCd)) * 100, 0, 100);
    tSpec.style.setProperty('--cd-pct', specCdPct.toFixed(0) + '%');
    tSpec.classList.toggle('ready', specReady);
    const specShort = v.specialName.replace(' ', '\n');
    tSpec.firstElementChild.textContent = specReady
      ? (specShort + (p.specialCharges > 0 ? ' ×' + p.specialCharges : ''))
      : (Math.ceil(p.specialCd) + 's');

    const tBoost = document.getElementById('tBoostBtn');
    const boostReady = p.boostCd <= 0;
    const boostCdPct = boostReady ? 100 : clamp((1 - p.boostCd / Math.max(0.1, v.boostCd)) * 100, 0, 100);
    tBoost.style.setProperty('--cd-pct', boostCdPct.toFixed(0) + '%');
    tBoost.classList.toggle('ready', boostReady);
    const boostShort = p.vehicle === 'tank' ? (p.siegeMode === 2 ? 'UNSIEGE' : 'BOOST / 2×SIEGE') : v.boostName;
    tBoost.firstElementChild.textContent = boostReady ? boostShort : (Math.ceil(p.boostCd) + 's');

    const pad = sim.pads.find(pd => pd.id === p.onPadId);
    const onSwapPad = !!pad && !pad.isExtract;
    document.getElementById('swapPill').style.display = onSwapPad ? 'inline-block' : 'none';
    document.getElementById('tSwapBtn').style.display = onSwapPad ? 'flex' : 'none';
  }

  // Host snapshot broadcast. Mission clear freezes the sim (tick stops advancing), so the
  // regular tick % 3 cadence may never fire again; force a send on the clear transition and
  // keep re-sending the final cleared snapshot for a few seconds (unreliable DataChannel).
  let wasMissionCleared = false;
  let clearResendLeft = 0;
  let clearResendAccum = 0;
  function hostBroadcastAfterStep() {
    if (net.role !== 'host') return;
    if (sim.missionCleared && !wasMissionCleared) {
      wasMissionCleared = true;
      clearResendLeft = 30;
      clearResendAccum = 0;
      net.broadcastSnapshot(sim.getSnapshot());
      return;
    }
    if (!sim.missionCleared) wasMissionCleared = false;
    if (sim.tick % 3 === 0) net.broadcastSnapshot(sim.getSnapshot());
  }
  function hostResendClearSnapshot(dt) {
    if (net.role !== 'host' || !sim.missionCleared || clearResendLeft <= 0) return;
    clearResendAccum += dt;
    if (clearResendAccum >= 0.1) {
      clearResendAccum = 0;
      clearResendLeft--;
      net.broadcastSnapshot(sim.getSnapshot());
    }
  }

  function drainEvents() {
    while (sim.events.length) {
      const ev = sim.events.shift();
      if (ev.type === 'sfx') SFX.play(ev.data);
      else if (ev.type === 'toast') showToast(ev.data);
      else if (ev.type === 'mission_clear') showMissionClear(ev.data);
    }
  }

  function onResize() {
    renderer.resize(window.innerWidth, window.innerHeight);
    updateTouchVisibility();
  }
  window.addEventListener('resize', onResize);
  onResize();

  let lastTs = performance.now();
  let accum = 0;

  function frame(now) {
    const dt = Math.min(0.08, (now - lastTs) / 1000);
    lastTs = now;

    if (screen === 'playing') {
      const localInp = gatherLocalInput();
      // Edge-triggered flags (double-tap / Q / F) are one-shot. Sample them BEFORE stepping:
      // sim.step consumes and clears them on the stored input object (which is localInp for
      // solo/host), so reading localInp after the step would miss them and never clear the
      // touch/key state, re-triggering the ability every frame.
      const edgeBoost = !!localInp.doubleBoost;
      const edgeSpecial = !!localInp.doubleSpecial;
      let edgeConsumed = false;
      if (net.role === 'guest') {
        net.sendGuestInput(localInp);
        edgeConsumed = true; // sent once in this frame's packet
      } else {
        sim.inputs[net.localSlot] = localInp;
        accum += dt;
        let stepped = 0;
        while (accum >= FIXED_DT) {
          sim.step(FIXED_DT);
          accum -= FIXED_DT;
          stepped++;
          hostBroadcastAfterStep();
        }
        // Only clear once the sim actually ran a tick with this input; if no tick ran this
        // frame (or the sim is paused/cleared), keep the edge pending for the next tick.
        edgeConsumed = stepped > 0 && !sim.paused && !sim.gameOver && !sim.missionCleared;
      }
      if (edgeConsumed) {
        if (edgeBoost) { keys.delete('KeyQ'); touchState.doubleBoost = false; }
        if (edgeSpecial) { keys.delete('KeyF'); touchState.doubleSpecial = false; }
      }
      drainEvents();
      updateHud();
    } else if (screen === 'clear') {
      hostResendClearSnapshot(dt);
    }

    renderer.render(sim, net.localSlot);
    requestAnimationFrame(frame);
  }

  sim.reset(0, 'heli', [{ slot: 0, vehicle: 'heli', name: 'P1' }]);
  sim.paused = true;
  requestAnimationFrame(frame);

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
    selectMission: (idx) => { selectedMission = clamp(idx, 0, MISSIONS.length - 1); renderMissionCards(); },
  };
})();
