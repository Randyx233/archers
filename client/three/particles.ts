import * as THREE from 'three';

const N = 600;

/** Lightweight CPU-simulated point-sprite particles (600 pool, zero postprocessing required). */
export class Particles {
  readonly points: THREE.Points;
  private pos = new Float32Array(N * 3);
  private vel = new Float32Array(N * 3);
  private col = new Float32Array(N * 3);
  private size = new Float32Array(N);
  private alpha = new Float32Array(N);
  private life = new Float32Array(N);
  private maxLife = new Float32Array(N);
  private size0 = new Float32Array(N);
  private grav = new Float32Array(N);
  private cursor = 0;
  private mat: THREE.ShaderMaterial;

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 500 } },
      vertexShader: `
        attribute float size; attribute float alpha; attribute vec3 color;
        varying float vA; varying vec3 vC; uniform float uScale;
        void main(){
          if (alpha <= 0.01) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
          vA = alpha; vC = color; vec4 mv = modelViewMatrix * vec4(position,1.0);
          gl_PointSize = size * uScale / -mv.z; gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying float vA; varying vec3 vC;
        void main(){
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5) discard;
          float a = smoothstep(0.5, 0.1, d) * vA;
          gl_FragColor = vec4(vC, a);
        }`,
      transparent: true, depthWrite: false,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
  }

  setScale(h: number, fov: number) {
    this.mat.uniforms.uScale.value = h / (2 * Math.tan((fov * Math.PI) / 360));
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, r: number, g: number, b: number, gravity = 0) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % N;
    const j = i * 3;
    this.pos[j] = x; this.pos[j + 1] = y; this.pos[j + 2] = z;
    this.vel[j] = vx; this.vel[j + 1] = vy; this.vel[j + 2] = vz;
    this.col[j] = Math.min(1, r); this.col[j + 1] = Math.min(1, g); this.col[j + 2] = Math.min(1, b);
    this.life[i] = this.maxLife[i] = life;
    this.size0[i] = size;
    this.grav[i] = gravity;
  }

  /** Radial burst helper. */
  burst(x: number, y: number, z: number, n: number, speed: number, life: number, size: number, c: THREE.Color, gravity = 300) {
    const count = Math.min(n, 28);
    for (let k = 0; k < count; k++) {
      const a = Math.random() * Math.PI * 2;
      const e = Math.random() * Math.PI - Math.PI / 2;
      const s = speed * (0.35 + Math.random() * 0.65);
      this.emit(
        x, y, z,
        Math.cos(a) * Math.cos(e) * s,
        Math.sin(e) * s * 0.8 + speed * 0.25,
        Math.sin(a) * Math.cos(e) * s,
        life * (0.6 + Math.random() * 0.5),
        size * (0.65 + Math.random() * 0.6),
        c.r, c.g, c.b,
        gravity,
      );
    }
  }

  update(dt: number) {
    let anyActive = false;
    for (let i = 0; i < N; i++) {
      let l = this.life[i];
      if (l <= 0) { this.alpha[i] = 0; continue; }
      anyActive = true;
      l -= dt;
      this.life[i] = l;
      const j = i * 3;
      this.vel[j + 1] -= this.grav[i] * dt;
      const drag = 1 - Math.min(1, 2.2 * dt);
      this.vel[j] *= drag; this.vel[j + 2] *= drag;
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
      if (this.pos[j + 1] < 1) { this.pos[j + 1] = 1; this.vel[j + 1] *= -0.3; }
      const t = Math.max(0, l / this.maxLife[i]);
      this.alpha[i] = t < 0.4 ? t * 2.5 : 1;
      this.size[i] = this.size0[i] * (0.4 + 0.6 * t);
    }
    this.points.visible = anyActive;
    if (!anyActive) return;
    const g = this.points.geometry;
    (g.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.size as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.alpha as THREE.BufferAttribute).needsUpdate = true;
  }
}
