// Ashveil lobby server: public room list + WebRTC signaling relay.
// No gameplay traffic goes through here: once two players are introduced,
// they talk peer-to-peer over WebRTC data channels.
import http from 'node:http';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT || 8787);
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const rooms = new Map(); // code -> room
let nextPeer = 1;

function makeCode() {
  for (;;) {
    let c = '';
    for (let i = 0; i < 6; i++) c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    if (!rooms.has(c)) return c;
  }
}

function send(ws, msg) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
}

function publicRoom(r) {
  return {
    code: r.code, name: r.name, players: r.players, max: r.max,
    locked: !!r.password, meta: r.meta, flag: r.flag, created: r.created,
  };
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (req.url === '/rooms') {
    const list = [...rooms.values()].filter(r => r.public).map(publicRoom);
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(list));
  }
  if (req.url === '/health') { res.writeHead(200); return res.end('ok'); }
  res.writeHead(404); res.end();
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  ws.role = null; ws.room = null; ws.peer = null;

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }

    if (m.t === 'host') {
      const code = makeCode();
      const room = {
        code, host: ws, guests: new Map(),
        name: String(m.name || 'Ashveil Room').slice(0, 40),
        max: Math.max(1, Math.min(5, Number(m.max) || 5)),
        password: m.password ? String(m.password).slice(0, 32) : '',
        public: m.public !== false,
        meta: m.meta || {}, flag: String(m.flag || '').slice(0, 4),
        players: 1, created: Date.now(),
      };
      rooms.set(code, room);
      ws.role = 'host'; ws.room = room;
      send(ws, { t: 'hosted', code });
      return;
    }

    if (m.t === 'update' && ws.role === 'host') {
      const r = ws.room;
      if (typeof m.players === 'number') r.players = m.players;
      if (m.meta) r.meta = m.meta;
      if (typeof m.public === 'boolean') r.public = m.public;
      if (typeof m.password === 'string') r.password = m.password.slice(0, 32);
      if (m.max) r.max = Math.max(1, Math.min(5, Number(m.max)));
      return;
    }

    if (m.t === 'join') {
      const room = rooms.get(String(m.code || '').toUpperCase());
      if (!room) return send(ws, { t: 'error', msg: 'Room not found.' });
      if (room.password && room.password !== m.password) return send(ws, { t: 'error', msg: 'Wrong password.', needPassword: true });
      if (room.players >= room.max) return send(ws, { t: 'error', msg: 'Room is full.' });
      const peer = 'p' + (nextPeer++);
      ws.role = 'guest'; ws.room = room; ws.peer = peer;
      room.guests.set(peer, ws);
      send(ws, { t: 'joined', peer, code: room.code, name: room.name });
      send(room.host, { t: 'peer', peer, name: String(m.name || 'Player').slice(0, 20) });
      return;
    }

    if (m.t === 'signal') {
      const room = ws.room;
      if (!room) return;
      if (ws.role === 'host') send(room.guests.get(m.to), { t: 'signal', from: 'host', data: m.data });
      else if (ws.role === 'guest') send(room.host, { t: 'signal', from: ws.peer, data: m.data });
      return;
    }

    if (m.t === 'reject' && ws.role === 'host') {
      send(ws.room.guests.get(m.to), { t: 'error', msg: m.msg || 'Rejected by host.' });
      return;
    }
  });

  ws.on('close', () => {
    const room = ws.room;
    if (!room) return;
    if (ws.role === 'host') {
      for (const g of room.guests.values()) send(g, { t: 'error', msg: 'Host closed the room.' });
      rooms.delete(room.code);
    } else if (ws.role === 'guest') {
      room.guests.delete(ws.peer);
    }
  });
});

// Ping to keep connections alive behind proxies.
setInterval(() => { for (const c of wss.clients) { try { c.ping(); } catch {} } }, 25000);

server.listen(PORT, () => console.log(`[lobby] listening on :${PORT}  (rooms: http://localhost:${PORT}/rooms)`));
