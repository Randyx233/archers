/* Headless load test: N fake clients move + shoot randomly. Usage: npm run bots -- --count 10 --secs 60 [--url ws://localhost:8201/ws] */
import { pack, unpack } from 'msgpackr';
import WebSocket from 'ws';
import type { C2S, S2C } from '../shared/protocol.js';

const args = process.argv.slice(2);
const arg = (k: string, d: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const COUNT = Number(arg('count', '10'));
const SECS = Number(arg('secs', '30'));
const URL = arg('url', 'ws://localhost:8201/ws');

let bytes = 0, snaps = 0, levelUps = 0, deaths = 0, connected = 0, errors = 0;

function client(i: number) {
  const ws = new WebSocket(URL);
  let aim = Math.random() * 6.28, mx = 0, my = 0;
  const send = (m: C2S) => ws.readyState === ws.OPEN && ws.send(pack(m));
  ws.on('open', () => { connected++; send({ t: 'join', name: `bot${i}`, color: 0x4cc9f0 }); });
  ws.on('error', () => errors++);
  ws.on('message', (raw: Buffer) => {
    bytes += raw.length;
    const m = unpack(raw) as S2C;
    if (m.t === 'snap') {
      snaps++;
      if (m.you?.pending) { levelUps++; send({ t: 'pick', skill: m.you.pending[0] }); }
      const near = m.monsters[0];
      if (near && m.you) aim = Math.atan2(near.y - m.you.y, near.x - m.you.x);
    } else if (m.t === 'died') { deaths++; send({ t: 'respawn' }); }
  });
  const timer = setInterval(() => {
    if (Math.random() < 0.05) { const a = Math.random() * 6.28; mx = Math.cos(a); my = Math.sin(a); }
    send({ t: 'input', mx, my, aim, fire: true });
  }, 33);
  ws.on('close', () => clearInterval(timer));
  return ws;
}

const sockets = Array.from({ length: COUNT }, (_, i) => client(i));
const start = Date.now();
const rep = setInterval(async () => {
  const el = (Date.now() - start) / 1000;
  let health = '';
  try { health = JSON.stringify(await (await fetch(URL.replace('ws', 'http').replace(/\/ws$/, '/health'))).json()); } catch { /* ignore */ }
  console.log(`t=${el.toFixed(0)}s connected=${connected} snaps/s=${(snaps / el).toFixed(0)} KB/s/client=${(bytes / el / 1024 / Math.max(1, COUNT)).toFixed(1)} levelUps=${levelUps} deaths=${deaths} err=${errors} health=${health}`);
  if (el >= SECS) { clearInterval(rep); sockets.forEach((s) => s.close()); setTimeout(() => process.exit(0), 300); }
}, 5000);
