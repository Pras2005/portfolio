import './style.css';
import { ImperiumDirector } from './cinema/director.js';

const canvas = document.getElementById('stage');
const loader = document.getElementById('loader');
const loaderFill = document.getElementById('loader-fill');
const loaderStatus = document.getElementById('loader-status');
const loaderPercent = document.getElementById('loader-percent');

const depthFill = document.getElementById('depth-fill');
const depthCaption = document.getElementById('depth-caption');
const depthIndex = document.getElementById('depth-index');
const acts = Array.from(document.querySelectorAll('.act'));
const chapterBtns = Array.from(document.querySelectorAll('.chapter-btn'));

const soundToggle = document.getElementById('sound-toggle');
const directorToggle = document.getElementById('director-toggle');
const directorDrawer = document.getElementById('director-drawer');
const directorClose = document.getElementById('director-close');

const flagshipBtns = Array.from(document.querySelectorAll('[data-flagship]'));
const liveryBtns = Array.from(document.querySelectorAll('[data-livery]'));
const qualityBtns = Array.from(document.querySelectorAll('[data-quality]'));
const fpsReadout = document.getElementById('fps-readout');

const director = new ImperiumDirector(canvas, {
  onProgress(pct, label) {
    loaderFill.style.transform = `scaleX(${pct / 100})`;
    loaderPercent.textContent = `${pct}%`;
    loaderStatus.textContent = label;
  },
  onReady() {
    loaderFill.style.transform = 'scaleX(1)';
    loaderPercent.textContent = '100%';
    loaderStatus.textContent = 'Ready';
    setTimeout(() => {
      loader.classList.add('is-hidden');
    }, 220);
  },
  onFps(fps) {
    if (fpsReadout) fpsReadout.textContent = `${fps} fps`;
  },
  onError() {
    loaderStatus.textContent = 'Failed to load 3D assets';
  }
});

window.__director = director;
director.loadFleet();

// Scroll sync
function syncScroll() {
  const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
  const progress = Math.min(1, Math.max(0, window.scrollY / maxScroll));
  director.setScrollProgress(progress);

  if (depthFill) {
    depthFill.style.transform = `translateY(${Math.round(progress * 48)}px)`;
  }

  const probeY = window.innerHeight * 0.45;
  for (const act of acts) {
    const r = act.getBoundingClientRect();
    if (r.top <= probeY && r.bottom >= probeY) {
      const idx = parseInt(act.dataset.index || '0', 10);
      if (depthCaption && act.dataset.chapter) {
        depthCaption.textContent = act.dataset.chapter;
      }
      if (depthIndex) {
        depthIndex.textContent = `${String(idx + 1).padStart(2, '0')} / 05`;
      }
      chapterBtns.forEach((btn, i) => {
        btn.classList.toggle('is-active', i === idx);
      });
      break;
    }
  }
}

window.addEventListener('scroll', syncScroll, { passive: true });
window.addEventListener('resize', syncScroll, { passive: true });
syncScroll();

// Section navigation
chapterBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = parseFloat(btn.dataset.jump || '0');
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    window.scrollTo({ top: target * maxScroll, behavior: 'smooth' });
  });
});

// Soundscape toggle
if (soundToggle) {
  soundToggle.addEventListener('click', () => {
    const on = director.toggleAudio();
    soundToggle.setAttribute('aria-pressed', String(on));
    soundToggle.textContent = on ? 'Sound on' : 'Sound off';
  });
}

// Scene Controls Drawer
function setDrawerOpen(open) {
  directorDrawer.classList.toggle('is-open', open);
  directorDrawer.setAttribute('aria-hidden', String(!open));
  directorToggle.setAttribute('aria-expanded', String(open));
}

directorToggle.addEventListener('click', () => {
  setDrawerOpen(!directorDrawer.classList.contains('is-open'));
});
directorClose.addEventListener('click', () => setDrawerOpen(false));

// Flagship switcher
flagshipBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const key = btn.dataset.flagship;
    director.swapFlagship(key);
    flagshipBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.flagship === key));
  });
});

// Render quality preset (Fast integrated GPU vs Cinema)
qualityBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.quality;
    director.setQualityPreset(mode);
    qualityBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.quality === mode));
    const dofCb = document.getElementById('ctrl-dof');
    if (dofCb) dofCb.checked = mode === 'cinema';
  });
});

// Venator finish switcher
liveryBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.livery;
    director.setVenatorImperialGrey(mode === 'imperial');
    liveryBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.livery === mode));
  });
});

// Selected Work hover -> spotlight + rack-focus onto paired vessel
document.querySelectorAll('.work-row').forEach((row) => {
  row.addEventListener('mouseenter', () => {
    director.highlightShip(row.dataset.ship);
    director.setHoverOffset(parseFloat(row.dataset.offset || '0'));
  });
  row.addEventListener('mouseleave', () => {
    director.highlightShip(null);
    director.setHoverOffset(0);
  });
});

// Live sliders & toggles
function bindRange(id, outId, fmt, fn) {
  const el = document.getElementById(id);
  const out = document.getElementById(outId);
  if (!el) return;
  el.addEventListener('input', () => {
    const v = parseFloat(el.value);
    if (out) out.textContent = fmt(v);
    fn(v);
  });
}

bindRange('ctrl-sun', 'val-sun', (v) => `${Math.round(v)}°`, (v) => director.setSunOrbit(v));
bindRange('ctrl-ao', 'val-ao', (v) => v.toFixed(2), (v) => director.post.setAOIntensity(v));
bindRange('ctrl-weather', 'val-weather', (v) => v.toFixed(2), (v) => director.setWeatherStrength(v));
bindRange('ctrl-bloom', 'val-bloom', (v) => v.toFixed(2), (v) => director.post.setBloom(v));
bindRange('ctrl-grain', 'val-grain', (v) => v.toFixed(3), (v) => director.post.setGrain(v));

const ctrlPost = document.getElementById('ctrl-post');
if (ctrlPost) {
  ctrlPost.addEventListener('change', () => director.post.setEnabled(ctrlPost.checked));
}

const ctrlAoOn = document.getElementById('ctrl-ao-on');
if (ctrlAoOn) {
  ctrlAoOn.addEventListener('change', () => director.post.setAOEnabled(ctrlAoOn.checked));
}

const ctrlDof = document.getElementById('ctrl-dof');
if (ctrlDof) {
  ctrlDof.addEventListener('change', () => director.post.setDofEnabled(ctrlDof.checked));
}

const ctrlScope = document.getElementById('ctrl-scope');
if (ctrlScope) {
  ctrlScope.addEventListener('change', () => {
    document.body.classList.toggle('is-scope', ctrlScope.checked);
  });
}
