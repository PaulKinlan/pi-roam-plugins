// Zero-dependency binary/XML parsers for .3mf, .stl, and .obj CAD files
// Outputs normalized Z-up mm geometry with crease-split normals & hard edges.

import { mat4From3MFTransform, mat4Identity, mat4IsIdentity, mat4Multiply } from './math.js';

const CREASE_NORMAL_COS = Math.cos((32 * Math.PI) / 180);
const HARD_EDGE_COS = Math.cos((28 * Math.PI) / 180);
const DEFAULT_PART_COLOR = [0.62, 0.67, 0.74];

// ---------------------------------------------------------------------------
// Minimal ZIP Reader (native DecompressionStream('deflate-raw'))
// ---------------------------------------------------------------------------

export async function unzipEntries(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);
  const dec = new TextDecoder('utf-8');

  // Locate End of Central Directory (0x06054b50)
  const minPos = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid .3mf archive: End of Central Directory not found');
  }

  let cdCount = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);

  // ZIP64 End of Central Directory support (lib3mf / build123d always writes ZIP64)
  if ((cdOffset === 0xffffffff || cdCount === 0xffff) && eocdOffset >= 20) {
    const locOffset = eocdOffset - 20;
    if (view.getUint32(locOffset, true) === 0x07064b50) {
      const z64Offset = Number(view.getBigUint64(locOffset + 8, true));
      if (z64Offset + 56 <= bytes.length && view.getUint32(z64Offset, true) === 0x06064b50) {
        cdCount = Number(view.getBigUint64(z64Offset + 32, true));
        cdOffset = Number(view.getBigUint64(z64Offset + 48, true));
      }
    }
  }

  const entries = new Map();

  let ptr = cdOffset;
  for (let i = 0; i < cdCount; i++) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    let compSize = view.getUint32(ptr + 20, true);
    const uncompSize = view.getUint32(ptr + 24, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    let localOffset = view.getUint32(ptr + 42, true);
    const name = dec.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));

    // Parse ZIP64 Extended Information extra field (0x0001)
    if (compSize === 0xffffffff || uncompSize === 0xffffffff || localOffset === 0xffffffff) {
      let ep = ptr + 46 + nameLen;
      const eEnd = ep + extraLen;
      while (ep + 4 <= eEnd) {
        const headerId = view.getUint16(ep, true);
        const dataSize = view.getUint16(ep + 2, true);
        if (headerId === 0x0001) {
          let zp = ep + 4;
          if (uncompSize === 0xffffffff && zp + 8 <= ep + 4 + dataSize) zp += 8;
          if (compSize === 0xffffffff && zp + 8 <= ep + 4 + dataSize) {
            compSize = Number(view.getBigUint64(zp, true));
            zp += 8;
          }
          if (localOffset === 0xffffffff && zp + 8 <= ep + 4 + dataSize) {
            localOffset = Number(view.getBigUint64(zp, true));
          }
          break;
        }
        ep += 4 + dataSize;
      }
    }

    ptr += 46 + nameLen + extraLen + commentLen;

    entries.set(name.replace(/^\/+/, ''), {
      method,
      compSize,
      localOffset,
    });
  }

  async function readText(entryName) {
    const buf = await readBuffer(entryName);
    return buf ? dec.decode(buf) : null;
  }

  // Bound the actual expanded bytes, not just untrusted ZIP header sizes.
  let remaining = 64 * 1024 * 1024;
  async function readBuffer(entryName) {
    const key = entryName.replace(/^\/+/, '');
    const entry = entries.get(key);
    if (!entry) return null;

    const lh = entry.localOffset;
    if (view.getUint32(lh, true) !== 0x04034b50) {
      throw new Error(`Corrupt local header for ZIP entry: ${key}`);
    }
    const localNameLen = view.getUint16(lh + 26, true);
    const localExtraLen = view.getUint16(lh + 28, true);
    const dataStart = lh + 30 + localNameLen + localExtraLen;
    const slice = bytes.subarray(dataStart, dataStart + entry.compSize);

    if (entry.method === 0) {
      remaining -= slice.length;
      if (remaining < 0) throw new Error('Expanded model exceeds 64 MiB');
      return slice.slice().buffer;
    }
    if (entry.method === 8) {
      const ds = new DecompressionStream('deflate-raw');
      const stream = new Blob([slice]).stream().pipeThrough(ds);
      const bounded = new TransformStream({ transform(chunk, controller) {
        remaining -= chunk.byteLength;
        if (remaining < 0) throw new Error('Expanded model exceeds 64 MiB');
        controller.enqueue(chunk);
      }});
      return await new Response(stream.pipeThrough(bounded)).arrayBuffer();
    }
    throw new Error(`Unsupported ZIP compression method ${entry.method} for ${key}`);
  }

  return { entries, readText, readBuffer };
}

// ---------------------------------------------------------------------------
// Geometry Post-Processing (Crease Normals, Hard Edges, Volume, Bounds)
// ---------------------------------------------------------------------------

function parseHexColor(hex) {
  if (!hex) return null;
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length !== 6 && clean.length !== 8) return null;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
  return [r, g, b];
}

function quantKey(x, y, z) {
  return `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
}

function finalizePart(id, name, color, positions) {
  if (positions.length % 9 || !positions.every(Number.isFinite)) throw new Error('Invalid mesh coordinates');
  const vertCount = positions.length / 3;
  const triCount = (vertCount / 3) | 0;
  const normals = new Float32Array(positions.length);

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const faceNormals = new Float32Array(triCount * 3);
  const faceAreas = new Float32Array(triCount);
  let signedVol6 = 0;

  for (let t = 0; t < triCount; t++) {
    const i0 = t * 9;
    const x0 = positions[i0], y0 = positions[i0 + 1], z0 = positions[i0 + 2];
    const x1 = positions[i0 + 3], y1 = positions[i0 + 4], z1 = positions[i0 + 5];
    const x2 = positions[i0 + 6], y2 = positions[i0 + 7], z2 = positions[i0 + 8];

    if (x0 < min[0]) min[0] = x0; if (x0 > max[0]) max[0] = x0;
    if (y0 < min[1]) min[1] = y0; if (y0 > max[1]) max[1] = y0;
    if (z0 < min[2]) min[2] = z0; if (z0 > max[2]) max[2] = z0;
    if (x1 < min[0]) min[0] = x1; if (x1 > max[0]) max[0] = x1;
    if (y1 < min[1]) min[1] = y1; if (y1 > max[1]) max[1] = y1;
    if (z1 < min[2]) min[2] = z1; if (z1 > max[2]) max[2] = z1;
    if (x2 < min[0]) min[0] = x2; if (x2 > max[0]) max[0] = x2;
    if (y2 < min[1]) min[1] = y2; if (y2 > max[1]) max[1] = y2;
    if (z2 < min[2]) min[2] = z2; if (z2 > max[2]) max[2] = z2;

    const ex1 = x1 - x0, ey1 = y1 - y0, ez1 = z1 - z0;
    const ex2 = x2 - x0, ey2 = y2 - y0, ez2 = z2 - z0;
    let nx = ey1 * ez2 - ez1 * ey2;
    let ny = ez1 * ex2 - ex1 * ez2;
    let nz = ex1 * ey2 - ey1 * ex2;
    const len = Math.hypot(nx, ny, nz);
    faceAreas[t] = len * 0.5;
    if (len > 1e-10) {
      nx /= len; ny /= len; nz /= len;
    } else {
      nx = 0; ny = 0; nz = 1;
    }
    faceNormals[t * 3] = nx;
    faceNormals[t * 3 + 1] = ny;
    faceNormals[t * 3 + 2] = nz;

    // Signed volume * 6 = dot(v0, cross(v1, v2))
    const cx = y1 * z2 - z1 * y2;
    const cy = z1 * x2 - x1 * z2;
    const cz = x1 * y2 - y1 * x2;
    signedVol6 += x0 * cx + y0 * cy + z0 * cz;
  }

  let edgePositions;
  if (triCount <= 160000) {
    // Weld vertices by spatial key for crease-split smooth normals & sharp edge outlines
    const vidMap = new Map();
    const cornerVids = new Int32Array(vertCount);
    const vertFaces = [];
    let nextVid = 0;

    for (let v = 0; v < vertCount; v++) {
      const o = v * 3;
      const key = quantKey(positions[o], positions[o + 1], positions[o + 2]);
      let vid = vidMap.get(key);
      if (vid === undefined) {
        vid = nextVid++;
        vidMap.set(key, vid);
        vertFaces.push([]);
      }
      cornerVids[v] = vid;
      vertFaces[vid].push((v / 3) | 0);
    }

    // Crease-split area-weighted vertex normals
    for (let t = 0; t < triCount; t++) {
      const fnx = faceNormals[t * 3];
      const fny = faceNormals[t * 3 + 1];
      const fnz = faceNormals[t * 3 + 2];
      for (let c = 0; c < 3; c++) {
        const v = t * 3 + c;
        const vid = cornerVids[v];
        const faces = vertFaces[vid];
        let sx = 0, sy = 0, sz = 0;
        for (let k = 0; k < faces.length; k++) {
          const nf = faces[k];
          const nfx = faceNormals[nf * 3];
          const nfy = faceNormals[nf * 3 + 1];
          const nfz = faceNormals[nf * 3 + 2];
          if (fnx * nfx + fny * nfy + fnz * nfz >= CREASE_NORMAL_COS) {
            const w = faceAreas[nf];
            sx += nfx * w;
            sy += nfy * w;
            sz += nfz * w;
          }
        }
        const sl = Math.hypot(sx, sy, sz);
        const no = v * 3;
        if (sl > 1e-10) {
          normals[no] = sx / sl;
          normals[no + 1] = sy / sl;
          normals[no + 2] = sz / sl;
        } else {
          normals[no] = fnx;
          normals[no + 1] = fny;
          normals[no + 2] = fnz;
        }
      }
    }

    // Extract hard crease & boundary edges
    const edgeMap = new Map();
    const edgesOut = [];
    const stride = nextVid + 1;
    for (let t = 0; t < triCount; t++) {
      const a = cornerVids[t * 3];
      const b = cornerVids[t * 3 + 1];
      const c = cornerVids[t * 3 + 2];
      const pairs = [
        [a, b, t * 9, t * 9 + 3],
        [b, c, t * 9 + 3, t * 9 + 6],
        [c, a, t * 9 + 6, t * 9],
      ];
      for (let p = 0; p < 3; p++) {
        const u = pairs[p][0];
        const w = pairs[p][1];
        if (u === w) continue;
        const lo = u < w ? u : w;
        const hi = u < w ? w : u;
        const eKey = lo * stride + hi;
        const prev = edgeMap.get(eKey);
        if (prev === undefined) {
          edgeMap.set(eKey, { t, i0: pairs[p][2], i1: pairs[p][3], matched: false });
        } else if (!prev.matched) {
          prev.matched = true;
          const pt = prev.t;
          const dot =
            faceNormals[pt * 3] * faceNormals[t * 3] +
            faceNormals[pt * 3 + 1] * faceNormals[t * 3 + 1] +
            faceNormals[pt * 3 + 2] * faceNormals[t * 3 + 2];
          if (dot < HARD_EDGE_COS) {
            const i0 = pairs[p][2];
            const i1 = pairs[p][3];
            edgesOut.push(
              positions[i0], positions[i0 + 1], positions[i0 + 2],
              positions[i1], positions[i1 + 1], positions[i1 + 2],
            );
          }
        }
      }
    }
    for (const e of edgeMap.values()) {
      if (!e.matched) {
        const i0 = e.i0, i1 = e.i1;
        edgesOut.push(
          positions[i0], positions[i0 + 1], positions[i0 + 2],
          positions[i1], positions[i1 + 1], positions[i1 + 2],
        );
      }
    }
    edgePositions = new Float32Array(edgesOut);
  } else {
    // Fast flat normals for ultra-high-poly meshes
    for (let t = 0; t < triCount; t++) {
      const fnx = faceNormals[t * 3];
      const fny = faceNormals[t * 3 + 1];
      const fnz = faceNormals[t * 3 + 2];
      for (let c = 0; c < 3; c++) {
        const no = (t * 3 + c) * 3;
        normals[no] = fnx;
        normals[no + 1] = fny;
        normals[no + 2] = fnz;
      }
    }
    edgePositions = new Float32Array(0);
  }

  return {
    id,
    name: name || `Body_${id + 1}`,
    color: color || DEFAULT_PART_COLOR,
    positions,
    normals,
    edgePositions,
    vertexCount: vertCount,
    edgeVertexCount: edgePositions.length / 3,
    triangleCount: triCount,
    volumeCm3: Math.abs(signedVol6) / 6000.0,
    bounds: triCount > 0 ? { min, max } : { min: [0, 0, 0], max: [0, 0, 0] },
  };
}

function finalizeModel(filename, format, parts) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let totalTris = 0;
  let totalVol = 0;

  for (const p of parts) {
    if (p.triangleCount === 0) continue;
    totalTris += p.triangleCount;
    totalVol += p.volumeCm3;
    for (let i = 0; i < 3; i++) {
      if (p.bounds.min[i] < min[i]) min[i] = p.bounds.min[i];
      if (p.bounds.max[i] > max[i]) max[i] = p.bounds.max[i];
    }
  }
  if (!Number.isFinite(min[0])) {
    min.fill(0);
    max.fill(0);
  }
  const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  return {
    filename,
    format,
    parts,
    triangleCount: totalTris,
    volumeCm3: totalVol,
    bounds: { min, max, size },
    minZ: min[2],
    fitsDual: size[0] <= 300.05 && size[1] <= 320.05 && size[2] <= 325.05,
    fitsSingle: size[0] <= 325.05 && size[1] <= 320.05 && size[2] <= 320.05,
  };
}

function transformPoint(m, x, y, z) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

// ---------------------------------------------------------------------------
// .3mf Parser (multi-body + colors + nested components)
// ---------------------------------------------------------------------------

export async function parse3MF(arrayBuffer, filename) {
  const zip = await unzipEntries(arrayBuffer);
  const domParser = new DOMParser();
  const docCache = new Map();

  async function loadModelDoc(modelPath) {
    const key = modelPath.replace(/^\/+/, '');
    if (docCache.has(key)) return docCache.get(key);
    const xml = await zip.readText(key);
    if (!xml) return null;
    const doc = domParser.parseFromString(xml, 'application/xml');
    const resources = new Map();
    const materials = new Map();

    // <basematerials id="...">
    for (const bm of doc.getElementsByTagName('basematerials')) {
      const id = bm.getAttribute('id');
      const list = [];
      for (const base of bm.getElementsByTagName('base')) {
        list.push(parseHexColor(base.getAttribute('displaycolor')) || DEFAULT_PART_COLOR);
      }
      materials.set(id, list);
    }

    // <m:colorgroup id="...">
    for (const cg of doc.getElementsByTagNameNS('*', 'colorgroup')) {
      const id = cg.getAttribute('id');
      const list = [];
      for (const c of cg.getElementsByTagNameNS('*', 'color')) {
        list.push(parseHexColor(c.getAttribute('color')) || DEFAULT_PART_COLOR);
      }
      materials.set(id, list);
    }

    // <object id="...">
    for (const obj of doc.getElementsByTagName('object')) {
      const id = obj.getAttribute('id');
      const name = obj.getAttribute('name') || '';
      const pid = obj.getAttribute('pid');
      const pindex = parseInt(obj.getAttribute('pindex') || '0', 10) || 0;
      const meshEl = obj.getElementsByTagName('mesh')[0] || null;
      const compsEl = obj.getElementsByTagName('components')[0] || null;
      resources.set(id, { id, name, pid, pindex, meshEl, compsEl });
    }

    const parsed = { doc, resources, materials };
    docCache.set(key, parsed);
    return parsed;
  }

  let rootPath = '3D/3dmodel.model';
  if (!zip.entries.has(rootPath)) {
    for (const k of zip.entries.keys()) {
      if (k.toLowerCase().endsWith('.model')) {
        rootPath = k;
        break;
      }
    }
  }
  const root = await loadModelDoc(rootPath);
  if (!root) throw new Error('No 3D model XML found inside .3mf archive');

  // Optional Bambu Studio metadata: filament colors + per-object/part names & extruders
  const bambuFilamentColors = [];
  const projSettingsText = await zip.readText('Metadata/project_settings.config');
  if (projSettingsText) {
    try {
      const cfg = JSON.parse(projSettingsText);
      if (Array.isArray(cfg.filament_colour)) {
        for (const hex of cfg.filament_colour) {
          bambuFilamentColors.push(parseHexColor(hex) || null);
        }
      }
    } catch {
      // Ignore malformed project_settings.config
    }
  }

  const bambuObjMeta = new Map();
  const bambuPartMeta = new Map();
  const modelSettingsText = await zip.readText('Metadata/model_settings.config');
  if (modelSettingsText) {
    const msDoc = domParser.parseFromString(modelSettingsText, 'application/xml');
    const readMeta = (el) => {
      const out = {};
      for (const m of el.children) {
        if (m.tagName === 'metadata') {
          const k = m.getAttribute('key');
          if (k) out[k] = m.getAttribute('value') || '';
        }
      }
      return out;
    };
    const resolveExtruderColor = (extStr) => {
      const idx = parseInt(extStr || '', 10) - 1;
      if (idx >= 0 && idx < bambuFilamentColors.length && bambuFilamentColors[idx]) {
        return bambuFilamentColors[idx];
      }
      return null;
    };
    for (const objEl of msDoc.getElementsByTagName('object')) {
      const objId = objEl.getAttribute('id');
      if (!objId) continue;
      const oMeta = readMeta(objEl);
      const oColor = resolveExtruderColor(oMeta.extruder);
      bambuObjMeta.set(objId, { name: oMeta.name || '', color: oColor });
      for (const partEl of objEl.getElementsByTagName('part')) {
        const partId = partEl.getAttribute('id');
        if (!partId) continue;
        const pMeta = readMeta(partEl);
        const pColor = resolveExtruderColor(pMeta.extruder) || oColor;
        const entry = { name: pMeta.name || oMeta.name || '', color: pColor };
        bambuPartMeta.set(`${objId}:${partId}`, entry);
        if (!bambuPartMeta.has(`*:${partId}`)) {
          bambuPartMeta.set(`*:${partId}`, entry);
        }
      }
    }
  }

  const parts = [];
  const paletteFallback = [
    [0.32, 0.56, 0.78],
    [0.0, 0.68, 0.41],
    [0.92, 0.66, 0.16],
    [0.64, 0.46, 0.80],
    [0.86, 0.40, 0.36],
  ];

  async function resolveColor(modelDoc, pid, pindex) {
    if (pid && modelDoc.materials.has(pid)) {
      const list = modelDoc.materials.get(pid);
      return list[pindex] || list[0] || DEFAULT_PART_COLOR;
    }
    return null;
  }

  let instances = 0, triangles = 0;
  async function emitObject(modelPath, objectId, parentMat, parentName, parentColor, parentObjId = null, depth = 0) {
    if (++instances > 4096 || depth > 64) throw new Error('Too many nested model components');
    const modelDoc = await loadModelDoc(modelPath);
    if (!modelDoc) return;
    const obj = modelDoc.resources.get(objectId);
    if (!obj) return;

    const meta =
      (parentObjId ? bambuPartMeta.get(`${parentObjId}:${objectId}`) : null) ||
      bambuObjMeta.get(objectId) ||
      bambuPartMeta.get(`*:${objectId}`) ||
      null;
    const myName = (meta && meta.name) || obj.name || parentName || '';
    const myColor =
      (await resolveColor(modelDoc, obj.pid, obj.pindex)) ||
      (meta && meta.color) ||
      parentColor;

    if (obj.meshEl) {
      const vertsEl = obj.meshEl.getElementsByTagName('vertices')[0];
      const trisEl = obj.meshEl.getElementsByTagName('triangles')[0];
      if (!vertsEl || !trisEl) return;

      const vNodes = vertsEl.getElementsByTagName('vertex');
      const vCoords = new Float32Array(vNodes.length * 3);
      const isId = mat4IsIdentity(parentMat);
      for (let i = 0; i < vNodes.length; i++) {
        const vn = vNodes[i];
        const x = parseFloat(vn.getAttribute('x')) || 0;
        const y = parseFloat(vn.getAttribute('y')) || 0;
        const z = parseFloat(vn.getAttribute('z')) || 0;
        if (isId) {
          vCoords[i * 3] = x;
          vCoords[i * 3 + 1] = y;
          vCoords[i * 3 + 2] = z;
        } else {
          const [tx, ty, tz] = transformPoint(parentMat, x, y, z);
          vCoords[i * 3] = tx;
          vCoords[i * 3 + 1] = ty;
          vCoords[i * 3 + 2] = tz;
        }
      }

      const tNodes = trisEl.getElementsByTagName('triangle');
      triangles += tNodes.length;
      if (triangles > 1500000) throw new Error('Too many triangles for preview');
      const positions = new Float32Array(tNodes.length * 9);
      let triColor = myColor;
      for (let i = 0; i < tNodes.length; i++) {
        const tn = tNodes[i];
        const v1 = parseInt(tn.getAttribute('v1'), 10) * 3;
        const v2 = parseInt(tn.getAttribute('v2'), 10) * 3;
        const v3 = parseInt(tn.getAttribute('v3'), 10) * 3;
        if (!triColor) {
          const tpid = tn.getAttribute('pid');
          const tp1 = parseInt(tn.getAttribute('p1') || '0', 10) || 0;
          if (tpid) triColor = await resolveColor(modelDoc, tpid, tp1);
        }
        const o = i * 9;
        positions[o] = vCoords[v1]; positions[o + 1] = vCoords[v1 + 1]; positions[o + 2] = vCoords[v1 + 2];
        positions[o + 3] = vCoords[v2]; positions[o + 4] = vCoords[v2 + 1]; positions[o + 5] = vCoords[v2 + 2];
        positions[o + 6] = vCoords[v3]; positions[o + 7] = vCoords[v3 + 1]; positions[o + 8] = vCoords[v3 + 2];
      }

      const finalColor = triColor || paletteFallback[parts.length % paletteFallback.length];
      parts.push(finalizePart(parts.length, myName || `Body_${parts.length + 1}`, finalColor, positions));
      return;
    }

    if (obj.compsEl) {
      const comps = obj.compsEl.getElementsByTagName('component');
      for (const comp of comps) {
        const childId = comp.getAttribute('objectid');
        const subPath =
          comp.getAttribute('p:path') ||
          comp.getAttributeNS('http://schemas.microsoft.com/3dmanufacturing/production/2015/06', 'path') ||
          modelPath;
        const localMat = mat4From3MFTransform(comp.getAttribute('transform'));
        const nextMat = mat4Multiply(parentMat, localMat);
        await emitObject(subPath, childId, nextMat, myName, myColor, objectId, depth + 1);
      }
    }
  }

  const buildEl = root.doc.getElementsByTagName('build')[0];
  if (buildEl) {
    const items = buildEl.getElementsByTagName('item');
    for (const item of items) {
      const objId = item.getAttribute('objectid');
      const mat = mat4From3MFTransform(item.getAttribute('transform'));
      await emitObject(rootPath, objId, mat, '', null);
    }
  }

  return finalizeModel(filename, '3MF', parts);
}

// ---------------------------------------------------------------------------
// .stl Parser (Binary & ASCII)
// ---------------------------------------------------------------------------

export function parseSTL(arrayBuffer, filename) {
  const view = new DataView(arrayBuffer);
  const isBinary =
    arrayBuffer.byteLength >= 84 &&
    84 + view.getUint32(80, true) * 50 === arrayBuffer.byteLength;

  let positions;
  if (isBinary) {
    const triCount = view.getUint32(80, true);
    positions = new Float32Array(triCount * 9);
    let offset = 84;
    for (let t = 0; t < triCount; t++) {
      offset += 12; // skip facet normal; recompute from vertices
      const o = t * 9;
      for (let i = 0; i < 9; i++) {
        positions[o + i] = view.getFloat32(offset, true);
        offset += 4;
      }
      offset += 2; // attribute byte count
    }
  } else {
    const text = new TextDecoder('utf-8').decode(arrayBuffer);
    const matches = text.matchAll(/vertex\s+([-+eE0-9.]+)\s+([-+eE0-9.]+)\s+([-+eE0-9.]+)/g);
    const arr = [];
    for (const m of matches) {
      arr.push(parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]));
    }
    positions = new Float32Array(arr);
  }

  const baseName = filename.replace(/\.[^.]+$/, '');
  const part = finalizePart(0, baseName, [0.45, 0.56, 0.68], positions);
  return finalizeModel(filename, 'STL', [part]);
}

// ---------------------------------------------------------------------------
// .obj Parser
// ---------------------------------------------------------------------------

export function parseOBJ(arrayBuffer, filename) {
  const text = new TextDecoder('utf-8').decode(arrayBuffer);
  const verts = [];
  const groups = new Map();
  let currentGroup = filename.replace(/\.[^.]+$/, '');

  const getGroup = (name) => {
    if (!groups.has(name)) groups.set(name, []);
    return groups.get(name);
  };

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    const tok = line.split(/\s+/);
    const cmd = tok[0];
    if (cmd === 'v' && tok.length >= 4) {
      verts.push(parseFloat(tok[1]), parseFloat(tok[2]), parseFloat(tok[3]));
    } else if ((cmd === 'o' || cmd === 'g') && tok.length >= 2) {
      currentGroup = tok.slice(1).join(' ');
    } else if (cmd === 'f' && tok.length >= 4) {
      const idxs = tok.slice(1).map((token) => {
        const idx = parseInt(token.split('/')[0], 10);
        return idx < 0 ? verts.length / 3 + idx : idx - 1;
      });
      const out = getGroup(currentGroup);
      for (let i = 1; i + 1 < idxs.length; i++) {
        const a = idxs[0] * 3, b = idxs[i] * 3, c = idxs[i + 1] * 3;
        out.push(
          verts[a], verts[a + 1], verts[a + 2],
          verts[b], verts[b + 1], verts[b + 2],
          verts[c], verts[c + 1], verts[c + 2],
        );
      }
    }
  }

  const palette = [
    [0.45, 0.56, 0.68],
    [0.0, 0.68, 0.41],
    [0.86, 0.66, 0.24],
    [0.64, 0.48, 0.82],
  ];
  const parts = [];
  for (const [name, arr] of groups.entries()) {
    if (arr.length === 0) continue;
    const color = palette[parts.length % palette.length];
    parts.push(finalizePart(parts.length, name, color, new Float32Array(arr)));
  }
  return finalizeModel(filename, 'OBJ', parts);
}

export async function parseModelBuffer(arrayBuffer, filename) {
  const ext = filename.toLowerCase().split('.').pop();
  if (ext === '3mf') return await parse3MF(arrayBuffer, filename);
  if (ext === 'stl') return parseSTL(arrayBuffer, filename);
  if (ext === 'obj') return parseOBJ(arrayBuffer, filename);
  throw new Error(`Unsupported file format ".${ext}". Use .3mf, .stl, or .obj.`);
}
