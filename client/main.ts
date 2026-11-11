import { SKIN_COLORS } from '../shared/constants.js';
import { generateMap } from '../shared/mapgen.js';
import type { S2C } from '../shared/protocol.js';
import { sfx } from './audio.js';
import { Input, isTouch } from './input.js';
import { Net } from './net.js';
import { GameState } from './state.js';
import { GameRenderer } from './three/scene.js';
import { Hud } from './ui/hud.js';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');

// ---- start screen
let color = Number(localStorage.getItem('archers.color')) || SKIN_COLORS[Math.floor(Math.random() * SKIN_COLORS.length)];
const colorsBox = $('colors');
SKIN_COLORS.forEach((c) => {
  const i = document.createElement('i');
  i.style.background = hex(c); i.style.color = hex(c);
  if (c === color) i.classList.add('sel');
  i.onclick = () => { color = c; colorsBox.querySelectorAll('i').forEach((e) => e.classList.remove('sel')); i.classList.add('sel'); };
  colorsBox.appendChild(i);
});
const nameInput = $<HTMLInputElement>('nameInput');
nameInput.value = localStorage.getItem('archers.name') ?? '';
const playBtn = $<HTMLButtonElement>('playBtn');
const status = $('status');

let sessionToken = localStorage.getItem('archers.token') ?? '';
if (!sessionToken) {
  sessionToken = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  localStorage.setItem('archers.token', sessionToken);
}

// ---- game objects (created lazily after first click so WebGL init errors can be shown)
const map = generateMap();
const state = new GameState(map);
const input = new Input();
const hud = new Hud();
let net: Net | null = null;
let gfx: GameRenderer | null = null;
let running = false;
let reconnecting = false;

playBtn.onclick = () => void start();
nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') void start(); });

async function connectAndJoin(name: string) {
  const n = new Net();
  n.onMsg = onMsg;
  n.onClose = () => { void handleDisconnect(name); };
  await n.connect();
  net = n;
  n.send({ t: 'join', name, color, token: sessionToken });
}

async function handleDisconnect(name: string) {
  if (!running || reconnecting) return;
  reconnecting = true;
  hud.feed('🔄 网络波动，正在自动重连并恢复等级状态…');
  for (let attempt = 1; attempt <= 4; attempt++) {
    await new Promise((r) => setTimeout(r, 1000 * attempt));
    try {
      state.havePos = false;
      await connectAndJoin(name);
      reconnecting = false;
      return;
    } catch {
      // retry next attempt
    }
  }
  reconnecting = false;
  running = false; input.enabled = false;
  $('death').classList.add('hidden'); $('hud').classList.add('hidden'); $('touch').classList.add('hidden');
  $('start').classList.remove('hidden');
  playBtn.disabled = false;
  status.textContent = '连接已断开，点击重新进入可继承掉线前等级状态';
  state.players.clear(); state.monsters.clear(); state.projs.clear(); state.orbs.clear(); state.havePos = false;
}

async function start() {
  if (running) return;
  playBtn.disabled = true;
  status.textContent = '连接中…';
  sfx.unlock();
  const name = nameInput.value.trim() || '无名弓手';
  localStorage.setItem('archers.name', name);
  localStorage.setItem('archers.color', String(color));
  try {
    if (!gfx) gfx = new GameRenderer($('gl') as HTMLCanvasElement, $('overlay') as HTMLCanvasElement, state, isTouch);
    gfx.banner = (t) => hud.banner(t);
  } catch (e) {
    status.textContent = '你的浏览器不支持 WebGL，无法运行游戏';
    playBtn.disabled = false;
    return;
  }
  try {
    await connectAndJoin(name);
  } catch {
    status.textContent = '无法连接服务器，请稍后再试';
    playBtn.disabled = false;
  }
}

function onMsg(m: S2C) {
  switch (m.t) {
    case 'welcome':
      state.myId = m.id;
      running = true; input.enabled = true;
      $('start').classList.add('hidden');
      $('hud').classList.remove('hidden');
      if (isTouch) $('touch').classList.remove('hidden');
      break;
    case 'snap': {
      const wasDead = state.dead;
      state.apply(m);
      if (wasDead && !state.dead) { $('death').classList.add('hidden'); }
      break;
    }
    case 'died':
      $('killer').textContent = m.killer;
      $('kept').textContent = String(m.keptLevel);
      $('death').classList.remove('hidden');
      hud.clearCards();
      sfx.die();
      gfx?.addShake(16);
      break;
    case 'feed': hud.feed(m.text); break;
  }
}

// ---- input wiring
function pick(i: number) {
  const p = state.me?.pending;
  if (!p || !p[i] || !net) return;
  net.send({ t: 'pick', skill: p[i] });
  state.me!.pending = null; // optimistic; next snapshot confirms (and may offer the next one)
  hud.clearCards();
  sfx.pick();
}
hud.onPick = (skill) => {
  const i = state.me?.pending?.indexOf(skill) ?? -1;
  if (i >= 0) pick(i);
};
input.onPick = pick;
const respawn = () => { if (state.dead) net?.send({ t: 'respawn' }); };
input.onEnter = respawn;
$('respawnBtn').onclick = respawn;
input.onToggleMute = () => hud.feed(sfx.toggle() ? '🔇 已静音' : '🔊 声音已开启');

// ---- main loop
let last = performance.now();
let sendAcc = 0;
let lastAim = 0;
function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!gfx) return;

  if (running) {
    const mv = input.move();
    // aim
    if (isTouch) {
      if (input.aimVec.active) lastAim = Math.atan2(input.aimVec.y, input.aimVec.x);
      else if (Math.hypot(mv.x, mv.y) > 0.3) lastAim = Math.atan2(mv.y, mv.x);
    } else {
      const g = gfx.screenToGround(input.mouseX, input.mouseY);
      if (g) lastAim = Math.atan2(g.y - state.py, g.x - state.px);
    }
    state.localAim = lastAim;
    state.update(dt, state.dead ? { x: 0, y: 0 } : mv);

    sendAcc += dt;
    if (sendAcc >= 1 / 30) {
      sendAcc = 0;
      const dead = state.dead;
      const seq = state.recordInputSeq();
      net?.send({ t: 'input', seq, mx: dead ? 0 : mv.x, my: dead ? 0 : mv.y, aim: lastAim, fire: !dead && input.wantsFire() });
    }
    hud.update(state, net?.rtt ?? 0, gfx.fps);
  } else {
    // idle attract mode behind the start screen: slow orbit camera over the map
    state.update(dt, { x: 0, y: 0 });
  }
  gfx.render(dt);
}
requestAnimationFrame(frame);

// Instantiate the renderer right away so the start screen has a live 3D background.
try {
  gfx = new GameRenderer($('gl') as HTMLCanvasElement, $('overlay') as HTMLCanvasElement, state, isTouch);
  gfx.banner = (t) => hud.banner(t);
} catch {
  status.textContent = '你的浏览器不支持 WebGL';
}
