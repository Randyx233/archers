import { MAP_HALF } from '../../shared/constants.js';
import type { Player, World } from './World.js';

/** Simple bot: farm monsters/orbs, kite enemies, flee when low, roam otherwise. */
export class BotBrain {
  respawnIn = 0;
  pickIn = 1;
  private wx = 0;
  private wy = 0;
  private wanderT = 0;
  private strafe = Math.random() < 0.5 ? 1 : -1;
  private strafeT = 0;
  private aimJitter = (Math.random() - 0.5) * 0.18;

  think(world: World, p: Player, dt: number) {
    const { enemy, orb, threatened } = world.senseNearest(p, 640);
    let mx = 0, my = 0, fire = false, aim = p.input.aim;
    this.strafeT -= dt;
    if (this.strafeT <= 0) { this.strafe = -this.strafe; this.strafeT = 0.8 + Math.random() * 1.6; }

    const lowHp = p.hp < p.maxHp * 0.35;
    if (enemy) {
      const dx = enemy.x - p.x, dy = enemy.y - p.y;
      const dist = Math.hypot(dx, dy) || 1;
      const nx = dx / dist, ny = dy / dist;
      aim = Math.atan2(dy, dx) + this.aimJitter;
      fire = dist < 580;
      const ideal = lowHp ? 520 : threatened > 3 ? 330 : 280;
      const radial = dist < ideal - 40 ? -1 : dist > ideal + 60 ? 0.8 : 0;
      mx = nx * radial + -ny * this.strafe * 0.7;
      my = ny * radial + nx * this.strafe * 0.7;
      if (lowHp && dist < 450) { mx = -nx; my = -ny; }
    } else if (orb) {
      const dx = orb.x - p.x, dy = orb.y - p.y, d = Math.hypot(dx, dy) || 1;
      mx = dx / d; my = dy / d;
    } else {
      this.wanderT -= dt;
      if (this.wanderT <= 0 || Math.hypot(this.wx - p.x, this.wy - p.y) < 80) {
        this.wx = (Math.random() * 2 - 1) * (MAP_HALF - 300);
        this.wy = (Math.random() * 2 - 1) * (MAP_HALF - 300);
        this.wanderT = 6 + Math.random() * 6;
      }
      const dx = this.wx - p.x, dy = this.wy - p.y, d = Math.hypot(dx, dy) || 1;
      mx = dx / d; my = dy / d;
      aim = Math.atan2(my, mx);
    }
    // bots get stuck on trees sometimes; nudge with strafe component
    p.input = { mx: mx * 0.95, my: my * 0.95, aim, fire };
  }
}
