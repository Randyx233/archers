import type { SkillId } from './skills.js';

export type MonsterType = 'slime' | 'bat' | 'golem' | 'skeleton' | 'boss';
export const MONSTER_TYPES: MonsterType[] = ['slime', 'bat', 'golem', 'skeleton', 'boss'];

/** Element of an arrow: 0 normal wood/steel, 1 fire, 2 frost, 3 pet bolt, 4 bomb arrow. */
export type Elem = 0 | 1 | 2 | 3 | 4;

// ---------- client -> server ----------
export type C2S =
  | { t: 'join'; name: string; color: number; token?: string }
  | { t: 'input'; seq?: number; mx: number; my: number; aim: number; fire: boolean }
  | { t: 'pick'; skill: SkillId }
  | { t: 'respawn' }
  | { t: 'ping'; ts: number };

// ---------- server -> client ----------
export interface PlayerSnap {
  id: number;
  name: string;
  color: number;
  x: number;
  y: number;
  aim: number;
  hp: number;
  maxHp: number;
  lvl: number;
  dead: boolean;
  hidden: boolean; // inside a bush
  shield: boolean;
  pet: number; // 0..3 floating black pet companion
  bot: boolean;
  fire: number;
  frost: number;
  protect: boolean;
  kills: number;
}
export interface MonsterSnap {
  id: number;
  type: number;
  x: number;
  y: number;
  a: number;
  hp: number;
  maxHp: number;
  slow: boolean;
  burn: boolean;
  elite?: boolean;
}
export interface ProjSnap { id: number; x: number; y: number; vx: number; vy: number; s: number; e: number; hostile: boolean; owner: number }
/** k: 0 = blue XP crystal, 1 = large blue XP gem, 2 = red HP heart */
export interface OrbSnap { id: number; x: number; y: number; v: number; k?: 0 | 1 | 2 }

export interface SelfSnap {
  x: number; y: number; ackSeq?: number; hp: number; maxHp: number; lvl: number; exp: number; expNeed: number;
  pending: SkillId[] | null;
  queued: number;
  skills: Partial<Record<SkillId, number>>;
  score: number;
}

export interface GameEvent {
  k: 'hit' | 'kill' | 'level' | 'boss' | 'bossdead' | 'shot' | 'explode' | 'shieldbreak' | 'wallhit' | 'heal' | 'warn';
  x?: number; y?: number; v?: number; crit?: boolean; a?: number; b?: number; text?: string; e?: number; tx?: number; ty?: number; r?: number;
  shape?: 'circle' | 'line';
  dur?: number;
}

export interface LeaderEntry { id: number; name: string; lvl: number; score: number; color: number; bot: boolean }

export type S2C =
  | { t: 'welcome'; id: number; tickRate: number; mapSeed: number; mapSize: number }
  | { t: 'snap'; tick: number; ts: number; you: SelfSnap | null; players: PlayerSnap[]; monsters: MonsterSnap[]; projs: ProjSnap[]; orbs: OrbSnap[]; events: GameEvent[]; lb: LeaderEntry[] | null; boss: { x: number; y: number; hp: number; maxHp: number } | null; bossIn: number; online: number; humans?: number; bots?: number }
  | { t: 'died'; killer: string; keptLevel: number }
  | { t: 'feed'; text: string }
  | { t: 'pong'; ts: number };
