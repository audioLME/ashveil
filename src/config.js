// Global tunables. Most balance numbers live next to the systems they drive,
// these are the ones shared by sim, client and network.
export const VERSION = '0.1.0';
export const TICK_RATE = 30;           // LoL-style server tick
export const DT = 1 / TICK_RATE;
export const MAP_N = 220;              // nav grid cells (1 unit each)
export const HALF = MAP_N / 2;
export const WORLD_SEED = 7331;
export const MAX_PARTY = 5;
export const INTEREST_R = 46;          // snapshot culling radius per player
export const LEVEL_CAP = 30;
export const INTERP_DELAY_GUEST = 0.1; // seconds behind server for remote entities
export const INTERP_DELAY_HOST = DT * 1.2;
// Global movement pacing for champions and monsters alike (keeps chase/kite balance intact).
export const MOVE_SPEED_MULT = 0.85;
// World units/sec -> LoL-style displayed move speed (4.25 u/s shows as ~350).
export const MS_DISPLAY = 82;

// Party scaling (monster HP per extra player, shared XP bonus per member).
export const PARTY_HP_PER_PLAYER = 0.7;
export const PARTY_XP_PER_MEMBER = 0.1;

function lobbyDefault() {
  const q = new URLSearchParams(location.search).get('lobby');
  if (q) return q;
  const env = import.meta.env && import.meta.env.VITE_LOBBY_URL;
  if (env) return env;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${location.hostname || 'localhost'}:8787`;
}
export const LOBBY_WS = lobbyDefault();
export const LOBBY_HTTP = LOBBY_WS.replace(/^ws/, 'http');

export const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  // Add a TURN relay here for players behind strict NATs, e.g.
  // { urls: 'turn:your.turn.host:3478', username: 'u', credential: 'p' },
];
