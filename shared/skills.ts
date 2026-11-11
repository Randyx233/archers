import {
  ARROW_RANGE, ARROW_SPEED, PLAYER_BASE_DAMAGE, PLAYER_BASE_FIRE_INTERVAL, PLAYER_BASE_HP, PLAYER_BASE_SPEED,
} from './constants.js';

export type Rarity = 'common' | 'rare' | 'epic';

export type SkillId =
  | 'spread' | 'front' | 'rear' | 'side' | 'burst' | 'pierce' | 'bounce' | 'homing'
  | 'giant' | 'atk' | 'berserk' | 'atkspeed' | 'range' | 'movespeed' | 'crit'
  | 'maxhp' | 'lifesteal' | 'regen' | 'magnet' | 'shield'
  | 'fire' | 'frost' | 'bomb' | 'pet';

/** Derived combat stats, recomputed from skill stacks whenever a skill is picked. */
export interface PlayerStats {
  maxHp: number;
  speed: number;
  damage: number;
  fireInterval: number;
  arrowSpeed: number;
  arrowRange: number;
  spread: number; // pairs of fan-angled arrows (±16°, ±32°, ±48°)
  extraForward: number; // additional parallel forward arrows
  rear: number; // backward arrows
  side: number; // pairs of ±90° side arrows
  burst: number; // extra rapid follow-up volleys per attack
  pierce: number;
  bounce: number;
  homing: number; // 0..1 turn strength
  critChance: number;
  critMult: number;
  regen: number; // fraction of maxHp per sec
  lifesteal: number; // fraction of damage
  arrowScale: number; // 1 = normal, >1 = giant arrow
  magnetMul: number; // crystal pickup radius multiplier
  xpMul: number; // crystal XP value multiplier
  fire: number; // burn stacks
  frost: number; // slow stacks
  bomb: number; // explosive blast stacks
  pet: number; // black orb pet stacks (0..3)
  shield: number; // shield stacks (0..3)
}

export interface SkillDef {
  id: SkillId;
  name: string;
  badge: string; // bold card symbol shown on the white square card
  desc: string;
  icon: string;
  rarity: Rarity;
  maxStacks: number;
}

export const SKILLS: SkillDef[] = [
  // A. Trajectory & Volley (8)
  { id: 'spread', name: '分裂箭', badge: '分裂', desc: '向扇形多个角度同时射出弓箭 (+2支/层)', icon: '🏹', rarity: 'rare', maxStacks: 3 },
  { id: 'front', name: '前方箭+1', badge: '连携', desc: '正前方并排多射出 1 支平行弓箭', icon: '🔱', rarity: 'rare', maxStacks: 3 },
  { id: 'rear', name: '前后箭', badge: '双向', desc: '向正后方同时射出 1 支弓箭', icon: '🔙', rarity: 'common', maxStacks: 2 },
  { id: 'side', name: '左右侧箭', badge: '侧翼', desc: '向身体左右两侧 90° 各射出 1 支弓箭', icon: '🧭', rarity: 'rare', maxStacks: 2 },
  { id: 'burst', name: '二连射', badge: '连发', desc: '每次拉弓快速连续射出额外一波弓箭', icon: '⚡', rarity: 'epic', maxStacks: 2 },
  { id: 'pierce', name: '穿透箭', badge: '穿透', desc: '弓箭可穿透敌人继续飞行 (+1次/层)', icon: '🗡️', rarity: 'rare', maxStacks: 3 },
  { id: 'bounce', name: '弹壁箭', badge: '弹射', desc: '弓箭撞到墙壁或敌人后反弹继续飞', icon: '🎱', rarity: 'rare', maxStacks: 3 },
  { id: 'homing', name: '追踪箭', badge: '追踪', desc: '弓箭在空中自动弯曲追踪附近敌人', icon: '🎯', rarity: 'epic', maxStacks: 2 },

  // B. Arrow Size & Stat Boosts (7)
  { id: 'giant', name: '巨箭', badge: '巨型', desc: '弓箭体积变大 +45%，伤害 +20%', icon: '🪓', rarity: 'rare', maxStacks: 3 },
  { id: 'atk', name: '强力箭', badge: '攻击', desc: '弓箭基础伤害 +28%', icon: '⚔️', rarity: 'common', maxStacks: 6 },
  { id: 'berserk', name: '狂暴双刃', badge: '狂暴', desc: '弓箭伤害 +50%，但生命上限 -15%', icon: '💢', rarity: 'epic', maxStacks: 3 },
  { id: 'atkspeed', name: '疾射', badge: '攻速', desc: '拉弓射击速度 +25%', icon: '🌪️', rarity: 'common', maxStacks: 5 },
  { id: 'range', name: '强弓远射', badge: '远射', desc: '箭矢飞行速度 +22%，射程 +30%', icon: '☄️', rarity: 'common', maxStacks: 3 },
  { id: 'movespeed', name: '轻盈步伐', badge: '移速', desc: '角色移动速度 +14%', icon: '👟', rarity: 'common', maxStacks: 5 },
  { id: 'crit', name: '致命一击', badge: '暴击', desc: '暴击率 +15%，暴击伤害 +35%', icon: '💥', rarity: 'common', maxStacks: 4 },

  // C. Survival & Utility (5)
  { id: 'maxhp', name: '强健体魄', badge: '生命', desc: '生命上限 +35 (多一格血) 并立即恢复', icon: '❤️', rarity: 'common', maxStacks: 6 },
  { id: 'lifesteal', name: '吸血箭', badge: '吸血', desc: '命中敌人恢复伤害值 12% 的生命', icon: '🩸', rarity: 'rare', maxStacks: 3 },
  { id: 'regen', name: '生命再生', badge: '回血', desc: '每秒自动恢复 3% 最大生命值', icon: '🌿', rarity: 'common', maxStacks: 3 },
  { id: 'magnet', name: '水晶磁铁', badge: '磁铁', desc: '吸取经验水晶范围 +65%，水晶经验 +20%', icon: '🧲', rarity: 'common', maxStacks: 3 },
  { id: 'shield', name: '能量护盾', badge: '护盾', desc: '周期性生成抵挡一次伤害的护盾球', icon: '🛡️', rarity: 'epic', maxStacks: 3 },

  // D. Elemental & Companion Pet (4)
  { id: 'fire', name: '火焰箭', badge: '火焰', desc: '箭簇附带烈焰，命中持续灼烧敌人', icon: '🔥', rarity: 'rare', maxStacks: 3 },
  { id: 'frost', name: '冰霜箭', badge: '冰霜', desc: '箭簇附带寒冰，命中减速敌人 30%', icon: '❄️', rarity: 'rare', maxStacks: 3 },
  { id: 'bomb', name: '爆裂箭', badge: '爆炸', desc: '弓箭命中时引发范围爆炸伤害', icon: '💣', rarity: 'epic', maxStacks: 3 },
  { id: 'pet', name: '暗影跟宠', badge: '跟宠', desc: '召唤浮空小黑球跟宠，自动向敌人射箭', icon: '🐾', rarity: 'epic', maxStacks: 3 },
];

export const SKILL_INDEX: SkillId[] = SKILLS.map((s) => s.id);
export const SKILL_BY_ID: Record<SkillId, SkillDef> = Object.fromEntries(SKILLS.map((s) => [s.id, s])) as Record<SkillId, SkillDef>;

export function baseStats(): PlayerStats {
  return {
    maxHp: PLAYER_BASE_HP, speed: PLAYER_BASE_SPEED, damage: PLAYER_BASE_DAMAGE, fireInterval: PLAYER_BASE_FIRE_INTERVAL,
    arrowSpeed: ARROW_SPEED, arrowRange: ARROW_RANGE,
    spread: 0, extraForward: 0, rear: 0, side: 0, burst: 0, pierce: 0, bounce: 0, homing: 0,
    critChance: 0.05, critMult: 1.6, regen: 0, lifesteal: 0, arrowScale: 1, magnetMul: 1, xpMul: 1,
    fire: 0, frost: 0, bomb: 0, pet: 0, shield: 0,
  };
}

/** Build stats from a stack map. Pure function: used by server (authority) and client (HUD/prediction). */
export function computeStats(stacks: Partial<Record<SkillId, number>>): PlayerStats {
  const s = baseStats();
  const n = (id: SkillId) => stacks[id] ?? 0;

  s.spread = n('spread');
  s.extraForward = n('front');
  s.rear = n('rear');
  s.side = n('side');
  s.burst = n('burst');
  s.pierce = n('pierce');
  s.bounce = n('bounce');
  s.homing = n('homing') * 0.55;

  s.arrowScale = 1 + 0.45 * n('giant');
  s.fireInterval = PLAYER_BASE_FIRE_INTERVAL / Math.pow(1.25, n('atkspeed'));
  s.arrowSpeed = ARROW_SPEED * (1 + 0.22 * n('range'));
  s.arrowRange = ARROW_RANGE * (1 + 0.3 * n('range'));

  const atkMul = (1 + 0.28 * n('atk')) * (1 + 0.5 * n('berserk')) * (1 + 0.2 * n('giant'));
  s.damage = PLAYER_BASE_DAMAGE * atkMul;

  s.critChance = 0.05 + 0.15 * n('crit');
  s.critMult = 1.6 + 0.35 * n('crit');
  s.speed = PLAYER_BASE_SPEED * (1 + 0.14 * n('movespeed'));

  const rawHp = PLAYER_BASE_HP + 35 * n('maxhp');
  const hpPenalty = Math.pow(0.85, n('berserk'));
  s.maxHp = Math.max(50, Math.round(rawHp * hpPenalty));

  s.regen = 0.03 * n('regen');
  s.lifesteal = 0.12 * n('lifesteal');
  s.magnetMul = 1 + 0.65 * n('magnet');
  s.xpMul = 1 + 0.2 * n('magnet');

  s.fire = n('fire');
  s.frost = n('frost');
  s.bomb = n('bomb');
  s.pet = n('pet');
  s.shield = n('shield');

  // Slight per-arrow scaling when firing huge volleys so fights stay readable & skill-based
  const totalDirs = 1 + s.extraForward + s.spread * 2 + s.rear + s.side * 2;
  s.damage *= 1 / (1 + (totalDirs - 1) * 0.09);
  return s;
}

const RARITY_WEIGHT: Record<Rarity, (level: number) => number> = {
  common: () => 10,
  rare: (lv) => 6 + Math.min(lv, 15) * 0.35,
  epic: (lv) => (lv < 2 ? 1.5 : 2.5 + Math.min(lv, 20) * 0.4),
};

/** Roll `count` distinct skills the player can still take, weighted by rarity and player level. */
export function rollSkillChoices(stacks: Partial<Record<SkillId, number>>, level: number, rand: () => number, count = 3): SkillId[] {
  const pool = SKILLS.filter((s) => (stacks[s.id] ?? 0) < s.maxStacks);
  const picked: SkillId[] = [];
  while (picked.length < count && pool.length) {
    const weights = pool.map((s) => RARITY_WEIGHT[s.rarity](level));
    const total = weights.reduce((a, b) => a + b, 0);
    let r = rand() * total;
    let idx = 0;
    for (; idx < pool.length - 1; idx++) {
      r -= weights[idx];
      if (r <= 0) break;
    }
    picked.push(pool[idx].id);
    pool.splice(idx, 1);
  }
  return picked;
}
