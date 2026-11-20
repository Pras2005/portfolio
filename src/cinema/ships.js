import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/*
 * Optimized Interactive Hull Pipeline
 * -----------------------------------
 * Loads pre-merged, pre-normalized, Meshopt-simplified Hero + Escort LOD GLBs:
 *  - Zero runtime CPU geometry merging stall on page load
 *  - Separate lightweight Escort LODs (~42k–59k tris) drop active fleet triangles
 *    from 3.51M down to ~440k (~8x vertex reduction)
 *  - Fast shared 2-octave procedural weathering shader (~8x fewer ALU noise ops per pixel)
 */

export const HULLS = {
  imperial: {
    heroUrl: '/models/imperial_hero.glb',
    lodUrl: '/models/imperial_lod.glb',
    length: 120,
    tower: new THREE.Vector3(0, 16.1, -46.4),
    engines: [
      { p: [-16.02, -8.48, -53.9], r: 4.8 },
      { p: [0, -8.48, -53.9], r: 5.0 },
      { p: [16.02, -8.48, -53.9], r: 4.8 },
      { p: [8.22, -10.93, -56.0], r: 2.7 },
      { p: [-8.22, -10.93, -56.0], r: 2.7 },
      { p: [8.22, -6.03, -56.0], r: 2.7 },
      { p: [-8.22, -6.03, -56.0], r: 2.7 }
    ],
    desaturateRed: 0
  },
  venator: {
    heroUrl: '/models/venator_hero.glb',
    lodUrl: '/models/venator_lod.glb',
    length: 85,
    tower: new THREE.Vector3(0, 9.7, -18.5),
    engines: [
      { p: [3.89, -2.92, -33.6], r: 2.4 },
      { p: [-3.89, -2.92, -33.6], r: 2.4 },
      { p: [4.68, -6.84, -37.8], r: 3.2 },
      { p: [-4.68, -6.84, -37.8], r: 3.2 }
    ],
    desaturateRed: 0.88
  }
};

export function loadHull(key, tier, renderer, onProgress) {
  const cfg = HULLS[key];
  const url = tier === 'lod' ? cfg.lodUrl : cfg.heroUrl;
  const loader = new GLTFLoader();

  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (gltf) => {
        const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        const parts = [];

        gltf.scene.traverse((obj) => {
          if (!obj.isMesh) return;
          const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
          for (const t of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap']) {
            if (mat[t]) {
              mat[t].anisotropy = maxAniso;
              mat[t].generateMipmaps = true;
              mat[t].minFilter = THREE.LinearMipmapLinearFilter;
              mat[t].magFilter = THREE.LinearFilter;
              mat[t].needsUpdate = true;
            }
          }
          parts.push({ geometry: obj.geometry, material: mat });
        });

        resolve({ key, tier, cfg, parts });
      },
      (xhr) => {
        if (onProgress && xhr.total) onProgress(xhr.loaded / xhr.total);
      },
      reject
    );
  });
}

/* ------------------------------------------------------------------ */
/* Fast Shared-Noise Eclipse Chiaroscuro Hull Shader                   */
/* ------------------------------------------------------------------ */

const NOISE_GLSL = /* glsl */ `
varying vec3 vObjPos;
uniform float uFlash;
uniform float uHighlight;
uniform float uDesat;
uniform float uWeather;
uniform float uRimStrength;
uniform float uEclipseRim;
uniform float uEngineIgnition;
uniform float uWindowGlow;
uniform float uProwRazor;
uniform float uTerminatorCut;
uniform vec3 uKeyDirWorld;

float hhash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float hnoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hhash(i + vec3(0, 0, 0)), hhash(i + vec3(1, 0, 0)), f.x),
                 mix(hhash(i + vec3(0, 1, 0)), hhash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hhash(i + vec3(0, 0, 1)), hhash(i + vec3(1, 0, 1)), f.x),
                 mix(hhash(i + vec3(0, 1, 1)), hhash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float hfbm2(vec3 p) {
  return 0.65 * hnoise(p) + 0.35 * hnoise(p * 2.13 + 3.7);
}
`;

export function buildShipMaterials(hull, shipUniforms) {
  const out = [];
  const isLod = hull.tier === 'lod';

  for (const part of hull.parts) {
    const src = part.material;
    const m = src.clone();
    const name = (src.name || '').toLowerCase();
    const isEmissive =
      name.includes('emission') ||
      (src.emissive && src.emissive.r + src.emissive.g + src.emissive.b > 0.1);

    const isImperialEngines = hull.key === 'imperial' && name === 'emission1';
    const isImperialWindows = hull.key === 'imperial' && name === 'emission2';
    const isVenatorEmission = hull.key === 'venator' && isEmissive;

    m.side = THREE.DoubleSide;
    m.shadowSide = THREE.FrontSide;

    if (isEmissive) {
      if (isImperialWindows) {
        m.emissive = new THREE.Color('#ffe4b5');
        m.emissiveIntensity = 3.0;
        m.metalness = 0.42;
        m.roughness = 0.48;
        m.envMapIntensity = 0.1;
      } else if (isImperialEngines) {
        m.emissive = new THREE.Color(0.68, 0.87, 1.0);
        m.emissiveIntensity = 18.0;
        m.metalness = 0.2;
        m.roughness = 0.38;
        m.envMapIntensity = 0.08;
      } else if (isVenatorEmission) {
        m.emissive = new THREE.Color('#ffe4b5');
        m.emissiveIntensity = 3.2;
        m.envMapIntensity = 0.1;
      } else {
        m.emissive = new THREE.Color('#ffe4b5');
        m.emissiveIntensity = 2.6;
        m.envMapIntensity = 0.1;
      }
    } else {
      if (hull.key === 'imperial') {
        m.metalness = 0.42;
        m.roughness = 0.56;
        if (!m.map) m.color = new THREE.Color(0.28, 0.30, 0.33);
        else m.color = new THREE.Color(0.76, 0.78, 0.82);
      } else {
        m.metalness = Math.max(0.36, Math.min(m.metalness + 0.1, 0.52));
        m.roughness = 0.54;
      }
      m.envMapIntensity = 0.12;
    }

    const modeTag = isImperialEngines ? 'eng' : isImperialWindows ? 'win' : isVenatorEmission ? 'vem' : isLod ? 'lod' : 'hull';

    m.onBeforeCompile = (shader) => {
      shader.uniforms.uFlash = shipUniforms.uFlash;
      shader.uniforms.uHighlight = shipUniforms.uHighlight;
      shader.uniforms.uDesat = shipUniforms.uDesat;
      shader.uniforms.uWeather = shipUniforms.uWeather;
      shader.uniforms.uRimStrength = shipUniforms.uRimStrength;
      shader.uniforms.uEclipseRim = shipUniforms.uEclipseRim;
      shader.uniforms.uEngineIgnition = shipUniforms.uEngineIgnition;
      shader.uniforms.uWindowGlow = shipUniforms.uWindowGlow;
      shader.uniforms.uProwRazor = shipUniforms.uProwRazor;
      shader.uniforms.uTerminatorCut = shipUniforms.uTerminatorCut;
      shader.uniforms.uKeyDirWorld = shipUniforms.uKeyDirWorld;

      shader.vertexShader =
        'varying vec3 vObjPos;\n' +
        shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vObjPos = position;');

      shader.fragmentShader = NOISE_GLSL + shader.fragmentShader;

      // 1. Compute shared procedural weathering once per fragment (8x cheaper than redundant fBMs!)
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
        float sharedMacro = hfbm2(vObjPos * 0.055 + 11.0);
        float sharedDetail = hnoise(vObjPos * vec3(0.75, 0.75, 0.18));
        {
          float luma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          float redness = clamp((diffuseColor.r - max(diffuseColor.g, diffuseColor.b)) * 5.0, 0.0, 1.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(luma * 1.04), redness * uDesat);

          float weather = mix(0.68, 1.12, sharedMacro) * mix(0.88, 1.08, sharedDetail);
          diffuseColor.rgb *= mix(1.0, weather, uWeather);
        }`
      );

      // 2. Reuse shared weathering for satin roughness variation (0.30–0.78)
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
        {
          float rMix = clamp(sharedMacro * 0.6 + sharedDetail * 0.4, 0.0, 1.0);
          roughnessFactor = mix(0.30, 0.78, rMix);
        }`
      );

      // 3. Subtle machined-steel micro-grain only on hero hulls (avoids wavy low-frequency bump ripples)
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        modeTag === 'hull'
          ? /* glsl */ `#include <normal_fragment_maps>
          vec3 geoNormalClean = normalize(normal);
          {
            float distSq = dot(vViewPosition, vViewPosition);
            if (distSq < 22000.0) {
              float h = hnoise(vObjPos * vec3(2.8, 2.8, 1.8));
              vec3 dPosX = dFdx(vViewPosition);
              vec3 dPosY = dFdy(vViewPosition);
              vec3 r1 = cross(dPosY, normal);
              vec3 r2 = cross(normal, dPosX);
              float det = dot(dPosX, r1);
              if (abs(det) > 1e-6) {
                vec3 surfGrad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
                float distFade = 1.0 - smoothstep(2000.0, 20000.0, distSq);
                normal = normalize(abs(det) * normal - surfGrad * (0.022 * distFade * uWeather));
              }
            }
          }`
          : /* glsl */ `#include <normal_fragment_maps>
          vec3 geoNormalClean = normalize(normal);`
      );

      // 4. Emissive control: varied crew-deck tungsten windows, dynamic stern ignition & clean silhouette rims
      const emissiveLogic =
        modeTag === 'eng'
          ? /* glsl */ `
            totalEmissiveRadiance *= mix(0.03, 1.15, uEngineIgnition);
          `
          : modeTag === 'win'
          ? /* glsl */ `
            float deckHash = hhash(floor(vObjPos * vec3(2.8, 3.6, 2.2)));
            float litBand = smoothstep(0.18, 0.92, deckHash);
            float hotSpot = smoothstep(0.84, 0.98, deckHash);
            vec3 warmTint = mix(vec3(0.95, 0.74, 0.48), vec3(1.0, 0.94, 0.82), deckHash);
            totalEmissiveRadiance *= warmTint * (0.14 + litBand * 0.95 + hotSpot * 0.9) * uWindowGlow;
          `
          : modeTag === 'vem'
          ? /* glsl */ `
            float isStern = smoothstep(-26.0, -31.0, vObjPos.z);
            float deckHash = hhash(floor(vObjPos * vec3(3.2, 4.0, 2.5)));
            float varWin = 0.2 + smoothstep(0.2, 0.92, deckHash) * 1.15;
            vec3 winCol = vec3(1.0, 0.894, 0.71) * 2.5 * varWin * uWindowGlow;
            vec3 engCol = vec3(0.62, 0.85, 1.0) * 14.0 * mix(0.05, 1.1, uEngineIgnition);
            totalEmissiveRadiance = mix(winCol, engCol, isStern);
          `
          : '';

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        {
          ${emissiveLogic}

          vec3 N = geoNormalClean;
          vec3 V = normalize(vViewPosition);
          vec3 keyView = normalize((viewMatrix * vec4(uKeyDirWorld, 0.0)).xyz);

          float ndotv = abs(dot(N, V));
          float fresnelSharp = pow(1.0 - ndotv, 4.8);
          float fresnelWide = pow(1.0 - ndotv, 2.8);

          float sunAlign = smoothstep(0.06, 0.62, dot(N, keyView));
          vec3 grazingEdge = vec3(0.95, 0.94, 0.92) * fresnelSharp * sunAlign * uRimStrength;

          float prowMask = smoothstep(28.0, 58.0, vObjPos.z) * smoothstep(-11.8, -5.6, vObjPos.y);
          vec3 prowHighlight = vec3(1.0, 0.9, 0.72) * pow(1.0 - ndotv, 4.2) * prowMask * uProwRazor;

          float backFacingSun = smoothstep(-0.05, 0.65, dot(-V, keyView));
          float eclipseEdge = pow(1.0 - ndotv, 6.2) * smoothstep(-0.25, 0.55, dot(N, keyView));
          vec3 eclipseGlow = vec3(1.0, 0.84, 0.62) * eclipseEdge * (0.45 + 0.95 * backFacingSun) * uEclipseRim;

          vec3 hoverGlow = vec3(0.76, 0.86, 1.0) * fresnelWide * uHighlight * 1.4;
          vec3 flashGlow = vec3(0.84, 0.92, 1.0) * uFlash * 7.2;

          totalEmissiveRadiance += grazingEdge + prowHighlight + eclipseGlow + hoverGlow + flashGlow;
        }`
      );

      // 5. Bow-to-stern orbital sunrise terminator reveal
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        /* glsl */ `#include <lights_fragment_end>
        {
          float revealMask = smoothstep(uTerminatorCut - 16.0, uTerminatorCut + 14.0, vObjPos.z);
          reflectedLight.directDiffuse *= revealMask;
          reflectedLight.directSpecular *= mix(0.05, 1.0, revealMask);
        }`
      );
    };
    m.customProgramCacheKey = () => `opt-hull-${hull.key}-${modeTag}`;

    out.push({ geometry: part.geometry, material: m });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Ship Instance                                                       */
/* ------------------------------------------------------------------ */

let glowTexture = null;
function getGlowTexture() {
  if (glowTexture) return glowTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 62);
  g.addColorStop(0.0, 'rgba(235,246,255,0.96)');
  g.addColorStop(0.16, 'rgba(135,195,255,0.58)');
  g.addColorStop(0.42, 'rgba(65,128,238,0.16)');
  g.addColorStop(0.75, 'rgba(35,85,200,0.02)');
  g.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  glowTexture = new THREE.CanvasTexture(c);
  return glowTexture;
}

const easeOutExpo = (x) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x));
const easeInExpo = (x) => (x <= 0 ? 0 : Math.pow(2, 10 * x - 10));

export class Ship {
  constructor(hull, opts = {}) {
    this.hull = hull;
    this.name = opts.name || hull.key;
    this.uniforms = {
      uFlash: { value: 0 },
      uHighlight: { value: 0 },
      uDesat: { value: opts.desat ?? hull.cfg.desaturateRed },
      uWeather: { value: opts.weather ?? (hull.key === 'imperial' ? 1.0 : 0.65) },
      uRimStrength: { value: 0.55 },
      uEclipseRim: { value: 0.0 },
      uEngineIgnition: { value: 0.06 },
      uWindowGlow: { value: 1.0 },
      uProwRazor: { value: 0.0 },
      uTerminatorCut: { value: -95.0 },
      uKeyDirWorld: { value: new THREE.Vector3(-0.30, 0.055, -0.95).normalize() }
    };
    this.highlightTarget = 0;

    this.root = new THREE.Group();
    this.root.position.copy(opts.position || new THREE.Vector3());
    this.root.rotation.set(opts.pitch || 0, opts.yaw || 0, opts.roll || 0);
    this.anchorPosition = this.root.position.clone();
    this.basePosition = this.root.position.clone();

    this.jumpRig = new THREE.Group();
    this.root.add(this.jumpRig);

    const parts = buildShipMaterials(hull, this.uniforms);
    this.meshes = parts.map(({ geometry, material }) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = !!opts.castShadow;
      mesh.receiveShadow = !!opts.castShadow;
      this.jumpRig.add(mesh);
      return mesh;
    });

    this.engineSprites = [];
    const tex = getGlowTexture();
    for (const e of hull.cfg.engines) {
      const mat = new THREE.SpriteMaterial({
        map: tex,
        color: new THREE.Color(0.62, 0.85, 1.0).multiplyScalar(2.6),
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
        opacity: 0.0
      });
      const sp = new THREE.Sprite(mat);
      sp.position.set(e.p[0], e.p[1], e.p[2] - 0.8);
      sp.scale.setScalar(e.r * 1.45);
      sp.userData.r = e.r;
      this.jumpRig.add(sp);
      this.engineSprites.push(sp);
    }
    this.engineBoost = 1;
    this._tmpAft = new THREE.Vector3();
    this._tmpCamDir = new THREE.Vector3();
    this._tmpWorldPos = new THREE.Vector3();

    this.present = opts.present ?? true;
    this.jump = null;
    this.applyPresence(this.present ? 1 : 0, 'in');
    this.idlePhase = Math.random() * 10;
  }

  get towerWorld() {
    return this.root.localToWorld(this.hull.cfg.tower.clone());
  }

  setOrbitOffset(dx = 0, dy = 0, dz = 0) {
    this.basePosition.set(
      this.anchorPosition.x + dx,
      this.anchorPosition.y + dy,
      this.anchorPosition.z + dz
    );
    this.root.position.copy(this.basePosition);
  }

  jumpIn(delay = 0, duration = 2.1) {
    if (this.present && !this.jump) return;
    if (this.jump && this.jump.mode === 'in') return;
    this.present = true;
    this.jump = { mode: 'in', t: 0, duration, delay };
  }

  jumpOut(delay = 0, duration = 1.5) {
    if (!this.present && !this.jump) return;
    if (this.jump && this.jump.mode === 'out') return;
    this.present = false;
    this.jump = { mode: 'out', t: 0, duration, delay };
  }

  setPresentImmediate(present) {
    this.present = present;
    this.jump = null;
    this.applyPresence(present ? 1 : 0, 'in');
  }

  applyPresence(p, mode) {
    const L = this.hull.cfg.length;
    const visible = p > 0.0005;
    this.root.visible = visible;
    if (!visible) return;

    const q = 1 - p;
    if (mode === 'in') {
      this.jumpRig.position.z = -L * 38 * Math.pow(q, 1.6);
      this.jumpRig.scale.set(1, 1, 1 + 70 * q * q);
      this.uniforms.uFlash.value = Math.pow(q, 0.8) * 1.4;
    } else {
      this.jumpRig.position.z = L * 45 * Math.pow(q, 2.2);
      this.jumpRig.scale.set(1, 1, 1 + 90 * q * q);
      this.uniforms.uFlash.value = Math.min(1.4, q * 3.0);
    }
  }

  update(dt, time, cameraPos) {
    if (this.jump) {
      const j = this.jump;
      if (j.delay > 0) {
        j.delay -= dt;
        if (j.mode === 'out') {
          this.engineBoost = THREE.MathUtils.lerp(this.engineBoost, 2.6, 1 - Math.exp(-4 * dt));
        }
      } else {
        j.t = Math.min(1, j.t + dt / j.duration);
        if (j.mode === 'in') {
          this.applyPresence(easeOutExpo(j.t), 'in');
        } else {
          this.applyPresence(1 - easeInExpo(j.t), 'out');
        }
        if (j.t >= 1) {
          this.jump = null;
          this.applyPresence(this.present ? 1 : 0, 'in');
        }
      }
    }

    if (!this.jump || this.jump.delay > 0 || this.jump.mode === 'in') {
      if (!(this.jump && this.jump.mode === 'out')) {
        this.engineBoost = THREE.MathUtils.lerp(this.engineBoost, 1, 1 - Math.exp(-2 * dt));
      }
    }

    const t = time + this.idlePhase;
    this.root.position.y = this.basePosition.y + Math.sin(t * 0.2) * 0.14;
    this.root.rotation.z = Math.sin(t * 0.12) * 0.0025;

    this.uniforms.uHighlight.value = THREE.MathUtils.lerp(
      this.uniforms.uHighlight.value,
      this.highlightTarget,
      1 - Math.exp(-6 * dt)
    );

    let rearVis = 1.0;
    if (cameraPos) {
      this._tmpAft.set(0, 0, -1).applyQuaternion(this.root.quaternion).normalize();
      this._tmpWorldPos.copy(this.root.position);
      this._tmpCamDir.subVectors(cameraPos, this._tmpWorldPos).normalize();
      const facing = this._tmpCamDir.dot(this._tmpAft);
      rearVis = THREE.MathUtils.smoothstep(facing, 0.08, 0.55);
    }

    const ign = this.uniforms.uEngineIgnition.value;
    const flicker = 1 + Math.sin(time * 24.0 + this.idlePhase) * 0.024 + Math.sin(time * 7.4) * 0.018;
    for (const sp of this.engineSprites) {
      const r = sp.userData.r * (0.45 + 0.55 * ign) * (0.85 + 0.25 * (this.engineBoost - 1));
      sp.scale.setScalar(r * 2.1 * flicker);
      sp.material.opacity = Math.min(0.95, 0.78 * ign * this.engineBoost) * rearVis;
      sp.visible = sp.material.opacity > 0.01;
    }
  }
}
