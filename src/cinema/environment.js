import * as THREE from 'three';

/*
 * Fast Eclipse Orbital Environment
 * --------------------------------
 * Eliminates the 10-octave full-screen sky noise pass and heavy 25-octave planet
 * noise so integrated GPUs spend almost zero fill-rate on background layers.
 */

const NOISE = /* glsl */ `
float ehash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float enoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(ehash(i + vec3(0, 0, 0)), ehash(i + vec3(1, 0, 0)), f.x),
                 mix(ehash(i + vec3(0, 1, 0)), ehash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(ehash(i + vec3(0, 0, 1)), ehash(i + vec3(1, 0, 1)), f.x),
                 mix(ehash(i + vec3(0, 1, 1)), ehash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float efbm3(vec3 p) {
  float s = 0.54 * enoise(p);
  p = p * 2.04 + vec3(1.7, 9.2, 3.1);
  s += 0.30 * enoise(p);
  p = p * 2.04 + vec3(1.7, 9.2, 3.1);
  s += 0.16 * enoise(p);
  return s;
}
`;

export const SUN_DIR = new THREE.Vector3(-0.30, 0.055, -0.95).normalize();
export const PLANET = {
  center: new THREE.Vector3(3100, -4550, -5600),
  radius: 4300
};
const BAND_NORMAL = new THREE.Vector3(0.32, 0.84, 0.43).normalize();

export function createStarfield() {
  const group = new THREE.Group();

  const count = 3800;
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const R = 9000;
  const temps = [
    new THREE.Color('#a4bcff'),
    new THREE.Color('#dce6ff'),
    new THREE.Color('#ffffff'),
    new THREE.Color('#fff2de'),
    new THREE.Color('#ffd39e')
  ];
  const v = new THREE.Vector3();
  let i = 0;
  while (i < count) {
    v.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
    const l = v.length();
    if (l > 1 || l < 0.01) continue;
    v.divideScalar(l);
    const band = Math.exp(-Math.pow(v.dot(BAND_NORMAL) / 0.24, 2));
    if (Math.random() > 0.28 + 0.72 * band) continue;

    pos[i * 3] = v.x * R;
    pos[i * 3 + 1] = v.y * R;
    pos[i * 3 + 2] = v.z * R;

    const m = Math.pow(Math.random(), 7.2);
    const c = temps[Math.floor(Math.random() * temps.length)];
    const b = 0.10 + m * 2.0;
    col[i * 3] = c.r * b;
    col[i * 3 + 1] = c.g * b;
    col[i * 3 + 2] = c.b * b;
    size[i] = 0.9 + m * 2.1;
    i++;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('size', new THREE.BufferAttribute(size, 1));

  const mat = new THREE.ShaderMaterial({
    uniforms: { uPixelRatio: { value: 1 }, uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute float size;
      attribute vec3 color;
      varying vec3 vColor;
      uniform float uPixelRatio;
      uniform float uTime;
      void main() {
        vColor = color * (0.9 + 0.1 * sin(uTime * 0.8 + position.x * 0.01));
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = size * uPixelRatio;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float r2 = dot(d, d) * 4.0;
        if (r2 > 1.0) discard;
        gl_FragColor = vec4(vColor * exp(-r2 * 4.0), 1.0);
      }
    `,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
    fog: false
  });

  const stars = new THREE.Points(geo, mat);
  stars.renderOrder = -8;
  stars.frustumCulled = false;
  group.add(stars);

  // Zero-noise analytic galactic dust band (replaces expensive 10-octave per-pixel 3D fBM!)
  const skyMat = new THREE.ShaderMaterial({
    uniforms: { uBand: { value: BAND_NORMAL } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uBand;
      varying vec3 vDir;
      void main() {
        float h = dot(normalize(vDir), uBand);
        float band = exp(-h * h * 26.0);
        gl_FragColor = vec4(vec3(0.14, 0.20, 0.34) * band * 0.008, 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false
  });

  const sky = new THREE.Mesh(new THREE.SphereGeometry(9600, 24, 14), skyMat);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  group.add(sky);

  return { group, stars, starMaterial: mat };
}

export function createPlanet() {
  const group = new THREE.Group();
  group.position.copy(PLANET.center);

  const uniforms = {
    uSunDir: { value: SUN_DIR.clone() },
    uTime: { value: 0 },
    uPlanetReveal: { value: 0.0 },
    uEclipseMode: { value: 0.0 }
  };

  // Fast 3-octave eclipsed orbital planet shader (~4x cheaper per fragment than 25-octave version)
  const surface = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vWorld;
      varying vec3 vObj;
      void main() {
        vObj = normalize(position);
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: NOISE + /* glsl */ `
      uniform vec3 uSunDir;
      uniform float uTime;
      uniform float uPlanetReveal;
      uniform float uEclipseMode;
      varying vec3 vN;
      varying vec3 vWorld;
      varying vec3 vObj;

      void main() {
        vec3 n = normalize(vN);
        vec3 V = normalize(cameraPosition - vWorld);
        vec3 p = vObj;

        float NdL = dot(n, uSunDir);
        float lit = max(NdL, 0.0);

        vec3 col = vec3(0.0);
        if (uPlanetReveal > 0.01 && lit > 0.0) {
          float cont = efbm3(p * 2.1 + 2.0);
          float land = smoothstep(0.49, 0.54, cont);
          vec3 albedo = mix(vec3(0.004, 0.010, 0.024), vec3(0.055, 0.048, 0.040), land);

          vec3 q = p + vec3(uTime * 0.001, 0.0, 0.0);
          float clouds = smoothstep(0.50, 0.74, efbm3(q * 3.8 + cont * 0.6));

          vec3 dayCol = albedo * lit * 1.35;
          vec3 cloudCol = vec3(0.42, 0.47, 0.56) * lit * 1.15;
          cloudCol *= mix(vec3(1.0, 0.55, 0.28), vec3(0.88, 0.93, 1.0), smoothstep(0.0, 0.28, NdL));
          col = mix(dayCol, cloudCol, clouds * 0.84) * uPlanetReveal * (1.0 - uEclipseMode * 0.88);
        }

        float fres = pow(1.0 - max(dot(n, V), 0.0), 4.2);
        vec3 indigoLine = vec3(0.055, 0.11, 0.26) * fres * 0.52;
        vec3 sunLimb = mix(vec3(0.95, 0.44, 0.16), vec3(0.24, 0.46, 0.9), smoothstep(-0.02, 0.35, NdL));
        vec3 revealLimb = sunLimb * fres * smoothstep(-0.22, 0.35, NdL) * (0.75 * uPlanetReveal + 0.55 * uEclipseMode);

        vec3 voidFloor = vec3(0.0014, 0.0021, 0.0036);
        gl_FragColor = vec4(max(voidFloor, col + indigoLine + revealLimb), 1.0);
      }
    `,
    fog: false
  });

  const planet = new THREE.Mesh(new THREE.SphereGeometry(PLANET.radius, 96, 48), surface);
  planet.renderOrder = -5;
  group.add(planet);

  const atmoMat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vWorld;
      void main() {
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform float uPlanetReveal;
      uniform float uEclipseMode;
      varying vec3 vN;
      varying vec3 vWorld;
      void main() {
        vec3 n = normalize(vN);
        vec3 V = normalize(cameraPosition - vWorld);
        float d = dot(n, V);
        float k = clamp(-d / 0.22, 0.0, 1.0);
        float glow = pow(k, 3.6) * (1.0 - smoothstep(0.78, 1.0, k) * 0.45);
        float NdL = dot(n, uSunDir);
        float sunSide = smoothstep(-0.28, 0.35, NdL);

        vec3 hairline = vec3(0.05, 0.11, 0.28) * glow * 0.32;
        vec3 sunCol = mix(vec3(1.0, 0.42, 0.15), vec3(0.26, 0.48, 0.95), smoothstep(-0.04, 0.38, NdL));
        float fwd = pow(max(dot(-V, uSunDir), 0.0), 10.0);
        vec3 litGlow = sunCol * glow * sunSide * (uPlanetReveal * 1.15 + uEclipseMode * (1.1 + fwd * 3.8));

        gl_FragColor = vec4(hairline + litGlow, 1.0);
      }
    `,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    fog: false
  });

  const atmo = new THREE.Mesh(new THREE.SphereGeometry(PLANET.radius * 1.024, 84, 42), atmoMat);
  atmo.renderOrder = -4;
  group.add(atmo);

  return { group, uniforms };
}

function streakTexture() {
  const w = 512;
  const h = 32;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.28, 'rgba(160,195,255,0.12)');
  g.addColorStop(0.5, 'rgba(255,248,236,0.95)');
  g.addColorStop(0.72, 'rgba(160,195,255,0.12)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, h / 2 - 1, w, 2);
  ctx.globalAlpha = 0.25;
  ctx.fillRect(0, h / 2 - 3, w, 6);
  return new THREE.CanvasTexture(c);
}

function haloTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 61);
  g.addColorStop(0.0, 'rgba(255,252,245,0.95)');
  g.addColorStop(0.05, 'rgba(255,236,205,0.52)');
  g.addColorStop(0.18, 'rgba(255,205,152,0.11)');
  g.addColorStop(0.45, 'rgba(255,180,125,0.015)');
  g.addColorStop(0.8, 'rgba(0,0,0,0)');
  g.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

export function createSun() {
  const group = new THREE.Group();
  const dist = 8400;
  const pos = SUN_DIR.clone().multiplyScalar(dist);

  const disc = new THREE.Mesh(
    new THREE.SphereGeometry(74, 24, 12),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(32, 27, 20),
      transparent: true,
      depthWrite: false,
      fog: false
    })
  );
  disc.position.copy(pos);
  disc.frustumCulled = false;
  group.add(disc);

  const halo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: haloTexture(),
      color: new THREE.Color(2.2, 1.85, 1.4),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      fog: false
    })
  );
  halo.position.copy(pos);
  halo.scale.setScalar(1900);
  group.add(halo);

  const streak = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: streakTexture(),
      color: new THREE.Color(1.3, 1.25, 1.15),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      fog: false
    })
  );
  streak.position.copy(pos);
  streak.scale.set(4200, 140, 1);
  group.add(streak);

  return { group, disc, halo, streak };
}

export function createEnvironmentMap(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = new THREE.Scene();
  env.background = new THREE.Color(0x000000);

  const sunSlit = new THREE.Mesh(
    new THREE.SphereGeometry(3.2, 16, 8),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(42, 38, 32) })
  );
  sunSlit.position.copy(SUN_DIR).multiplyScalar(82);
  env.add(sunSlit);

  const rt = pmrem.fromScene(env, 0.015, 0.1, 500);
  pmrem.dispose();
  return rt.texture;
}
