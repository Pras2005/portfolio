import * as THREE from 'three';

/*
 * Micro-scale patrol squadrons & near-field orbital dust.
 * A 1,600 m capital ship reads as a miniature unless tiny ~7 m escorts
 * drift across its bow and towering command bridge.
 */

function mergeSimpleGeos(geos) {
  let vTotal = 0;
  let iTotal = 0;
  for (const g of geos) {
    vTotal += g.attributes.position.count;
    iTotal += g.index ? g.index.count : g.attributes.position.count;
  }
  const pos = new Float32Array(vTotal * 3);
  const nor = new Float32Array(vTotal * 3);
  const idx = new Uint32Array(iTotal);

  let vo = 0;
  let io = 0;
  for (const g of geos) {
    const p = g.attributes.position.array;
    const n = g.attributes.normal.array;
    const vc = g.attributes.position.count;
    pos.set(p, vo * 3);
    nor.set(n, vo * 3);
    if (g.index) {
      const src = g.index.array;
      for (let i = 0; i < src.length; i++) idx[io + i] = src[i] + vo;
      io += src.length;
    } else {
      for (let i = 0; i < vc; i++) idx[io + i] = vo + i;
      io += vc;
    }
    vo += vc;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

function buildFighterGeometry() {
  // Iconic twin-panel interceptor silhouette (~0.62 units wide = ~8 m at ISD scale)
  const pod = new THREE.SphereGeometry(0.11, 8, 6);
  const pylon = new THREE.BoxGeometry(0.56, 0.045, 0.06);

  const wingL = new THREE.CylinderGeometry(0.28, 0.28, 0.02, 6);
  wingL.rotateZ(Math.PI / 2);
  wingL.translate(-0.28, 0, 0);

  const wingR = new THREE.CylinderGeometry(0.28, 0.28, 0.02, 6);
  wingR.rotateZ(Math.PI / 2);
  wingR.translate(0.28, 0, 0);

  return mergeSimpleGeos([pod, pylon, wingL, wingR]);
}

function createPinpointTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.2, 'rgba(180,220,255,0.65)');
  g.addColorStop(0.55, 'rgba(100,165,255,0.12)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export class PatrolSquadrons {
  constructor() {
    this.group = new THREE.Group();

    // 4 sweeping 3-ship V-formations patrolling the prow, dorsal hull, and blockade perimeter
    this.squadrons = [
      // Close ventral-bow sweep (glides right past the looming prow in Act 1)
      {
        curve: new THREE.CatmullRomCurve3(
          [
            new THREE.Vector3(36, -15, 22),
            new THREE.Vector3(17, -11.5, 58),
            new THREE.Vector3(-12, -8.5, 78),
            new THREE.Vector3(-42, -5, 42),
            new THREE.Vector3(-24, 14, -42),
            new THREE.Vector3(34, 10, -58)
          ],
          true
        ),
        speed: 0.022,
        phase: 0.14
      },
      // Dorsal trench & command bridge patrol (visible in Act 1, Act 3 & Act 4)
      {
        curve: new THREE.CatmullRomCurve3(
          [
            new THREE.Vector3(42, 6, 36),
            new THREE.Vector3(16, 11, -6),
            new THREE.Vector3(6, 22, -46),
            new THREE.Vector3(-26, 20, -68),
            new THREE.Vector3(-48, 8, -12),
            new THREE.Vector3(-18, -3, 52)
          ],
          true
        ),
        speed: 0.019,
        phase: 0.56
      },
      // Mid-fleet escort screen between flagship and port Venator (Act 2)
      {
        curve: new THREE.CatmullRomCurve3(
          [
            new THREE.Vector3(-38, 4, 24),
            new THREE.Vector3(-82, -4, -60),
            new THREE.Vector3(-130, -8, -135),
            new THREE.Vector3(-90, 12, -195),
            new THREE.Vector3(-15, 18, -110)
          ],
          true
        ),
        speed: 0.015,
        phase: 0.28
      },
      // Stern engine & flank perimeter sweep (Act 5)
      {
        curve: new THREE.CatmullRomCurve3(
          [
            new THREE.Vector3(44, -6, -68),
            new THREE.Vector3(10, -14, -84),
            new THREE.Vector3(-34, -8, -72),
            new THREE.Vector3(-22, 16, -98),
            new THREE.Vector3(32, 14, -104)
          ],
          true
        ),
        speed: 0.024,
        phase: 0.78
      }
    ];

    this.offsets = [
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(-1.8, -0.35, -1.6),
      new THREE.Vector3(1.8, 0.25, -1.7)
    ];

    this.count = this.squadrons.length * this.offsets.length;

    const geo = buildFighterGeometry();
    const mat = new THREE.MeshStandardMaterial({
      color: 0x3b414a,
      metalness: 0.45,
      roughness: 0.52,
      envMapIntensity: 1.0
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, this.count);
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);

    // Subtle ion engine pinpoints trailing each fighter
    const pGeo = new THREE.BufferGeometry();
    this.enginePositions = new Float32Array(this.count * 3);
    pGeo.setAttribute('position', new THREE.BufferAttribute(this.enginePositions, 3));
    const pMat = new THREE.PointsMaterial({
      size: 0.9,
      map: createPinpointTexture(),
      color: new THREE.Color(0.65, 0.85, 1.0).multiplyScalar(2.4),
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.85,
      depthWrite: false
    });
    this.engines = new THREE.Points(pGeo, pMat);
    this.engines.frustumCulled = false;
    this.group.add(this.engines);

    // Sparse orbital micro-dust near the hull (sells drift and parallax without clutter)
    const dustCount = 220;
    this.dustArr = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      this.dustArr[i * 3] = (Math.random() - 0.5) * 210;
      this.dustArr[i * 3 + 1] = (Math.random() - 0.5) * 110;
      this.dustArr[i * 3 + 2] = (Math.random() - 0.5) * 240;
    }
    const dGeo = new THREE.BufferGeometry();
    dGeo.setAttribute('position', new THREE.BufferAttribute(this.dustArr, 3));
    const dMat = new THREE.PointsMaterial({
      size: 0.42,
      map: createPinpointTexture(),
      color: 0x8eb8e8,
      transparent: true,
      opacity: 0.26,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.dust = new THREE.Points(dGeo, dMat);
    this.group.add(this.dust);

    this._dummy = new THREE.Object3D();
    this._pos = new THREE.Vector3();
    this._tan = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
    this._localUp = new THREE.Vector3();
    this._worldPos = new THREE.Vector3();
    this._lookTarget = new THREE.Vector3();

    this.update(0, 0);
  }

  update(dt, elapsed) {
    let idx = 0;
    for (const sq of this.squadrons) {
      const u = (elapsed * sq.speed + sq.phase) % 1;
      sq.curve.getPointAt(u, this._pos);
      sq.curve.getTangentAt(u, this._tan).normalize();
      this._right.crossVectors(this._tan, this._up).normalize();
      this._localUp.crossVectors(this._right, this._tan).normalize();

      for (const off of this.offsets) {
        this._worldPos
          .copy(this._pos)
          .addScaledVector(this._right, off.x)
          .addScaledVector(this._localUp, off.y)
          .addScaledVector(this._tan, off.z);

        this._dummy.position.copy(this._worldPos);
        this._lookTarget.copy(this._worldPos).add(this._tan);
        this._dummy.lookAt(this._lookTarget);
        this._dummy.updateMatrix();
        this.mesh.setMatrixAt(idx, this._dummy.matrix);

        // Place ion pinpoint slightly behind cockpit
        this.enginePositions[idx * 3] = this._worldPos.x - this._tan.x * 0.22;
        this.enginePositions[idx * 3 + 1] = this._worldPos.y - this._tan.y * 0.22;
        this.enginePositions[idx * 3 + 2] = this._worldPos.z - this._tan.z * 0.22;
        idx++;
      }
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.engines.geometry.attributes.position.needsUpdate = true;

    // Gentle forward-relative drift of orbital dust
    const attr = this.dust.geometry.attributes.position;
    const speed = 4.2 * dt;
    for (let i = 0; i < attr.count; i++) {
      let z = attr.getZ(i) - speed;
      if (z < -120) z = 120;
      attr.setZ(i, z);
    }
    attr.needsUpdate = true;
  }
}
