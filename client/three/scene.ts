import * as THREE from 'three';
import { MAP_HALF, MAP_SIZE } from '../../shared/constants.js';
import { getBushId } from '../../shared/physics.js';
import { MONSTER_TYPES, type GameEvent } from '../../shared/protocol.js';
import { sfx } from '../audio.js';
import type { GameState, MView, PView } from '../state.js';
import {
  lambert, makeArrowGeometry, makeHeartGeometry, makeMonsterModel, makePlayerModel, setBowTint, type Model,
} from './models.js';
import { Particles } from './particles.js';

const MAX_ARROWS = 700, MAX_ORBS = 450, MAX_HEARTS = 32;
const TMP = new THREE.Object3D();
const TMPC = new THREE.Color();

interface Fx { obj: THREE.Object3D; t: number; dur: number; update: (k: number) => void; dispose?: () => void }

const MONSTER_COL: Record<string, [number, number, number]> = {
  slime: [0.3, 0.85, 0.5], bat: [0.55, 0.35, 0.95], golem: [0.6, 0.65, 0.72], skeleton: [0.9, 0.9, 0.9], boss: [0.95, 0.25, 0.45],
};
const ELEM_COL: Record<number, [number, number, number]> = {
  1: [1.35, 0.55, 0.2], // Fire arrow
  2: [0.45, 0.95, 1.35], // Frost arrow
  3: [0.35, 0.25, 0.55], // Pet bolt
  4: [1.3, 0.35, 0.35], // Bomb arrow
};

export class GameRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(40, 1, 20, 4500);
  private sun: THREE.DirectionalLight;
  private particles = new Particles();
  private ctx2d: CanvasRenderingContext2D;
  private floaters = document.getElementById('floaters')!;
  private fxList: Fx[] = [];
  private playerModels = new Map<number, { m: Model; alpha: number; flash: number }>();
  private monsterModels = new Map<number, { m: Model; flash: number; type: string; elite: boolean }>();
  private arrowGeo = makeArrowGeometry();
  private arrows: THREE.InstancedMesh;
  private bullets: THREE.InstancedMesh;
  private orbsMesh: THREE.InstancedMesh;
  private heartsMesh: THREE.InstancedMesh;
  private bMesh1!: THREE.InstancedMesh;
  private bMesh2!: THREE.InstancedMesh;
  private bushCells1: { x: number; z: number; bushId: number }[] = [];
  private bushCells2: { x: number; z: number; bushId: number }[] = [];
  private lastBushId = -2;
  private camTarget = new THREE.Vector3();
  private shake = 0;
  private raycaster = new THREE.Raycaster();
  private ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private w = 1; private h = 1;
  fps = 60;
  private fpsAcc = 0; private fpsN = 0;
  private time = 0;
  private arenaRing: THREE.Mesh;

  constructor(private canvas: HTMLCanvasElement, overlay: HTMLCanvasElement, private state: GameState, private lowEnd: boolean) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !lowEnd, powerPreference: 'high-performance' });
    this.ctx2d = overlay.getContext('2d')!;
    this.renderer.shadowMap.enabled = false; // Crisp baked/contact shadows for locked 60-120fps

    const bg = new THREE.Color(0xdbe4ee);
    this.scene.background = bg;
    this.scene.fog = new THREE.Fog(bg, 1600, 3100);

    // Crisp bright lighting matching Arrow.io
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xb8c7d9, 1.35));
    this.sun = new THREE.DirectionalLight(0xfffdf8, 1.15);
    this.sun.position.set(350, 900, 450);
    this.scene.add(this.sun);

    this.buildGround();
    this.buildObstacles();
    this.arenaRing = this.buildArena();

    this.arrows = new THREE.InstancedMesh(this.arrowGeo, new THREE.MeshLambertMaterial({ vertexColors: true }), MAX_ARROWS);
    this.bullets = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff3b5c }), MAX_ARROWS);
    this.orbsMesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ color: 0xffffff }), MAX_ORBS);
    this.heartsMesh = new THREE.InstancedMesh(makeHeartGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }), MAX_HEARTS);

    for (const im of [this.arrows, this.bullets, this.orbsMesh, this.heartsMesh]) {
      im.frustumCulled = false;
      im.count = 0;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.scene.add(im);
    }
    this.arrows.setColorAt(0, TMPC.setRGB(1, 1, 1));
    this.orbsMesh.setColorAt(0, TMPC.setRGB(1, 1, 1));
    this.scene.add(this.particles.points);

    this.resize();
    addEventListener('resize', () => this.resize());
  }

  // ------------------------------------------------------------ arena setup
  private buildGround() {
    // Classic Arrow.io crisp light-grey grid floor (like Screenshot 1 & 2)
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d')!;
    g.fillStyle = '#edf1f6';
    g.fillRect(0, 0, 256, 256);

    // Subtle alternating tile tint
    g.fillStyle = '#e6ecf3';
    for (let x = 0; x < 4; x++) {
      for (let y = 0; y < 4; y++) {
        if ((x + y) % 2 === 1) g.fillRect(x * 64, y * 64, 64, 64);
      }
    }
    // Fine grid lines
    g.strokeStyle = '#d3dce6';
    g.lineWidth = 2;
    for (let i = 0; i <= 256; i += 64) {
      g.beginPath();
      g.moveTo(i, 0); g.lineTo(i, 256);
      g.moveTo(0, i); g.lineTo(256, i);
      g.stroke();
    }
    // Major tile border
    g.strokeStyle = '#c2cedb';
    g.lineWidth = 3;
    g.strokeRect(0, 0, 256, 256);

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    const size = MAP_SIZE;
    tex.repeat.set(size / 256, size / 256);

    const plane = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: tex }));
    plane.rotation.x = -Math.PI / 2;
    this.scene.add(plane);

    // Outer dark surround (like Screenshot 2)
    const outer = new THREE.Mesh(new THREE.PlaneGeometry(size + 6000, size + 6000), new THREE.MeshBasicMaterial({ color: 0x6c757d }));
    outer.rotation.x = -Math.PI / 2;
    outer.position.y = -2;
    this.scene.add(outer);

    // Crisp 3D outer arena boundary walls
    const wallMat = lambert(0x495057);
    const H = 85;
    const mk = (w: number, d: number, x: number, z: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, H, d), wallMat);
      m.position.set(x, H / 2, z);
      this.scene.add(m);
    };
    mk(size + 60, 30, 0, -MAP_HALF - 15);
    mk(size + 60, 30, 0, MAP_HALF + 15);
    mk(30, size + 60, -MAP_HALF - 15, 0);
    mk(30, size + 60, MAP_HALF + 15, 0);
  }

  private buildArena(): THREE.Mesh {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(366, 380, 64),
      new THREE.MeshBasicMaterial({ color: 0x38a1f3, transparent: true, opacity: 0.45, side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.8;
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(366, 64),
      new THREE.MeshBasicMaterial({ color: 0x38a1f3, transparent: true, opacity: 0.06 }),
    );
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.4;
    this.scene.add(ring, disc);
    return ring;
  }

  private buildObstacles() {
    const { obstacles, bushes } = this.state.map;
    const wallGeo = new THREE.BoxGeometry(1, 1, 1);
    const shadowGeo = new THREE.PlaneGeometry(1, 1);
    shadowGeo.rotateX(-Math.PI / 2);

    // 1. 3D Blocky Walls (Crosses, L-walls, corridors in classic Arrow.io blue/slate/teal)
    const wallColors = [0x38a1f3, 0x7f8c9a, 0x2ec4b6];
    const wallMesh = new THREE.InstancedMesh(wallGeo, lambert(0xffffff), obstacles.length);
    const wallShadows = new THREE.InstancedMesh(
      shadowGeo,
      new THREE.MeshBasicMaterial({ color: 0x9aa8b8, transparent: true, opacity: 0.45, depthWrite: false }),
      obstacles.length,
    );
    const wallH = 66;
    obstacles.forEach((o, i) => {
      const w = o.hx * 2, d = o.hy * 2;
      TMP.position.set(o.x, wallH / 2, o.y);
      TMP.rotation.set(0, 0, 0);
      TMP.scale.set(w, wallH, d);
      TMP.updateMatrix();
      wallMesh.setMatrixAt(i, TMP.matrix);
      wallMesh.setColorAt(i, TMPC.setHex(wallColors[o.color] ?? 0x38a1f3));

      // Subtle offset drop shadow on the floor
      TMP.position.set(o.x + 8, 0.3, o.y + 10);
      TMP.scale.set(w + 8, 1, d + 8);
      TMP.updateMatrix();
      wallShadows.setMatrixAt(i, TMP.matrix);
    });
    this.scene.add(wallShadows, wallMesh);

    // 2. Checkerboard 3D Grass Bush Zones (matching Screenshot 3)
    const cell = 28; // each grass cube is 28x28
    this.bushCells1 = [];
    this.bushCells2 = [];
    bushes.forEach((b, idx) => {
      const bid = b.id ?? idx;
      const nx = Math.max(1, Math.round((b.hx * 2) / cell));
      const ny = Math.max(1, Math.round((b.hy * 2) / cell));
      const startX = b.x - b.hx + cell / 2;
      const startY = b.y - b.hy + cell / 2;
      for (let ix = 0; ix < nx; ix++) {
        for (let iy = 0; iy < ny; iy++) {
          const pt = { x: startX + ix * cell, z: startY + iy * cell, bushId: bid };
          if ((ix + iy) % 2 === 0) this.bushCells1.push(pt);
          else this.bushCells2.push(pt);
        }
      }
    });
    this.bMesh1 = new THREE.InstancedMesh(wallGeo, lambert(0xffffff), this.bushCells1.length);
    this.bMesh2 = new THREE.InstancedMesh(wallGeo, lambert(0xffffff), this.bushCells2.length);
    this.bMesh1.frustumCulled = false;
    this.bMesh2.frustumCulled = false;
    this.scene.add(this.bMesh1, this.bMesh2);
    this.updateBushInstances(-1);
  }

  /** Keep all bushes 100% visible; only lighten the color (and slightly lower height) of the specific bush the player is inside. */
  private updateBushInstances(myBushId: number) {
    if (myBushId === this.lastBushId) return;
    this.lastBushId = myBushId;
    const cell = 28;
    this.bushCells1.forEach((pt, i) => {
      const inside = pt.bushId === myBushId && myBushId >= 0;
      const h = inside ? 24 : 36;
      TMP.position.set(pt.x, h / 2, pt.z);
      TMP.rotation.set(0, 0, 0);
      TMP.scale.set(cell + 0.4, h, cell + 0.4);
      TMP.updateMatrix();
      this.bMesh1.setMatrixAt(i, TMP.matrix);
      this.bMesh1.setColorAt(i, TMPC.setHex(inside ? 0xb5ea8c : 0x76b843));
    });
    this.bushCells2.forEach((pt, i) => {
      const inside = pt.bushId === myBushId && myBushId >= 0;
      const h = inside ? 24 : 36;
      TMP.position.set(pt.x, h / 2, pt.z);
      TMP.rotation.set(0, 0, 0);
      TMP.scale.set(cell + 0.4, h, cell + 0.4);
      TMP.updateMatrix();
      this.bMesh2.setMatrixAt(i, TMP.matrix);
      this.bMesh2.setColorAt(i, TMPC.setHex(inside ? 0xa0de74 : 0x64a433));
    });
    this.bMesh1.instanceMatrix.needsUpdate = true;
    this.bMesh2.instanceMatrix.needsUpdate = true;
    if (this.bMesh1.instanceColor) this.bMesh1.instanceColor.needsUpdate = true;
    if (this.bMesh2.instanceColor) this.bMesh2.instanceColor.needsUpdate = true;
  }

  // ------------------------------------------------------------ resize & projection
  resize() {
    this.w = innerWidth;
    this.h = innerHeight;
    const dpr = Math.min(devicePixelRatio || 1, this.lowEnd ? 1.15 : 1.5);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.w, this.h, false);
    const o = this.ctx2d.canvas;
    o.width = this.w * dpr;
    o.height = this.h * dpr;
    this.ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.camera.aspect = this.w / this.h;
    this.camera.updateProjectionMatrix();
    this.particles.setScale(this.h * dpr, this.camera.fov);
  }

  /** Project a screen point onto the ground plane. Returns logic coords (x, y). */
  screenToGround(sx: number, sy: number): { x: number; y: number } | null {
    const ndc = new THREE.Vector2((sx / this.w) * 2 - 1, -(sy / this.h) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const p = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.ground, p) ? { x: p.x, y: p.z } : null;
  }

  private project(x: number, y: number, z: number): { x: number; y: number; ok: boolean } {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * this.w, y: (-v.y * 0.5 + 0.5) * this.h, ok: v.z < 1 };
  }

  // ------------------------------------------------------------ frame
  render(dt: number) {
    this.time += dt;
    const st = this.state;
    const t = this.time;

    this.fpsAcc += dt;
    this.fpsN++;
    if (this.fpsAcc > 0.5) {
      this.fps = this.fpsN / this.fpsAcc;
      this.fpsAcc = 0;
      this.fpsN = 0;
    }

    // Steep top-down camera angle matching Arrow.io (Screenshot 1/2/3)
    const me = st.havePos ? { x: st.px, y: st.py } : { x: Math.cos(t * 0.22) * 380, y: Math.sin(t * 0.22) * 380 };
    const aspect = this.w / this.h;
    const zoom = (aspect < 1 ? 1 + (1 - aspect) * 0.85 : 1) * (1 + Math.min(st.me?.lvl ?? 1, 20) * 0.005);
    this.camTarget.x += (me.x - this.camTarget.x) * (1 - Math.exp(-12 * dt));
    this.camTarget.z += (me.y - this.camTarget.z) * (1 - Math.exp(-12 * dt));
    const sx = this.shake > 0.01 ? (Math.random() - 0.5) * this.shake : 0;
    const sz = this.shake > 0.01 ? (Math.random() - 0.5) * this.shake : 0;
    this.shake *= Math.exp(-10 * dt);

    this.camera.position.set(this.camTarget.x + sx, 920 * zoom, this.camTarget.z + 440 * zoom + sz);
    this.camera.lookAt(this.camTarget.x + sx, 0, this.camTarget.z + sz);

    const cx = this.camTarget.x, cz = this.camTarget.z;
    const near = (x: number, y: number, r = 1050) => Math.abs(x - cx) < r && Math.abs(y - cz) < r;

    this.syncPlayers(near, t);
    this.syncMonsters(near, t);
    this.syncProjectiles(near, t);
    this.syncOrbsAndHearts(near, t);
    this.processEvents();
    this.updateFx(dt);
    this.particles.update(dt);
    this.arenaRing.rotation.z = t * 0.18;

    // Strict same-bush transparency: only the bush the local player is currently inside becomes semi-transparent
    const myBushId = st.havePos && !st.dead ? getBushId(st.px, st.py, st.map.bushes) : -1;
    this.updateBushInstances(myBushId);

    this.renderer.render(this.scene, this.camera);
    this.drawOverlay();
  }

  private syncPlayers(near: (x: number, y: number, r?: number) => boolean, t: number) {
    const st = this.state;
    for (const [id, e] of this.playerModels) {
      if (!st.players.has(id)) {
        this.scene.remove(e.m.group);
        this.playerModels.delete(id);
      }
    }
    for (const p of st.players.values()) {
      let e = this.playerModels.get(p.id);
      if (!e) {
        e = { m: makePlayerModel(p.color), alpha: 1, flash: 0 };
        this.scene.add(e.m.group);
        this.playerModels.set(p.id, e);
      }
      const g = e.m.group;
      g.visible = !p.dead && near(p.rx, p.ry);
      if (!g.visible) continue;
      g.position.set(p.rx, 0, p.ry);
      (e.m.extra.inner as THREE.Object3D).rotation.y = -p.raim;
      e.m.anim(t + p.id, p.speed, 0);

      const wantAlpha = p.hidden ? 0.55 : 1;
      if (Math.abs(e.alpha - wantAlpha) > 0.01) {
        e.alpha += (wantAlpha - e.alpha) * 0.2;
        for (const m of e.m.mats) { m.transparent = e.alpha < 0.99; m.opacity = e.alpha; }
      }
      const f = p.hitFlash > 0 ? 0.65 : 0;
      if (f !== e.flash) {
        e.flash = f;
        for (const m of e.m.mats) m.emissive.setRGB(f, f * 0.8, f * 0.8);
        setBowTint(e.m, p.fire > 0, p.frost > 0);
      }
      (e.m.extra.shield as THREE.Object3D).visible = p.shield;
      (e.m.extra.ring as THREE.Object3D).visible = p.protect;
      if (e.m.extra.crown) (e.m.extra.crown as THREE.Object3D).visible = st.lb[0]?.id === p.id;
      if (e.m.extra.petGroup) (e.m.extra.petGroup as THREE.Object3D).visible = (p.pet ?? 0) > 0;
    }
  }

  private syncMonsters(near: (x: number, y: number, r?: number) => boolean, t: number) {
    const st = this.state;
    for (const [id, e] of this.monsterModels) {
      if (!st.monsters.has(id)) {
        this.scene.remove(e.m.group);
        this.monsterModels.delete(id);
      }
    }
    for (const m of st.monsters.values()) {
      const type = MONSTER_TYPES[m.type];
      const isElite = !!m.elite;
      let e = this.monsterModels.get(m.id);
      if (!e || e.elite !== isElite) {
        if (e) this.scene.remove(e.m.group);
        const r = { slime: 20, bat: 14, golem: 36, skeleton: 18, boss: 92 }[type] ?? 20;
        e = { m: makeMonsterModel(type, r, isElite), flash: 0, type, elite: isElite };
        this.scene.add(e.m.group);
        this.monsterModels.set(m.id, e);
      }
      const g = e.m.group;
      g.visible = near(m.rx, m.ry, 1020);
      if (!g.visible) continue;
      const bob = type === 'bat' ? g.position.y : 0;
      g.position.set(m.rx, bob, m.ry);
      g.rotation.y = -m.a;
      e.m.anim(t + m.id * 0.37, 20, 0);
      const f = m.hitFlash > 0 ? 0.7 : 0;
      if (f !== e.flash) {
        e.flash = f;
        for (const mt of e.m.mats) mt.emissive.setRGB(f, f, f);
      }
    }
  }

  private syncProjectiles(near: (x: number, y: number, r?: number) => boolean, t: number) {
    const st = this.state;
    let ai = 0, bi = 0;
    for (const p of st.projs.values()) {
      if (!near(p.rx, p.ry)) continue;
      if (p.hostile || p.e === 3) {
        if (bi >= MAX_ARROWS) continue;
        const sc = p.e === 3 ? 6.5 : 8.5 + Math.sin(t * 18 + p.id) * 1.0;
        TMP.position.set(p.rx, 26, p.ry);
        TMP.rotation.set(0, 0, 0);
        TMP.scale.setScalar(sc);
        TMP.updateMatrix();
        this.bullets.setMatrixAt(bi++, TMP.matrix);
        continue;
      }
      if (ai >= MAX_ARROWS) continue;
      // 3D Feathered Arrow scaled by p.s (Giant Arrow makes the whole arrow huge!)
      const sc = p.s || 1;
      TMP.position.set(p.rx, 26, p.ry);
      TMP.rotation.set(0, -Math.atan2(p.vy, p.vx), 0);
      TMP.scale.set(sc * 1.15, sc * 1.25, sc * 1.25);
      TMP.updateMatrix();
      this.arrows.setMatrixAt(ai, TMP.matrix);

      const ec = ELEM_COL[p.e];
      if (ec) TMPC.setRGB(ec[0], ec[1], ec[2]);
      else TMPC.setRGB(1, 1, 1);
      this.arrows.setColorAt(ai, TMPC);
      ai++;
    }
    this.arrows.count = ai;
    this.bullets.count = bi;
    this.arrows.instanceMatrix.needsUpdate = true;
    this.bullets.instanceMatrix.needsUpdate = true;
    if (this.arrows.instanceColor) this.arrows.instanceColor.needsUpdate = true;
  }

  private syncOrbsAndHearts(near: (x: number, y: number, r?: number) => boolean, t: number) {
    let oi = 0, hi = 0;
    for (const o of this.state.orbs.values()) {
      if (!near(o.rx, o.ry)) continue;
      if (o.k === 2) {
        // 3D Red Heart pickup (like Screenshot 1/2/3)
        if (hi >= MAX_HEARTS) continue;
        TMP.position.set(o.rx, 16 + Math.sin(t * 3.5 + o.id) * 3, o.ry);
        TMP.rotation.set(-0.5, t * 2.2 + o.id, 0);
        TMP.scale.setScalar(1.05);
        TMP.updateMatrix();
        this.heartsMesh.setMatrixAt(hi++, TMP.matrix);
        continue;
      }
      if (oi >= MAX_ORBS) continue;
      // Blue Diamond XP Crystal (like Screenshot 1/2)
      const isBig = o.k === 1 || o.v >= 22;
      const s = isBig ? 12.5 : 9.2;
      TMP.position.set(o.rx, 12 + Math.sin(t * 3 + o.id) * 2.2, o.ry);
      TMP.rotation.set(0, t * 1.8 + o.id, 0);
      TMP.scale.set(s, s * 1.2, s);
      TMP.updateMatrix();
      this.orbsMesh.setMatrixAt(oi, TMP.matrix);
      if (isBig) TMPC.setHex(0x00b4d8);
      else TMPC.setHex(0x38b6ff);
      this.orbsMesh.setColorAt(oi, TMPC);
      oi++;
    }
    this.orbsMesh.count = oi;
    this.heartsMesh.count = hi;
    this.orbsMesh.instanceMatrix.needsUpdate = true;
    this.heartsMesh.instanceMatrix.needsUpdate = true;
    if (this.orbsMesh.instanceColor) this.orbsMesh.instanceColor.needsUpdate = true;
  }

  // ------------------------------------------------------------ events / fx
  banner: (text: string) => void = () => {};

  private processEvents() {
    const st = this.state;
    const evs = st.events;
    st.events = [];
    for (const e of evs) this.handleEvent(e);
  }

  private nearMe(x: number, y: number, r: number) {
    return Math.hypot(x - this.state.px, y - this.state.py) < r;
  }

  private handleEvent(e: GameEvent) {
    const st = this.state;
    const x = e.x ?? 0, y = e.y ?? 0;
    switch (e.k) {
      case 'hit': {
        this.particles.burst(x, 30, y, e.crit ? 10 : 5, e.crit ? 190 : 120, 0.3, e.crit ? 13 : 9, TMPC.setHex(e.crit ? 0xffbe0b : 0xff4d6d), 450);
        this.floater(x, 48, y, String(e.v), e.crit ? 'dmg crit' : 'dmg');
        if (this.nearMe(x, y, 600)) sfx.hit(!!e.crit);
        if (e.crit && this.nearMe(x, y, 450)) this.shake = Math.max(this.shake, 5);
        break;
      }
      case 'heal': {
        this.floater(x, 54, y, `+${e.v} HP`, 'dmg heal');
        this.particles.burst(x, 26, y, 12, 140, 0.45, 11, TMPC.setHex(0x2ec4b6), 150);
        if (this.nearMe(x, y, 500)) sfx.coin();
        break;
      }
      case 'wallhit': {
        if (this.nearMe(x, y, 800)) this.spawnStuckArrow(x, y, e.a ?? 0, e.r ?? 1);
        break;
      }
      case 'kill': {
        const isP = e.a === 99;
        const c = isP ? [0.95, 0.3, 0.3] : (MONSTER_COL[MONSTER_TYPES[e.a ?? 0]] ?? [0.4, 0.8, 0.5]);
        const r = e.r ?? 20;
        this.particles.burst(x, 28, y, isP ? 24 : 12, isP ? 280 : 180, 0.55, 13, TMPC.setRGB(c[0], c[1], c[2]), 500);
        this.ringFx(x, y, r * 2.0, new THREE.Color(c[0], c[1], c[2]), 0.38);
        if (this.nearMe(x, y, 700)) { sfx.kill(); if (isP) this.shake = Math.max(this.shake, 8); }
        break;
      }
      case 'level': {
        this.ringFx(x, y, 110, new THREE.Color(0x38b6ff), 0.55);
        this.particles.burst(x, 24, y, 18, 220, 0.6, 13, TMPC.setHex(0x38b6ff), 200);
        if (e.a === st.myId) { sfx.level(); }
        break;
      }
      case 'boss': this.banner('⚠ 世界 Boss 降临中央竞技场！'); sfx.boss(); this.shake = 12; break;
      case 'bossdead': {
        this.banner('Boss 被击败！满地蓝钻！');
        this.shake = 14;
        this.ringFx(x, y, 280, new THREE.Color(0xf72585), 0.75);
        this.particles.burst(x, 50, y, 28, 450, 0.9, 18, TMPC.setHex(0xffbe0b), 350);
        sfx.explode();
        break;
      }
      case 'shot': {
        const mine = e.v === st.myId;
        const pe = this.playerModels.get(e.v ?? 0);
        if (pe && pe.m.extra.bow) pe.m.extra.bow.position.x = 11;
        if (mine || this.nearMe(x, y, 500)) sfx.shoot(mine);
        break;
      }
      case 'explode': {
        const r = e.r ?? 90;
        this.ringFx(x, y, r, new THREE.Color(0xff595e), 0.38);
        this.particles.burst(x, 28, y, 20, 280, 0.5, 15, TMPC.setHex(0xff595e), 300);
        if (this.nearMe(x, y, 700)) { sfx.explode(); this.shake = Math.max(this.shake, 7); }
        break;
      }
      case 'shieldbreak':
        this.ringFx(x, y, 75, new THREE.Color(0x38b6ff), 0.35);
        if (this.nearMe(x, y, 600)) sfx.shield();
        break;
      case 'warn': {
        const dur = e.dur ?? 0.85;
        const r = e.r ?? 110;
        if (e.shape === 'line') {
          this.warnLineFx(x, y, e.tx ?? x + 200, e.ty ?? y, r, dur);
        } else {
          this.warnCircleFx(x, y, r, dur);
        }
        break;
      }
    }
  }

  private discGeo = new THREE.CircleGeometry(1, 36);
  private warnPlaneGeo = new THREE.PlaneGeometry(1, 1);

  /** Glowing red AoE danger telegraph circle on the arena floor (outer border + filling inner disc). */
  private warnCircleFx(x: number, y: number, r: number, dur: number) {
    const grp = new THREE.Group();
    grp.position.set(x, 1.4, y);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xff2a55, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false });
    const fillMat = new THREE.MeshBasicMaterial({ color: 0xff2a55, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false });
    const ring = new THREE.Mesh(this.ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.scale.setScalar(r);
    const fill = new THREE.Mesh(this.discGeo, fillMat);
    fill.rotation.x = -Math.PI / 2;
    fill.scale.setScalar(0.05);
    grp.add(ring, fill);
    this.scene.add(grp);
    this.fxList.push({
      obj: grp, t: 0, dur,
      update: (k) => {
        fill.scale.setScalar(Math.max(1, r * k));
        fillMat.opacity = 0.16 + 0.32 * k;
        ringMat.opacity = 0.65 + 0.35 * Math.sin(k * 24);
      },
      dispose: () => { ringMat.dispose(); fillMat.dispose(); },
    });
  }

  /** Glowing red rectangular charge corridor telegraph on the arena floor. */
  private warnLineFx(x0: number, y0: number, x1: number, y1: number, halfW: number, dur: number) {
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.max(20, Math.hypot(dx, dy));
    const ang = Math.atan2(dy, dx);
    const grp = new THREE.Group();
    grp.position.set((x0 + x1) * 0.5, 1.4, (y0 + y1) * 0.5);
    grp.rotation.y = -ang;

    const bgMat = new THREE.MeshBasicMaterial({ color: 0xff2a55, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false });
    const fillMat = new THREE.MeshBasicMaterial({ color: 0xff2a55, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
    const bg = new THREE.Mesh(this.warnPlaneGeo, bgMat);
    bg.rotation.x = -Math.PI / 2;
    bg.scale.set(len, halfW * 2, 1);

    const fill = new THREE.Mesh(this.warnPlaneGeo, fillMat);
    fill.rotation.x = -Math.PI / 2;
    fill.scale.set(1, halfW * 2, 1);
    grp.add(bg, fill);
    this.scene.add(grp);
    this.fxList.push({
      obj: grp, t: 0, dur,
      update: (k) => {
        fill.scale.set(Math.max(1, len * k), halfW * 2, 1);
        fill.position.x = -len * 0.5 * (1 - k);
        bgMat.opacity = 0.2 + 0.2 * Math.sin(k * 22);
      },
      dispose: () => { bgMat.dispose(); fillMat.dispose(); },
    });
  }

  private stuckMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  private spawnStuckArrow(x: number, y: number, a: number, scale: number) {
    if (this.fxList.length > 35) return;
    const m = new THREE.Mesh(this.arrowGeo, this.stuckMat);
    m.position.set(x - Math.cos(a) * 10, 26, y - Math.sin(a) * 10);
    m.rotation.y = -a;
    m.scale.setScalar(scale * 1.15);
    this.scene.add(m);
    this.fxList.push({
      obj: m,
      t: 0,
      dur: 0.55,
      update: (k) => {
        if (k < 0.25) m.rotation.z = Math.sin(k * 90) * 0.08 * (1 - k * 4);
      },
    });
  }

  private ringGeo = new THREE.RingGeometry(0.86, 1, 36);
  private ringFx(x: number, y: number, r: number, color: THREE.Color, dur: number) {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false });
    const m = new THREE.Mesh(this.ringGeo, mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 2.5, y);
    this.scene.add(m);
    this.fxList.push({
      obj: m, t: 0, dur,
      update: (k) => {
        m.scale.setScalar(Math.max(1, r * (0.18 + 0.82 * (1 - (1 - k) ** 3))));
        mat.opacity = 0.85 * (1 - k);
      },
      dispose: () => mat.dispose(),
    });
  }

  private updateFx(dt: number) {
    for (let i = this.fxList.length - 1; i >= 0; i--) {
      const f = this.fxList[i];
      f.t += dt;
      const k = Math.min(1, f.t / f.dur);
      f.update(k);
      if (k >= 1) {
        this.scene.remove(f.obj);
        f.dispose?.();
        this.fxList.splice(i, 1);
      }
    }
  }

  floater(x: number, h: number, y: number, text: string, cls: string) {
    if (this.floaters.childElementCount > 36) return;
    const p = this.project(x, h, y);
    if (!p.ok || p.x < -40 || p.x > this.w + 40 || p.y < -40 || p.y > this.h + 40) return;
    const d = document.createElement('div');
    d.className = cls;
    d.textContent = text;
    d.style.left = `${p.x + (Math.random() - 0.5) * 14}px`;
    d.style.top = `${p.y}px`;
    d.addEventListener('animationend', () => d.remove());
    this.floaters.appendChild(d);
  }

  addShake(v: number) { this.shake = Math.max(this.shake, v); }

  // ------------------------------------------------------------ overlay (Arrow.io segmented HP bars & names)
  private drawOverlay() {
    const c = this.ctx2d;
    const st = this.state;
    c.clearRect(0, 0, this.w, this.h);
    c.textAlign = 'center';
    c.lineJoin = 'round';

    // Local player aiming guide line
    if (st.havePos && !st.dead) {
      const a = st.localAim;
      const p0 = this.project(st.px + Math.cos(a) * 32, 4, st.py + Math.sin(a) * 32);
      const p1 = this.project(st.px + Math.cos(a) * 240, 4, st.py + Math.sin(a) * 240);
      if (p0.ok && p1.ok) {
        c.save();
        c.strokeStyle = 'rgba(40, 60, 90, 0.32)';
        c.lineWidth = 2;
        c.setLineDash([6, 6]);
        c.beginPath();
        c.moveTo(p0.x, p0.y);
        c.lineTo(p1.x, p1.y);
        c.stroke();
        c.restore();
      }
    }

    // Classic Arrow.io segmented red HP bar helper (Screenshot 1/2/3)
    const drawSegmentedBar = (cx: number, cy: number, w: number, h: number, hp: number, maxHp: number, fillColor: string) => {
      const frac = Math.max(0, Math.min(1, hp / Math.max(1, maxHp)));
      const cells = Math.max(3, Math.min(10, Math.round(maxHp / 25)));
      const x0 = Math.round(cx - w / 2);
      const y0 = Math.round(cy);

      c.fillStyle = '#1f2430';
      c.fillRect(x0 - 2, y0 - 2, w + 4, h + 4);
      c.fillStyle = '#495057';
      c.fillRect(x0, y0, w, h);
      c.fillStyle = fillColor;
      c.fillRect(x0, y0, Math.round(w * frac), h);

      // Black segment dividers
      c.fillStyle = '#1f2430';
      for (let i = 1; i < cells; i++) {
        const sx = Math.round(x0 + (w * i) / cells);
        c.fillRect(sx, y0, 1.5, h);
      }
    };

    for (const m of st.monsters.values()) {
      const type = MONSTER_TYPES[m.type];
      if (type === 'boss') continue;
      if (!m.elite && m.hp >= m.maxHp) continue;
      const e = this.monsterModels.get(m.id);
      if (!e || !e.m.group.visible) continue;
      const baseHgt = ({ slime: 46, bat: 64, golem: 96, skeleton: 72, boss: 190 } as Record<string, number>)[type] ?? 55;
      const hgt = m.elite ? baseHgt * 1.45 + 10 : baseHgt;
      const p = this.project(m.rx, hgt, m.ry);
      if (p.ok) {
        if (m.elite) {
          drawSegmentedBar(p.x, p.y, 52, 7, m.hp, m.maxHp, '#f72585');
          c.font = '800 11px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
          c.strokeStyle = 'rgba(20,24,36,0.9)';
          c.lineWidth = 3;
          c.strokeText('⚡精英', p.x, p.y - 6);
          c.fillStyle = '#ffd166';
          c.fillText('⚡精英', p.x, p.y - 6);
        } else {
          drawSegmentedBar(p.x, p.y, 38, 6, m.hp, m.maxHp, '#e5383b');
        }
      }
    }

    c.font = '700 13px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
    for (const p of st.players.values()) {
      const e = this.playerModels.get(p.id);
      if (!e || !e.m.group.visible) continue;
      const s = this.project(p.rx, 86, p.ry);
      if (!s.ok) continue;
      const a = p.hidden ? 0.68 : 1;
      c.globalAlpha = a;
      drawSegmentedBar(s.x, s.y, 62, 8, p.hp, p.maxHp, '#e5383b');
      const label = `${p.hidden ? '🌿 ' : ''}${p.bot ? '🤖 ' : ''}${p.name}`;
      c.fillStyle = '#1f2430';
      c.fillText(label, s.x + 1, s.y - 6);
      c.strokeStyle = 'rgba(255,255,255,0.85)';
      c.lineWidth = 3;
      c.strokeText(label, s.x, s.y - 7);
      c.fillStyle = '#1b1f2a';
      c.fillText(label, s.x, s.y - 7);
      c.globalAlpha = 1;
    }

    if (st.hurtFlash > 0.01) {
      const g = c.createRadialGradient(this.w / 2, this.h / 2, Math.min(this.w, this.h) * 0.35, this.w / 2, this.h / 2, Math.max(this.w, this.h) * 0.7);
      g.addColorStop(0, 'rgba(229,56,59,0)');
      g.addColorStop(1, `rgba(229,56,59,${Math.min(0.45, st.hurtFlash * 0.5)})`);
      c.fillStyle = g;
      c.fillRect(0, 0, this.w, this.h);
    }
  }
}

export type { MView, PView };
