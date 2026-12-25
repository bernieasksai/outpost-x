'use strict';

class CoopNetManager {
  constructor(onEvent) {
    this.onEvent = onEvent || (() => {});
    this.role = 'solo'; // 'solo' | 'host' | 'guest'
    this.localSlot = 0;
    this.peers = new Map(); // slot -> { pc, dc, slot, lastSeen, vehicle, ready }
    this.guestPc = null;
    this.guestDc = null;
    this.guestLastSeen = 0;
    this.hbTimer = null;
    this.snapTimer = null;
    this.worker = null;
    this.pendingSlot = 1;
    this.rtcConfig = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
  }

  encodeCode(obj) {
    const json = JSON.stringify(obj);
    return 'OX1:' + btoa(unescape(encodeURIComponent(json)));
  }

  decodeCode(raw) {
    const s = (raw || '').trim();
    if (!s) return { ok: false, reason: 'empty', msg: 'PASTE A CODE FIRST' };
    if (!s.startsWith('OX1:')) return { ok: false, reason: 'invalid', msg: 'CODE NOT RECOGNISED — CHECK IT WAS COPIED IN FULL' };
    try {
      const json = decodeURIComponent(escape(atob(s.slice(4))));
      const data = JSON.parse(json);
      if (!data || !data.t || !data.sdp) {
        return { ok: false, reason: 'invalid', msg: 'CODE INCOMPLETE — COPY THE FULL CODE AGAIN' };
      }
      return { ok: true, data };
    } catch (_) {
      return { ok: false, reason: 'invalid', msg: 'CODE NOT RECOGNISED — CHECK IT WAS COPIED IN FULL' };
    }
  }

  checkVersion(remoteBuild, remoteVer, remoteProto = null, localBuild = BUILD_ID, localVer = GAME_VERSION, localProto = NET_PROTOCOL_VER) {
    if (remoteBuild !== localBuild || remoteVer !== localVer || remoteProto !== localProto) {
      return {
        ok: false,
        reason: 'version_mismatch',
        localBuild,
        remoteBuild: remoteBuild || 'UNKNOWN',
        localVer,
        remoteVer: remoteVer || 'UNKNOWN',
        localProto,
        remoteProto: remoteProto != null ? remoteProto : 'UNKNOWN',
        msg: 'DIFFERENT GAME VERSIONS! YOUR BUILD: ' + localBuild + ' (v' + localVer + '/p' + localProto + ') vs REMOTE: ' + (remoteBuild || '?') + ' (v' + (remoteVer || '?') + '/p' + (remoteProto != null ? remoteProto : '?') + ')',
      };
    }
    return { ok: true };
  }

  getReadyPeers() {
    const out = [];
    for (const peer of this.peers.values()) {
      if (peer.ready && peer.dc && peer.dc.readyState === 'open') out.push(peer);
    }
    return out;
  }

  prunePendingPeers() {
    for (const [slot, peer] of this.peers.entries()) {
      if (!peer.ready) {
        try { peer.pc.close(); } catch (_) {}
        this.peers.delete(slot);
      }
    }
  }

  _waitIce(pc, timeoutMs = 2500) {
    return new Promise((resolve) => {
      if (pc.iceGatheringState === 'complete') return resolve();
      const done = () => { clearTimeout(t); pc.removeEventListener('icegatheringstatechange', onChange); resolve(); };
      const onChange = () => { if (pc.iceGatheringState === 'complete') done(); };
      pc.addEventListener('icegatheringstatechange', onChange);
      const t = setTimeout(done, timeoutMs);
    });
  }

  async hostCreateOffer(slot = null) {
    this.role = 'host';
    this.localSlot = 0;
    // Clean up any stale unaccepted pending offers so pressing HOST ROOM twice never leaves ghost slots
    this.prunePendingPeers();
    const targetSlot = slot || this._nextFreeSlot();
    if (targetSlot < 1 || targetSlot > 3) {
      return { ok: false, msg: 'ROOM FULL (MAX 4 PLAYERS)' };
    }
    this.pendingSlot = targetSlot;

    const pc = new RTCPeerConnection(this.rtcConfig);
    const dc = pc.createDataChannel('outpostx', { ordered: false, maxRetransmits: 0 });
    const peer = { pc, dc, slot: targetSlot, lastSeen: performance.now(), vehicle: 'tank', ready: false };
    this.peers.set(targetSlot, peer);
    this._wireHostChannel(peer);

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await this._waitIce(pc);

    const code = this.encodeCode({
      t: 'offer',
      ver: GAME_VERSION,
      build: BUILD_ID,
      proto: NET_PROTOCOL_VER,
      slot: targetSlot,
      sdp: pc.localDescription.sdp,
    });
    this._startHeartbeat();
    return { ok: true, slot: targetSlot, code };
  }

  async hostAcceptAnswer(rawCode) {
    const dec = this.decodeCode(rawCode);
    if (!dec.ok) return dec;
    if (dec.data.t !== 'answer') {
      return { ok: false, reason: 'wrong_type', msg: "THAT'S A HOST CODE — PASTE THE GUEST'S REPLY CODE" };
    }
    const verChk = this.checkVersion(dec.data.build, dec.data.ver, dec.data.proto);
    if (!verChk.ok) {
      this.onEvent('version_mismatch', verChk);
      return verChk;
    }
    const slot = dec.data.slot || this.pendingSlot;
    const peer = this.peers.get(slot);
    if (!peer) return { ok: false, reason: 'no_peer', msg: 'NO PENDING INVITE FOR THAT SLOT' };
    peer.vehicle = dec.data.vehicle || 'tank';
    await peer.pc.setRemoteDescription({ type: 'answer', sdp: dec.data.sdp });
    return { ok: true, slot };
  }

  async guestAcceptOffer(rawCode, vehicleId = 'tank') {
    const dec = this.decodeCode(rawCode);
    if (!dec.ok) return dec;
    if (dec.data.t !== 'offer') {
      return { ok: false, reason: 'wrong_type', msg: "THAT'S A REPLY CODE — PASTE THE HOST'S OFFER CODE" };
    }
    const verChk = this.checkVersion(dec.data.build, dec.data.ver, dec.data.proto);
    if (!verChk.ok) {
      this.onEvent('version_mismatch', verChk);
      return verChk;
    }
    this.role = 'guest';
    this.localSlot = dec.data.slot || 1;

    if (this.guestPc) { try { this.guestPc.close(); } catch (_) {} }
    const pc = new RTCPeerConnection(this.rtcConfig);
    this.guestPc = pc;
    pc.ondatachannel = (ev) => {
      this.guestDc = ev.channel;
      this._wireGuestChannel(this.guestDc, vehicleId);
    };

    await pc.setRemoteDescription({ type: 'offer', sdp: dec.data.sdp });
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await this._waitIce(pc);

    const code = this.encodeCode({
      t: 'answer',
      ver: GAME_VERSION,
      build: BUILD_ID,
      proto: NET_PROTOCOL_VER,
      slot: this.localSlot,
      vehicle: vehicleId,
      sdp: pc.localDescription.sdp,
    });
    return { ok: true, slot: this.localSlot, code };
  }

  _wireHostChannel(peer) {
    peer.dc.onopen = () => {
      peer.lastSeen = performance.now();
      peer.ready = true;
      peer.dc.send(JSON.stringify({ t: 'hello', ver: GAME_VERSION, build: BUILD_ID, proto: NET_PROTOCOL_VER, slot: peer.slot }));
      this.onEvent('peer_connected', { slot: peer.slot, vehicle: peer.vehicle });
    };
    peer.dc.onmessage = (ev) => {
      peer.lastSeen = performance.now();
      try {
        const msg = JSON.parse(ev.data);
        if (msg.t === 'hello') {
          const chk = this.checkVersion(msg.build, msg.ver, msg.proto);
          if (!chk.ok) {
            peer.dc.send(JSON.stringify({ t: 'reject', reason: 'version_mismatch', build: BUILD_ID, ver: GAME_VERSION, proto: NET_PROTOCOL_VER }));
            peer.pc.close();
            this.peers.delete(peer.slot);
            this.onEvent('version_mismatch', chk);
          }
        } else if (msg.t === 'inp') {
          this.onEvent('remote_input', { slot: peer.slot, input: msg.d });
        } else if (msg.t === 'cmd') {
          this.onEvent('guest_command', { slot: peer.slot, cmd: msg.cmd, data: msg.data || {} });
        } else if (msg.t === 'ping') {
          if (peer.dc.readyState === 'open') peer.dc.send(JSON.stringify({ t: 'pong', ts: msg.ts }));
        }
      } catch (_) {}
    };
    peer.dc.onclose = () => {
      const wasReady = peer.ready;
      if (this.peers.has(peer.slot)) {
        this.peers.delete(peer.slot);
        if (wasReady) this.onEvent('peer_disconnected', { slot: peer.slot });
      }
    };
  }

  _wireGuestChannel(dc, vehicleId) {
    dc.onopen = () => {
      this.guestLastSeen = performance.now();
      dc.send(JSON.stringify({ t: 'hello', ver: GAME_VERSION, build: BUILD_ID, proto: NET_PROTOCOL_VER, vehicle: vehicleId }));
      this._startHeartbeat();
      this.onEvent('guest_connected', { slot: this.localSlot });
    };
    dc.onmessage = (ev) => {
      this.guestLastSeen = performance.now();
      try {
        const msg = JSON.parse(ev.data);
        if (msg.t === 'reject' && msg.reason === 'version_mismatch') {
          this.onEvent('version_mismatch', this.checkVersion(msg.build, msg.ver, msg.proto));
          this.disconnect();
        } else if (msg.t === 'snap') {
          this.onEvent('snapshot', msg.d);
        } else if (msg.t === 'ping') {
          if (dc.readyState === 'open') dc.send(JSON.stringify({ t: 'pong', ts: msg.ts }));
        }
      } catch (_) {}
    };
    dc.onclose = () => {
      this.onEvent('host_disconnected', {});
    };
  }

  broadcastSnapshot(snap) {
    if (this.role !== 'host') return;
    const payload = JSON.stringify({ t: 'snap', d: snap });
    for (const peer of this.peers.values()) {
      if (peer.ready && peer.dc && peer.dc.readyState === 'open') {
        try { peer.dc.send(payload); } catch (_) {}
      }
    }
  }

  sendGuestInput(input) {
    if (this.role !== 'guest' || !this.guestDc || this.guestDc.readyState !== 'open') return;
    try { this.guestDc.send(JSON.stringify({ t: 'inp', d: input })); } catch (_) {}
  }

  sendGuestCommand(cmd, data = {}) {
    if (this.role !== 'guest' || !this.guestDc || this.guestDc.readyState !== 'open') return false;
    try {
      this.guestDc.send(JSON.stringify({ t: 'cmd', cmd, data }));
      return true;
    } catch (_) {
      return false;
    }
  }

  _nextFreeSlot() {
    for (let s = 1; s <= 3; s++) if (!this.peers.has(s)) return s;
    return -1;
  }

  _startHeartbeat() {
    if (this.hbTimer) return;
    this.hbTimer = setInterval(() => {
      const now = performance.now();
      if (this.role === 'host') {
        for (const [slot, peer] of this.peers.entries()) {
          if (peer.ready && now - peer.lastSeen > 10000) {
            try { peer.pc.close(); } catch (_) {}
            this.peers.delete(slot);
            this.onEvent('peer_disconnected', { slot });
          } else if (peer.dc && peer.dc.readyState === 'open') {
            try { peer.dc.send(JSON.stringify({ t: 'ping', ts: now })); } catch (_) {}
          }
        }
      } else if (this.role === 'guest') {
        if (this.guestDc && this.guestDc.readyState === 'open') {
          if (now - this.guestLastSeen > 10000) {
            this.onEvent('host_disconnected', {});
          } else {
            try { this.guestDc.send(JSON.stringify({ t: 'ping', ts: now })); } catch (_) {}
          }
        }
      }
    }, 1000);
  }

  startHiddenTabTicker(onTick) {
    if (this.worker) return;
    try {
      const blob = new Blob(['setInterval(() => postMessage(1), 16);'], { type: 'application/javascript' });
      this.worker = new Worker(URL.createObjectURL(blob));
      this.worker.onmessage = () => {
        if (document.hidden && this.role === 'host') onTick();
      };
    } catch (_) {}
  }

  disconnect() {
    if (this.hbTimer) { clearInterval(this.hbTimer); this.hbTimer = null; }
    for (const p of this.peers.values()) { try { p.pc.close(); } catch (_) {} }
    this.peers.clear();
    if (this.guestPc) { try { this.guestPc.close(); } catch (_) {} this.guestPc = null; this.guestDc = null; }
    this.role = 'solo';
    this.localSlot = 0;
  }

  // Deterministic 2-player Host-Guest handshake & state sync verification helper
  simulateLoopbackHandshake(opts = {}) {
    const hostBuild = opts.hostBuild || BUILD_ID;
    const guestBuild = opts.guestBuild || BUILD_ID;
    const hostVer = opts.hostVer || GAME_VERSION;
    const guestVer = opts.guestVer || GAME_VERSION;
    const hostProto = opts.hostProto != null ? opts.hostProto : NET_PROTOCOL_VER;
    const guestProto = opts.guestProto != null ? opts.guestProto : NET_PROTOCOL_VER;

    const offerCode = this.encodeCode({
      t: 'offer', ver: hostVer, build: hostBuild, proto: hostProto, slot: 1, sdp: 'v=0\r\ns=outpostx-loopback\r\n',
    });
    const decOffer = this.decodeCode(offerCode);
    if (!decOffer.ok) return { connected: false, reason: decOffer.reason };
    const guestVerCheck = this.checkVersion(decOffer.data.build, decOffer.data.ver, decOffer.data.proto, guestBuild, guestVer, guestProto);
    if (!guestVerCheck.ok) {
      return { connected: false, reason: 'version_mismatch', detail: guestVerCheck };
    }

    const answerCode = this.encodeCode({
      t: 'answer', ver: guestVer, build: guestBuild, proto: guestProto, slot: 1, vehicle: 'tank', sdp: 'v=0\r\ns=outpostx-answer\r\n',
    });
    const decAnswer = this.decodeCode(answerCode);
    const hostVerCheck = this.checkVersion(decAnswer.data.build, decAnswer.data.ver, decAnswer.data.proto, hostBuild, hostVer, hostProto);
    if (!hostVerCheck.ok) {
      return { connected: false, reason: 'version_mismatch', detail: hostVerCheck };
    }

    const hostSim = new OutpostSim(1);
    hostSim.reset(1, 'heli', [
      { slot: 0, vehicle: 'heli', name: 'P1' },
      { slot: 1, vehicle: 'tank', name: 'P2' },
    ]);
    hostSim.inputs[1].my = -1;
    hostSim.inputs[1].fire = true;
    for (let i = 0; i < 30; i++) hostSim.step(FIXED_DT);

    const guestSim = new OutpostSim(0);
    guestSim.reset(0, 'heli', [{ slot: 0, vehicle: 'heli', name: 'P1' }]);
    const rawSnap = hostSim.getSnapshot();
    const snapJson = JSON.stringify({ t: 'snap', d: rawSnap });
    guestSim.applySnapshot(JSON.parse(snapJson).d);

    const p2Host = hostSim.players.find(p => p.slot === 1);
    const p2Guest = guestSim.players.find(p => p.slot === 1);
    return {
      connected: true,
      slot: 1,
      proto: NET_PROTOCOL_VER,
      snapBytes: snapJson.length,
      missionSynced: guestSim.missionIdx === 1,
      syncedPlayers: guestSim.players.length,
      p2Moved: !!p2Guest && Math.round(p2Host.y) === Math.round(p2Guest.y) && p2Guest.y < (hostSim.startY - 20),
      hostTick: hostSim.tick,
      guestTick: guestSim.tick,
    };
  }
}
