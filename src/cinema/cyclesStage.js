import { CinemaAudio } from './audio.js';

/*
 * Option A: Hybrid VFX Cycles Plate + Live Autonomous Hyperspace Engine
 * ---------------------------------------------------------------------
 *  - Instant first paint (~35 KB frame_000.webp) with progressive background streaming
 *  - Silky 60-120 fps sub-frame crossfade scrubbing + 2.5D mouse micro-parallax
 *  - Live autonomous hyperspace arrivals & departures using lighting-matched
 *    transparent Cycles warship cutouts + real-time white-blue warp streaks & flash
 *  - Continuous micro-scale TIE patrol V-formations, drifting orbital dust, film grain & Web Audio
 */

const FRAME_COUNT = 36;
const easeOutExpo = (x) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x));
const easeInExpo = (x) => (x <= 0 ? 0 : Math.pow(2, 10 * x - 10));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;

function buildGrainPattern() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(128, 128);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = 110 + ((Math.random() * 145) | 0);
    d[i] = v;
    d[i + 1] = v;
    d[i + 2] = v;
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

export class CyclesVFXStage {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    this.callbacks = callbacks;

    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.frames = new Array(FRAME_COUNT).fill(null);
    this.loadedCount = 0;
    this.cutouts = {};

    this.scrollTarget = 0;
    this.scrollCurrent = 0;
    this.scrollVelocity = 0;
    this.hoverOffset = 0;

    this.mouseTargetX = 0;
    this.mouseTargetY = 0;
    this.mouseX = 0;
    this.mouseY = 0;

    this.paused = false;
    this.hyperspaceEnabled = true;
    this.venatorImperialGrey = true;
    this.grainStrength = 0.032;
    this.parallaxStrength = 1.0;

    this.startTime = performance.now();
    this.lastTime = this.startTime;
    this.elapsed = 0;
    this._fpsFrames = 0;
    this._fpsLast = this.startTime;

    this.audio = new CinemaAudio();
    this.grainTile = buildGrainPattern();
    this.grainPattern = null;

    // 3 autonomous dark-space escort lanes for live Cycles cutout hyperspace jumps
    this.lanes = [
      {
        id: 'flagship',
        kind: 'isd',
        cutoutKey: 'isd_right',
        xNorm: 0.78,
        yNorm: 0.24,
        scale: 0.24,
        dir: -1,
        state: 'absent',
        stateT: 0,
        nextEvent: 3.2,
        driftPhase: 0.4,
        highlight: 0,
        highlightTarget: 0
      },
      {
        id: 'portEscort',
        kind: 'venator',
        cutoutKey: 'venator_grey',
        xNorm: 0.56,
        yNorm: 0.22,
        scale: 0.20,
        dir: -1,
        state: 'absent',
        stateT: 0,
        nextEvent: 7.5,
        driftPhase: 2.1,
        highlight: 0,
        highlightTarget: 0
      },
      {
        id: 'starboardEscort',
        kind: 'isd',
        cutoutKey: 'isd_left',
        xNorm: 0.84,
        yNorm: 0.42,
        scale: 0.17,
        dir: 1,
        state: 'absent',
        stateT: 0,
        nextEvent: 12.2,
        driftPhase: 4.3,
        highlight: 0,
        highlightTarget: 0
      }
    ];

    // Tiny twin-panel TIE patrol V-formations (instant 1,600m scale cue!)
    this.squadrons = [
      { x0: 1.06, y0: 0.28, vx: -0.022, vy: 0.008, phase: 0.15, size: 1.0 },
      { x0: -0.06, y0: 0.64, vx: 0.018, vy: -0.009, phase: 0.58, size: 0.85 },
      { x0: 1.05, y0: 0.72, vx: -0.025, vy: -0.006, phase: 0.82, size: 0.75 }
    ];

    // Sparse drifting orbital micro-dust motes
    this.dust = Array.from({ length: 95 }, () => ({
      x: Math.random(),
      y: Math.random(),
      z: 0.3 + Math.random() * 0.9,
      r: 0.5 + Math.random() * 1.15,
      a: 0.08 + Math.random() * 0.24
    }));

    this.resize();
    this.bindEvents();
    this.animate = this.animate.bind(this);
    this.rafId = requestAnimationFrame(this.animate);
  }

  resize() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.grainPattern = this.ctx.createPattern(this.grainTile, 'repeat');
  }

  bindEvents() {
    this.onResize = () => this.resize();
    this.onPointerMove = (e) => {
      this.mouseTargetX = (e.clientX / Math.max(1, this.width)) * 2 - 1;
      this.mouseTargetY = (e.clientY / Math.max(1, this.height)) * 2 - 1;
    };
    window.addEventListener('resize', this.onResize);
    window.addEventListener('pointermove', this.onPointerMove, { passive: true });
  }

  loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = url;
    });
  }

  async loadFleet() {
    try {
      if (this.callbacks.onProgress) this.callbacks.onProgress(20, 'Loading Cycles plate');

      // 1. Instant First Paint: fetch ONLY frame_000.webp (~35 KB) before dismissing loader!
      const frame0 = await this.loadImage('/cinema/frames/frame_000.webp');
      this.frames[0] = frame0;
      this.loadedCount = 1;

      if (this.callbacks.onProgress) this.callbacks.onProgress(100, 'Ready');
      if (this.callbacks.onReady) this.callbacks.onReady();

      // 2. Silently stream transparent Cycles escort cutouts (~180 KB total)
      const cutoutKeys = ['isd_right', 'isd_left', 'venator_grey', 'venator_crimson'];
      Promise.all(
        cutoutKeys.map(async (k) => {
          try {
            this.cutouts[k] = await this.loadImage(`/cinema/cutouts/${k}.webp`);
          } catch {
            // Cutout optional if missing
          }
        })
      );

      // 3. Stream remaining frames in staggered keyframe-first order so scrubbing is instant everywhere!
      const order = [];
      // Pass A: every 4th frame first (covers entire 5-act scroll in ~15 frames = ~500 KB!)
      for (let i = 4; i < FRAME_COUNT; i += 4) order.push(i);
      // Pass B: every remaining even frame
      for (let i = 2; i < FRAME_COUNT; i += 4) order.push(i);
      // Pass C: odd frames for 100% silky frame density
      for (let i = 1; i < FRAME_COUNT; i += 2) order.push(i);

      const BATCH = 6;
      for (let b = 0; b < order.length; b += BATCH) {
        const slice = order.slice(b, b + BATCH);
        await Promise.all(
          slice.map(async (idx) => {
            try {
              const img = await this.loadImage(
                `/cinema/frames/frame_${String(idx).padStart(3, '0')}.webp`
              );
              this.frames[idx] = img;
              this.loadedCount++;
            } catch {
              // Ignore transient frame failure
            }
          })
        );
      }
    } catch (err) {
      console.error('Cycles plate load failed:', err);
      if (this.callbacks.onError) this.callbacks.onError(err);
    }
  }

  setScrollProgress(p) {
    this.scrollTarget = clamp(p, 0, 1);
  }

  setHoverOffset(offset) {
    this.hoverOffset = offset;
  }

  setPaused(paused) {
    this.paused = paused;
  }

  setHyperspaceEnabled(on) {
    this.hyperspaceEnabled = on;
    if (!on) {
      for (const l of this.lanes) {
        if (l.state === 'present' || l.state === 'in') {
          l.state = 'out';
          l.stateT = 0;
        }
      }
    }
  }

  setVenatorImperialGrey(isGrey) {
    this.venatorImperialGrey = isGrey;
    for (const l of this.lanes) {
      if (l.kind === 'venator') {
        l.cutoutKey = isGrey ? 'venator_grey' : 'venator_crimson';
      }
    }
  }

  setGrain(v) {
    this.grainStrength = clamp(v, 0, 0.08);
  }

  setParallax(v) {
    this.parallaxStrength = clamp(v, 0, 1.8);
  }

  toggleAudio() {
    return this.audio.toggle();
  }

  highlightShip(slot) {
    for (const l of this.lanes) {
      const match =
        slot === l.id || (slot === 'outerEscort' && l.id === 'starboardEscort');
      l.highlightTarget = match ? 1.0 : 0.0;
      if (match && this.hyperspaceEnabled && l.state === 'absent') {
        this.triggerLaneIn(l);
      }
    }
  }

  triggerRandomJump() {
    const absent = this.lanes.filter((l) => l.state === 'absent');
    if (absent.length > 0) {
      this.triggerLaneIn(absent[Math.floor(Math.random() * absent.length)]);
    } else {
      const present = this.lanes.filter((l) => l.state === 'present');
      if (present.length > 0) {
        const pick = present[Math.floor(Math.random() * present.length)];
        pick.state = 'out';
        pick.stateT = 0;
        pick.nextEvent = this.elapsed + 6 + Math.random() * 7;
        this.audio.playTransitionWhoosh(0.55);
      }
    }
  }

  triggerLaneIn(lane) {
    // Choose a clean dark-space zone opposite the active act's text column!
    const textOnRight = this.scrollCurrent > 0.62 && this.scrollCurrent < 0.86;
    if (textOnRight) {
      lane.xNorm = 0.14 + Math.random() * 0.24;
      lane.dir = 1;
      lane.cutoutKey = lane.kind === 'venator'
        ? (this.venatorImperialGrey ? 'venator_grey' : 'venator_crimson')
        : 'isd_left';
    } else {
      lane.xNorm = 0.56 + Math.random() * 0.30;
      lane.dir = -1;
      lane.cutoutKey = lane.kind === 'venator'
        ? (this.venatorImperialGrey ? 'venator_grey' : 'venator_crimson')
        : 'isd_right';
    }
    lane.yNorm = 0.16 + Math.random() * 0.28;
    lane.scale = lane.kind === 'venator' ? 0.15 + Math.random() * 0.06 : 0.16 + Math.random() * 0.09;
    lane.state = 'in';
    lane.stateT = 0;
    lane.nextEvent = this.elapsed + 14 + Math.random() * 12;
    this.audio.playTransitionWhoosh(0.55);
  }

  jumpImmediate(t) {
    const c = clamp(t, 0, 1);
    this.scrollTarget = c;
    this.scrollCurrent = c;
    this.scrollVelocity = 0;
    this.renderFrame(0.016);
  }

  nearestLoaded(idx) {
    if (this.frames[idx]) return this.frames[idx];
    for (let d = 1; d < FRAME_COUNT; d++) {
      if (idx - d >= 0 && this.frames[idx - d]) return this.frames[idx - d];
      if (idx + d < FRAME_COUNT && this.frames[idx + d]) return this.frames[idx + d];
    }
    return null;
  }

  drawCoverPlate(img, alpha, focusX, px, py, isPortrait) {
    if (!img || alpha <= 0.002) return;
    const ctx = this.ctx;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    if (!iw || !ih) return;

    const bleed = 1.028;
    let scale;
    let dy;
    if (isPortrait) {
      // Frame the ship cleanly in the upper 45% of portrait mobile screens, leaving calm dark void below for copy
      scale = (cw / iw) * 1.48;
      const dh = ih * scale;
      dy = ch * 0.13 + py * this.dpr;
      const dw = iw * scale;
      const dx = (cw - dw) * focusX + px * this.dpr;
      ctx.globalAlpha = alpha;
      ctx.drawImage(img, dx, dy, dw, dh);
      // Softly feather top/bottom edges into #020305 void
      ctx.globalAlpha = 1;
      const topFade = ctx.createLinearGradient(0, dy, 0, dy + dh * 0.14);
      topFade.addColorStop(0, '#020305');
      topFade.addColorStop(1, 'rgba(2, 3, 5, 0)');
      ctx.fillStyle = topFade;
      ctx.fillRect(0, dy - 4, cw, dh * 0.15 + 4);
      const botFade = ctx.createLinearGradient(0, dy + dh * 0.72, 0, dy + dh + 4);
      botFade.addColorStop(0, 'rgba(2, 3, 5, 0)');
      botFade.addColorStop(1, '#020305');
      ctx.fillStyle = botFade;
      ctx.fillRect(0, dy + dh * 0.72, cw, dh * 0.28 + 8);
      return;
    }

    // Landscape desktop: fit full 2.39:1 scope width cleanly (no heavy 1.68x vertical over-zoom or side cropping!)
    const fitW = (cw / iw) * bleed;
    const fitH = (ch / ih) * bleed;
    scale = Math.min(fitH, fitW * 1.14);
    const dw = iw * scale;
    const dh = ih * scale;
    const dx = (cw - dw) * focusX + px * this.dpr;
    dy = (ch - dh) * 0.5 + py * this.dpr;

    ctx.globalAlpha = alpha;
    ctx.drawImage(img, dx, dy, dw, dh);

    // Seamless edge feather when tall desktop screens show obsidian space above/below the 2.39:1 plate
    if (dh < ch * 0.99) {
      ctx.globalAlpha = 1;
      const fh = Math.max(24 * this.dpr, dh * 0.10);
      const tf = ctx.createLinearGradient(0, dy - 2, 0, dy + fh);
      tf.addColorStop(0, '#020305');
      tf.addColorStop(1, 'rgba(2, 3, 5, 0)');
      ctx.fillStyle = tf;
      ctx.fillRect(0, dy - 2, cw, fh + 2);

      const bf = ctx.createLinearGradient(0, dy + dh - fh, 0, dy + dh + 2);
      bf.addColorStop(0, 'rgba(2, 3, 5, 0)');
      bf.addColorStop(1, '#020305');
      ctx.fillStyle = bf;
      ctx.fillRect(0, dy + dh - fh, cw, fh + 2);
    }
  }

  updateAndDrawHyperspace(dt, px, py) {
    const ctx = this.ctx;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    const t = this.scrollCurrent;
    // Fade overlay ships quietly away during Act 5 stern engine close-up
    const actOpacity = 1.0 - clamp((t - 0.80) / 0.14, 0, 1);

    if (this.hyperspaceEnabled && !this.paused && actOpacity > 0.05) {
      const presentCount = this.lanes.filter((l) => l.state === 'present' || l.state === 'in').length;
      for (const lane of this.lanes) {
        if (lane.state === 'absent' && this.elapsed >= lane.nextEvent) {
          if (presentCount < 2) {
            this.triggerLaneIn(lane);
            break;
          } else {
            lane.nextEvent = this.elapsed + 5 + Math.random() * 5;
          }
        } else if (lane.state === 'present' && this.elapsed >= lane.nextEvent && lane.highlightTarget < 0.1) {
          lane.state = 'out';
          lane.stateT = 0;
          lane.nextEvent = this.elapsed + 7 + Math.random() * 9;
          this.audio.playTransitionWhoosh(0.45);
          break;
        }
      }
    }

    for (const lane of this.lanes) {
      lane.highlight = lerp(lane.highlight, lane.highlightTarget, 1 - Math.exp(-6 * dt));

      if (lane.state === 'in') {
        lane.stateT = Math.min(1, lane.stateT + dt / 1.35);
        if (lane.stateT >= 1) lane.state = 'present';
      } else if (lane.state === 'out') {
        lane.stateT = Math.min(1, lane.stateT + dt / 1.05);
        if (lane.stateT >= 1) {
          lane.state = 'absent';
          continue;
        }
      }

      if (lane.state === 'absent' || actOpacity <= 0.01) continue;
      const img = this.cutouts[lane.cutoutKey];
      if (!img) continue;

      let p = 1.0;
      let stretchX = 1.0;
      let offsetX = 0;
      let flash = 0;
      let shipAlpha = 1.0;

      if (lane.state === 'in') {
        p = easeOutExpo(lane.stateT);
        const q = 1 - p;
        stretchX = 1 + 5.2 * q * q;
        offsetX = -lane.dir * cw * 0.42 * Math.pow(q, 1.5);
        flash = Math.sin(clamp(lane.stateT / 0.35, 0, 1) * Math.PI) * 0.95;
        shipAlpha = clamp(lane.stateT * 3.8, 0, 1);
      } else if (lane.state === 'out') {
        const q = easeInExpo(lane.stateT);
        stretchX = 1 + 6.5 * q * q;
        offsetX = lane.dir * cw * 0.55 * Math.pow(q, 1.6);
        flash = Math.sin(clamp((lane.stateT - 0.18) / 0.65, 0, 1) * Math.PI) * 0.85;
        shipAlpha = clamp(1 - (lane.stateT - 0.55) / 0.45, 0, 1);
      }

      const driftX = Math.sin(this.elapsed * 0.16 + lane.driftPhase) * 9 * this.dpr;
      const driftY = Math.cos(this.elapsed * 0.21 + lane.driftPhase) * 4 * this.dpr;
      const cx = lane.xNorm * cw + offsetX + px * 1.65 * this.dpr + driftX;
      const cy = lane.yNorm * ch + py * 1.65 * this.dpr + driftY;

      const targetW = cw * lane.scale;
      const targetH = targetW * (img.naturalHeight / Math.max(1, img.naturalWidth));

      // Draw translucent Cycles cutout warship (with subtle depth dimming + hover highlight)
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(stretchX, 1 / Math.sqrt(stretchX));
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = shipAlpha * actOpacity * (0.86 + lane.highlight * 0.14);
      ctx.drawImage(img, -targetW * 0.5, -targetH * 0.5, targetW, targetH);

      // Subtle tungsten/cyan hover rim bloom when hovering paired Selected Work row
      if (lane.highlight > 0.02) {
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = lane.highlight * 0.35 * actOpacity;
        const hg = ctx.createRadialGradient(0, 0, targetW * 0.05, 0, 0, targetW * 0.58);
        hg.addColorStop(0, 'rgba(217, 160, 91, 0.55)');
        hg.addColorStop(0.5, 'rgba(130, 185, 255, 0.22)');
        hg.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = hg;
        ctx.fillRect(-targetW * 0.7, -targetH * 0.7, targetW * 1.4, targetH * 1.4);
      }
      ctx.restore();

      // White-blue hyperspace emergence / departure streak & flash
      if (flash > 0.02) {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.translate(cx, cy);

        // Horizontal anamorphic hyperspace flare
        const fw = targetW * (1.8 + flash * 1.6);
        const fh = Math.max(4 * this.dpr, targetH * 0.18 * flash);
        const sg = ctx.createLinearGradient(-fw * 0.5, 0, fw * 0.5, 0);
        sg.addColorStop(0, 'rgba(120, 185, 255, 0)');
        sg.addColorStop(0.32, `rgba(150, 210, 255, ${0.32 * flash * actOpacity})`);
        sg.addColorStop(0.5, `rgba(240, 250, 255, ${0.92 * flash * actOpacity})`);
        sg.addColorStop(0.68, `rgba(150, 210, 255, ${0.32 * flash * actOpacity})`);
        sg.addColorStop(1, 'rgba(120, 185, 255, 0)');
        ctx.fillStyle = sg;
        ctx.fillRect(-fw * 0.5, -fh * 0.5, fw, fh);

        // Soft radial cyan halo
        const rg = ctx.createRadialGradient(0, 0, 0, 0, 0, targetW * 0.65);
        rg.addColorStop(0, `rgba(210, 238, 255, ${0.62 * flash * actOpacity})`);
        rg.addColorStop(0.35, `rgba(110, 175, 255, ${0.22 * flash * actOpacity})`);
        rg.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = rg;
        ctx.fillRect(-targetW * 0.7, -targetW * 0.7, targetW * 1.4, targetW * 1.4);

        // Crisp speed streaks trailing along jump vector
        ctx.strokeStyle = `rgba(195, 230, 255, ${0.48 * flash * actOpacity})`;
        ctx.lineWidth = 1.2 * this.dpr;
        for (let k = -3; k <= 3; k++) {
          const yOff = k * targetH * 0.085;
          const len = targetW * (0.45 + Math.abs(k % 2) * 0.35) * flash;
          ctx.beginPath();
          ctx.moveTo(-len * 0.5, yOff);
          ctx.lineTo(len * 0.5, yOff);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  }

  drawSquadronsAndDust(dt, px, py) {
    const ctx = this.ctx;
    const cw = this.canvas.width;
    const ch = this.canvas.height;

    // 1. Drifting orbital micro-dust motes
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (const m of this.dust) {
      m.x -= 0.004 * m.z * dt;
      if (m.x < -0.02) m.x = 1.02;
      const x = m.x * cw + px * (1.2 + m.z) * this.dpr;
      const y = m.y * ch + py * (1.2 + m.z) * this.dpr;
      ctx.fillStyle = `rgba(165, 200, 240, ${m.a})`;
      ctx.beginPath();
      ctx.arc(x, y, m.r * this.dpr, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Tiny TIE-fighter 3-ship V-formations crossing dark space with pinpoint ion trails
    for (const sq of this.squadrons) {
      const u = (this.elapsed * 0.022 + sq.phase) % 1;
      const bx = (sq.x0 + sq.vx * u * 52) * cw + px * 1.9 * this.dpr;
      const by = (sq.y0 + sq.vy * u * 52) * ch + py * 1.9 * this.dpr;
      const sz = sq.size * this.dpr;

      const vOffs = [
        [0, 0],
        [-11 * sz, -5 * sz],
        [-12 * sz, 6 * sz]
      ];
      const dirSign = sq.vx >= 0 ? 1 : -1;

      for (const [ox, oy] of vOffs) {
        const fx = bx + ox * dirSign;
        const fy = by + oy;

        // Faint twin-ion contrail pinpoint
        const tg = ctx.createLinearGradient(fx, fy, fx - dirSign * 14 * sz, fy);
        tg.addColorStop(0, 'rgba(175, 220, 255, 0.72)');
        tg.addColorStop(1, 'rgba(110, 170, 255, 0)');
        ctx.strokeStyle = tg;
        ctx.lineWidth = 1.1 * sz;
        ctx.beginPath();
        ctx.moveTo(fx, fy);
        ctx.lineTo(fx - dirSign * 14 * sz, fy - sq.vy * 80 * sz);
        ctx.stroke();

        // Crisp twin-wing silhouette dot
        ctx.fillStyle = 'rgba(215, 232, 255, 0.85)';
        ctx.fillRect(fx - 1.2 * sz, fy - 1.2 * sz, 2.4 * sz, 2.4 * sz);
      }
    }
    ctx.restore();
  }

  renderFrame(dt) {
    const prevScroll = this.scrollCurrent;
    const desired = clamp(this.scrollTarget + this.hoverOffset, 0, 1);
    this.scrollCurrent = lerp(this.scrollCurrent, desired, 1 - Math.exp(-4.2 * dt));
    this.scrollVelocity = Math.abs(this.scrollCurrent - prevScroll) / Math.max(dt, 0.001);

    this.mouseX = lerp(this.mouseX, this.mouseTargetX, 1 - Math.exp(-2.6 * dt));
    this.mouseY = lerp(this.mouseY, this.mouseTargetY, 1 - Math.exp(-2.6 * dt));

    const ctx = this.ctx;
    const cw = this.canvas.width;
    const ch = this.canvas.height;

    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#020305';
    ctx.fillRect(0, 0, cw, ch);

    // Subtle 2.5D mouse parallax + organic camera drift
    const pScale = this.parallaxStrength;
    const px = (-this.mouseX * 11 + Math.sin(this.elapsed * 0.16) * 2.5) * pScale;
    const py = (-this.mouseY * 5.5 + Math.cos(this.elapsed * 0.13) * 1.5) * pScale;

    // Responsive focal X on narrow portrait mobile (keeps hero ships centered!)
    const isPortrait = this.width < this.height * 1.1;
    let focusX = 0.5;
    if (isPortrait) {
      const t = this.scrollCurrent;
      focusX = t > 0.62 && t < 0.86 ? 0.30 : t >= 0.86 ? 0.50 : 0.72;
    }

    // 1. Draw Blender Cycles base plate with smooth sub-frame temporal crossfade
    const f = this.scrollCurrent * (FRAME_COUNT - 1);
    const i0 = Math.floor(f);
    const i1 = Math.min(FRAME_COUNT - 1, i0 + 1);
    const frac = f - i0;

    const img0 = this.nearestLoaded(i0);
    const img1 = this.frames[i1];

    if (img0) this.drawCoverPlate(img0, 1.0, focusX, px, py, isPortrait);
    if (img1 && img1 !== img0 && frac > 0.01) {
      this.drawCoverPlate(img1, frac, focusX, px, py, isPortrait);
    }

    // 2. Live autonomous hyperspace cruisers (transparent Cycles cutouts + warp streaks)
    this.updateAndDrawHyperspace(dt, px, py);

    // 3. Drifting orbital dust & micro-scale TIE patrol squadrons
    this.drawSquadronsAndDust(dt, px, py);

    // 4. Subtle 35mm cinema grain pass
    if (this.grainPattern && this.grainStrength > 0.001) {
      ctx.save();
      ctx.globalCompositeOperation = 'overlay';
      ctx.globalAlpha = this.grainStrength;
      const gx = ((this.elapsed * 60) | 0) * 17 % 128;
      const gy = ((this.elapsed * 60) | 0) * 29 % 128;
      ctx.translate(-gx, -gy);
      ctx.fillStyle = this.grainPattern;
      ctx.fillRect(gx, gy, cw + 128, ch + 128);
      ctx.restore();
    }

    // 5. Update procedural Web Audio soundscape (ion engine swell on Act 5 + scroll velocity)
    const ignition = clamp((this.scrollCurrent - 0.82) / 0.16, 0, 1);
    this.audio.update(ignition, this.scrollVelocity);
  }

  animate() {
    this.rafId = requestAnimationFrame(this.animate);
    if (this.paused) return;
    const now = performance.now();
    const dt = Math.min((now - this.lastTime) / 1000, 0.05);
    this.lastTime = now;
    this.elapsed = (now - this.startTime) / 1000;
    this.renderFrame(dt);

    this._fpsFrames++;
    if (now - this._fpsLast >= 600) {
      const fps = Math.round((this._fpsFrames * 1000) / (now - this._fpsLast));
      this._fpsFrames = 0;
      this._fpsLast = now;
      if (this.callbacks.onFps) this.callbacks.onFps(fps);
    }
  }
}
