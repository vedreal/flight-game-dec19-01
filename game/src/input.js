// Keyboard + mouse controls. Arrows / WASD fly the aeroplane, Shift and
// Ctrl (or R / F, or the mouse wheel) work the throttle, holding the left
// mouse button steers toward the cursor like a virtual stick.

export class Input {
  constructor(canvas, onAction) {
    this.keys = new Set();
    this.mouse = { x: 0, y: 0, down: false, seen: false };
    this.wheelThrottle = 0;
    this.onAction = onAction;

    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
      if (!e.repeat) this.onAction(k, e);
      this.keys.add(k);
      if (e.shiftKey) this.keys.add('shift');
      if (e.ctrlKey) this.keys.add('control');
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.key.toLowerCase());
      if (!e.shiftKey) this.keys.delete('shift');
      if (!e.ctrlKey) this.keys.delete('control');
    });
    window.addEventListener('blur', () => { this.keys.clear(); this.mouse.down = false; });

    canvas.addEventListener('mousemove', (e) => {
      const r = canvas.getBoundingClientRect();
      this.mouse.x = ((e.clientX - r.left) / r.width) * 2 - 1;
      this.mouse.y = ((e.clientY - r.top) / r.height) * 2 - 1;
      this.mouse.seen = true;
    });
    canvas.addEventListener('mousedown', (e) => { this.mouse.down = true; this.onAction('mousedown', e); });
    window.addEventListener('mouseup', () => { this.mouse.down = false; });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.wheelThrottle += e.deltaY < 0 ? 0.09 : -0.09;
    }, { passive: false });
  }

  has(...names) { return names.some((n) => this.keys.has(n)); }

  /** Current control deflections, each -1..1 except throttleDelta per second. */
  sample() {
    let pitch = 0, roll = 0;
    if (this.has('arrowup', 'w')) pitch -= 1;   // push: nose down
    if (this.has('arrowdown', 's')) pitch += 1; // pull: nose up
    if (this.has('arrowleft', 'a')) roll -= 1;
    if (this.has('arrowright', 'd')) roll += 1;
    if (this.mouse.down && this.mouse.seen) {
      roll += Math.max(-1, Math.min(1, this.mouse.x * 1.7));
      pitch += Math.max(-1, Math.min(1, this.mouse.y * 1.7));
    }
    let throttleDelta = this.wheelThrottle;
    this.wheelThrottle = 0;
    if (this.has('shift', 'r')) throttleDelta += 0.55;
    if (this.has('control', 'f')) throttleDelta -= 0.55;
    return {
      pitch: Math.max(-1, Math.min(1, pitch)),
      roll: Math.max(-1, Math.min(1, roll)),
      throttleDelta,
      brake: this.has('b', ' '),
    };
  }
}
