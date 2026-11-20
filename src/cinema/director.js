import * as THREE from 'three';
import {
  PLANET,
  createEnvironmentMap,
  createPlanet,
  createStarfield,
  createSun
} from './environment.js';
import { Ship, loadHull } from './ships.js';
import { PatrolSquadrons } from './fighters.js';
import { CinemaPost } from './post.js';
import { CinemaAudio } from './audio.js';

function smoothstep(edge0, edge1, x) {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export class ImperiumDirector {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.callbacks = callbacks;

    this.startTime = performance.now();
    this.lastTime = this.startTime;
    this.elapsed = 0;
    this.paused = false;

    this.scrollTarget = 0;
    this.scrollCurrent = 0;
    this.scrollVelocity = 0;
    this.hoverOffset = 0;

    this.mouseTarget = new THREE.Vector2(0, 0);
    this.mouseCurrent = new THREE.Vector2(0, 0);

    this.recoil = 0;
    this.sunManualOffsetDeg = 0;
    this.venatorImperialGrey = true;
    this.weatherStrength = 1.0;
    this.fleetDeployed = false;
    this.flagshipKey = 'imperial';
    this.qualityPreset = 'fast';
    this.currentIgnition = 0;
    this.trafficTimers = {};
    this.nextTrafficCheck = 4.5;

    this.hoverShipSlot = null;
    this.spotIntensityCurrent = 0;
    this.spotTargetCurrent = new THREE.Vector3(0, 0, 10);
    this.focusPointCurrent = new THREE.Vector3(0, 0, 10);

    this.lastShadowSunDir = new THREE.Vector3();
    this.shadowSettlePending = false;
    this.currentSunDir = new THREE.Vector3(-0.30, 0.055, -0.95).normalize();

    // Scratch vectors (zero per-frame GC allocations!)
    this._vDir = new THREE.Vector3();
    this._vYAxis = new THREE.Vector3(0, 1, 0);
    this._vSunPos = new THREE.Vector3();
    this._vCamPos = new THREE.Vector3();
    this._vCamTarget = new THREE.Vector3();
    this._vFocus = new THREE.Vector3();
    this._vSpotOffset = new THREE.Vector3(52, 40, 68);
    this._vTmp = new THREE.Vector3();

    // Live FPS telemetry
    this._fpsFrames = 0;
    this._fpsLast = performance.now();

    // Hull caches: { imperial_hero, imperial_lod, venator_hero, venator_lod }
    this.hulls = {};
    this.fleet = {};
    this.shipsList = [];

    this.audio = new CinemaAudio();

    this.initRenderer();
    this.initScene();
    this.initLights();
    this.initCameraRig();
    this.initPost();
    this.bindEvents();

    this.animate = this.animate.bind(this);
    this.rafId = requestAnimationFrame(this.animate);
  }

  initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
      depth: true
    });
    // Smart default DPR cap (1.15) cuts fill-rate 60% on integrated GPUs while keeping crisp edges
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.15));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
  }

  initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x020305);
    this.scene.fog = new THREE.FogExp2(0x020305, 0.0028);

    this.envMap = createEnvironmentMap(this.renderer);
    this.scene.environment = this.envMap;

    this.starfield = createStarfield();
    this.starfield.starMaterial.uniforms.uPixelRatio.value = this.renderer.getPixelRatio();
    this.scene.add(this.starfield.group);

    this.planet = createPlanet();
    this.scene.add(this.planet.group);

    this.sun = createSun();
    this.scene.add(this.sun.group);

    this.fleetGroup = new THREE.Group();
    this.scene.add(this.fleetGroup);

    this.squadrons = new PatrolSquadrons();
    this.scene.add(this.squadrons.group);
  }

  initLights() {
    this.hemiLight = new THREE.HemisphereLight(0x101828, 0x020305, 0.005);
    this.scene.add(this.hemiLight);

    // 1536px shadow map (~7x faster shadow bake than 4096px, still sharp across the 120-unit hull)
    this.sunLight = new THREE.DirectionalLight(0xfff1d8, 2.25);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1536, 1536);
    this.sunLight.shadow.camera.near = 60;
    this.sunLight.shadow.camera.far = 420;
    const d = 74;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0006;
    this.sunLight.shadow.normalBias = 0.28;
    this.sunLight.shadow.radius = 2.2;
    this.scene.add(this.sunLight);

    this.coolRimLight = new THREE.DirectionalLight(0x7caae6, 0.28);
    this.coolRimLight.position.set(110, 45, -180);
    this.scene.add(this.coolRimLight);

    const planetDir = PLANET.center.clone().normalize();
    this.planetBounceLight = new THREE.DirectionalLight(0x3a6eb8, 0.0);
    this.planetBounceLight.position.copy(planetDir).multiplyScalar(180);
    this.scene.add(this.planetBounceLight);

    this.hoverSpot = new THREE.SpotLight(0xffe7c4, 0, 360, 0.25, 0.72, 1.25);
    this.hoverSpot.position.set(60, 45, 95);
    this.hoverSpotTarget = new THREE.Object3D();
    this.hoverSpotTarget.position.set(0, 0, 10);
    this.scene.add(this.hoverSpotTarget);
    this.hoverSpot.target = this.hoverSpotTarget;
    this.scene.add(this.hoverSpot);

    this.sternLights = [
      new THREE.PointLight(0x7ac0ff, 0, 72, 1.65),
      new THREE.PointLight(0x88cbff, 0, 82, 1.6),
      new THREE.PointLight(0x7ac0ff, 0, 72, 1.65)
    ];
    this.sternLights[0].position.set(-16.0, -8.5, -59.5);
    this.sternLights[1].position.set(0.0, -8.5, -60.5);
    this.sternLights[2].position.set(16.0, -8.5, -59.5);
    for (const l of this.sternLights) this.scene.add(l);
  }

  initCameraRig() {
    this.camera = new THREE.PerspectiveCamera(
      26,
      window.innerWidth / window.innerHeight,
      0.5,
      16000
    );

    // Closer TIE-wingman proximity spline (centripetal + uniform t stops: 0.0, 0.25, 0.50, 0.75, 1.0)
    this.camPosCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(58, -9.5, 134),      // Act 1: Close ventral-bow loom
        new THREE.Vector3(104, 22, 152),       // Act 2: Orbital sunrise formation
        new THREE.Vector3(-51.3, 12.0, 17.7),  // Act 3: Restored sweeping planet dome + diagonal bridge shadow + 2 huge dark-side ISDs + side god rays
        new THREE.Vector3(-72, 10.5, -20.0),   // Act 4: Backlit command bridge eclipse skim
        new THREE.Vector3(38, -12.5, -140)     // Act 5: Colossal stern ion ignition
      ],
      false,
      'centripetal'
    );

    this.camTargetCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(-22, -1.5, -4),
        new THREE.Vector3(-42, -2, -46),
        new THREE.Vector3(-15.5, 6.2, -38.3),
        new THREE.Vector3(8, 14.5, -46.5),
        new THREE.Vector3(-10, -5.0, -44)
      ],
      false,
      'centripetal'
    );

    this.focusCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(0, -6, 36),
        new THREE.Vector3(0, 0, 12),
        new THREE.Vector3(0, 12, -44),
        new THREE.Vector3(0, 15, -46),
        new THREE.Vector3(0, -8, -54)
      ],
      false,
      'centripetal'
    );

    this.fovStops = [28, 26, 25, 24, 28];

    this.sunDirCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(-0.30, 0.055, -0.95).normalize(), // Act 1: Behind-bridge razor eclipse
        new THREE.Vector3(-0.78, 0.21, 0.58).normalize(),   // Act 2: Orbital sunrise terminator sweep
        new THREE.Vector3(0.56, 0.16, -0.81).normalize(),   // Act 3: Crisp diagonal bridge shadow + gleaming planet dome + restrained side god rays
        new THREE.Vector3(0.66, 0.14, -0.74).normalize(),   // Act 4: Pure bridge silhouette eclipse
        new THREE.Vector3(0.10, 0.05, 0.99).normalize()     // Act 5: Dark stern, engines provide the light
      ],
      false,
      'centripetal'
    );

    this.camera.position.copy(this.camPosCurve.getPoint(0));
    this.camera.lookAt(this.camTargetCurve.getPoint(0));
  }

  initPost() {
    this.post = new CinemaPost(this.renderer, this.scene, this.camera, this.sun.disc);
  }

  async ensureHull(key, tier, onProgress) {
    const cacheKey = `${key}_${tier}`;
    if (this.hulls[cacheKey]) return this.hulls[cacheKey];
    const loaded = await loadHull(key, tier, this.renderer, onProgress);
    this.hulls[cacheKey] = loaded;
    return loaded;
  }

  async loadFleet() {
    // Only fetch imperial_hero + lightweight escort LODs on initial boot (~21 MB total vs 137 MB!)
    let pA = 0;
    let pB = 0;
    let pC = 0;
    const emitProgress = (label) => {
      if (this.callbacks.onProgress) {
        const pct = Math.min(98, Math.round((pA * 0.72 + pB * 0.14 + pC * 0.14) * 100));
        this.callbacks.onProgress(pct, label);
      }
    };

    try {
      await Promise.all([
        this.ensureHull('imperial', 'hero', (p) => {
          pA = p;
          emitProgress('Loading optimized fleet');
        }),
        this.ensureHull('imperial', 'lod', (p) => {
          pB = p;
          emitProgress('Loading optimized fleet');
        }),
        this.ensureHull('venator', 'lod', (p) => {
          pC = p;
          emitProgress('Loading optimized fleet');
        })
      ]);

      if (this.callbacks.onProgress) {
        this.callbacks.onProgress(99, 'Compiling orbital shaders');
      }

      this.buildFleet('imperial');
      this.applyActLighting(0, true);

      if (this.callbacks.onReady) {
        this.callbacks.onReady();
      }
    } catch (err) {
      console.error('Fleet load failed:', err);
      if (this.callbacks.onError) this.callbacks.onError(err);
    }
  }

  buildFleet(flagshipKey) {
    for (const ship of this.shipsList) {
      this.fleetGroup.remove(ship.root);
    }
    this.shipsList = [];
    this.fleet = {};
    this.flagshipKey = flagshipKey;

    const flagHull = this.hulls[`${flagshipKey}_hero`] || this.hulls[`${flagshipKey}_lod`];
    const altKey = flagshipKey === 'imperial' ? 'venator' : 'imperial';
    const portHull = this.hulls[`${altKey}_lod`];
    const stbdHull = this.hulls.imperial_lod;
    const outerHull = this.hulls.venator_lod;
    const venDesat = this.venatorImperialGrey ? 0.88 : 0.0;

    const flagship = new Ship(flagHull, {
      name: flagshipKey === 'imperial' ? 'ISD-II Sovereign' : 'Venator Resolute',
      position: new THREE.Vector3(0, 0, 0),
      castShadow: true,
      present: true,
      desat: flagshipKey === 'venator' ? venDesat : 0,
      weather: this.weatherStrength * (flagshipKey === 'imperial' ? 1.0 : 0.65)
    });

    const portEscort = new Ship(portHull, {
      name: altKey === 'venator' ? 'Venator Vigilant' : 'ISD-II Sentinel',
      position: new THREE.Vector3(-96, -8, -116),
      yaw: 0.055,
      pitch: 0.015,
      castShadow: false,
      present: this.fleetDeployed,
      desat: altKey === 'venator' ? venDesat : 0,
      weather: this.weatherStrength * (altKey === 'imperial' ? 1.0 : 0.65)
    });

    const starboardEscort = new Ship(stbdHull, {
      name: 'ISD-II Monolith',
      position: new THREE.Vector3(184, 24, -220),
      yaw: -0.14,
      pitch: -0.01,
      castShadow: false,
      present: this.fleetDeployed,
      desat: 0,
      weather: this.weatherStrength
    });

    const darkFlankEscort = new Ship(stbdHull, {
      name: 'ISD-II Dominator',
      position: new THREE.Vector3(146, 2, -148),
      yaw: -0.11,
      pitch: 0.015,
      castShadow: false,
      present: this.fleetDeployed,
      desat: 0,
      weather: this.weatherStrength
    });

    const outerEscort = new Ship(outerHull, {
      name: 'Venator Aegis',
      position: new THREE.Vector3(-176, -28, -264),
      yaw: 0.08,
      pitch: 0.02,
      castShadow: false,
      present: this.fleetDeployed,
      desat: venDesat,
      weather: this.weatherStrength * 0.65
    });

    this.fleet = { flagship, portEscort, starboardEscort, darkFlankEscort, outerEscort };
    this.shipsList = [flagship, portEscort, starboardEscort, darkFlankEscort, outerEscort];

    for (const s of this.shipsList) {
      this.fleetGroup.add(s.root);
    }

    // Seed organic randomized hyperspace arrival/departure timers for each escort
    const nowSec = this.elapsed;
    this.trafficTimers = {
      portEscort: nowSec + 5.5 + Math.random() * 4.5,
      starboardEscort: nowSec + 2.6 + Math.random() * 2.2,
      darkFlankEscort: nowSec + 6.2 + Math.random() * 3.8,
      outerEscort: nowSec + 10.5 + Math.random() * 6.0
    };
    this.nextTrafficCheck = nowSec + 2.0;

    if (flagshipKey === 'imperial') {
      this.sternLights[0].position.set(-16.0, -8.5, -59.5);
      this.sternLights[1].position.set(0.0, -8.5, -60.5);
      this.sternLights[2].position.set(16.0, -8.5, -59.5);
    } else {
      this.sternLights[0].position.set(-4.7, -6.5, -42.0);
      this.sternLights[1].position.set(0.0, -4.5, -40.0);
      this.sternLights[2].position.set(4.7, -6.5, -42.0);
    }

    this.renderer.shadowMap.needsUpdate = true;
  }

  async swapFlagship(key) {
    if (this.flagshipKey === key) return;
    // Lazy-load high-detail hero Venator only when user swaps flagship
    await this.ensureHull(key, 'hero');
    this.buildFleet(key);
    this.fleet.flagship.setPresentImmediate(false);
    this.fleet.flagship.jumpIn(0.05, 1.45);
    this.recoil = 0.8;
    this.audio.playTransitionWhoosh(1.0);
    this.applyActLighting(this.scrollCurrent, true);
  }

  setQualityPreset(mode) {
    this.qualityPreset = mode;
    const isCinema = mode === 'cinema';
    const dpr = isCinema
      ? Math.min(Math.max(window.devicePixelRatio || 1, 1.5), 1.75)
      : Math.min(window.devicePixelRatio || 1, 1.15);

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.starfield.starMaterial.uniforms.uPixelRatio.value = dpr;

    this.post.applyQualityPreset(mode);
    this.renderer.shadowMap.needsUpdate = true;
  }

  deployEscorts(immediate = false) {
    this.fleetDeployed = true;
    const escorts = [
      this.fleet.portEscort,
      this.fleet.starboardEscort,
      this.fleet.darkFlankEscort,
      this.fleet.outerEscort
    ];
    escorts.forEach((ship, i) => {
      if (!ship) return;
      ship.setOrbitOffset(0, 0, 0);
      if (immediate) ship.setPresentImmediate(true);
      else if (!ship.present) ship.jumpIn(i * 0.4, 1.85);
    });
  }

  updateAmbientTraffic(elapsed, t) {
    const slots = ['portEscort', 'starboardEscort', 'darkFlankEscort', 'outerEscort'];
    if (!this.fleet.portEscort || !this.fleet.starboardEscort || !this.fleet.darkFlankEscort) return;

    // Anchor both dark-side shining ISD-II battleships on-station when viewing the Act 3 planet-horizon shot
    const lockHeroBackdrop = t >= 0.34 && t <= 0.68;
    const heroPair = ['starboardEscort', 'darkFlankEscort'];
    if (lockHeroBackdrop) {
      heroPair.forEach((slot, idx) => {
        const s = this.fleet[slot];
        if (!s.present && (!s.jump || s.jump.mode !== 'in')) {
          s.setOrbitOffset(0, 0, 0);
          s.jumpIn(idx * 0.35, 1.65);
          this.trafficTimers[slot] = elapsed + 24 + Math.random() * 14;
          this.recoil = Math.max(this.recoil, 0.22);
          this.audio.playTransitionWhoosh(0.55);
        }
      });
    }

    if (elapsed < this.nextTrafficCheck) return;
    this.nextTrafficCheck = elapsed + 1.1;

    const presentCount = slots.reduce((acc, k) => acc + (this.fleet[k]?.present ? 1 : 0), 0);

    for (const slot of slots) {
      const ship = this.fleet[slot];
      if (!ship || ship.jump) continue;
      if (slot === this.hoverShipSlot) continue;
      if (lockHeroBackdrop && heroPair.includes(slot)) continue;

      const due = this.trafficTimers[slot] ?? elapsed + 8;
      if (elapsed < due) continue;

      if (!ship.present) {
        const isDarkBackdrop = heroPair.includes(slot);
        const jx = isDarkBackdrop ? (Math.random() - 0.5) * 8 : (Math.random() - 0.5) * 18;
        const jy = isDarkBackdrop ? (Math.random() - 0.5) * 6 : (Math.random() - 0.5) * 10;
        const jz = isDarkBackdrop ? (Math.random() - 0.5) * 10 : (Math.random() - 0.5) * 22;
        ship.setOrbitOffset(jx, jy, jz);
        ship.jumpIn(0, 1.7 + Math.random() * 0.55);
        this.trafficTimers[slot] = elapsed + 16 + Math.random() * 14;
        this.recoil = Math.max(this.recoil, 0.22);
        this.audio.playTransitionWhoosh(0.5);
        break;
      } else {
        const minPresent = t > 0.14 && t < 0.85 ? 2 : 0;
        if (presentCount > minPresent) {
          ship.jumpOut(0, 1.35 + Math.random() * 0.35);
          this.trafficTimers[slot] = elapsed + 8 + Math.random() * 10;
          this.recoil = Math.max(this.recoil, 0.18);
          this.audio.playTransitionWhoosh(0.45);
          break;
        } else {
          this.trafficTimers[slot] = elapsed + 7 + Math.random() * 6;
        }
      }
    }
  }

  toggleAudio() {
    return this.audio.toggle();
  }

  highlightShip(slot) {
    this.hoverShipSlot = slot;
    for (const [k, s] of Object.entries(this.fleet)) {
      if (!s) continue;
      s.highlightTarget = slot === k ? 1.0 : 0.0;
      // If user hovers a project whose escort is currently in hyperspace, snap it in immediately
      if (slot === k && !s.present && (!s.jump || s.jump.mode !== 'in')) {
        s.setOrbitOffset(0, 0, 0);
        s.jumpIn(0, 1.35);
        this.trafficTimers[k] = this.elapsed + 18 + Math.random() * 10;
        this.audio.playTransitionWhoosh(0.6);
      }
    }
  }

  setVenatorImperialGrey(isGrey) {
    this.venatorImperialGrey = isGrey;
    const target = isGrey ? 0.88 : 0.0;
    for (const s of this.shipsList) {
      if (s.hull.key === 'venator') s.uniforms.uDesat.value = target;
    }
  }

  setWeatherStrength(v) {
    this.weatherStrength = v;
    for (const s of this.shipsList) {
      s.uniforms.uWeather.value = v * (s.hull.key === 'imperial' ? 1.0 : 0.65);
    }
  }

  setSunOrbit(deg) {
    this.sunManualOffsetDeg = deg;
    this.applyActLighting(this.scrollCurrent, true);
  }

  setScrollProgress(p) {
    this.scrollTarget = THREE.MathUtils.clamp(p, 0, 1);
  }

  setHoverOffset(offset) {
    this.hoverOffset = offset;
  }

  setPaused(paused) {
    this.paused = paused;
  }

  jumpImmediate(t, showFleet = false) {
    const c = THREE.MathUtils.clamp(t, 0, 1);
    this.scrollTarget = c;
    this.scrollCurrent = c;
    this.scrollVelocity = 0;
    this.recoil = 0;
    if (showFleet || c > 0.12) {
      this.deployEscorts(true);
    }
    this.applyActLighting(c, true);
    this.focusCurve.getPoint(c, this.focusPointCurrent);
    this.post.setFocusTarget(this.focusPointCurrent);
    this.renderFrame(0.016);
  }

  applyActLighting(t, forceShadow = false) {
    this.sunDirCurve.getPoint(t, this._vDir).normalize();
    if (Math.abs(this.sunManualOffsetDeg) > 0.01) {
      this._vDir.applyAxisAngle(this._vYAxis, THREE.MathUtils.degToRad(this.sunManualOffsetDeg));
    }
    this.currentSunDir.copy(this._vDir);

    this.sunLight.position.copy(this._vDir).multiplyScalar(240);
    this._vSunPos.copy(this._vDir).multiplyScalar(8400);
    this.sun.disc.position.copy(this._vSunPos);
    this.sun.halo.position.copy(this._vSunPos);
    this.sun.streak.position.copy(this._vSunPos);
    this.planet.uniforms.uSunDir.value.copy(this._vDir);

    const act1Weight = 1.0 - smoothstep(0.0, 0.16, t);
    const sunriseSweep = smoothstep(0.08, 0.44, t);
    const act3Hero = smoothstep(0.36, 0.48, t) * (1.0 - smoothstep(0.56, 0.68, t));
    const act4Eclipse = smoothstep(0.62, 0.74, t) * (1.0 - smoothstep(0.79, 0.90, t));
    const act5Dark = smoothstep(0.80, 0.90, t);
    const engineIgnition = smoothstep(0.86, 0.99, t);
    this.currentIgnition = engineIgnition;

    const midIntensity = THREE.MathUtils.lerp(2.35 + act3Hero * 0.25, 0.42, act4Eclipse);
    this.sunLight.intensity =
      act1Weight * 0.44 +
      (1.0 - act1Weight) * (1.0 - act5Dark) * midIntensity +
      act5Dark * 0.18;

    this.coolRimLight.intensity = 0.28 * (1.0 - act4Eclipse * 0.85) * (1.0 - act5Dark * 0.7);
    this.planetBounceLight.intensity =
      smoothstep(0.14, 0.30, t) * (1.0 - smoothstep(0.62, 0.78, t)) * 0.30;

    let terminatorCut = THREE.MathUtils.lerp(54.0, -95.0, sunriseSweep);
    if (act4Eclipse > 0.01) terminatorCut = THREE.MathUtils.lerp(terminatorCut, 55.0, act4Eclipse);
    if (act5Dark > 0.01) terminatorCut = THREE.MathUtils.lerp(terminatorCut, 58.0, act5Dark);

    this.scene.fog.density =
      0.0028 - sunriseSweep * 0.0010 - act3Hero * 0.00045 + act4Eclipse * 0.0008 + act5Dark * 0.0008;

    // Crisp dark-indigo planet horizon line peaking across Acts 2–3
    const planetReveal = smoothstep(0.12, 0.32, t) * (1.0 - smoothstep(0.66, 0.80, t)) * 0.42;
    this.planet.uniforms.uPlanetReveal.value = planetReveal;
    this.planet.uniforms.uEclipseMode.value = act4Eclipse * 0.85 + act3Hero * 0.18;
    // Skip rendering planet sphere completely when facing aft in Act 5
    this.planet.group.visible = t < 0.88;

    const sunInFront = act1Weight + act3Hero * 0.65 + act4Eclipse;
    this.sun.halo.material.opacity =
      act1Weight * 0.48 +
      act3Hero * 0.24 +
      act4Eclipse * 0.88 +
      (1.0 - act1Weight) * (1.0 - act3Hero) * (1.0 - act4Eclipse) * 0.16;
    this.sun.streak.material.opacity = act1Weight * 0.36 + act3Hero * 0.42 + act4Eclipse * 0.76;
    this.post.setDynamicGodRays(
      sunInFront > 0.02 ? 0.12 * act1Weight + 0.13 * act3Hero + 0.24 * act4Eclipse : 0.0,
      0.18 + act3Hero * 0.10 + act4Eclipse * 0.30
    );

    for (const s of this.shipsList) {
      const isFlagship = s === this.fleet.flagship;
      const isShiningBackdrop = s === this.fleet.starboardEscort || s === this.fleet.darkFlankEscort;
      s.uniforms.uKeyDirWorld.value.copy(this._vDir);
      s.uniforms.uTerminatorCut.value = isFlagship
        ? terminatorCut
        : isShiningBackdrop
        ? -95.0
        : THREE.MathUtils.lerp(42.0, -90.0, smoothstep(0.12, 0.42, t));
      s.uniforms.uProwRazor.value = isFlagship ? act1Weight * 1.45 : 0.0;
      s.uniforms.uRimStrength.value =
        (0.28 + sunriseSweep * 0.55 + (isShiningBackdrop ? act3Hero * 1.25 : act3Hero * 0.45)) *
        (1.0 - act4Eclipse * 0.8);
      s.uniforms.uEclipseRim.value = act4Eclipse * 4.2 + act3Hero * (isFlagship ? 1.85 : 1.15);
      s.uniforms.uWindowGlow.value = 1.05 + act1Weight * 0.65 - act4Eclipse * 0.35;
      s.uniforms.uEngineIgnition.value = 0.04 + engineIgnition * 0.96;
    }

    const spill = Math.pow(engineIgnition, 1.3) * (235 + Math.sin(this.elapsed * 5.2) * 14);
    this.sternLights[0].intensity = spill * 0.9;
    this.sternLights[1].intensity = spill * 1.25;
    this.sternLights[2].intensity = spill * 0.9;

    // Throttle shadow bakes during rapid scroll (every 4°), then bake crisply once settled
    const angleDelta = this.lastShadowSunDir.angleTo(this._vDir);
    const minAngle = this.scrollVelocity > 0.05 ? 0.07 : 0.015;
    if (forceShadow || angleDelta > minAngle || (this.shadowSettlePending && this.scrollVelocity < 0.01)) {
      this.lastShadowSunDir.copy(this._vDir);
      this.shadowSettlePending = false;
      this.renderer.shadowMap.needsUpdate = true;
    } else if (angleDelta > 0.015) {
      this.shadowSettlePending = true;
    }
  }

  sampleFov(t) {
    const segs = this.fovStops.length - 1;
    const scaled = t * segs;
    const idx = Math.min(segs - 1, Math.floor(scaled));
    return THREE.MathUtils.lerp(this.fovStops[idx], this.fovStops[idx + 1], scaled - idx);
  }

  bindEvents() {
    this.onResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h, false);
      this.post.setSize(w, h);
    };

    this.onPointerMove = (e) => {
      this.mouseTarget.set(
        (e.clientX / window.innerWidth) * 2 - 1,
        (e.clientY / window.innerHeight) * 2 - 1
      );
    };

    window.addEventListener('resize', this.onResize);
    window.addEventListener('pointermove', this.onPointerMove, { passive: true });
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

  renderFrame(dt) {
    const elapsed = this.elapsed;

    const prevScroll = this.scrollCurrent;
    const desired = THREE.MathUtils.clamp(this.scrollTarget + this.hoverOffset, 0, 1);
    this.scrollCurrent = THREE.MathUtils.lerp(this.scrollCurrent, desired, 1 - Math.exp(-2.6 * dt));
    this.scrollVelocity = Math.abs(this.scrollCurrent - prevScroll) / Math.max(dt, 0.001);
    this.mouseCurrent.lerp(this.mouseTarget, 1 - Math.exp(-1.9 * dt));

    const t = this.scrollCurrent;
    this.applyActLighting(t, false);
    if (!this.paused) {
      this.updateAmbientTraffic(elapsed, t);
    }

    const hoveredShip = this.hoverShipSlot ? this.fleet[this.hoverShipSlot] : null;
    const wantSpot = hoveredShip ? 150 : 0;
    this.spotIntensityCurrent = THREE.MathUtils.lerp(
      this.spotIntensityCurrent,
      wantSpot,
      1 - Math.exp(-5.0 * dt)
    );
    this.hoverSpot.intensity = this.spotIntensityCurrent;

    if (this.post.dofPass.enabled) {
      if (hoveredShip) {
        this._vFocus.copy(hoveredShip.root.position).setY(hoveredShip.root.position.y + 2).setZ(hoveredShip.root.position.z + 10);
      } else {
        this.focusCurve.getPoint(t, this._vFocus);
      }
      this.focusPointCurrent.lerp(this._vFocus, 1 - Math.exp(-3.5 * dt));
      this.post.setFocusTarget(this.focusPointCurrent);
    }

    if (hoveredShip) {
      this._vTmp.copy(hoveredShip.root.position);
      this._vTmp.y += 4;
      this._vTmp.z += 14;
      this.spotTargetCurrent.lerp(this._vTmp, 1 - Math.exp(-5.0 * dt));
      this.hoverSpotTarget.position.copy(this.spotTargetCurrent);
      this.hoverSpot.position.copy(this.spotTargetCurrent).add(this._vSpotOffset);
    }

    this.camPosCurve.getPoint(t, this._vCamPos);
    this.camTargetCurve.getPoint(t, this._vCamTarget);

    const hullScale = this.flagshipKey === 'venator' ? 0.78 : 1.0;
    if (hullScale !== 1.0) {
      this._vCamPos.sub(this._vCamTarget).multiplyScalar(hullScale).add(this._vCamTarget);
    }

    const parallax = THREE.MathUtils.lerp(3.6, 1.8, t);
    this._vCamPos.x += this.mouseCurrent.x * parallax + Math.sin(elapsed * 0.12) * 1.4;
    this._vCamPos.y -= this.mouseCurrent.y * (parallax * 0.42) - Math.cos(elapsed * 0.09) * 0.6;
    this._vCamPos.z += Math.sin(elapsed * 0.08) * 1.1;

    this.recoil = THREE.MathUtils.lerp(this.recoil, 0, 1 - Math.exp(-3.2 * dt));
    if (this.recoil > 0.002) {
      this._vCamPos.x += Math.sin(elapsed * 52) * 0.3 * this.recoil;
      this._vCamPos.y += Math.cos(elapsed * 43) * 0.2 * this.recoil;
    }

    this.camera.position.copy(this._vCamPos);
    this.camera.lookAt(this._vCamTarget);

    const targetFov = this.sampleFov(t) + this.recoil * 1.6;
    if (Math.abs(this.camera.fov - targetFov) > 0.015) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, 1 - Math.exp(-3.5 * dt));
      this.camera.updateProjectionMatrix();
    }

    this.starfield.starMaterial.uniforms.uTime.value = elapsed;
    this.planet.uniforms.uTime.value = elapsed;
    this.squadrons.update(dt, elapsed);

    for (const s of this.shipsList) {
      s.update(dt, elapsed, this.camera.position);
    }

    this.audio.update(this.currentIgnition, this.scrollVelocity);

    this.post.setAberrationPulse(
      Math.min(0.0026, this.scrollVelocity * 0.002) + this.recoil * 0.0032
    );

    this.post.render(dt);
  }
}
