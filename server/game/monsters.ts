import type { MonsterType } from '../../shared/protocol.js';

export interface MonsterDef {
  hp: number;
  speed: number;
  r: number;
  contact: number; // contact damage
  xp: number; // base orb value
  ranged: boolean;
  aggro: number;
}

export const MONSTER_DEFS: Record<MonsterType, MonsterDef> = {
  slime: { hp: 34, speed: 78, r: 20, contact: 9, xp: 7, ranged: false, aggro: 420 },
  bat: { hp: 18, speed: 200, r: 14, contact: 7, xp: 9, ranged: false, aggro: 520 },
  golem: { hp: 190, speed: 58, r: 36, contact: 22, xp: 30, ranged: false, aggro: 380 },
  skeleton: { hp: 46, speed: 85, r: 18, contact: 6, xp: 22, ranged: true, aggro: 600 },
  boss: { hp: 3000, speed: 62, r: 92, contact: 34, xp: 900, ranged: true, aggro: 1400 },
};
