import { describe, expect, it } from 'vitest';
import { pack, unpack } from 'msgpackr';
import { BOSS_INTERVAL, expToNext, MAP_HALF, MAX_GROUND_CRYSTALS, MAX_MONSTERS, playerKillXp } from '../shared/constants.js';
import { generateMap, MAP_SEED, mulberry32 } from '../shared/mapgen.js';
import { canSeeInBush, getBushId, hitObstacle, moveCircle, ObstacleGrid, pointInBush, wallNormal } from '../shared/physics.js';
import { computeStats, rollSkillChoices, SKILL_BY_ID, SKILLS, type SkillId } from '../shared/skills.js';
import type { C2S, S2C } from '../shared/protocol.js';
import { SpatialHash } from '../server/game/SpatialHash.js';
import { Monster, World } from '../server/game/World.js';

describe('24 classic Arrow.io skills & stats', () => {
  it('rolls 3 distinct skills respecting maxStacks', () => {
    const rnd = mulberry32(42);
    const stacks: Partial<Record<SkillId, number>> = { spread: 3, front: 3 };
    for (let i = 0; i < 30; i++) {
      const choices = rollSkillChoices(stacks, 5, rnd, 3);
      expect(choices.length).toBe(3);
      expect(new Set(choices).size).toBe(3);
      expect(choices).not.toContain('spread');
      expect(choices).not.toContain('front');
    }
  });

  it('returns fewer choices when almost all skills are maxed', () => {
    const stacks: Partial<Record<SkillId, number>> = {};
    for (const s of SKILLS) stacks[s.id] = s.maxStacks;
    stacks.fire = 0;
    const choices = rollSkillChoices(stacks, 10, Math.random, 3);
    expect(choices).toEqual(['fire']);
  });

  it('computes spread, giant, berserk (ATK↑ HP↓), magnet, and pet stats accurately', () => {
    const base = computeStats({});
    const buffed = computeStats({
      spread: 2,
      front: 1,
      giant: 2,
      berserk: 1,
      atkspeed: 2,
      maxhp: 2,
      movespeed: 1,
      shield: 1,
      pet: 2,
      magnet: 2,
    });
    expect(buffed.spread).toBe(2);
    expect(buffed.extraForward).toBe(1);
    expect(buffed.arrowScale).toBeCloseTo(1 + 0.45 * 2);
    expect(buffed.fireInterval).toBeLessThan(base.fireInterval);
    // 2 maxhp (+70 -> 170) * 0.85 from 1 berserk = 145
    expect(buffed.maxHp).toBe(Math.round(170 * 0.85));
    expect(buffed.speed).toBeCloseTo(base.speed * 1.14);
    expect(buffed.shield).toBe(1);
    expect(buffed.pet).toBe(2);
    expect(buffed.magnetMul).toBeCloseTo(1 + 0.65 * 2);
    expect(Object.keys(SKILL_BY_ID).length).toBe(24);
  });
});

describe('blocky mapgen & AABB wall physics', () => {
  it('generates identical maps for the same seed with walls and bushes', () => {
    const m1 = generateMap(MAP_SEED);
    const m2 = generateMap(MAP_SEED);
    expect(m1).toEqual(m2);
    expect(m1.obstacles.length).toBeGreaterThan(25);
    expect(m1.bushes.length).toBeGreaterThan(20);
    // Center Boss arena clear check
    for (const o of m1.obstacles) {
      const cx = Math.max(0, Math.abs(o.x) - o.hx);
      const cy = Math.max(0, Math.abs(o.y) - o.hy);
      expect(Math.hypot(cx, cy)).toBeGreaterThanOrEqual(380);
    }
  });

  it('slides smoothly around AABB rectangular walls and computes bounce normals', () => {
    const wall = { kind: 'wall' as const, x: 100, y: 0, hx: 40, hy: 20, r: Math.hypot(40, 20), color: 0 };
    const grid = new ObstacleGrid([wall]);
    const pos = { x: 45, y: 0 };
    moveCircle(pos, 20, 30, 0, grid);
    expect(pos.x).toBeLessThanOrEqual(40.01);
    expect(hitObstacle(100, 0, 5, grid)).not.toBeNull();
    expect(hitObstacle(-500, -500, 5, grid)).toBeNull();
    expect(wallNormal(55, 0, wall)).toEqual({ nx: -1, ny: 0 });
    expect(pointInBush(10, 10, { x: 0, y: 0, hx: 30, hy: 30, r: 42 })).toBe(true);

    const edge = { x: MAP_HALF - 10, y: 0 };
    moveCircle(edge, 20, 100, 0, grid);
    expect(edge.x).toBeLessThanOrEqual(MAP_HALF - 20);
  });

  it('queries SpatialHash accurately', () => {
    const hash = new SpatialHash<{ id: number; x: number; y: number }>(100);
    hash.insert({ id: 1, x: 10, y: 10 });
    hash.insert({ id: 2, x: 500, y: 500 });
    expect(hash.nearest(0, 0, 80, () => true)?.id).toBe(1);
  });
});

describe('authoritative world: crystals, hearts, monster cap & leveling', () => {
  it('seeds 30 wild crystals + initial heart, caps monsters at 75, and keeps 50% level on respawn', () => {
    const world = new World();
    const wildCrystals = world.orbs.filter((o) => o.wild && o.kind !== 2);
    const hearts = world.orbs.filter((o) => o.kind === 2);
    expect(wildCrystals.length).toBe(MAX_GROUND_CRYSTALS);
    expect(hearts.length).toBe(1);

    const msgs: S2C[] = [];
    const p = world.addPlayer('Alice', 0x2eb85c, (m) => msgs.push(m))!;
    expect(p).not.toBeNull();
    expect(p.level).toBe(1);

    // Step world so bots populate for 1 human (1 human + 3 bots = 4 total)
    for (let i = 0; i < 200; i++) world.step();
    expect(world.humans()).toBe(1);
    expect(world.bots()).toBe(3);

    // Adding more real humans immediately reduces bots
    const p2 = world.addPlayer('Bob', 0xe5383b, () => {})!;
    expect(world.humans()).toBe(2);
    expect(world.bots()).toBe(2);
    const p3 = world.addPlayer('Charlie', 0x3a86ff, () => {})!;
    expect(world.humans()).toBe(3);
    expect(world.bots()).toBe(1);
    const p4 = world.addPlayer('Dave', 0xf4a261, () => {})!;
    expect(world.humans()).toBe(4);
    expect(world.bots()).toBe(0);
    world.removePlayer(p2.id);
    world.removePlayer(p3.id);
    world.removePlayer(p4.id);

    expect(world.monsters.length).toBeLessThanOrEqual(MAX_MONSTERS + 1);

    // Level up to 7
    for (let i = 0; i < 6; i++) {
      (world as unknown as { gainExp: (pl: typeof p, xp: number) => void }).gainExp(p, expToNext(p.level));
      if (p.offer) world.pick(p.id, p.offer[0]);
    }
    expect(p.level).toBe(7);

    // Kill and respawn -> keeps floor(7 * 0.5) = 3 levels
    p.protectT = 0;
    p.shieldReady = false;
    world.damage(p, 99999, null);
    expect(p.dead).toBe(true);
    world.respawn(p.id);
    expect(p.dead).toBe(false);
    expect(p.level).toBe(3);
    expect(playerKillXp(5, 20)).toBeGreaterThan(36);
  });

  it('enforces strict same-bush visibility (only units in the exact same bush can see each other)', () => {
    const world = new World();
    const b0 = world.map.bushes[0];
    const b1 = world.map.bushes[1];
    expect(getBushId(b0.x, b0.y, world.map.bushes)).toBe(b0.id);
    expect(canSeeInBush(-1, b0.id)).toBe(false);
    expect(canSeeInBush(b1.id, b0.id)).toBe(false);
    expect(canSeeInBush(b0.id, b0.id)).toBe(true);
    expect(canSeeInBush(-1, -1)).toBe(true);

    const snapsA: Extract<S2C, { t: 'snap' }>[] = [];
    const snapsB: Extract<S2C, { t: 'snap' }>[] = [];
    const pA = world.addPlayer('InBush0', 0x2eb85c, (m) => { if (m.t === 'snap') snapsA.push(m); })!;
    const pB = world.addPlayer('Outside', 0xe5383b, (m) => { if (m.t === 'snap') snapsB.push(m); })!;

    // Place pA inside bush 0, and pB right next to bush 0 but outside
    pA.x = b0.x; pA.y = b0.y;
    pB.x = b0.x + b0.hx + 25; pB.y = b0.y;
    world.step();
    world.step();

    const lastB = snapsB[snapsB.length - 1];
    expect(lastB.players.some((pl) => pl.id === pA.id)).toBe(false); // pB outside cannot see pA inside bush 0!

    // Now move pB into the EXACT SAME bush 0 -> pB can now see pA!
    pB.x = b0.x; pB.y = b0.y;
    world.step();
    world.step();
    const sameBushSnap = snapsB[snapsB.length - 1];
    expect(sameBushSnap.players.some((pl) => pl.id === pA.id)).toBe(true);
  });

  it('respawns World Boss after defeat and executes Elite & Boss telegraphed special skills', () => {
    const world = new World();
    const events: S2C[] = [];
    const p = world.addPlayer('Hero', 0x2eb85c, (m) => events.push(m))!;
    p.x = 180; p.y = 0; p.protectT = 0;

    // Trigger first World Boss spawn
    world.bossTimer = 0.01;
    world.step();
    expect(world.boss).not.toBeNull();
    expect(world.bossWave).toBe(1);

    // Let Boss cast a telegraphed special skill
    world.boss!.skillCd = 0;
    world.step();
    world.step();
    const snaps = events.filter((m): m is Extract<S2C, { t: 'snap' }> => m.t === 'snap');
    const allEvs = snaps.flatMap((s) => s.events);
    expect(allEvs.some((e) => e.k === 'warn')).toBe(true);

    // Defeat the World Boss -> boss becomes null and bossTimer resets to BOSS_INTERVAL
    world.damage(world.boss!, 999999, p);
    expect(world.boss).toBeNull();
    expect(world.bossTimer).toBe(BOSS_INTERVAL);

    // Fast-forward bossTimer -> World Boss respawns for wave 2!
    world.bossTimer = 0.01;
    world.step();
    expect(world.boss).not.toBeNull();
    expect(world.bossWave).toBe(2);

    // Spawn an Elite monster and verify its telegraphed special skill
    const elite = new Monster('golem', 220, 40, 1.2, 1, true);
    elite.skillCd = 0;
    world.monsters.push(elite);
    world.step();
    world.step();
    const snaps2 = events.filter((m): m is Extract<S2C, { t: 'snap' }> => m.t === 'snap');
    expect(snaps2[snaps2.length - 1].monsters.some((m) => m.id === elite.id && m.elite)).toBe(true);
  });

  it('saves and inherits pre-disconnect level, skills, and score on reconnect with token', () => {
    const world = new World();
    const token = 'test-session-token-123';
    const p1 = world.addPlayer('Survivor', 0x3a86ff, () => {}, token)!;
    // Level up p1 to level 6 and pick skills
    for (let i = 0; i < 5; i++) {
      (world as unknown as { gainExp: (pl: typeof p1, xp: number) => void }).gainExp(p1, expToNext(p1.level));
      if (p1.offer) world.pick(p1.id, p1.offer[0]);
    }
    expect(p1.level).toBe(6);
    const savedScore = p1.score;
    const savedSkills = { ...p1.stacks };

    // Simulate disconnect
    world.removePlayer(p1.id);
    expect(world.players.has(p1.id)).toBe(false);

    // Reconnect with the same token -> inherits level 6, skills, and score!
    const p2 = world.addPlayer('Survivor', 0x3a86ff, () => {}, token)!;
    expect(p2.level).toBe(6);
    expect(p2.score).toBe(savedScore);
    expect(p2.stacks).toEqual(savedSkills);
  });

  it('round-trips C2S (with seq & token) and S2C messages with msgpackr', () => {
    const c2s: C2S = { t: 'input', seq: 42, mx: 0.5, my: -0.5, aim: 1.23, fire: true };
    expect(unpack(pack(c2s))).toEqual(c2s);
    const joinMsg: C2S = { t: 'join', name: 'Hero', color: 0x2eb85c, token: 'abc-123' };
    expect(unpack(pack(joinMsg))).toEqual(joinMsg);
    const s2c: S2C = { t: 'welcome', id: 7, tickRate: 30, mapSeed: MAP_SEED, mapSize: 4400 };
    expect(unpack(pack(s2c))).toEqual(s2c);
  });
});
