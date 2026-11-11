// Shared balance + world constants. Logic is 2D on the XZ plane; "x,y" here means world X and world Z.

export const MAP_SIZE = 4400;
export const MAP_HALF = MAP_SIZE / 2;
export const TICK_RATE = 30;
export const TICK_DT = 1 / TICK_RATE;
export const SNAPSHOT_EVERY = 2; // broadcast every 2 ticks => 15Hz
export const VIEW_RADIUS = 1100; // area-of-interest radius

export const PLAYER_RADIUS = 20;
export const PLAYER_BASE_SPEED = 235;
export const PLAYER_BASE_HP = 100;
export const PLAYER_BASE_DAMAGE = 16;
export const PLAYER_BASE_FIRE_INTERVAL = 0.54; // seconds
export const ARROW_SPEED = 740;
export const ARROW_RANGE = 640;
export const ARROW_RADIUS = 7;

export const RESPAWN_LEVEL_KEEP = 0.5;
export const KILL_XP_STEAL = 0.3;
export const SPAWN_PROTECT = 2.5;

export const MAX_PLAYERS = 20;
export const MIN_POPULATION = 4; // bots fill up to 4 total players; every human joining reduces bots by 1
export const MAX_NAME_LEN = 14;

// Increased monster density & cap for the expanded 4400x4400 arena
export const MAX_MONSTERS = 120;
export const MAX_ELITES = 8;
// Up to 38 wild blue XP crystals on open ground (monster/player drops are additional)
export const MAX_GROUND_CRYSTALS = 38;
// 1-2 HP hearts spawned per minute, max 3 on the ground simultaneously
export const MAX_GROUND_HEARTS = 3;
export const HEART_SPAWN_INTERVAL = 40; // average seconds between heart spawns

export const BOSS_INTERVAL = 75; // seconds after boss is defeated before next boss respawns
export const BOSS_FIRST = 30; // seconds until first boss spawn

/** XP needed to go from `level` to `level+1`. */
export function expToNext(level: number): number {
  return Math.round(16 + level * 8 + level * level * 1.5);
}

/** Total XP value dropped by killing a player of a given level and accumulated exp. */
export function playerKillXp(level: number, exp: number): number {
  let total = exp;
  for (let l = 1; l < level; l++) total += expToNext(l);
  return Math.round(36 + total * 0.3);
}

export const SKIN_COLORS = [
  0x2eb85c, // Classic Arrow.io Robin Hood Green
  0xe5383b, // Crimson Knight Red
  0x3a86ff, // Royal Blue
  0xf4a261, // Golden Ninja
  0x8338ec, // Violet Mage
  0x00b4d8, // Cyan Ranger
  0xff5d8f, // Coral Pink
  0x343a40, // Dark Ops
];
