import {
  ARROW_RADIUS, BOSS_FIRST, BOSS_INTERVAL, HEART_SPAWN_INTERVAL, KILL_XP_STEAL, MAP_HALF, MAP_SIZE,
  MAX_ELITES, MAX_GROUND_CRYSTALS, MAX_GROUND_HEARTS, MAX_MONSTERS, MAX_NAME_LEN, MAX_PLAYERS, MIN_POPULATION,
  PLAYER_RADIUS, RESPAWN_LEVEL_KEEP, SKIN_COLORS, SNAPSHOT_EVERY, SPAWN_PROTECT, TICK_DT, TICK_RATE, VIEW_RADIUS,
  expToNext, playerKillXp,
} from '../../shared/constants.js';
import { generateMap, MAP_SEED, type MapData } from '../../shared/mapgen.js';
import { canSeeInBush, getBushId, hitObstacle, moveCircle, ObstacleGrid, wallNormal } from '../../shared/physics.js';
import {
  MONSTER_TYPES, type GameEvent, type LeaderEntry, type MonsterSnap, type MonsterType, type OrbSnap, type PlayerSnap, type ProjSnap, type S2C,
  type SelfSnap,
} from '../../shared/protocol.js';
import { computeStats, rollSkillChoices, type PlayerStats, type SkillId } from '../../shared/skills.js';
import { BotBrain } from './Bot.js';
import { MONSTER_DEFS } from './monsters.js';
import { SpatialHash } from './SpatialHash.js';

let nextId = 1;
const newId = () => nextId++;

const ELITE_NAMES: Record<MonsterType, string> = {
  slime: '剧毒史莱姆王',
  bat: '血翼蝠王',
  golem: '裂地石魔统领',
  skeleton: '骷髅神射队长',
  boss: '世界魔王',
};

export interface Ent {
  id: number;
  x: number;
  y: number;
  r: number;
  hp: number;
  maxHp: number;
  dead: boolean;
  burnT: number;
  burnDps: number;
  burnOwner: Player | null;
  slowT: number;
  slowMul: number;
}

export class Player implements Ent {
  id = newId();
  x = 0; y = 0; r = PLAYER_RADIUS;
  hp = 100; maxHp = 100; dead = false;
  burnT = 0; burnDps = 0; burnOwner: Player | null = null; slowT = 0; slowMul = 1;
  aim = 0;
  ackSeq = 0;
  input = { mx: 0, my: 0, aim: 0, fire: false };
  level = 1; exp = 0; score = 0; kills = 0;
  skillOrder: SkillId[] = [];
  stacks: Partial<Record<SkillId, number>> = {};
  stats: PlayerStats = computeStats({});
  offer: SkillId[] | null = null;
  queued = 0;
  fireCd = 0;
  burstLeft = 0;
  burstTimer = 0;
  petCd = 0.8;
  exposedT = 0;
  protectT = SPAWN_PROTECT;
  shieldCd = 0; shieldReady = false;
  bushId = -1;
  hidden = false;
  token = '';
  brain: BotBrain | null = null;
  send: ((m: S2C) => void) | null = null;
  constructor(public name: string, public color: number, public bot: boolean) {}
}

export class Monster implements Ent {
  id = newId();
  r: number; hp: number; maxHp: number; dead = false;
  burnT = 0; burnDps = 0; burnOwner: Player | null = null; slowT = 0; slowMul = 1;
  a = 0; atkCd = Math.random(); phase = 0; contactCd = 0; xpMul: number; dmgMul: number;
  bushId = -1;
  skillCd = 2.6 + Math.random() * 2.2;
  skillPhase = 0;
  dashT = 0;
  dashVx = 0;
  dashVy = 0;
  constructor(public type: MonsterType, public x: number, public y: number, public tier: number, hpScale = 1, public elite = false) {
    const d = MONSTER_DEFS[type];
    const isE = elite && type !== 'boss';
    this.r = isE ? Math.round(d.r * 1.55) : d.r;
    this.maxHp = this.hp = Math.round(d.hp * tier * hpScale * (isE ? 4.2 : 1));
    this.xpMul = tier * (isE ? 5.0 : 1);
    this.dmgMul = (0.8 + tier * 0.28) * (isE ? 1.35 : 1);
  }
}

interface Proj {
  id: number; x: number; y: number; vx: number; vy: number; r: number; dmg: number; owner: Player | null; hostile: boolean;
  life: number; pierce: number; bounce: number; homing: number; scale: number;
  fire: number; frost: number; bomb: number; elem: number; hit: Set<number>; lifesteal: number; critChance: number; critMult: number;
}

export interface Orb {
  id: number;
  x: number;
  y: number;
  v: number;
  life: number;
  kind: 0 | 1 | 2; // 0 = blue crystal, 1 = large gem, 2 = red HP heart
  wild: boolean;
}

const BOT_NAMES = ['奖杯给你摸', '跃起动力', '相原凉', 'DanielO', 'Luna', '阿杰', '大白', 'Mika', 'Nova', '小鹿', 'Zed', '咸鱼', 'Echo', 'Rex', '阿狸', 'Pixel', 'Momo', 'Ace'];

const rand = Math.random;

interface DelayedAction {
  t: number;
  run: () => void;
}

interface SavedSession {
  savedAt: number;
  level: number;
  exp: number;
  score: number;
  kills: number;
  skillOrder: SkillId[];
  stacks: Partial<Record<SkillId, number>>;
  offer: SkillId[] | null;
  queued: number;
  x: number;
  y: number;
  hp: number;
  dead: boolean;
}

const SESSION_TTL_MS = 10 * 60 * 1000; // 10 minutes grace window to reconnect and inherit state

export class World {
  map: MapData = generateMap(MAP_SEED);
  grid = new ObstacleGrid(this.map.obstacles);
  players = new Map<number, Player>();
  monsters: Monster[] = [];
  projs: Proj[] = [];
  orbs: Orb[] = [];
  tick = 0;
  events: GameEvent[] = [];
  feeds: string[] = [];
  bossTimer = BOSS_FIRST;
  boss: Monster | null = null;
  bossWave = 0;
  private delayed: DelayedAction[] = [];
  private savedSessions = new Map<string, SavedSession>();
  private mHash = new SpatialHash<Monster>(220);
  private pHash = new SpatialHash<Player>(220);
  private oHash = new SpatialHash<Orb>(200);
  private lb: LeaderEntry[] = [];
  private botNameIdx = Math.floor(rand() * BOT_NAMES.length);
  private spawnAcc = 0;
  private crystalAcc = 0;
  private heartTimer = 22; // first heart spawns after ~22s, then every 35-48s (1-2 per min)
  private popTimer = 0;
  public lastTickMs = 0;

  constructor() {
    // Seed initial wild XP crystals on the arena floor
    for (let i = 0; i < MAX_GROUND_CRYSTALS; i++) this.spawnWildCrystal();
    this.spawnHeart();
  }

  humans() { let n = 0; for (const p of this.players.values()) if (!p.bot) n++; return n; }
  bots() { let n = 0; for (const p of this.players.values()) if (p.bot) n++; return n; }

  private savePlayerSession(p: Player) {
    if (p.bot || !p.token) return;
    // Prune expired sessions
    const now = Date.now();
    for (const [k, v] of this.savedSessions) {
      if (now - v.savedAt > SESSION_TTL_MS) this.savedSessions.delete(k);
    }
    this.savedSessions.set(p.token, {
      savedAt: now,
      level: p.level,
      exp: p.exp,
      score: p.score,
      kills: p.kills,
      skillOrder: [...p.skillOrder],
      stacks: { ...p.stacks },
      offer: p.offer ? [...p.offer] : null,
      queued: p.queued,
      x: p.x,
      y: p.y,
      hp: p.hp,
      dead: p.dead,
    });
  }

  // ---------- lifecycle ----------
  addPlayer(name: string, color: number, send: (m: S2C) => void, token?: string): Player | null {
    const cleanToken = token ? token.trim().slice(0, 64) : '';
    // If previous socket with same token is still lingering, save and replace it
    if (cleanToken) {
      for (const old of this.players.values()) {
        if (!old.bot && old.token === cleanToken) {
          this.savePlayerSession(old);
          this.players.delete(old.id);
          break;
        }
      }
    }
    if (this.humans() >= MAX_PLAYERS) return null;
    if (this.players.size >= MAX_PLAYERS) this.removeOneBot();
    const clean = name.replace(/[\u0000-\u001f<>&"']/g, '').trim().slice(0, MAX_NAME_LEN) || '无名弓手';
    const p = new Player(clean, SKIN_COLORS.includes(color) ? color : SKIN_COLORS[Math.floor(rand() * SKIN_COLORS.length)], false);
    p.send = send;
    p.token = cleanToken;

    const saved = cleanToken ? this.savedSessions.get(cleanToken) : undefined;
    if (saved && Date.now() - saved.savedAt <= SESSION_TTL_MS) {
      this.savedSessions.delete(cleanToken);
      if (saved.dead) {
        // Disconnected while dead -> apply standard respawn level keep
        const keptLevel = Math.max(1, Math.floor(saved.level * RESPAWN_LEVEL_KEEP));
        p.level = keptLevel;
        p.exp = 0;
        p.score = Math.floor(saved.score * 0.5);
        p.kills = saved.kills;
        p.skillOrder = saved.skillOrder.slice(0, Math.max(0, keptLevel - 1));
        p.stacks = {};
        for (const s of p.skillOrder) p.stacks[s] = (p.stacks[s] ?? 0) + 1;
        this.spawnPlayer(p);
      } else {
        // Disconnected while alive -> inherit 100% of pre-disconnect level, skills, score, and position!
        p.level = saved.level;
        p.exp = saved.exp;
        p.score = saved.score;
        p.kills = saved.kills;
        p.skillOrder = [...saved.skillOrder];
        p.stacks = { ...saved.stacks };
        this.spawnPlayer(p);
        if (!hitObstacle(saved.x, saved.y, p.r + 4, this.grid)) {
          p.x = saved.x;
          p.y = saved.y;
          p.bushId = getBushId(p.x, p.y, this.map.bushes);
          p.hidden = p.bushId >= 0;
        }
        p.hp = Math.max(Math.round(p.maxHp * 0.35), Math.min(p.maxHp, saved.hp));
        p.offer = saved.offer;
        p.queued = saved.queued;
        this.nextOffer(p);
      }
      this.players.set(p.id, p);
      const wantBots = Math.max(0, MIN_POPULATION - this.humans());
      while (this.bots() > wantBots) this.removeOneBot();
      this.feeds.push(`🔄 ${p.name} 重连回到了竞技场 (LV.${p.level})`);
      return p;
    }

    this.spawnPlayer(p);
    this.players.set(p.id, p);
    // Immediately reduce bots when a real human joins
    const wantBots = Math.max(0, MIN_POPULATION - this.humans());
    while (this.bots() > wantBots) this.removeOneBot();
    this.feeds.push(`👤 ${p.name} 加入了竞技场`);
    return p;
  }

  removePlayer(id: number) {
    const p = this.players.get(id);
    if (!p) return;
    this.savePlayerSession(p);
    this.players.delete(id);
    if (!p.bot) this.feeds.push(`${p.name} 暂离了竞技场`);
  }

  private removeOneBot() {
    for (const p of this.players.values()) if (p.bot) { this.players.delete(p.id); return; }
  }

  private addBot() {
    const name = BOT_NAMES[this.botNameIdx++ % BOT_NAMES.length];
    const p = new Player(name, SKIN_COLORS[Math.floor(rand() * SKIN_COLORS.length)], true);
    p.brain = new BotBrain();
    this.spawnPlayer(p);
    this.players.set(p.id, p);
  }

  private findFreeSpot(minFromCenter: number, pad = 48): { x: number; y: number } {
    for (let i = 0; i < 50; i++) {
      const x = (rand() * 2 - 1) * (MAP_HALF - 160);
      const y = (rand() * 2 - 1) * (MAP_HALF - 160);
      if (Math.hypot(x, y) < minFromCenter) continue;
      if (hitObstacle(x, y, pad, this.grid)) continue;
      let ok = true;
      for (const o of this.players.values()) if (!o.dead && Math.hypot(o.x - x, o.y - y) < 380) { ok = false; break; }
      if (ok) return { x, y };
    }
    for (let i = 0; i < 40; i++) {
      const x = (rand() * 2 - 1) * (MAP_HALF - 140);
      const y = (rand() * 2 - 1) * (MAP_HALF - 140);
      if (!hitObstacle(x, y, pad, this.grid)) return { x, y };
    }
    return { x: 0, y: -420 };
  }

  private applyStats(p: Player, healDelta = false) {
    const oldMax = p.maxHp;
    p.stats = computeStats(p.stacks);
    p.maxHp = p.stats.maxHp;
    if (healDelta && p.maxHp > oldMax) p.hp += p.maxHp - oldMax;
    p.hp = Math.max(1, Math.min(p.hp, p.maxHp));
    p.shieldReady = p.stats.shield > 0 ? p.shieldReady || p.shieldCd <= 0 : false;
  }

  private spawnPlayer(p: Player) {
    const s = this.findFreeSpot(480);
    p.x = s.x; p.y = s.y;
    p.dead = false;
    p.protectT = SPAWN_PROTECT;
    p.burnT = 0; p.slowT = 0;
    p.burstLeft = 0;
    this.applyStats(p);
    p.hp = p.maxHp;
    p.shieldCd = 0; p.shieldReady = p.stats.shield > 0;
    p.offer = null;
    p.bushId = getBushId(p.x, p.y, this.map.bushes);
    p.hidden = p.bushId >= 0;
  }

  respawn(id: number) {
    const p = this.players.get(id);
    if (!p || !p.dead) return;
    const keptLevel = Math.max(1, Math.floor(p.level * RESPAWN_LEVEL_KEEP));
    p.level = keptLevel; p.exp = 0; p.score = Math.floor(p.score * 0.5); p.queued = 0;
    const keep = p.skillOrder.slice(0, Math.max(0, keptLevel - 1));
    p.skillOrder = keep;
    p.stacks = {};
    for (const s of keep) p.stacks[s] = (p.stacks[s] ?? 0) + 1;
    this.spawnPlayer(p);
  }

  pick(id: number, skill: SkillId) {
    const p = this.players.get(id);
    if (!p || !p.offer || !p.offer.includes(skill)) return;
    p.stacks[skill] = (p.stacks[skill] ?? 0) + 1;
    p.skillOrder.push(skill);
    p.offer = null;
    this.applyStats(p, true);
    if (skill === 'shield') p.shieldReady = true;
    this.nextOffer(p);
  }

  private nextOffer(p: Player) {
    if (p.offer || p.queued <= 0) return;
    const choices = rollSkillChoices(p.stacks, p.level, rand, 3);
    p.queued--;
    if (choices.length === 0) { p.hp = p.maxHp; this.nextOffer(p); return; }
    p.offer = choices;
  }

  private gainExp(p: Player, amount: number) {
    p.exp += amount;
    p.score += amount;
    while (p.exp >= expToNext(p.level)) {
      p.exp -= expToNext(p.level);
      p.level++;
      p.queued++;
      p.hp = Math.min(p.maxHp, p.hp + p.maxHp * 0.22);
      this.events.push({ k: 'level', x: p.x, y: p.y, a: p.id });
    }
    this.nextOffer(p);
  }

  // ---------- crystals, hearts & monster spawning ----------
  private dropOrbs(x: number, y: number, total: number, maxOrbs = 4) {
    const n = Math.max(1, Math.min(maxOrbs, Math.round(total / 12)));
    const each = Math.max(2, Math.round(total / n));
    for (let i = 0; i < n; i++) {
      const a = rand() * Math.PI * 2, d = rand() * 34;
      const ox = Math.max(-MAP_HALF + 40, Math.min(MAP_HALF - 40, x + Math.cos(a) * d));
      const oy = Math.max(-MAP_HALF + 40, Math.min(MAP_HALF - 40, y + Math.sin(a) * d));
      this.orbs.push({ id: newId(), x: ox, y: oy, v: each, life: 65, kind: each >= 22 ? 1 : 0, wild: false });
    }
    if (this.orbs.length > 400) this.orbs.splice(0, this.orbs.length - 400);
  }

  private spawnWildCrystal() {
    for (let i = 0; i < 20; i++) {
      const x = (rand() * 2 - 1) * (MAP_HALF - 100);
      const y = (rand() * 2 - 1) * (MAP_HALF - 100);
      if (hitObstacle(x, y, 22, this.grid)) continue;
      const big = rand() < 0.18;
      this.orbs.push({ id: newId(), x, y, v: big ? 26 : 10, life: 600, kind: big ? 1 : 0, wild: true });
      return;
    }
  }

  private spawnHeart() {
    for (let i = 0; i < 25; i++) {
      const x = (rand() * 2 - 1) * (MAP_HALF - 140);
      const y = (rand() * 2 - 1) * (MAP_HALF - 140);
      if (hitObstacle(x, y, 26, this.grid)) continue;
      this.orbs.push({ id: newId(), x, y, v: 35, life: 240, kind: 2, wild: true });
      return;
    }
  }

  private updateGroundPickups(dt: number) {
    let wildCrystals = 0;
    let hearts = 0;
    for (const o of this.orbs) {
      if (o.life <= 0) continue;
      if (o.kind === 2) hearts++;
      else if (o.wild) wildCrystals++;
    }
    // Maintain up to MAX_GROUND_CRYSTALS (30) wild XP crystals
    if (wildCrystals < MAX_GROUND_CRYSTALS) {
      this.crystalAcc += dt * 1.6;
      while (this.crystalAcc >= 1 && wildCrystals < MAX_GROUND_CRYSTALS) {
        this.crystalAcc -= 1;
        this.spawnWildCrystal();
        wildCrystals++;
      }
    }
    // Spawn 1-2 HP hearts per minute (every ~35-48s), max 3 on map
    this.heartTimer -= dt;
    if (this.heartTimer <= 0) {
      this.heartTimer = HEART_SPAWN_INTERVAL * (0.82 + rand() * 0.36);
      if (hearts < MAX_GROUND_HEARTS) this.spawnHeart();
    }
  }

  private pickMonsterType(dist: number): MonsterType {
    const depth = 1 - Math.min(1, dist / MAP_HALF);
    const r = rand();
    if (depth > 0.55 && r < 0.18) return 'golem';
    if (depth > 0.3 && r < 0.38) return 'skeleton';
    if (r < 0.52) return 'slime';
    if (r < 0.78) return 'bat';
    return depth > 0.2 ? 'skeleton' : 'slime';
  }

  private updateSpawns(dt: number) {
    const alive: Player[] = [];
    for (const p of this.players.values()) if (!p.dead) alive.push(p);
    if (alive.length === 0) return;

    let regularCount = 0;
    let eliteCount = 0;
    for (const m of this.monsters) {
      if (m.dead || m.type === 'boss') continue;
      regularCount++;
      if (m.elite) eliteCount++;
    }

    const wanted = Math.min(MAX_MONSTERS, 55 + alive.length * 10);
    const wantedElites = Math.min(MAX_ELITES, 3 + Math.floor(alive.length * 0.8));
    if (regularCount >= wanted || regularCount >= MAX_MONSTERS) return;

    this.spawnAcc += dt * 11;
    let budget = Math.floor(this.spawnAcc);
    this.spawnAcc -= budget;
    let cur = regularCount;
    while (budget-- > 0 && cur < wanted && cur < MAX_MONSTERS) {
      const p = alive[Math.floor(rand() * alive.length)];
      const a = rand() * Math.PI * 2, d = 520 + rand() * 620;
      const x = Math.max(-MAP_HALF + 80, Math.min(MAP_HALF - 80, p.x + Math.cos(a) * d));
      const y = Math.max(-MAP_HALF + 80, Math.min(MAP_HALF - 80, p.y + Math.sin(a) * d));
      if (hitObstacle(x, y, 52, this.grid)) continue;
      const dist = Math.hypot(x, y);
      const tier = 1 + (1 - Math.min(1, dist / MAP_HALF)) * 1.3;
      const type = this.pickMonsterType(dist);
      const makeElite = eliteCount < wantedElites && rand() < 0.25;
      const m = new Monster(type, x, y, tier, 1, makeElite);
      m.bushId = getBushId(m.x, m.y, this.map.bushes);
      this.monsters.push(m);
      if (makeElite) eliteCount++;
      cur++;
    }
  }

  private spawnBoss() {
    if (this.boss && !this.boss.dead) return;
    this.bossWave++;
    const alive = [...this.players.values()].filter((p) => !p.dead).length;
    const hpScale = (1 + alive * 0.25) * (1 + (this.bossWave - 1) * 0.2);
    const boss = new Monster('boss', 0, 0, 1, hpScale, false);
    this.monsters.push(boss);
    this.boss = boss;
    this.bossTimer = BOSS_INTERVAL;
    this.events.push({ k: 'boss', x: 0, y: 0, text: '世界 Boss 降临中央竞技场！' });
    this.feeds.push(`⚠ 世界 Boss (第${this.bossWave}波) 降临中央竞技场！击败掉落满地蓝钻`);
  }

  // ---------- combat ----------
  private fireVolley(p: Player, aim: number) {
    const s = p.stats;
    const dirs: { a: number; off: number }[] = [];

    // 1. Forward parallel arrows (前方箭+1)
    const fwd = 1 + s.extraForward;
    for (let i = 0; i < fwd; i++) {
      dirs.push({ a: aim, off: (i - (fwd - 1) / 2) * 14 });
    }
    // 2. Spread fan arrows (分裂箭: multi-angle fan)
    for (let k = 1; k <= s.spread; k++) {
      const angle = k * 0.24; // ~14°, 28°, 42°
      dirs.push({ a: aim + angle, off: 0 }, { a: aim - angle, off: 0 });
    }
    // 3. Rear arrows (前后箭)
    for (let k = 0; k < s.rear; k++) {
      dirs.push({ a: aim + Math.PI, off: (k - (s.rear - 1) / 2) * 14 });
    }
    // 4. Side 90° arrows (左右侧箭)
    for (let k = 0; k < s.side; k++) {
      const off = (k - (s.side - 1) / 2) * 14;
      dirs.push({ a: aim + Math.PI / 2, off }, { a: aim - Math.PI / 2, off });
    }

    const elem = s.bomb ? 4 : s.frost ? 2 : s.fire ? 1 : 0;
    const life = s.arrowRange / s.arrowSpeed;
    for (const d of dirs) {
      const px = -Math.sin(d.a) * d.off, py = Math.cos(d.a) * d.off;
      this.projs.push({
        id: newId(),
        x: p.x + Math.cos(d.a) * 24 + px,
        y: p.y + Math.sin(d.a) * 24 + py,
        vx: Math.cos(d.a) * s.arrowSpeed,
        vy: Math.sin(d.a) * s.arrowSpeed,
        r: ARROW_RADIUS * s.arrowScale,
        dmg: s.damage,
        owner: p,
        hostile: false,
        life,
        pierce: s.pierce,
        bounce: s.bounce,
        homing: s.homing,
        scale: s.arrowScale,
        fire: s.fire,
        frost: s.frost,
        bomb: s.bomb,
        elem,
        hit: new Set(),
        lifesteal: s.lifesteal,
        critChance: s.critChance,
        critMult: s.critMult,
      });
    }
    this.events.push({ k: 'shot', x: p.x, y: p.y, a: aim, v: p.id });
  }

  private firePetBolt(p: Player, target: Ent) {
    const s = p.stats;
    const ox = p.x + Math.cos(p.aim - 1.2) * 28;
    const oy = p.y + Math.sin(p.aim - 1.2) * 28;
    const a = Math.atan2(target.y - oy, target.x - ox);
    const sp = 700;
    this.projs.push({
      id: newId(), x: ox, y: oy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
      r: 6, dmg: s.damage * (0.42 + 0.14 * s.pet), owner: p, hostile: false, life: 0.78,
      pierce: 0, bounce: 0, homing: 0.35, scale: 0.78, fire: 0, frost: 0, bomb: 0, elem: 3,
      hit: new Set(), lifesteal: 0, critChance: s.critChance, critMult: s.critMult,
    });
  }

  private enemyBullet(x: number, y: number, a: number, dmg: number, speed = 350, r = 9, life = 2.1) {
    this.projs.push({
      id: newId(), x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, r, dmg, owner: null, hostile: true, life, pierce: 0, bounce: 0,
      homing: 0, scale: 1, fire: 0, frost: 0, bomb: 0, elem: 0, hit: new Set(), lifesteal: 0, critChance: 0, critMult: 1,
    });
  }

  /** Apply damage. Returns actual damage dealt (0 if absorbed). */
  damage(target: Ent, amount: number, src: Player | null, crit = false, silent = false): number {
    if (target.dead) return 0;
    const isPlayer = target instanceof Player;
    if (isPlayer) {
      const tp = target as Player;
      if (tp.protectT > 0) return 0;
      if (src && src === tp) return 0;
      if (tp.shieldReady) {
        tp.shieldReady = false;
        tp.shieldCd = Math.max(4, 12 - tp.stats.shield * 2.5);
        this.events.push({ k: 'shieldbreak', x: tp.x, y: tp.y });
        return 0;
      }
    }
    target.hp -= amount;
    if (!silent) this.events.push({ k: 'hit', x: target.x, y: target.y - 20, v: Math.round(amount), crit });
    if (src && src.stats.lifesteal > 0 && !src.dead) {
      src.hp = Math.min(src.maxHp, src.hp + amount * src.stats.lifesteal);
    }
    if (target.hp <= 0) this.kill(target, src);
    return amount;
  }

  private kill(t: Ent, killer: Player | null) {
    if (t.dead) return;
    t.dead = true;
    if (t instanceof Monster) {
      const d = MONSTER_DEFS[t.type];
      const total = d.xp * t.xpMul;
      this.events.push({ k: 'kill', x: t.x, y: t.y, a: MONSTER_TYPES.indexOf(t.type), r: t.r });
      if (t.type === 'boss') {
        this.dropOrbs(t.x, t.y, total, 28);
        for (let i = 0; i < 16; i++) this.dropOrbs(t.x + (rand() - 0.5) * 600, t.y + (rand() - 0.5) * 600, 45, 1);
        this.orbs.push({ id: newId(), x: t.x, y: t.y, v: 50, life: 240, kind: 2, wild: false });
        this.boss = null;
        this.bossTimer = BOSS_INTERVAL;
        this.events.push({ k: 'bossdead', x: t.x, y: t.y });
        this.feeds.push(`🏆 ${killer?.name ?? '无名氏'} 击败了世界 Boss！(${BOSS_INTERVAL}秒后再次刷新)`);
      } else if (t.elite) {
        this.dropOrbs(t.x, t.y, total, 7);
        if (rand() < 0.45) {
          this.orbs.push({ id: newId(), x: t.x, y: t.y, v: 38, life: 180, kind: 2, wild: false });
        }
        if (killer) {
          this.feeds.push(`⚡ ${killer.name} 击败了【精英·${ELITE_NAMES[t.type]}】`);
        }
      } else {
        this.dropOrbs(t.x, t.y, total, t.type === 'golem' ? 6 : 2);
      }
    } else if (t instanceof Player) {
      const total = playerKillXp(t.level, t.exp);
      this.dropOrbs(t.x, t.y, total * 0.7, 10);
      if (killer && killer !== t) {
        killer.kills++;
        this.gainExp(killer, Math.round(total * KILL_XP_STEAL));
        this.feeds.push(`${killer.name} 击败了 ${t.name}`);
      } else {
        this.feeds.push(`${t.name} 倒下了`);
      }
      this.events.push({ k: 'kill', x: t.x, y: t.y, a: 99, r: t.r });
      t.offer = null; t.queued = 0;
      t.send?.({ t: 'died', killer: killer?.name ?? '怪物', keptLevel: Math.max(1, Math.floor(t.level * RESPAWN_LEVEL_KEEP)) });
      if (t.bot) t.brain!.respawnIn = 2 + rand() * 3;
    }
  }

  private applyOnHit(p: Player, pr: Proj, target: Ent, dmg: number) {
    if (pr.fire > 0) {
      target.burnT = 3;
      target.burnDps = Math.max(target.burnDps, pr.dmg * 0.25 * pr.fire);
      target.burnOwner = p;
    }
    if (pr.frost > 0) {
      target.slowT = 2.5;
      target.slowMul = Math.max(0.38, 1 - 0.3 * pr.frost);
    }
    if (pr.bomb > 0) {
      const radius = 68 + pr.bomb * 28;
      this.events.push({ k: 'explode', x: target.x, y: target.y, r: radius });
      const hit = new Set<number>([target.id]);
      const apply = (e: Ent) => {
        if (hit.has(e.id) || e.dead || e === (p as Ent)) return;
        if (Math.hypot(e.x - target.x, e.y - target.y) < radius + e.r) {
          hit.add(e.id);
          this.damage(e, dmg * (0.45 + 0.15 * pr.bomb), p);
        }
      };
      this.mHash.query(target.x, target.y, radius + 40, apply);
      this.pHash.query(target.x, target.y, radius + 40, apply);
    }
  }

  private nearestEnemy(p: Player, x: number, y: number, range: number, exclude?: Set<number>): Ent | null {
    let best: Ent | null = null;
    let bd = range * range;
    const test = (e: Ent) => {
      if (e.dead || e === (p as Ent) || (exclude && exclude.has(e.id))) return;
      if (e instanceof Player) {
        if (e.protectT > 0 || !canSeeInBush(p.bushId, e.bushId)) return;
      } else if (e instanceof Monster) {
        if (!canSeeInBush(p.bushId, e.bushId)) return;
      }
      const d = (e.x - x) ** 2 + (e.y - y) ** 2;
      if (d < bd) { bd = d; best = e; }
    };
    this.mHash.query(x, y, range, test);
    this.pHash.query(x, y, range, test);
    return best;
  }

  private scheduleSkill(delay: number, run: () => void) {
    this.delayed.push({ t: delay, run });
  }

  private aoeExplosion(x: number, y: number, r: number, dmg: number, applySlow = false) {
    this.events.push({ k: 'explode', x: Math.round(x), y: Math.round(y), r: Math.round(r) });
    this.pHash.query(x, y, r + 40, (p) => {
      if (p.dead || p.protectT > 0) return;
      if (Math.hypot(p.x - x, p.y - y) < r + p.r) {
        this.damage(p, dmg, null);
        if (applySlow && !p.dead) {
          p.slowT = Math.max(p.slowT, 2.0);
          p.slowMul = Math.min(p.slowMul, 0.58);
        }
      }
    });
  }

  // ---------- simulation ----------
  step() {
    const t0 = performance.now();
    const dt = TICK_DT;
    this.tick++;

    this.mHash.clear(); this.pHash.clear(); this.oHash.clear();
    for (const m of this.monsters) this.mHash.insert(m);
    for (const p of this.players.values()) if (!p.dead) this.pHash.insert(p);
    for (const o of this.orbs) this.oHash.insert(o);

    for (let i = this.delayed.length - 1; i >= 0; i--) {
      const d = this.delayed[i];
      d.t -= dt;
      if (d.t <= 0) {
        this.delayed.splice(i, 1);
        d.run();
      }
    }

    this.updateBots(dt);
    this.updatePlayers(dt);
    this.updateMonsters(dt);
    this.updateProjectiles(dt);
    this.updateOrbs(dt);
    this.updateGroundPickups(dt);
    this.updateSpawns(dt);
    this.updatePopulation(dt);

    if (this.boss && this.boss.dead) {
      this.boss = null;
      if (this.bossTimer <= 0) this.bossTimer = BOSS_INTERVAL;
    }
    if (!this.boss) {
      this.bossTimer -= dt;
      if (this.bossTimer <= 0 && this.humans() > 0) this.spawnBoss();
    }

    this.monsters = this.monsters.filter((m) => !m.dead);
    this.projs = this.projs.filter((p) => p.life > 0);
    this.orbs = this.orbs.filter((o) => o.life > 0);

    if (this.tick % SNAPSHOT_EVERY === 0) this.broadcast();
    this.lastTickMs = performance.now() - t0;
  }

  private updatePopulation(dt: number) {
    this.popTimer -= dt;
    if (this.popTimer > 0) return;
    this.popTimer = 2;
    const humans = this.humans();
    if (humans === 0) {
      for (const p of [...this.players.values()]) if (p.bot) this.players.delete(p.id);
      if (this.monsters.length) {
        this.monsters = [];
        this.projs = [];
        this.delayed = [];
        this.boss = null;
        this.bossTimer = BOSS_FIRST;
      }
      return;
    }
    const want = Math.max(0, MIN_POPULATION - humans);
    let bots = 0;
    for (const p of this.players.values()) if (p.bot) bots++;
    if (bots < want) this.addBot();
    else if (bots > want) this.removeOneBot();
  }

  private updateBots(dt: number) {
    for (const p of this.players.values()) {
      if (!p.bot || !p.brain) continue;
      if (p.dead) {
        p.brain.respawnIn -= dt;
        if (p.brain.respawnIn <= 0) this.respawn(p.id);
        continue;
      }
      if (p.offer) {
        p.brain.pickIn -= dt;
        if (p.brain.pickIn <= 0) {
          this.pick(p.id, p.offer[Math.floor(rand() * p.offer.length)]);
          p.brain.pickIn = 0.8 + rand() * 1.2;
        }
      }
      p.brain.think(this, p, dt);
    }
  }

  /** Used by BotBrain. */
  senseNearest(p: Player, range: number): { enemy: Ent | null; orb: Orb | null; threatened: number } {
    const enemy = this.nearestEnemy(p, p.x, p.y, range);
    const needHeal = p.hp < p.maxHp * 0.7;
    const orb = this.oHash.nearest(p.x, p.y, 520, (o) => o.kind !== 2 || needHeal);
    let threatened = 0;
    this.mHash.query(p.x, p.y, 260, (m) => {
      if (!m.dead && canSeeInBush(p.bushId, m.bushId) && Math.hypot(m.x - p.x, m.y - p.y) < 260) threatened++;
    });
    return { enemy, orb, threatened };
  }

  private updatePlayers(dt: number) {
    for (const p of this.players.values()) {
      if (p.dead) continue;
      if (p.protectT > 0) p.protectT -= dt;
      p.fireCd -= dt;
      p.exposedT -= dt;
      if (p.burnT > 0) { p.burnT -= dt; this.damage(p, p.burnDps * dt, p.burnOwner, false, true); if (p.dead) continue; }
      if (p.slowT > 0) p.slowT -= dt; else p.slowMul = 1;
      if (p.stats.regen > 0) p.hp = Math.min(p.maxHp, p.hp + p.maxHp * p.stats.regen * dt);
      if (p.stats.shield > 0 && !p.shieldReady) { p.shieldCd -= dt; if (p.shieldCd <= 0) p.shieldReady = true; }

      // Movement
      let { mx, my } = p.input;
      const len = Math.hypot(mx, my);
      if (len > 1) { mx /= len; my /= len; }
      const sp = p.stats.speed * p.slowMul * dt;
      moveCircle(p, p.r, mx * sp, my * sp, this.grid);
      p.aim = p.input.aim;

      // Strict bush zone tracking: units in a bush are ONLY visible to units in the exact same bush
      p.bushId = getBushId(p.x, p.y, this.map.bushes);
      p.hidden = p.bushId >= 0;

      // Primary shooting + Burst fire queue (二连射)
      if (p.input.fire && p.fireCd <= 0) {
        this.fireVolley(p, p.aim);
        p.fireCd = p.stats.fireInterval;
        p.exposedT = 1.25;
        if (p.stats.burst > 0) {
          p.burstLeft = p.stats.burst;
          p.burstTimer = 0.11;
        }
      }
      if (p.burstLeft > 0) {
        p.burstTimer -= dt;
        if (p.burstTimer <= 0) {
          p.burstLeft--;
          p.burstTimer = 0.11;
          this.fireVolley(p, p.aim);
        }
      }

      // Floating Black Pet Companion (小黑球跟宠)
      if (p.stats.pet > 0) {
        p.petCd -= dt;
        if (p.petCd <= 0) {
          const tgt = this.nearestEnemy(p, p.x, p.y, 480);
          if (tgt) {
            this.firePetBolt(p, tgt);
            p.petCd = Math.max(0.42, 1.15 - p.stats.pet * 0.22);
          } else {
            p.petCd = 0.25;
          }
        }
      }
    }
  }

  private castEliteSkill(m: Monster, tp: Player) {
    const ang = Math.atan2(tp.y - m.y, tp.x - m.x);
    if (m.type === 'slime') {
      // 剧毒泰山压顶: telegraphed circle at target + 8-way slime burst
      const tx = tp.x, ty = tp.y, r = 120, dur = 0.9;
      this.events.push({ k: 'warn', shape: 'circle', x: Math.round(tx), y: Math.round(ty), r, dur });
      this.scheduleSkill(dur, () => {
        if (m.dead) return;
        this.aoeExplosion(tx, ty, r, 22 * m.dmgMul, true);
        for (let i = 0; i < 8; i++) {
          this.enemyBullet(tx, ty, (i * Math.PI * 2) / 8, 11 * m.dmgMul, 310, 9, 1.8);
        }
      });
    } else if (m.type === 'bat') {
      // 血翼狂暴冲锋: telegraphed line charge + 5-way fan
      const dist = 340, dur = 0.65;
      const tx = m.x + Math.cos(ang) * dist, ty = m.y + Math.sin(ang) * dist;
      this.events.push({ k: 'warn', shape: 'line', x: Math.round(m.x), y: Math.round(m.y), tx: Math.round(tx), ty: Math.round(ty), r: m.r + 8, dur });
      this.scheduleSkill(dur, () => {
        if (m.dead) return;
        m.dashT = 0.36;
        m.dashVx = Math.cos(ang) * 860;
        m.dashVy = Math.sin(ang) * 860;
        for (let i = -2; i <= 2; i++) {
          this.enemyBullet(m.x, m.y, ang + i * 0.22, 11 * m.dmgMul, 420, 9, 2.0);
        }
      });
    } else if (m.type === 'golem') {
      // 裂地双连锤: two telegraphed ground slam circles (around golem + on target)
      const r = 135, dur = 1.0;
      const gx = m.x, gy = m.y, tx = tp.x, ty = tp.y;
      this.events.push({ k: 'warn', shape: 'circle', x: Math.round(gx), y: Math.round(gy), r, dur });
      this.events.push({ k: 'warn', shape: 'circle', x: Math.round(tx), y: Math.round(ty), r, dur });
      this.scheduleSkill(dur, () => {
        if (m.dead) return;
        this.aoeExplosion(gx, gy, r, 28 * m.dmgMul, true);
        this.aoeExplosion(tx, ty, r, 28 * m.dmgMul, true);
      });
    } else if (m.type === 'skeleton') {
      // 骨箭狙击 + 扇形齐射: telegraphed sniper line + 7-way volley
      const dur = 0.62;
      const tx = m.x + Math.cos(ang) * 520, ty = m.y + Math.sin(ang) * 520;
      this.events.push({ k: 'warn', shape: 'line', x: Math.round(m.x), y: Math.round(m.y), tx: Math.round(tx), ty: Math.round(ty), r: 18, dur });
      this.scheduleSkill(dur, () => {
        if (m.dead) return;
        this.enemyBullet(m.x, m.y, ang, 22 * m.dmgMul, 640, 13, 1.6);
        for (let i = -3; i <= 3; i++) {
          this.enemyBullet(m.x, m.y, ang + i * 0.17, 12 * m.dmgMul, 390, 9, 2.1);
        }
      });
    }
  }

  private castBossSkill(m: Monster, tp: Player) {
    const phase = m.skillPhase++ % 4;
    const ang = Math.atan2(tp.y - m.y, tp.x - m.x);
    if (phase === 0) {
      // Skill 1: 陨石天降 (Meteor Rain - 5 telegraphed AoE circles)
      const spots: { x: number; y: number }[] = [{ x: tp.x, y: tp.y }];
      this.pHash.query(m.x, m.y, 900, (p) => {
        if (!p.dead && p !== tp && canSeeInBush(m.bushId, p.bushId) && spots.length < 3) {
          spots.push({ x: p.x, y: p.y });
        }
      });
      while (spots.length < 5) {
        const a = rand() * Math.PI * 2, d = 180 + rand() * 340;
        spots.push({ x: m.x + Math.cos(a) * d, y: m.y + Math.sin(a) * d });
      }
      const r = 135, dur = 1.05;
      for (const s of spots) {
        this.events.push({ k: 'warn', shape: 'circle', x: Math.round(s.x), y: Math.round(s.y), r, dur });
      }
      this.scheduleSkill(dur, () => {
        if (m.dead) return;
        for (const s of spots) this.aoeExplosion(s.x, s.y, r, 36, true);
      });
    } else if (phase === 1) {
      // Skill 2: 魔王毁灭冲锋 (Devastating Boss Charge + Ground Slam)
      const dist = 380, dur = 0.82;
      const tx = m.x + Math.cos(ang) * dist, ty = m.y + Math.sin(ang) * dist;
      this.events.push({ k: 'warn', shape: 'line', x: Math.round(m.x), y: Math.round(m.y), tx: Math.round(tx), ty: Math.round(ty), r: 78, dur });
      this.scheduleSkill(dur, () => {
        if (m.dead) return;
        m.dashT = 0.42;
        m.dashVx = Math.cos(ang) * 860;
        m.dashVy = Math.sin(ang) * 860;
        this.scheduleSkill(0.42, () => {
          if (m.dead) return;
          this.aoeExplosion(m.x, m.y, 185, 42, true);
          for (let i = 0; i < 16; i++) {
            this.enemyBullet(m.x, m.y, (i * Math.PI * 2) / 16, 16, 340, 11, 2.5);
          }
        });
      });
    } else if (phase === 2) {
      // Skill 3: 炼狱双螺旋风暴 (Infernal Spiral Storm)
      this.events.push({ k: 'warn', shape: 'circle', x: Math.round(m.x), y: Math.round(m.y), r: 170, dur: 0.55 });
      for (let w = 0; w < 3; w++) {
        this.scheduleSkill(0.35 + w * 0.28, () => {
          if (m.dead) return;
          const n = 16;
          const off = w * 0.24;
          for (let i = 0; i < n; i++) {
            this.enemyBullet(m.x, m.y, off + (i * Math.PI * 2) / n, 15, 320 + w * 40, 11, 2.8);
          }
        });
      }
    } else {
      // Skill 4: 召唤精英护卫 (Summon Elite Guards)
      const dur = 0.8;
      const gSpots = [
        { x: m.x + Math.cos(ang + 1.1) * 170, y: m.y + Math.sin(ang + 1.1) * 170 },
        { x: m.x + Math.cos(ang - 1.1) * 170, y: m.y + Math.sin(ang - 1.1) * 170 },
      ];
      for (const s of gSpots) {
        this.events.push({ k: 'warn', shape: 'circle', x: Math.round(s.x), y: Math.round(s.y), r: 80, dur });
      }
      this.scheduleSkill(dur, () => {
        if (m.dead || this.monsters.length >= MAX_MONSTERS + 4) return;
        gSpots.forEach((s, idx) => {
          if (hitObstacle(s.x, s.y, 38, this.grid)) return;
          const gt: MonsterType = idx === 0 ? 'skeleton' : 'slime';
          const guard = new Monster(gt, s.x, s.y, 1.5, 1, idx === 0);
          guard.bushId = getBushId(guard.x, guard.y, this.map.bushes);
          this.monsters.push(guard);
          this.events.push({ k: 'explode', x: Math.round(s.x), y: Math.round(s.y), r: 80 });
        });
      });
    }
  }

  private updateMonsters(dt: number) {
    for (const m of this.monsters) {
      if (m.dead) continue;
      const def = MONSTER_DEFS[m.type];
      if (m.burnT > 0) { m.burnT -= dt; this.damage(m, m.burnDps * dt, m.burnOwner, false, true); if (m.dead) continue; }
      if (m.slowT > 0) m.slowT -= dt; else m.slowMul = 1;
      m.contactCd -= dt; m.atkCd -= dt; m.skillCd -= dt;
      m.bushId = m.type === 'boss' ? -1 : getBushId(m.x, m.y, this.map.bushes);

      // Active charge / dash movement from Elite or Boss special skill
      if (m.dashT > 0) {
        m.dashT -= dt;
        moveCircle(m, m.r, m.dashVx * dt, m.dashVy * dt, this.grid);
        m.bushId = m.type === 'boss' ? -1 : getBushId(m.x, m.y, this.map.bushes);
        this.pHash.query(m.x, m.y, m.r + 36, (p) => {
          if (p.dead || m.contactCd > 0) return;
          if (Math.hypot(p.x - m.x, p.y - m.y) < m.r + p.r + 6) {
            m.contactCd = 0.45;
            this.damage(p, def.contact * m.dmgMul * 1.35, null);
          }
        });
        continue;
      }

      const aggroRange = m.elite ? def.aggro * 1.25 : def.aggro;
      let target: Player | null = null;
      let bd = aggroRange * aggroRange;
      this.pHash.query(m.x, m.y, aggroRange, (p) => {
        if (p.dead || p.protectT > 0) return;
        // Strict bush vision: monster can only see a player in a bush if the monster is in the EXACT SAME bush
        if (!canSeeInBush(m.bushId, p.bushId)) return;
        const d = (p.x - m.x) ** 2 + (p.y - m.y) ** 2;
        if (d < bd) { bd = d; target = p; }
      });
      const tp = target as Player | null;

      if (!tp) {
        m.phase += dt * (0.5 + (m.id % 5) * 0.1);
        const a = m.a + Math.sin(m.phase) * 0.05;
        m.a = a + (rand() - 0.5) * 0.1;
        const sp = def.speed * 0.3 * m.slowMul * dt;
        moveCircle(m, m.r, Math.cos(m.a) * sp, Math.sin(m.a) * sp, this.grid);
        m.bushId = m.type === 'boss' ? -1 : getBushId(m.x, m.y, this.map.bushes);
        continue;
      }
      const dx = tp.x - m.x, dy = tp.y - m.y;
      const dist = Math.hypot(dx, dy) || 1;
      m.a = Math.atan2(dy, dx);
      let speed = def.speed * (m.elite ? 1.12 : 1) * m.slowMul;
      let moveDir = 1;

      if (m.elite && m.skillCd <= 0 && dist < 560) {
        m.skillCd = 4.6 + rand() * 1.4;
        this.castEliteSkill(m, tp);
      }

      if (m.type === 'skeleton') {
        if (dist < 250) moveDir = -1; else if (dist < 330) moveDir = 0;
        if (m.atkCd <= 0 && dist < 540) { this.enemyBullet(m.x, m.y, m.a, 10 * m.dmgMul); m.atkCd = 1.9; }
      } else if (m.type === 'bat') {
        m.phase += dt * 4;
        speed *= 0.75 + Math.sin(m.phase) * 0.45;
      } else if (m.type === 'boss') {
        speed *= dist > 260 ? 1 : 0.2;
        if (m.skillCd <= 0 && dist < 850) {
          m.skillCd = 3.4;
          this.castBossSkill(m, tp);
        }
        if (m.atkCd <= 0) {
          m.phase++;
          const n = 14;
          const off = m.phase * 0.31;
          if (m.phase % 3 === 0) {
            for (let i = -3; i <= 3; i++) this.enemyBullet(m.x, m.y, m.a + i * 0.16, 16, 420, 11, 2.5);
          } else {
            for (let i = 0; i < n; i++) this.enemyBullet(m.x, m.y, off + (i * Math.PI * 2) / n, 14, 290, 11, 2.8);
          }
          m.atkCd = 2.1;
        }
      }

      const sp = speed * moveDir * dt;
      const stop = m.r + tp.r - 6;
      if (!(moveDir >= 0 && dist <= stop)) {
        moveCircle(m, m.r, (dx / dist) * sp, (dy / dist) * sp, this.grid);
        m.bushId = m.type === 'boss' ? -1 : getBushId(m.x, m.y, this.map.bushes);
      }

      if (dist < m.r + tp.r + 4 && m.contactCd <= 0) {
        m.contactCd = 0.85;
        this.damage(tp, def.contact * m.dmgMul, null);
      }
    }
  }

  private updateProjectiles(dt: number) {
    for (const pr of this.projs) {
      if (pr.life <= 0) continue;
      pr.life -= dt;

      if (pr.homing > 0 && !pr.hostile && pr.owner) {
        const tgt = this.nearestEnemy(pr.owner, pr.x, pr.y, 340, pr.hit);
        if (tgt) {
          const sp = Math.hypot(pr.vx, pr.vy);
          const cur = Math.atan2(pr.vy, pr.vx);
          let want = Math.atan2(tgt.y - pr.y, tgt.x - pr.x) - cur;
          while (want > Math.PI) want -= Math.PI * 2;
          while (want < -Math.PI) want += Math.PI * 2;
          const turn = Math.max(-1, Math.min(1, want)) * pr.homing * 5.8 * dt;
          pr.vx = Math.cos(cur + turn) * sp;
          pr.vy = Math.sin(cur + turn) * sp;
        }
      }
      pr.x += pr.vx * dt;
      pr.y += pr.vy * dt;

      // Rectangular wall collision & bounce
      const ob = hitObstacle(pr.x, pr.y, pr.r * 0.55, this.grid);
      if (ob) {
        if (pr.bounce > 0 && !pr.hostile) {
          pr.bounce--;
          const { nx, ny } = wallNormal(pr.x, pr.y, ob);
          const dot = pr.vx * nx + pr.vy * ny;
          pr.vx -= 2 * dot * nx;
          pr.vy -= 2 * dot * ny;
          pr.x += nx * (pr.r + 4);
          pr.y += ny * (pr.r + 4);
        } else {
          if (!pr.hostile && pr.elem !== 3) {
            this.events.push({ k: 'wallhit', x: Math.round(pr.x), y: Math.round(pr.y), a: Math.round(Math.atan2(pr.vy, pr.vx) * 100) / 100, r: pr.scale });
          }
          pr.life = 0;
          continue;
        }
      }
      if (Math.abs(pr.x) > MAP_HALF || Math.abs(pr.y) > MAP_HALF) {
        if (pr.bounce > 0 && !pr.hostile) {
          pr.bounce--;
          if (Math.abs(pr.x) > MAP_HALF) { pr.vx = -pr.vx; pr.x = Math.sign(pr.x) * (MAP_HALF - 4); }
          if (Math.abs(pr.y) > MAP_HALF) { pr.vy = -pr.vy; pr.y = Math.sign(pr.y) * (MAP_HALF - 4); }
        } else {
          pr.life = 0;
          continue;
        }
      }

      if (pr.hostile) {
        this.pHash.query(pr.x, pr.y, pr.r + 40, (p) => {
          if (pr.life <= 0 || p.dead) return;
          if (Math.hypot(p.x - pr.x, p.y - pr.y) < p.r + pr.r) { this.damage(p, pr.dmg, null); pr.life = 0; }
        });
        continue;
      }

      const owner = pr.owner!;
      const onTarget = (e: Ent) => {
        if (pr.life <= 0 || e.dead || e === (owner as Ent) || pr.hit.has(e.id)) return;
        if (e instanceof Player && e.protectT > 0) return;
        if (Math.hypot(e.x - pr.x, e.y - pr.y) >= e.r + pr.r) return;
        pr.hit.add(e.id);
        const crit = Math.random() < pr.critChance;
        const dmg = pr.dmg * (crit ? pr.critMult : 1);
        const dealt = this.damage(e, dmg, owner, crit);
        if (dealt > 0 || e instanceof Player) this.applyOnHit(owner, pr, e, dmg);
        if (pr.pierce > 0) { pr.pierce--; return; }
        if (pr.bounce > 0) {
          const next = this.nearestEnemy(owner, pr.x, pr.y, 400, pr.hit);
          if (next) {
            pr.bounce--;
            const sp = Math.hypot(pr.vx, pr.vy);
            const a = Math.atan2(next.y - pr.y, next.x - pr.x);
            pr.vx = Math.cos(a) * sp;
            pr.vy = Math.sin(a) * sp;
            pr.life = Math.max(pr.life, 0.5);
            return;
          }
        }
        pr.life = 0;
      };
      this.mHash.query(pr.x, pr.y, pr.r + 100, onTarget);
      if (pr.life > 0) this.pHash.query(pr.x, pr.y, pr.r + 40, onTarget);
    }
  }

  private updateOrbs(dt: number) {
    for (const o of this.orbs) o.life -= dt;
    for (const p of this.players.values()) {
      if (p.dead) continue;
      const magnet = (135 + p.level * 2) * p.stats.magnetMul;
      this.oHash.query(p.x, p.y, magnet + 32, (o) => {
        if (o.life <= 0) return;
        const dx = p.x - o.x, dy = p.y - o.y;
        const d = Math.hypot(dx, dy);
        if (o.kind === 2) {
          // Red HP Heart pickup: only consume if missing HP
          if (d < 36 && p.hp < p.maxHp - 0.5) {
            const heal = Math.min(p.maxHp - p.hp, Math.round(p.maxHp * 0.35));
            p.hp += heal;
            o.life = 0;
            this.events.push({ k: 'heal', x: p.x, y: p.y, v: Math.round(heal) });
          }
          return;
        }
        if (d < 30) {
          o.life = 0;
          this.gainExp(p, Math.round(o.v * p.stats.xpMul));
          return;
        }
        if (d < magnet) {
          const pull = (500 + (magnet - d) * 3.2) * dt;
          o.x += (dx / d) * pull;
          o.y += (dy / d) * pull;
        }
      });
    }
  }

  // ---------- snapshots ----------
  private selfSnap(p: Player): SelfSnap {
    return {
      x: Math.round(p.x), y: Math.round(p.y), ackSeq: p.ackSeq, hp: Math.round(p.hp), maxHp: Math.round(p.maxHp),
      lvl: p.level, exp: Math.round(p.exp), expNeed: expToNext(p.level),
      pending: p.offer, queued: p.queued, skills: p.stacks, score: Math.round(p.score),
    };
  }

  private buildLeaderboard() {
    const all = [...this.players.values()].filter((p) => !p.dead || p.score > 0);
    all.sort((a, b) => b.score - a.score);
    this.lb = all.slice(0, 8).map((p) => ({ id: p.id, name: p.name, lvl: p.level, score: Math.round(p.score), color: p.color, bot: p.bot }));
  }

  private broadcast() {
    const sendLb = this.tick % (SNAPSHOT_EVERY * 8) === 0;
    if (sendLb || this.lb.length === 0) this.buildLeaderboard();
    const online = this.players.size;
    const humans = this.humans();
    const bots = this.bots();
    const feeds = this.feeds;
    this.feeds = [];
    const ts = Date.now();
    for (const me of this.players.values()) {
      if (!me.send) continue;
      const R = VIEW_RADIUS;
      const players: PlayerSnap[] = [];
      for (const o of this.players.values()) {
        if (o !== me) {
          if (Math.abs(o.x - me.x) > R || Math.abs(o.y - me.y) > R) continue;
          if (o.dead) continue;
          // Strict same-bush vision: units inside a bush are ONLY visible to units inside the EXACT SAME bush
          if (!canSeeInBush(me.bushId, o.bushId)) continue;
        }
        players.push({
          id: o.id, name: o.name, color: o.color, x: Math.round(o.x), y: Math.round(o.y), aim: Math.round(o.aim * 100) / 100,
          hp: Math.round(o.hp), maxHp: Math.round(o.maxHp), lvl: o.level, dead: o.dead, hidden: o.hidden, shield: o.shieldReady,
          pet: o.stats.pet, bot: o.bot, fire: o.burnT > 0 ? 1 : 0, frost: o.slowT > 0 ? 1 : 0, protect: o.protectT > 0, kills: o.kills,
        });
      }
      const monsters: MonsterSnap[] = [];
      this.mHash.query(me.x, me.y, R, (m) => {
        if (m.dead || Math.abs(m.x - me.x) > R || Math.abs(m.y - me.y) > R) return;
        if (!canSeeInBush(me.bushId, m.bushId)) return;
        monsters.push({
          id: m.id, type: MONSTER_TYPES.indexOf(m.type), x: Math.round(m.x), y: Math.round(m.y),
          a: Math.round(m.a * 100) / 100, hp: Math.round(m.hp), maxHp: m.maxHp, slow: m.slowT > 0, burn: m.burnT > 0,
          elite: m.elite || undefined,
        });
      });
      const projs: ProjSnap[] = [];
      for (const pr of this.projs) {
        if (pr.life <= 0 || Math.abs(pr.x - me.x) > R || Math.abs(pr.y - me.y) > R) continue;
        projs.push({
          id: pr.id, x: Math.round(pr.x), y: Math.round(pr.y), vx: Math.round(pr.vx), vy: Math.round(pr.vy),
          s: Math.round(pr.scale * 100) / 100, e: pr.elem, hostile: pr.hostile, owner: pr.owner?.id ?? 0,
        });
      }
      const orbs: OrbSnap[] = [];
      this.oHash.query(me.x, me.y, R, (o) => {
        if (o.life > 0 && Math.abs(o.x - me.x) <= R && Math.abs(o.y - me.y) <= R) {
          orbs.push({ id: o.id, x: Math.round(o.x), y: Math.round(o.y), v: o.v, k: o.kind });
        }
      });
      const events = this.events.filter((e) => e.x === undefined || (Math.abs(e.x - me.x) < R && Math.abs(e.y! - me.y) < R));
      if (feeds.length) for (const f of feeds) me.send({ t: 'feed', text: f });
      me.send({
        t: 'snap', tick: this.tick, ts, you: this.selfSnap(me), players, monsters, projs, orbs, events,
        lb: sendLb ? this.lb : null,
        boss: this.boss && !this.boss.dead ? { x: Math.round(this.boss.x), y: Math.round(this.boss.y), hp: Math.round(this.boss.hp), maxHp: this.boss.maxHp } : null,
        bossIn: this.boss ? 0 : Math.max(0, Math.round(this.bossTimer)), online, humans, bots,
      });
    }
    this.events = [];
  }
}

export { MAP_SIZE, TICK_RATE };
