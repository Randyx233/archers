import * as THREE from 'three';

export interface Model {
  group: THREE.Group;
  body: THREE.Mesh;
  mats: THREE.MeshLambertMaterial[];
  anim: (t: number, speed: number, dt: number) => void;
  extra: Record<string, THREE.Object3D>;
}

export const lambert = (color: number | THREE.Color, opts: THREE.MeshLambertMaterialParameters = {}) =>
  new THREE.MeshLambertMaterial({ color, ...opts });

/** Build a single merged BufferGeometry with vertex colors for a 3D feathered arrow along +X. */
export function makeArrowGeometry(): THREE.BufferGeometry {
  const parts: { geo: THREE.BufferGeometry; color: THREE.Color }[] = [];

  // 1. Wooden shaft along X (-18 .. +12)
  const shaft = new THREE.BoxGeometry(30, 2.4, 2.4);
  shaft.translate(-3, 0, 0);
  parts.push({ geo: shaft, color: new THREE.Color(0x9c6b3b) });

  // 2. Sharp 4-sided arrowhead at the front (+12 .. +24)
  const tip = new THREE.ConeGeometry(4.6, 13, 4);
  tip.rotateZ(-Math.PI / 2);
  tip.rotateX(Math.PI / 4);
  tip.translate(18, 0, 0);
  parts.push({ geo: tip, color: new THREE.Color(0xeef4f8) });

  // 3. Crossed tail feathers (fletching) at the rear (-19 .. -10)
  const finH = new THREE.BoxGeometry(10, 7.5, 1.1);
  finH.translate(-15, 0, 0);
  const finV = new THREE.BoxGeometry(10, 1.1, 7.5);
  finV.translate(-15, 0, 0);
  parts.push({ geo: finH, color: new THREE.Color(0xffffff) });
  parts.push({ geo: finV, color: new THREE.Color(0xff4d6d) });

  return mergeColoredGeometries(parts);
}

/** Build a 3D blocky heart geometry for ground HP pickups (like Screenshot 1/2/3). */
export function makeHeartGeometry(): THREE.BufferGeometry {
  const parts: { geo: THREE.BufferGeometry; color: THREE.Color }[] = [];
  const c = new THREE.Color(0xff2a55);
  const base = new THREE.BoxGeometry(12, 12, 7);
  base.rotateZ(Math.PI / 4);
  const lobeL = new THREE.BoxGeometry(11, 11, 7);
  lobeL.rotateZ(Math.PI / 4);
  lobeL.translate(-4.5, 4.5, 0);
  const lobeR = new THREE.BoxGeometry(11, 11, 7);
  lobeR.rotateZ(Math.PI / 4);
  lobeR.translate(4.5, 4.5, 0);
  parts.push({ geo: base, color: c }, { geo: lobeL, color: c }, { geo: lobeR, color: c });
  const merged = mergeColoredGeometries(parts);
  merged.scale(1.15, 1.15, 1.15);
  return merged;
}

function mergeColoredGeometries(parts: { geo: THREE.BufferGeometry; color: THREE.Color }[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const col: number[] = [];
  for (const { geo, color } of parts) {
    const nonIdx = geo.index ? geo.toNonIndexed() : geo;
    const p = nonIdx.getAttribute('position');
    const n = nonIdx.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      norm.push(n ? n.getX(i) : 0, n ? n.getY(i) : 1, n ? n.getZ(i) : 0);
      col.push(color.r, color.g, color.b);
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return out;
}

const G = {
  box: new THREE.BoxGeometry(1, 1, 1),
  headBox: new THREE.BoxGeometry(22, 20, 22),
  hoodBox: new THREE.BoxGeometry(24, 11, 24),
  hoodPeak: new THREE.ConeGeometry(13, 12, 4),
  torsoBox: new THREE.BoxGeometry(18, 22, 16),
  beltBox: new THREE.BoxGeometry(19, 4, 17),
  limbBox: new THREE.BoxGeometry(7, 12, 7),
  armBox: new THREE.BoxGeometry(12, 6, 6),
  eyeBox: new THREE.BoxGeometry(2.2, 3.6, 3.2),
  bowArc: new THREE.TorusGeometry(20, 2.2, 4, 12, Math.PI),
  string: new THREE.CylinderGeometry(0.6, 0.6, 40, 4),
  nockedArrow: makeArrowGeometry(),
  sphere: new THREE.SphereGeometry(1, 14, 10),
  cone: new THREE.ConeGeometry(1, 1, 6),
  ico: new THREE.IcosahedronGeometry(1, 0),
  torus: new THREE.TorusGeometry(1, 0.08, 6, 24),
  wing: new THREE.PlaneGeometry(1, 1),
  protectRing: new THREE.RingGeometry(32, 38, 32),
  shadowDisc: new THREE.CircleGeometry(1, 20),
  quiver: new THREE.BoxGeometry(6, 18, 7),
  crown: new THREE.CylinderGeometry(8.5, 6.5, 6.5, 6, 1, true),
};

const skinColor = 0xffdbb5;
const eyeMat = new THREE.MeshBasicMaterial({ color: 0x151826 });
const whiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
const redEye = new THREE.MeshBasicMaterial({ color: 0xff3b3b });
const goldEye = new THREE.MeshBasicMaterial({ color: 0xffd166 });

const shadowMat = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 4, 32, 32, 30);
  grad.addColorStop(0, 'rgba(0,0,0,0.34)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  return new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
})();

function makeShadowBlob(radius: number): THREE.Mesh {
  const m = new THREE.Mesh(G.shadowDisc, shadowMat);
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.5;
  m.scale.setScalar(radius);
  return m;
}

function bowMesh(): THREE.Group {
  const g = new THREE.Group();
  const arcMat = lambert(0x7c4dff);
  arcMat.color.setHex(0x8d5524);
  const arc = new THREE.Mesh(G.bowArc, arcMat);
  arc.rotation.z = -Math.PI / 2;
  const str = new THREE.Mesh(G.string, new THREE.MeshBasicMaterial({ color: 0xf1f5f9 }));
  const nocked = new THREE.Mesh(G.nockedArrow, new THREE.MeshLambertMaterial({ vertexColors: true }));
  nocked.scale.setScalar(0.75);
  nocked.position.x = 6;
  g.add(arc, str, nocked);
  g.userData.arcMat = arcMat;
  return g;
}

/**
 * Classic Arrow.io 3D Voxel/Blocky Archer:
 * - Blocky hooded head (like the green hood archer in Screenshot 1)
 * - Cube torso + belt + cape + quiver
 * - Floating black sphere pet companion (Screenshot 1 & 3)
 */
export function makePlayerModel(color: number): Model {
  const group = new THREE.Group();
  const primary = new THREE.Color(color);
  const darker = primary.clone().multiplyScalar(0.72);

  const bodyMat = lambert(primary);
  const body = new THREE.Mesh(G.torsoBox, bodyMat);
  body.position.y = 22;

  const beltMat = lambert(0x2b2d42);
  const belt = new THREE.Mesh(G.beltBox, beltMat);
  belt.position.y = 14;

  const headMat = lambert(skinColor);
  const head = new THREE.Mesh(G.headBox, headMat);
  head.position.y = 44;

  // Classic Arrow.io blocky angled hood/cap on top of head
  const hoodMat = lambert(primary);
  const hood = new THREE.Mesh(G.hoodBox, hoodMat);
  hood.position.set(-1, 52, 0);
  hood.rotation.z = 0.08;
  const hoodPeak = new THREE.Mesh(G.hoodPeak, hoodMat);
  hoodPeak.rotation.y = Math.PI / 4;
  hoodPeak.rotation.z = 0.22;
  hoodPeak.position.set(-4, 61, 0);

  const e1 = new THREE.Mesh(G.eyeBox, eyeMat), e2 = new THREE.Mesh(G.eyeBox, eyeMat);
  e1.position.set(11.2, 43, -5);
  e2.position.set(11.2, 43, 5);

  const legMat = lambert(0x2b2d42);
  const legL = new THREE.Mesh(G.limbBox, legMat), legR = new THREE.Mesh(G.limbBox, legMat);
  legL.position.set(0, 6, -5.5);
  legR.position.set(0, 6, 5.5);

  const armMat = lambert(darker);
  const armL = new THREE.Mesh(G.armBox, armMat), armR = new THREE.Mesh(G.armBox, armMat);
  armL.position.set(10, 27, -10);
  armR.position.set(10, 27, 10);

  // Blocky cape & quiver on the back
  const capeMat = lambert(darker, { side: THREE.DoubleSide });
  const cape = new THREE.Mesh(G.wing, capeMat);
  cape.scale.set(16, 24, 1);
  cape.position.set(-10.5, 24, 0);
  cape.rotation.y = Math.PI / 2;

  const quiverMat = lambert(0x6b4423);
  const quiver = new THREE.Mesh(G.quiver, quiverMat);
  quiver.position.set(-11, 28, 5);
  quiver.rotation.z = -0.25;

  // Golden crown for #1 leaderboard leader
  const crown = new THREE.Mesh(G.crown, new THREE.MeshBasicMaterial({ color: 0xffd166, side: THREE.DoubleSide }));
  crown.position.y = 68;
  crown.visible = false;

  const bow = bowMesh();
  bow.position.set(17, 27, 0);

  // Floating Black Pet Companion (小黑球跟宠, matching Screenshot 1 & 3)
  const petGroup = new THREE.Group();
  const petBall = new THREE.Mesh(G.sphere, lambert(0x14161f));
  petBall.scale.setScalar(10);
  const pe1 = new THREE.Mesh(G.eyeBox, redEye), pe2 = new THREE.Mesh(G.eyeBox, redEye);
  pe1.scale.setScalar(0.65); pe2.scale.setScalar(0.65);
  pe1.position.set(8.5, 1, -3.2); pe2.position.set(8.5, 1, 3.2);
  petGroup.add(petBall, pe1, pe2);
  petGroup.position.set(-14, 48, 28);
  petGroup.visible = false;

  const shield = new THREE.Mesh(
    G.sphere,
    new THREE.MeshBasicMaterial({ color: 0x38b6ff, transparent: true, opacity: 0.24, depthWrite: false }),
  );
  shield.scale.setScalar(38);
  shield.position.y = 30;
  shield.visible = false;

  const ring = new THREE.Mesh(
    G.protectRing,
    new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.65, side: THREE.DoubleSide }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 1.5;
  ring.visible = false;

  const shadow = makeShadowBlob(24);
  const inner = new THREE.Group();
  inner.add(body, belt, head, hood, hoodPeak, e1, e2, legL, legR, armL, armR, cape, quiver, crown, bow, petGroup);
  group.add(shadow, inner, shield, ring);

  const mats = [bodyMat, beltMat, headMat, hoodMat, legMat, armMat, capeMat, quiverMat];
  return {
    group,
    body,
    mats,
    extra: { inner, shield, ring, bow, crown, petGroup },
    anim(t, speed) {
      const run = Math.min(1, speed / 180);
      const sw = Math.sin(t * 15) * run;
      legL.rotation.z = sw * 0.75;
      legR.rotation.z = -sw * 0.75;
      inner.position.y = Math.abs(Math.sin(t * 15)) * 3.5 * run;
      body.rotation.z = sw * 0.05;
      cape.rotation.x = 0.18 + run * 0.4 + Math.sin(t * 16) * 0.1 * (0.3 + run);
      crown.rotation.y = t * 1.5;
      if (petGroup.visible) {
        petGroup.position.y = 48 + Math.sin(t * 5) * 4;
      }
      if (bow.position.x < 17) bow.position.x = Math.min(17, bow.position.x + 0.9);
    },
  };
}

export function setBowTint(m: Model, fire: boolean, frost: boolean) {
  const bow = m.extra.bow as THREE.Group;
  const mat = bow.userData.arcMat as THREE.MeshLambertMaterial;
  if (fire) mat.emissive.setRGB(0.7, 0.25, 0.04);
  else if (frost) mat.emissive.setRGB(0.1, 0.45, 0.8);
  else mat.emissive.setRGB(0, 0, 0);
}

// ------------------------------------------------------------------ blocky monsters
export function makeMonsterModel(type: string, r: number, elite = false): Model {
  const group = new THREE.Group();
  const mats: THREE.MeshLambertMaterial[] = [];
  const mk = (c: number, o: THREE.MeshLambertMaterialParameters = {}) => {
    const col = new THREE.Color(c);
    if (elite) col.lerp(new THREE.Color(0xf72585), 0.25);
    const m = lambert(col, o);
    mats.push(m);
    return m;
  };
  let body: THREE.Mesh;
  let baseAnim: Model['anim'] = () => {};
  const extra: Record<string, THREE.Object3D> = {};

  if (type === 'slime') {
    body = new THREE.Mesh(G.box, mk(0x52b788));
    body.scale.set(r * 1.5, r * 1.25, r * 1.5);
    body.position.y = r * 0.65;
    const e1 = new THREE.Mesh(G.eyeBox, whiteMat), e2 = new THREE.Mesh(G.eyeBox, whiteMat);
    e1.scale.setScalar(1.3); e2.scale.setScalar(1.3);
    e1.position.set(r * 0.78, r * 0.8, -r * 0.35);
    e2.position.set(r * 0.78, r * 0.8, r * 0.35);
    const p1 = new THREE.Mesh(G.eyeBox, eyeMat), p2 = new THREE.Mesh(G.eyeBox, eyeMat);
    p1.scale.setScalar(0.75); p2.scale.setScalar(0.75);
    p1.position.set(r * 0.86, r * 0.8, -r * 0.35);
    p2.position.set(r * 0.86, r * 0.8, r * 0.35);
    group.add(body, e1, e2, p1, p2);
    baseAnim = (t) => {
      const s = 1 + Math.sin(t * 6.5) * 0.12;
      body.scale.set(r * 1.5 * (2 - s), r * 1.25 * s, r * 1.5 * (2 - s));
      body.position.y = r * 0.65 * s;
    };
  } else if (type === 'bat') {
    body = new THREE.Mesh(G.box, mk(0x6930c3));
    body.scale.set(r * 1.3, r * 1.1, r * 1.3);
    body.position.y = 40;
    const wingMat = mk(0x5390d9, { side: THREE.DoubleSide });
    const wl = new THREE.Mesh(G.wing, wingMat), wr = new THREE.Mesh(G.wing, wingMat);
    wl.scale.set(r * 1.3, r * 1.7, 1); wr.scale.copy(wl.scale);
    const pl = new THREE.Group(), pr = new THREE.Group();
    wl.position.z = -r * 1.0; wr.position.z = r * 1.0;
    wl.rotation.x = Math.PI / 2; wr.rotation.x = Math.PI / 2;
    pl.add(wl); pr.add(wr);
    pl.position.y = pr.position.y = 40;
    const e1 = new THREE.Mesh(G.eyeBox, redEye), e2 = new THREE.Mesh(G.eyeBox, redEye);
    e1.position.set(r * 0.7, 42, -3.5); e2.position.set(r * 0.7, 42, 3.5);
    group.add(body, pl, pr, e1, e2);
    baseAnim = (t) => {
      const f = Math.sin(t * 20) * 0.85;
      pl.rotation.x = f;
      pr.rotation.x = -f;
      group.position.y = Math.sin(t * 5) * 3;
    };
  } else if (type === 'golem') {
    const s = r / 36;
    body = new THREE.Mesh(G.box, mk(0x7f8c8d));
    body.scale.set(42 * s, 46 * s, 36 * s);
    body.position.y = 34 * s;
    const head = new THREE.Mesh(G.box, mk(0x95a5a6));
    head.scale.set(24 * s, 20 * s, 24 * s);
    head.position.y = 68 * s;
    const armM = mk(0x6c7a7b);
    const aL = new THREE.Mesh(G.box, armM), aR = new THREE.Mesh(G.box, armM);
    aL.scale.set(14 * s, 40 * s, 14 * s);
    aR.scale.copy(aL.scale);
    aL.position.set(0, 36 * s, -28 * s);
    aR.position.set(0, 36 * s, 28 * s);
    const eye1 = new THREE.Mesh(G.eyeBox, goldEye), eye2 = new THREE.Mesh(G.eyeBox, goldEye);
    eye1.position.set(13 * s, 70 * s, -5 * s);
    eye2.position.set(13 * s, 70 * s, 5 * s);
    group.add(body, head, aL, aR, eye1, eye2);
    baseAnim = (t, sp) => {
      const w = Math.sin(t * 5) * (sp > 5 ? 0.45 : 0.1);
      aL.rotation.z = w;
      aR.rotation.z = -w;
    };
  } else if (type === 'skeleton') {
    body = new THREE.Mesh(G.torsoBox, mk(0xdde2e6));
    body.scale.setScalar(0.82);
    body.position.y = 20;
    const skull = new THREE.Mesh(G.headBox, mk(0xf8f9fa));
    skull.scale.setScalar(0.84);
    skull.position.y = 42;
    const s1 = new THREE.Mesh(G.eyeBox, redEye), s2 = new THREE.Mesh(G.eyeBox, redEye);
    s1.position.set(10, 42, -4.5);
    s2.position.set(10, 42, 4.5);
    const bow = bowMesh();
    bow.scale.setScalar(0.78);
    bow.position.set(14, 24, 0);
    group.add(body, skull, s1, s2, bow);
    baseAnim = (t, sp) => {
      skull.position.y = 42 + Math.sin(t * 9) * 1.2 * (sp > 5 ? 1 : 0.3);
    };
  } else {
    // World Boss (Giant Voxel Demon King)
    const s = r / 92;
    body = new THREE.Mesh(G.box, mk(0x9b1b30));
    body.scale.set(95 * s, 105 * s, 95 * s);
    body.position.y = 75 * s;
    const hornM = mk(0xffd166);
    const h1 = new THREE.Mesh(G.cone, hornM), h2 = new THREE.Mesh(G.cone, hornM);
    h1.scale.set(16 * s, 56 * s, 16 * s);
    h2.scale.copy(h1.scale);
    h1.position.set(0, 145 * s, -36 * s);
    h2.position.set(0, 145 * s, 36 * s);
    h1.rotation.x = 0.35;
    h2.rotation.x = -0.35;
    const e1 = new THREE.Mesh(G.eyeBox, goldEye), e2 = new THREE.Mesh(G.eyeBox, goldEye);
    e1.scale.setScalar(s * 4.5);
    e2.scale.setScalar(s * 4.5);
    e1.position.set(49 * s, 88 * s, -22 * s);
    e2.position.set(49 * s, 88 * s, 22 * s);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xf72585 });
    const ring = new THREE.Mesh(G.torus, ringMat);
    ring.scale.setScalar(118 * s);
    ring.position.y = 75 * s;
    group.add(body, h1, h2, e1, e2, ring);
    baseAnim = (t) => {
      ring.rotation.set(t * 1.1, t * 0.7, 0);
      body.position.y = (75 + Math.sin(t * 2.2) * 6) * s;
    };
  }

  let eliteRing: THREE.Mesh | null = null;
  let eliteCrown: THREE.Mesh | null = null;
  if (elite && type !== 'boss') {
    group.scale.setScalar(1.48);
    eliteRing = new THREE.Mesh(
      G.protectRing,
      new THREE.MeshBasicMaterial({ color: 0xf72585, transparent: true, opacity: 0.75, side: THREE.DoubleSide }),
    );
    eliteRing.rotation.x = -Math.PI / 2;
    eliteRing.position.y = 1.2;
    const ringScale = (r / 24) * 0.95;
    eliteRing.scale.setScalar(ringScale);

    eliteCrown = new THREE.Mesh(G.crown, new THREE.MeshBasicMaterial({ color: 0xffd166, side: THREE.DoubleSide }));
    const crownY = type === 'golem' ? 84 : type === 'skeleton' ? 58 : type === 'bat' ? 54 : 34;
    eliteCrown.position.y = crownY;
    eliteCrown.scale.setScalar(1.25);
    group.add(eliteRing, eliteCrown);
  }

  group.add(makeShadowBlob(r * 1.15));
  group.userData.type = type;
  const anim: Model['anim'] = (t, sp, dt) => {
    baseAnim(t, sp, dt);
    if (eliteCrown) eliteCrown.rotation.y = t * 2.0;
    if (eliteRing) eliteRing.scale.setScalar((r / 24) * (0.92 + Math.sin(t * 6) * 0.08));
  };
  return { group, body, mats, anim, extra };
}
