import { PLAYER_RADIUS } from '../shared/constants.js';
import type { MapData } from '../shared/mapgen.js';
import { moveCircle, ObstacleGrid } from '../shared/physics.js';
import type { GameEvent, LeaderEntry, MonsterSnap, OrbSnap, PlayerSnap, ProjSnap, S2C, SelfSnap } from '../shared/protocol.js';
import { computeStats } from '../shared/skills.js';

type Snap = Extract<S2C, { t: 'snap' }>;

export interface PView extends PlayerSnap { rx: number; ry: number; raim: number; speed: number; seen: number; hitFlash: number }
export interface MView extends MonsterSnap { rx: number; ry: number; seen: number; hitFlash: number }
export interface ProjView extends ProjSnap { rx: number; ry: number; seen: number }
export interface OView extends OrbSnap { rx: number; ry: number; seen: number }

const lerpAngle = (a: number, b: number, t: number) => {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

export class GameState {
  myId = 0;
  me: SelfSnap | null = null;
  players = new Map<number, PView>();
  monsters = new Map<number, MView>();
  projs = new Map<number, ProjView>();
  orbs = new Map<number, OView>();
  lb: LeaderEntry[] = [];
  boss: Snap['boss'] = null;
  bossIn = 0;
  online = 1;
  humans = 1;
  bots = 0;
  tick = 0;
  tickPhase = 0;
  events: GameEvent[] = [];
  grid: ObstacleGrid;
  px = 0; py = 0;
  havePos = false;
  dead = false;
  localAim = 0;
  seq = 0;
  private predHistory: { seq: number; x: number; y: number }[] = [];
  private seenCounter = 0;
  private lastSnapAt = 0;
  private lastHp = 0;
  hurtFlash = 0;

  constructor(public map: MapData) { this.grid = new ObstacleGrid(map.obstacles); }

  recordInputSeq(): number {
    const s = ++this.seq;
    this.predHistory.push({ seq: s, x: this.px, y: this.py });
    if (this.predHistory.length > 90) this.predHistory.shift();
    return s;
  }

  /** Apply a server snapshot. */
  apply(s: Snap) {
    this.seenCounter++;
    const c = this.seenCounter;
    this.lastSnapAt = performance.now();
    this.tick = s.tick;
    if (!this.tickPhase) this.tickPhase = s.tick;
    this.me = s.you;
    this.lb = s.lb ?? this.lb;
    this.boss = s.boss;
    this.bossIn = s.bossIn;
    this.online = s.online;
    this.humans = s.humans ?? 1;
    this.bots = s.bots ?? Math.max(0, s.online - 1);
    this.events.push(...s.events);

    for (const p of s.players) {
      let v = this.players.get(p.id);
      if (!v) { v = { ...p, rx: p.x, ry: p.y, raim: p.aim, speed: 0, seen: c, hitFlash: 0 }; this.players.set(p.id, v); }
      else {
        if (p.hp < v.hp) v.hitFlash = 0.14;
        Object.assign(v, p);
        v.seen = c;
      }
    }
    for (const m of s.monsters) {
      let v = this.monsters.get(m.id);
      if (!v) { v = { ...m, rx: m.x, ry: m.y, seen: c, hitFlash: 0 }; this.monsters.set(m.id, v); }
      else { if (m.hp < v.hp) v.hitFlash = 0.12; Object.assign(v, m); v.seen = c; }
    }
    for (const p of s.projs) {
      let v = this.projs.get(p.id);
      if (!v) {
        v = { ...p, rx: p.x + p.vx * 0.025, ry: p.y + p.vy * 0.025, seen: c };
        this.projs.set(p.id, v);
      } else {
        v.rx += (p.x + p.vx * 0.03 - v.rx) * 0.45;
        v.ry += (p.y + p.vy * 0.03 - v.ry) * 0.45;
        Object.assign(v, p);
        v.seen = c;
      }
    }
    for (const o of s.orbs) {
      let v = this.orbs.get(o.id);
      if (!v) { v = { ...o, rx: o.x, ry: o.y, seen: c }; this.orbs.set(o.id, v); }
      else { Object.assign(v, o); v.seen = c; }
    }
    for (const [k, v] of this.players) if (v.seen !== c) this.players.delete(k);
    for (const [k, v] of this.monsters) if (v.seen !== c) this.monsters.delete(k);
    for (const [k, v] of this.projs) if (v.seen !== c) this.projs.delete(k);
    for (const [k, v] of this.orbs) if (v.seen !== c) this.orbs.delete(k);

    if (s.you) {
      if (!this.havePos) {
        this.px = s.you.x;
        this.py = s.you.y;
        this.havePos = true;
        this.predHistory.length = 0;
      } else {
        // Reconcile against historical predicted position at ackSeq so high-RTT snapshots never drag the player backward
        const ack = s.you.ackSeq ?? 0;
        let refX = this.px;
        let refY = this.py;
        if (ack > 0 && this.predHistory.length > 0) {
          while (this.predHistory.length > 1 && this.predHistory[0].seq < ack) this.predHistory.shift();
          const h = this.predHistory[0];
          if (h && h.seq === ack) { refX = h.x; refY = h.y; }
        }
        const ex = s.you.x - refX;
        const ey = s.you.y - refY;
        const err = Math.hypot(ex, ey);
        if (err > 200) {
          this.px = s.you.x;
          this.py = s.you.y;
          this.predHistory.length = 0;
        } else if (err > 14) {
          const cx = ex * 0.28;
          const cy = ey * 0.28;
          this.px += cx;
          this.py += cy;
          for (const h of this.predHistory) { h.x += cx; h.y += cy; }
        }
      }
      if (this.lastHp && s.you.hp < this.lastHp - 0.5) {
        this.hurtFlash = Math.min(1, (this.lastHp - s.you.hp) / 30 + 0.25);
      }
      this.lastHp = s.you.hp;
      this.dead = false;
    }
    const mine = this.players.get(this.myId);
    if (mine) this.dead = mine.dead;
  }

  /** Per-frame: predict my movement and ease all remote entities toward their latest snapshot. */
  update(dt: number, move: { x: number; y: number }) {
    const k = 1 - Math.exp(-15 * dt);
    const stats = computeStats(this.me?.skills ?? {});
    const alive = !!this.me && !this.dead;
    const meView = this.players.get(this.myId);
    const slowMul = meView?.frost ? 0.7 : 1;
    if (alive && this.havePos) {
      const pos = { x: this.px, y: this.py };
      const sp = stats.speed * slowMul * dt;
      moveCircle(pos, PLAYER_RADIUS, move.x * sp, move.y * sp, this.grid);
      this.px = pos.x;
      this.py = pos.y;
    }
    this.tickPhase += dt * 30;
    if (Math.abs(this.tickPhase - this.tick) > 10) this.tickPhase = this.tick;
    else this.tickPhase += (this.tick - this.tickPhase) * 0.02;

    for (const p of this.players.values()) {
      const ox = p.rx, oy = p.ry;
      if (p.id === this.myId && this.havePos) { p.rx = this.px; p.ry = this.py; }
      else { p.rx += (p.x - p.rx) * k; p.ry += (p.y - p.ry) * k; }
      p.speed = Math.hypot(p.rx - ox, p.ry - oy) / Math.max(dt, 0.001);
      p.raim = p.id === this.myId ? this.localAim : lerpAngle(p.raim, p.aim, 1 - Math.exp(-20 * dt));
      if (p.hitFlash > 0) p.hitFlash -= dt;
    }
    for (const m of this.monsters.values()) {
      m.rx += (m.x - m.rx) * k;
      m.ry += (m.y - m.ry) * k;
      if (m.hitFlash > 0) m.hitFlash -= dt;
    }
    for (const p of this.projs.values()) {
      p.rx += p.vx * dt;
      p.ry += p.vy * dt;
    }
    for (const o of this.orbs.values()) {
      o.rx += (o.x - o.rx) * k;
      o.ry += (o.y - o.ry) * k;
    }
    if (this.hurtFlash > 0) this.hurtFlash -= dt * 2.2;
  }

  get self(): PView | undefined { return this.players.get(this.myId); }
}
