// Haxball-style networking: a tiny lobby server lists rooms and relays WebRTC signaling;
// the host's browser runs the simulation and talks to guests over data channels.
import { LOBBY_WS, LOBBY_HTTP, ICE_SERVERS } from '../config.js';

export async function fetchRooms() {
  const r = await fetch(LOBBY_HTTP + '/rooms', { cache: 'no-store' });
  if (!r.ok) throw new Error('Lobby unavailable');
  return r.json();
}

function openLobby() {
  return new Promise((resolve, reject) => {
    let ws;
    try { ws = new WebSocket(LOBBY_WS); } catch (e) { reject(e); return; }
    const to = setTimeout(() => { reject(new Error('Could not reach the lobby server at ' + LOBBY_WS)); try { ws.close(); } catch {} }, 5000);
    ws.onopen = () => { clearTimeout(to); resolve(ws); };
    ws.onerror = () => { clearTimeout(to); reject(new Error('Could not reach the lobby server at ' + LOBBY_WS)); };
  });
}
const J = (ws, m) => ws.readyState === 1 && ws.send(JSON.stringify(m));

// ---------------------------------------------------------------------------
export class HostNet {
  constructor(handlers) {
    this.h = handlers; // { onPeerJoin(pid,name), onPeerOpen(pid), onMessage(pid,msg), onPeerLeave(pid), onLobbyClosed() }
    this.peers = new Map();
    this.ws = null; this.code = null;
  }
  async open(opts) {
    this.ws = await openLobby();
    this.ws.onmessage = (e) => this.onLobby(JSON.parse(e.data));
    this.ws.onclose = () => this.h.onLobbyClosed?.();
    return new Promise((resolve) => {
      this._hosted = resolve;
      J(this.ws, { t: 'host', ...opts });
    });
  }
  update(meta) { if (this.ws) J(this.ws, { t: 'update', ...meta }); }
  onLobby(m) {
    if (m.t === 'hosted') { this.code = m.code; this._hosted?.(m.code); }
    else if (m.t === 'peer') this.addPeer(m.peer, m.name);
    else if (m.t === 'signal') this.onSignal(m.from, m.data);
  }
  reject(pid, msg) { J(this.ws, { t: 'reject', to: pid, msg }); }
  addPeer(pid, name) {
    if (this.h.onPeerJoin && this.h.onPeerJoin(pid, name) === false) { this.reject(pid, 'Room is full.'); return; }
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const peer = { pid, name, pc, rel: null, unrel: null, open: false };
    this.peers.set(pid, peer);
    pc.onicecandidate = (e) => { if (e.candidate) J(this.ws, { t: 'signal', to: pid, data: { cand: e.candidate } }); };
    pc.onconnectionstatechange = () => { if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) this.dropPeer(pid); };
    peer.rel = pc.createDataChannel('rel', { ordered: true });
    peer.unrel = pc.createDataChannel('unrel', { ordered: false, maxRetransmits: 0 });
    const check = () => { if (!peer.open && peer.rel.readyState === 'open' && peer.unrel.readyState === 'open') { peer.open = true; this.h.onPeerOpen?.(pid); } };
    for (const ch of [peer.rel, peer.unrel]) {
      ch.onopen = check;
      ch.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } this.h.onMessage(pid, m); };
      ch.onclose = () => this.dropPeer(pid);
    }
    pc.createOffer().then((o) => pc.setLocalDescription(o)).then(() => J(this.ws, { t: 'signal', to: pid, data: { sdp: pc.localDescription } }));
  }
  async onSignal(pid, data) {
    const peer = this.peers.get(pid); if (!peer) return;
    if (data.sdp) await peer.pc.setRemoteDescription(data.sdp);
    else if (data.cand) { try { await peer.pc.addIceCandidate(data.cand); } catch {} }
  }
  send(pid, msg, reliable = true) {
    const p = this.peers.get(pid); if (!p || !p.open) return;
    const ch = reliable ? p.rel : p.unrel;
    if (ch.readyState !== 'open') return;
    if (!reliable && ch.bufferedAmount > 256 * 1024) return; // drop snapshots if congested
    try { ch.send(JSON.stringify(msg)); } catch {}
  }
  dropPeer(pid) {
    const p = this.peers.get(pid); if (!p) return;
    this.peers.delete(pid);
    try { p.pc.close(); } catch {}
    this.h.onPeerLeave?.(pid);
  }
  kick(pid, reason = 'Kicked by host') { this.send(pid, { t: 'kicked', reason }); setTimeout(() => this.dropPeer(pid), 200); }
  close() { for (const pid of [...this.peers.keys()]) this.dropPeer(pid); try { this.ws?.close(); } catch {} }
}

// ---------------------------------------------------------------------------
export class GuestNet {
  constructor(handlers) {
    this.h = handlers; // { onOpen(), onMessage(msg), onClose(reason), onError(msg) }
    this.pc = null; this.rel = null; this.unrel = null; this.ws = null; this.open = false;
  }
  async join(code, password, name) {
    this.ws = await openLobby();
    return new Promise((resolve, reject) => {
      this.ws.onmessage = async (e) => {
        const m = JSON.parse(e.data);
        if (m.t === 'error') { reject(Object.assign(new Error(m.msg), { needPassword: m.needPassword })); this.h.onError?.(m.msg); return; }
        if (m.t === 'joined') { this.peer = m.peer; this.roomName = m.name; this.setupPc(); }
        if (m.t === 'signal') {
          const d = m.data;
          if (d.sdp) { await this.pc.setRemoteDescription(d.sdp); const a = await this.pc.createAnswer(); await this.pc.setLocalDescription(a); J(this.ws, { t: 'signal', data: { sdp: this.pc.localDescription } }); }
          else if (d.cand) { try { await this.pc.addIceCandidate(d.cand); } catch {} }
        }
      };
      this._resolve = resolve; this._reject = reject;
      setTimeout(() => { if (!this.open) reject(new Error('Connection timed out. The host may be behind a strict firewall (a TURN relay is needed).')); }, 15000);
      J(this.ws, { t: 'join', code: code.toUpperCase().trim(), password, name });
    });
  }
  setupPc() {
    const pc = this.pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    pc.onicecandidate = (e) => { if (e.candidate) J(this.ws, { t: 'signal', data: { cand: e.candidate } }); };
    pc.onconnectionstatechange = () => { if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) this.closeWith('Connection to host lost.'); };
    pc.ondatachannel = (e) => {
      const ch = e.channel;
      if (ch.label === 'rel') this.rel = ch; else this.unrel = ch;
      ch.onmessage = (ev) => { let m; try { m = JSON.parse(ev.data); } catch { return; } this.h.onMessage(m); };
      ch.onopen = () => {
        if (!this.open && this.rel?.readyState === 'open' && this.unrel?.readyState === 'open') {
          this.open = true; this.h.onOpen?.(); this._resolve?.(); try { this.ws.close(); } catch {}
        }
      };
      ch.onclose = () => this.closeWith('Disconnected from host.');
    };
  }
  send(msg, reliable = true) {
    const ch = reliable ? this.rel : this.unrel;
    if (!ch || ch.readyState !== 'open') return;
    try { ch.send(JSON.stringify(msg)); } catch {}
  }
  closeWith(reason) { if (this._closed) return; this._closed = true; this.open = false; try { this.pc?.close(); } catch {} this.h.onClose?.(reason); }
  close() { this.closeWith('Left the room.'); try { this.ws?.close(); } catch {} }
}
