/** Tiny WebAudio synth: no asset files needed. */
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let muted = false;
let lastShot = 0;

function ac(): AudioContext | null {
  if (muted) return null;
  if (!ctx) {
    try { ctx = new AudioContext(); master = ctx.createGain(); master.gain.value = 0.35; master.connect(ctx.destination); } catch { return null; }
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

function tone(freq: number, dur: number, type: OscillatorType, vol: number, slideTo?: number, delay = 0) {
  const c = ac();
  if (!c || !master) return;
  const t = c.currentTime + delay;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(dur: number, vol: number, hp = 800) {
  const c = ac();
  if (!c || !master) return;
  const n = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, n, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const s = c.createBufferSource();
  s.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = 'highpass'; f.frequency.value = hp;
  const g = c.createGain(); g.gain.value = vol;
  s.connect(f).connect(g).connect(master);
  s.start();
}

export const sfx = {
  toggle() { muted = !muted; return muted; },
  unlock() { ac(); },
  shoot(mine: boolean) {
    const now = performance.now();
    if (now - lastShot < 45) return;
    lastShot = now;
    tone(mine ? 520 : 380, 0.07, 'triangle', mine ? 0.12 : 0.04, mine ? 220 : 160);
  },
  hit(crit: boolean) { tone(crit ? 900 : 300, 0.06, 'square', 0.05, crit ? 400 : 120); },
  kill() { noise(0.12, 0.08, 1200); tone(180, 0.12, 'sawtooth', 0.05, 60); },
  coin() { tone(900 + Math.random() * 300, 0.05, 'sine', 0.03); },
  level() { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.22, 'triangle', 0.14, undefined, i * 0.08)); },
  pick() { tone(660, 0.1, 'square', 0.08, 990); },
  hurt() { noise(0.1, 0.12, 200); tone(140, 0.15, 'sawtooth', 0.1, 60); },
  explode() { noise(0.35, 0.18, 150); tone(90, 0.3, 'sine', 0.2, 30); },
  zap() { tone(1400, 0.1, 'sawtooth', 0.05, 300); },
  boss() { tone(110, 1.0, 'sawtooth', 0.2, 55); tone(165, 1.0, 'square', 0.1, 82); },
  die() { tone(400, 0.6, 'sawtooth', 0.15, 50); },
  shield() { tone(1200, 0.2, 'sine', 0.1, 400); },
};
