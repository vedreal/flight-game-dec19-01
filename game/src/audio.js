// Synthesised sound: a puttering flat-four engine, slipstream wind, ring
// chimes and a stall warble. No audio files — everything is oscillators and
// filtered noise, started on the first user gesture as browsers require.

export class SoundBank {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(ctx.destination);

    // Engine: two detuned saws through a low-pass, pitch follows throttle.
    this.engineGain = ctx.createGain(); this.engineGain.gain.value = 0;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 640;
    this.oscA = ctx.createOscillator(); this.oscA.type = 'sawtooth';
    this.oscB = ctx.createOscillator(); this.oscB.type = 'square';
    const gB = ctx.createGain(); gB.gain.value = 0.45;
    this.oscA.connect(lp); this.oscB.connect(gB); gB.connect(lp);
    lp.connect(this.engineGain); this.engineGain.connect(this.master);
    this.oscA.start(); this.oscB.start();

    // Wind: looping noise buffer through a band-pass, gain follows airspeed.
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.04 * w) / 1.04; data[i] = last * 3.2; }
    this.windSrc = ctx.createBufferSource(); this.windSrc.buffer = buf; this.windSrc.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 520; bp.Q.value = 0.55;
    this.windGain = ctx.createGain(); this.windGain.gain.value = 0;
    this.windSrc.connect(bp); bp.connect(this.windGain); this.windGain.connect(this.master);
    this.windSrc.start();
  }

  update(throttle, speed, flying) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const rpm = 52 + throttle * 118;
    this.oscA.frequency.setTargetAtTime(rpm, t, 0.08);
    this.oscB.frequency.setTargetAtTime(rpm * 0.5 + 1.5, t, 0.08);
    this.engineGain.gain.setTargetAtTime(this.muted ? 0 : 0.028 + throttle * 0.075, t, 0.1);
    this.windGain.gain.setTargetAtTime(this.muted || !flying ? 0 : Math.min(0.16, speed / 620), t, 0.15);
  }

  tone(freq, dur, type = 'sine', vol = 0.16, when = 0, slideTo = null) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t0 = ctx.currentTime + when;
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = type; osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(this.master);
    osc.start(t0); osc.stop(t0 + dur + 0.05);
  }

  ring(perfect) {
    this.tone(perfect ? 1174 : 880, 0.5, 'sine', 0.18);
    this.tone(perfect ? 1760 : 1318, 0.65, 'sine', 0.13, 0.09);
    if (perfect) this.tone(2349, 0.8, 'triangle', 0.1, 0.18);
  }
  miss() { this.tone(240, 0.35, 'triangle', 0.1, 0, 170); }
  stall() { this.tone(980, 0.16, 'square', 0.035); }
  thump(hard) { this.tone(hard ? 70 : 95, 0.3, 'sine', 0.3, 0, 42); }
  fanfare() { [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.55, 'triangle', 0.14, i * 0.13)); }
  click() { this.tone(660, 0.07, 'triangle', 0.08); }
}
