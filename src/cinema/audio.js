/*
 * Procedural Web Audio Cinema Soundscape
 * --------------------------------------
 * Zero external audio downloads. Muted until explicitly enabled by the user.
 *  - Deep 38 Hz / 57 Hz orbital reactor drone
 *  - Dynamic low-frequency ion turbine rumble that swells during Act 5 Ignition
 *  - Soft sub-bass whoosh on hyperspace jumps and flagship swaps
 */

export class CinemaAudio {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.master = null;
    this.rumbleGain = null;
    this.rumbleFilter = null;
    this.droneFilter = null;
  }

  init() {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = 0.0;
    this.master.connect(ctx.destination);

    // 1. Deep orbital sub-bass drone (detuned 38 Hz + 57 Hz + subtle 76 Hz fifth)
    this.droneFilter = ctx.createBiquadFilter();
    this.droneFilter.type = 'lowpass';
    this.droneFilter.frequency.value = 105;
    this.droneFilter.Q.value = 1.4;
    this.droneFilter.connect(this.master);

    const droneGain = ctx.createGain();
    droneGain.gain.value = 0.16;
    droneGain.connect(this.droneFilter);

    const oscA = ctx.createOscillator();
    oscA.type = 'sine';
    oscA.frequency.value = 38;
    oscA.connect(droneGain);
    oscA.start();

    const oscB = ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.value = 57.15;
    const gainB = ctx.createGain();
    gainB.gain.value = 0.045;
    oscB.connect(gainB);
    gainB.connect(this.droneFilter);
    oscB.start();

    // Slow LFO modulating drone warmth
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.09;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 26;
    lfo.connect(lfoGain);
    lfoGain.connect(this.droneFilter.frequency);
    lfo.start();

    // 2. Ion engine rumble bed (filtered brown noise swelling on Act 5 Ignition)
    const bufferSize = ctx.sampleRate * 3;
    const noiseBuf = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.03 * white) / 1.03;
      data[i] = last * 3.2;
    }

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuf;
    noiseSrc.loop = true;

    this.rumbleFilter = ctx.createBiquadFilter();
    this.rumbleFilter.type = 'lowpass';
    this.rumbleFilter.frequency.value = 85;
    this.rumbleFilter.Q.value = 1.8;

    this.rumbleGain = ctx.createGain();
    this.rumbleGain.gain.value = 0.03;

    noiseSrc.connect(this.rumbleFilter);
    this.rumbleFilter.connect(this.rumbleGain);
    this.rumbleGain.connect(this.master);
    noiseSrc.start();
  }

  toggle() {
    this.init();
    if (!this.ctx) return false;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
    this.enabled = !this.enabled;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(this.enabled ? 0.55 : 0.0, now, 0.35);
    return this.enabled;
  }

  update(ignition, scrollVelocity) {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    const velBoost = Math.min(1, scrollVelocity * 1.4);
    const targetGain = 0.035 + ignition * 0.24 + velBoost * 0.07;
    const targetFreq = 78 + ignition * 195 + velBoost * 110;
    this.rumbleGain.gain.setTargetAtTime(targetGain, now, 0.14);
    this.rumbleFilter.frequency.setTargetAtTime(targetFreq, now, 0.14);
  }

  playTransitionWhoosh(strength = 1.0) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(110 * strength, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.85);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.18 * strength, now + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.9);

    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.95);
  }
}
