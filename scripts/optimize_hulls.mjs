import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';

import { fileURLToPath } from 'url';

await MeshoptSimplifier.ready;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'models');
fs.mkdirSync(OUT_DIR, { recursive: true });

function readGLB(filePath) {
  const buf = fs.readFileSync(filePath);
  const magic = buf.toString('utf8', 0, 4);
  if (magic !== 'glTF') throw new Error(`Invalid GLB: ${filePath}`);
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
  const binOff = 20 + jsonLen;
  const binLen = buf.readUInt32LE(binOff);
  const bin = buf.subarray(binOff + 8, binOff + 8 + binLen);
  return { gltf, bin };
}

function readAccessor(gltf, bin, accIdx) {
  const acc = gltf.accessors[accIdx];
  const bv = gltf.bufferViews[acc.bufferView];
  const compSizes = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
  const numComps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[acc.type];
  const compSize = compSizes[acc.componentType];
  const stride = bv.byteStride || compSize * numComps;
  const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const count = acc.count;

  const isInt = acc.componentType !== 5126;
  const out = isInt ? new Uint32Array(count * numComps) : new Float32Array(count * numComps);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);

  for (let i = 0; i < count; i++) {
    const off = base + i * stride;
    for (let c = 0; c < numComps; c++) {
      const p = off + c * compSize;
      if (acc.componentType === 5126) out[i * numComps + c] = dv.getFloat32(p, true);
      else if (acc.componentType === 5125) out[i * numComps + c] = dv.getUint32(p, true);
      else if (acc.componentType === 5123) out[i * numComps + c] = dv.getUint16(p, true);
      else if (acc.componentType === 5121) out[i * numComps + c] = dv.getUint8(p);
      else if (acc.componentType === 5122) out[i * numComps + c] = dv.getInt16(p, true);
      else if (acc.componentType === 5120) out[i * numComps + c] = dv.getInt8(p);
    }
  }
  return { data: out, count, numComps };
}

function nodeLocalMatrix(n) {
  const m = new THREE.Matrix4();
  if (n.matrix) {
    m.fromArray(n.matrix);
    return m;
  }
  const t = n.translation ? new THREE.Vector3(...n.translation) : new THREE.Vector3();
  const q = n.rotation ? new THREE.Quaternion(...n.rotation) : new THREE.Quaternion();
  const s = n.scale ? new THREE.Vector3(...n.scale) : new THREE.Vector3(1, 1, 1);
  return m.compose(t, q, s);
}

function compressImage(imgBytes, maxDim) {
  const py = `
import sys, io
from PIL import Image
raw = sys.stdin.buffer.read()
max_dim = int(sys.argv[1])
im = Image.open(io.BytesIO(raw))
w, h = im.size
if max(w, h) > max_dim:
    scale = max_dim / max(w, h)
    im = im.resize((max(1, int(round(w * scale))), max(1, int(round(h * scale)))), Image.LANCZOS)
has_alpha = False
if 'A' in im.mode:
    lo, hi = im.getchannel('A').getextrema()
    has_alpha = lo < 255
out = io.BytesIO()
if has_alpha:
    im.save(out, format='PNG', optimize=True)
    sys.stdout.buffer.write(b'PNG\\n' + out.getvalue())
else:
    if im.mode not in ('RGB', 'L'):
        im = im.convert('RGB')
    im.save(out, format='JPEG', quality=86, optimize=True)
    sys.stdout.buffer.write(b'JPG\\n' + out.getvalue())
`;
  const res = execFileSync('python3', ['-c', py, String(maxDim)], {
    input: imgBytes,
    maxBuffer: 32 * 1024 * 1024
  });
  const tag = res.subarray(0, 4).toString('utf8');
  return {
    mimeType: tag.startsWith('PNG') ? 'image/png' : 'image/jpeg',
    bytes: res.subarray(4)
  };
}

function pad4(buf) {
  const rem = buf.length % 4;
  return rem === 0 ? buf : Buffer.concat([buf, Buffer.alloc(4 - rem)]);
}

function recomputeCreasedNormals(pos, idx, uv, creaseDeg = 26) {
  const triCount = idx.length / 3;
  const vertCount = pos.length / 3;
  const cosLimit = Math.cos((creaseDeg * Math.PI) / 180);

  // 1. Compute area-weighted and unit face normals per triangle
  const fNx = new Float32Array(triCount);
  const fNy = new Float32Array(triCount);
  const fNz = new Float32Array(triCount);
  const uNx = new Float32Array(triCount);
  const uNy = new Float32Array(triCount);
  const uNz = new Float32Array(triCount);

  const adj = Array.from({ length: vertCount }, () => []);

  for (let t = 0; t < triCount; t++) {
    const a = idx[t * 3];
    const b = idx[t * 3 + 1];
    const c = idx[t * 3 + 2];
    const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
    const ex = pos[b * 3] - ax, ey = pos[b * 3 + 1] - ay, ez = pos[b * 3 + 2] - az;
    const fx = pos[c * 3] - ax, fy = pos[c * 3 + 1] - ay, fz = pos[c * 3 + 2] - az;
    const nx = ey * fz - ez * fy;
    const ny = ez * fx - ex * fz;
    const nz = ex * fy - ey * fx;
    const len = Math.hypot(nx, ny, nz) || 1;
    fNx[t] = nx;
    fNy[t] = ny;
    fNz[t] = nz;
    uNx[t] = nx / len;
    uNy[t] = ny / len;
    uNz[t] = nz / len;
    adj[a].push(t);
    adj[b].push(t);
    adj[c].push(t);
  }

  // 2. Emit deduplicated split vertices at >creaseDeg hard edges
  const outPos = [];
  const outNor = [];
  const outUv = [];
  const outIdx = new Uint32Array(idx.length);
  const vertCache = new Map();

  for (let t = 0; t < triCount; t++) {
    const unx = uNx[t], uny = uNy[t], unz = uNz[t];
    for (let k = 0; k < 3; k++) {
      const v = idx[t * 3 + k];
      let sx = 0, sy = 0, sz = 0;
      const list = adj[v];
      for (let j = 0; j < list.length; j++) {
        const t2 = list[j];
        const d = unx * uNx[t2] + uny * uNy[t2] + unz * uNz[t2];
        if (d >= cosLimit) {
          sx += fNx[t2];
          sy += fNy[t2];
          sz += fNz[t2];
        }
      }
      const sl = Math.hypot(sx, sy, sz) || 1;
      sx /= sl;
      sy /= sl;
      sz /= sl;

      const key = `${v}_${Math.round(sx * 100)}_${Math.round(sy * 100)}_${Math.round(sz * 100)}`;
      let nv = vertCache.get(key);
      if (nv === undefined) {
        nv = outPos.length / 3;
        vertCache.set(key, nv);
        outPos.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
        outNor.push(sx, sy, sz);
        outUv.push(uv[v * 2], uv[v * 2 + 1]);
      }
      outIdx[t * 3 + k] = nv;
    }
  }

  return {
    pos: new Float32Array(outPos),
    nor: new Float32Array(outNor),
    uv: new Float32Array(outUv),
    idx: outIdx
  };
}

function optimizeShip({ srcName, outName, targetLength, hullRatio, targetError, maxTexDim, sloppy }) {
  const srcPath = path.join(ROOT, srcName);
  const { gltf, bin } = readGLB(srcPath);

  // 1. Walk scene graph and collect transformed primitives grouped by material index
  const worldMats = new Array(gltf.nodes.length);
  function walk(idx, parentMat) {
    const n = gltf.nodes[idx];
    const wm = new THREE.Matrix4().multiplyMatrices(parentMat, nodeLocalMatrix(n));
    worldMats[idx] = wm;
    for (const c of n.children || []) walk(c, wm);
  }
  const ident = new THREE.Matrix4();
  for (const r of gltf.scenes[0].nodes) walk(r, ident);

  // Compute exact vertex-space world bounds to normalize identically to ships.js
  const box = new THREE.Box3();
  const vTmp = new THREE.Vector3();
  const rawByMat = new Map();

  for (let ni = 0; ni < gltf.nodes.length; ni++) {
    const n = gltf.nodes[ni];
    if (n.mesh === undefined || !worldMats[ni]) continue;
    const wm = worldMats[ni];
    const mesh = gltf.meshes[n.mesh];
    for (const prim of mesh.primitives) {
      const matIdx = prim.material ?? 0;
      const posAcc = readAccessor(gltf, bin, prim.attributes.POSITION);
      const norAcc = prim.attributes.NORMAL !== undefined ? readAccessor(gltf, bin, prim.attributes.NORMAL) : null;
      const uvAcc = prim.attributes.TEXCOORD_0 !== undefined ? readAccessor(gltf, bin, prim.attributes.TEXCOORD_0) : null;
      const idxAcc = prim.indices !== undefined ? readAccessor(gltf, bin, prim.indices) : null;

      const vc = posAcc.count;
      const posW = new Float32Array(vc * 3);
      const norW = new Float32Array(vc * 3);
      const uvW = new Float32Array(vc * 2);
      const nMat = new THREE.Matrix3().getNormalMatrix(wm);
      const nTmp = new THREE.Vector3();

      for (let i = 0; i < vc; i++) {
        vTmp.set(posAcc.data[i * 3], posAcc.data[i * 3 + 1], posAcc.data[i * 3 + 2]).applyMatrix4(wm);
        posW[i * 3] = vTmp.x;
        posW[i * 3 + 1] = vTmp.y;
        posW[i * 3 + 2] = vTmp.z;
        box.expandByPoint(vTmp);

        if (norAcc) {
          nTmp.set(norAcc.data[i * 3], norAcc.data[i * 3 + 1], norAcc.data[i * 3 + 2]).applyMatrix3(nMat).normalize();
          norW[i * 3] = nTmp.x;
          norW[i * 3 + 1] = nTmp.y;
          norW[i * 3 + 2] = nTmp.z;
        }
        if (uvAcc) {
          uvW[i * 2] = uvAcc.data[i * 2];
          uvW[i * 2 + 1] = uvAcc.data[i * 2 + 1];
        }
      }

      let indices;
      if (idxAcc) {
        indices = idxAcc.data;
      } else {
        indices = new Uint32Array(vc);
        for (let i = 0; i < vc; i++) indices[i] = i;
      }

      if (!rawByMat.has(matIdx)) rawByMat.set(matIdx, []);
      rawByMat.get(matIdx).push({ pos: posW, nor: norW, uv: uvW, indices, vc });
    }
  }

  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const scale = targetLength / size.z;

  // 2. Merge by material, normalize to ship space, and simplify heavy non-emissive hull meshes
  const binChunks = [];
  let binOffset = 0;
  const bufferViews = [];
  const accessors = [];

  function appendView(typedOrBuf, target) {
    const raw = Buffer.isBuffer(typedOrBuf)
      ? typedOrBuf
      : Buffer.from(typedOrBuf.buffer, typedOrBuf.byteOffset, typedOrBuf.byteLength);
    const padded = pad4(raw);
    const idx = bufferViews.length;
    const view = { buffer: 0, byteOffset: binOffset, byteLength: raw.length };
    if (target) view.target = target;
    bufferViews.push(view);
    binChunks.push(padded);
    binOffset += padded.length;
    return idx;
  }

  // Re-encode images cleanly with Pillow
  const newImages = [];
  for (const im of gltf.images || []) {
    const bv = gltf.bufferViews[im.bufferView];
    const imgBytes = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
    const comp = compressImage(imgBytes, maxTexDim);
    const bvIdx = appendView(comp.bytes, undefined);
    newImages.push({ bufferView: bvIdx, mimeType: comp.mimeType });
  }

  const primitives = [];
  let totalOrigTris = 0;
  let totalOutTris = 0;

  for (const [matIdx, list] of rawByMat.entries()) {
    let vCount = 0;
    let iCount = 0;
    for (const item of list) {
      vCount += item.vc;
      iCount += item.indices.length;
    }

    const pos = new Float32Array(vCount * 3);
    const nor = new Float32Array(vCount * 3);
    const uv = new Float32Array(vCount * 2);
    const idx = new Uint32Array(iCount);

    let vo = 0;
    let io = 0;
    for (const item of list) {
      for (let i = 0; i < item.vc; i++) {
        pos[(vo + i) * 3] = (item.pos[i * 3] - center.x) * scale;
        pos[(vo + i) * 3 + 1] = (item.pos[i * 3 + 1] - center.y) * scale;
        pos[(vo + i) * 3 + 2] = (item.pos[i * 3 + 2] - center.z) * scale;
      }
      nor.set(item.nor, vo * 3);
      uv.set(item.uv, vo * 2);
      for (let i = 0; i < item.indices.length; i++) idx[io + i] = item.indices[i] + vo;
      vo += item.vc;
      io += item.indices.length;
    }

    const mat = gltf.materials[matIdx] || {};
    const mName = (mat.name || '').toLowerCase();
    const isEmissive = mName.includes('emission') || !!mat.emissiveFactor;

    totalOrigTris += iCount / 3;

    let finalIdx = idx;
    let finalPos = pos;
    let finalNor = nor;
    let finalUv = uv;

    // Never decimate tiny window/engine emissives; simplify large armor hull meshes with hard-edge normal preservation
    if (!isEmissive && iCount > 9000) {
      const targetIdx = Math.max(3000, Math.floor((iCount * hullRatio) / 3) * 3);
      let simplified;
      if (sloppy) {
        [simplified] = MeshoptSimplifier.simplifySloppy(idx, pos, 3, null, targetIdx, targetError);
      } else {
        [simplified] = MeshoptSimplifier.simplifyWithAttributes(
          idx,
          pos,
          3,
          nor,
          3,
          [1.2, 1.2, 1.2],
          null,
          targetIdx,
          targetError,
          []
        );
      }
      // Compact vertex buffer so unused vertices are completely removed from disk & GPU memory!
      const [remap, uniqueCount] = MeshoptSimplifier.compactMesh(simplified);
      const cPos = new Float32Array(uniqueCount * 3);
      const cNor = new Float32Array(uniqueCount * 3);
      const cUv = new Float32Array(uniqueCount * 2);
      for (let i = 0; i < remap.length; i++) {
        const dst = remap[i];
        if (dst === 0xffffffff) continue;
        cPos[dst * 3] = pos[i * 3];
        cPos[dst * 3 + 1] = pos[i * 3 + 1];
        cPos[dst * 3 + 2] = pos[i * 3 + 2];
        cNor[dst * 3] = nor[i * 3];
        cNor[dst * 3 + 1] = nor[i * 3 + 1];
        cNor[dst * 3 + 2] = nor[i * 3 + 2];
        cUv[dst * 2] = uv[i * 2];
        cUv[dst * 2 + 1] = uv[i * 2 + 1];
      }

      if (sloppy) {
        // Recompute crisp 26° hard-edge normals so distant sloppy LODs have zero glossy bent-normal streaks
        const creased = recomputeCreasedNormals(cPos, simplified, cUv, 26);
        finalIdx = creased.idx;
        finalPos = creased.pos;
        finalNor = creased.nor;
        finalUv = creased.uv;
      } else {
        finalIdx = simplified;
        finalPos = cPos;
        finalNor = cNor;
        finalUv = cUv;
      }
    }

    totalOutTris += finalIdx.length / 3;

    // Compute exact min/max for POSITION accessor (required by glTF 2.0)
    const pMin = [Infinity, Infinity, Infinity];
    const pMax = [-Infinity, -Infinity, -Infinity];
    const outVerts = finalPos.length / 3;
    for (let i = 0; i < outVerts; i++) {
      for (let k = 0; k < 3; k++) {
        const val = finalPos[i * 3 + k];
        if (val < pMin[k]) pMin[k] = val;
        if (val > pMax[k]) pMax[k] = val;
      }
    }

    const posAccIdx = accessors.length;
    accessors.push({
      bufferView: appendView(finalPos, 34962),
      componentType: 5126,
      count: outVerts,
      type: 'VEC3',
      min: pMin,
      max: pMax
    });

    const norAccIdx = accessors.length;
    accessors.push({
      bufferView: appendView(finalNor, 34962),
      componentType: 5126,
      count: outVerts,
      type: 'VEC3'
    });

    const uvAccIdx = accessors.length;
    accessors.push({
      bufferView: appendView(finalUv, 34962),
      componentType: 5126,
      count: outVerts,
      type: 'VEC2'
    });

    const useU16 = outVerts <= 65535;
    const idxTyped = useU16 ? new Uint16Array(finalIdx) : finalIdx;
    const idxAccIdx = accessors.length;
    accessors.push({
      bufferView: appendView(idxTyped, 34963),
      componentType: useU16 ? 5123 : 5125,
      count: idxTyped.length,
      type: 'SCALAR'
    });

    primitives.push({
      attributes: { POSITION: posAccIdx, NORMAL: norAccIdx, TEXCOORD_0: uvAccIdx },
      indices: idxAccIdx,
      material: matIdx
    });
  }

  const outGltf = {
    asset: { version: '2.0', generator: 'Imperium Meshopt Pipeline' },
    extensionsUsed: gltf.extensionsUsed,
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: outName.replace('.glb', ''), mesh: 0 }],
    meshes: [{ name: 'MergedHull', primitives }],
    materials: gltf.materials,
    textures: gltf.textures,
    samplers: gltf.samplers,
    images: newImages.length ? newImages : undefined,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binOffset }]
  };

  // Assemble binary GLB container
  const jsonRaw = Buffer.from(JSON.stringify(outGltf), 'utf8');
  const jsonPadLen = (4 - (jsonRaw.length % 4)) % 4;
  const jsonChunk = jsonPadLen ? Buffer.concat([jsonRaw, Buffer.alloc(jsonPadLen, 0x20)]) : jsonRaw;
  const binBuf = Buffer.concat(binChunks);

  const totalLen = 12 + 8 + jsonChunk.length + 8 + binBuf.length;
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 4, 'utf8');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);

  const jsonHdr = Buffer.alloc(8);
  jsonHdr.writeUInt32LE(jsonChunk.length, 0);
  jsonHdr.writeUInt32LE(0x4e4f534a, 4);

  const binHdr = Buffer.alloc(8);
  binHdr.writeUInt32LE(binBuf.length, 0);
  binHdr.writeUInt32LE(0x004e4942, 4);

  const outPath = path.join(OUT_DIR, outName);
  fs.writeFileSync(outPath, Buffer.concat([header, jsonHdr, jsonChunk, binHdr, binBuf]));

  const origMB = (fs.statSync(srcPath).size / 1e6).toFixed(2);
  const outMB = (totalLen / 1e6).toFixed(2);
  console.log(
    `${outName}: ${Math.round(totalOrigTris).toLocaleString()} -> ${Math.round(totalOutTris).toLocaleString()} tris | ${origMB} MB -> ${outMB} MB | draw calls: ${primitives.length}`
  );
}

optimizeShip({
  srcName: 'imperial_class_star_destroyer.glb',
  outName: 'imperial_hero.glb',
  targetLength: 120,
  hullRatio: 0.25,
  targetError: 0.008,
  maxTexDim: 1024,
  sloppy: false
});

optimizeShip({
  srcName: 'imperial_class_star_destroyer.glb',
  outName: 'imperial_lod.glb',
  targetLength: 120,
  hullRatio: 0.06,
  targetError: 0.065,
  maxTexDim: 512,
  sloppy: true
});

optimizeShip({
  srcName: 'venator_class_star_destroyer.glb',
  outName: 'venator_hero.glb',
  targetLength: 85,
  hullRatio: 0.35,
  targetError: 0.008,
  maxTexDim: 512,
  sloppy: false
});

optimizeShip({
  srcName: 'venator_class_star_destroyer.glb',
  outName: 'venator_lod.glb',
  targetLength: 85,
  hullRatio: 0.24,
  targetError: 0.025,
  maxTexDim: 384,
  sloppy: false
});
