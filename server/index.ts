import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pack, unpack } from 'msgpackr';
import { WebSocketServer, type WebSocket } from 'ws';
import { MAP_SIZE, TICK_RATE } from '../shared/constants.js';
import { MAP_SEED } from '../shared/mapgen.js';
import type { C2S, S2C } from '../shared/protocol.js';
import { SKILL_BY_ID } from '../shared/skills.js';
import { World } from './game/World.js';

const PORT = Number(process.env.PORT ?? 8201);
const here = dirname(fileURLToPath(import.meta.url));
// dev (tsx): server/index.ts -> ../dist ; prod: dist-server/server/index.js -> ../../dist
const distCandidates = [join(here, '../dist'), join(here, '../../dist')];

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.ico': 'image/x-icon', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2',
};

async function findDist(): Promise<string | null> {
  for (const d of distCandidates) { try { if ((await stat(join(d, 'index.html'))).isFile()) return d; } catch { /* next */ } }
  return null;
}
const distDir = await findDist();

const world = new World();

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, players: world.players.size, humans: world.humans(), monsters: world.monsters.length, tickMs: +world.lastTickMs.toFixed(2) }));
    return;
  }
  if (!distDir) { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Archers server running. Run `npm run dev` for the client, or `npm run build` first.'); return; }
  let rel = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  if (rel.endsWith('/') || rel === '.') rel = join(rel, 'index.html');
  const file = join(distDir, rel);
  if (!file.startsWith(distDir)) { res.writeHead(403); res.end(); return; }
  try {
    const data = await readFile(file);
    const ext = extname(file);
    const cache = ext === '.html' ? 'no-cache' : 'public, max-age=3600';
    res.writeHead(200, { 'content-type': MIME[ext] ?? 'application/octet-stream', 'cache-control': cache });
    res.end(data);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }); res.end('Not found');
  }
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
server.on('upgrade', (req, socket, head) => {
  const path = new URL(req.url ?? '/', 'http://x').pathname;
  if (!path.endsWith('/ws')) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

const ipCounts = new Map<string, number>();

wss.on('connection', (ws: WebSocket, req) => {
  const ip = (req.headers['cf-connecting-ip'] as string) || (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.socket.remoteAddress || '?';
  const n = (ipCounts.get(ip) ?? 0) + 1;
  if (n > 8) { ws.close(1013, 'too many connections'); return; }
  ipCounts.set(ip, n);

  let playerId = 0;
  let alive = true;
  let msgs = 0;
  const rateTimer = setInterval(() => { msgs = 0; }, 1000);
  ws.on('pong', () => { alive = true; });
  const hb = setInterval(() => { if (!alive) { ws.terminate(); return; } alive = false; ws.ping(); }, 15000);

  const send = (m: S2C) => { if (ws.readyState === ws.OPEN && ws.bufferedAmount < 256 * 1024) ws.send(pack(m)); };

  ws.on('message', (raw: Buffer) => {
    if (++msgs > 120) return;
    let m: C2S;
    try { m = unpack(raw) as C2S; } catch { return; }
    if (!m || typeof m !== 'object') return;
    switch (m.t) {
      case 'join': {
        if (playerId) return;
        const p = world.addPlayer(String(m.name ?? ''), Number(m.color), send, typeof m.token === 'string' ? m.token : undefined);
        if (!p) { ws.close(1013, 'server full'); return; }
        playerId = p.id;
        send({ t: 'welcome', id: p.id, tickRate: TICK_RATE, mapSeed: MAP_SEED, mapSize: MAP_SIZE });
        break;
      }
      case 'input': {
        const p = world.players.get(playerId);
        if (!p) return;
        const mx = Number(m.mx), my = Number(m.my), aim = Number(m.aim);
        if (!Number.isFinite(mx) || !Number.isFinite(my) || !Number.isFinite(aim)) return;
        if (typeof m.seq === 'number' && Number.isFinite(m.seq)) p.ackSeq = m.seq;
        p.input = { mx: Math.max(-1, Math.min(1, mx)), my: Math.max(-1, Math.min(1, my)), aim, fire: !!m.fire };
        break;
      }
      case 'pick': if (playerId && m.skill in SKILL_BY_ID) world.pick(playerId, m.skill); break;
      case 'respawn': if (playerId) world.respawn(playerId); break;
      case 'ping': send({ t: 'pong', ts: Number(m.ts) || 0 }); break;
    }
  });

  ws.on('close', () => {
    clearInterval(hb); clearInterval(rateTimer);
    ipCounts.set(ip, Math.max(0, (ipCounts.get(ip) ?? 1) - 1));
    if (playerId) world.removePlayer(playerId);
  });
  ws.on('error', () => ws.terminate());
});

// Fixed-timestep loop with drift correction.
const stepMs = 1000 / TICK_RATE;
let next = performance.now();
setInterval(() => {
  const now = performance.now();
  let guard = 0;
  while (next <= now && guard++ < 5) { world.step(); next += stepMs; }
  if (guard >= 5) next = now;
}, 8);

server.listen(PORT, () => console.log(`[archers] listening on :${PORT} (static: ${distDir ?? 'none'})`));
