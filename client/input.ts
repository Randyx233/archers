export const isTouch = 'ontouchstart' in window && matchMedia('(pointer: coarse)').matches;

/** Keyboard + mouse + dual virtual sticks. Aim angle is resolved by main (needs the camera). */
export class Input {
  keys = new Set<string>();
  mouseX = innerWidth / 2;
  mouseY = innerHeight / 2;
  mouseDown = false;
  autoFire = false;
  // touch
  moveVec = { x: 0, y: 0 };
  aimVec = { x: 0, y: 0, active: false };
  onPick: (i: number) => void = () => {};
  onEnter: () => void = () => {};
  onToggleMute: () => void = () => {};
  enabled = false;

  constructor() {
    addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      const k = e.key.toLowerCase();
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      this.keys.add(k);
      if (k === ' ') { this.autoFire = !this.autoFire; e.preventDefault(); document.getElementById('hintAuto')!.classList.toggle('hidden', !this.autoFire); }
      if (k === '1' || k === '2' || k === '3') this.onPick(Number(k) - 1);
      if (k === 'enter') this.onEnter();
      if (k === 'm') this.onToggleMute();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    addEventListener('blur', () => { this.keys.clear(); this.mouseDown = false; });
    addEventListener('mousemove', (e) => { this.mouseX = e.clientX; this.mouseY = e.clientY; });
    addEventListener('mousedown', (e) => { if (e.button === 0 && (e.target as HTMLElement).tagName === 'CANVAS') this.mouseDown = true; });
    addEventListener('mouseup', () => (this.mouseDown = false));
    addEventListener('contextmenu', (e) => e.preventDefault());
    if (isTouch) this.initSticks();
  }

  /** Keyboard movement vector (normalized) or touch stick. */
  move(): { x: number; y: number } {
    if (isTouch) return this.moveVec;
    let x = 0, y = 0;
    if (this.keys.has('a') || this.keys.has('arrowleft')) x -= 1;
    if (this.keys.has('d') || this.keys.has('arrowright')) x += 1;
    if (this.keys.has('w') || this.keys.has('arrowup')) y -= 1;
    if (this.keys.has('s') || this.keys.has('arrowdown')) y += 1;
    const l = Math.hypot(x, y);
    return l > 0 ? { x: x / l, y: y / l } : { x: 0, y: 0 };
  }

  wantsFire(): boolean {
    return isTouch ? this.aimVec.active : this.mouseDown || this.autoFire;
  }

  private initSticks() {
    const bind = (id: string, onVec: (x: number, y: number, active: boolean) => void) => {
      const el = document.getElementById(id)!;
      const knob = el.querySelector('i') as HTMLElement;
      let pid = -1;
      const R = 52;
      const upd = (e: PointerEvent) => {
        const r = el.getBoundingClientRect();
        let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
        const l = Math.hypot(dx, dy);
        if (l > R) { dx = (dx / l) * R; dy = (dy / l) * R; }
        knob.style.transform = `translate(${dx}px, ${dy}px)`;
        onVec(dx / R, dy / R, true);
      };
      const end = () => { pid = -1; knob.style.transform = ''; onVec(0, 0, false); };
      // Use whole half of the screen as touch area: easier on phones, but lower z-index than HUD skill cards
      const zone = document.createElement('div');
      zone.style.cssText = `position:fixed;top:30%;bottom:0;${id === 'stickMove' ? 'left:0;right:55%' : 'left:55%;right:0'};pointer-events:auto;touch-action:none;z-index:2`;
      document.getElementById('touch')!.appendChild(zone);
      zone.addEventListener('pointerdown', (e) => { if (pid >= 0) return; pid = e.pointerId; zone.setPointerCapture(pid); upd(e); });
      zone.addEventListener('pointermove', (e) => { if (e.pointerId === pid) upd(e); });
      zone.addEventListener('pointerup', (e) => { if (e.pointerId === pid) end(); });
      zone.addEventListener('pointercancel', (e) => { if (e.pointerId === pid) end(); });
    };
    bind('stickMove', (x, y) => { this.moveVec = { x, y }; });
    bind('stickAim', (x, y, active) => {
      const mag = Math.hypot(x, y);
      this.aimVec.active = active && mag > 0.22;
      if (mag > 0.22) { this.aimVec.x = x; this.aimVec.y = y; }
    });
  }
}
