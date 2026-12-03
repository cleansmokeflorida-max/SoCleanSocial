// Safe STL / 3MF inspection (zero dependencies).
//
// What this does: parses a mesh in memory with strict size, count and type limits, then runs GEOMETRY
// checks: triangle count, size and units, build-volume fit, degenerate triangles, open (boundary) edges,
// non-manifold edges, inconsistent winding, enclosed volume and surface area.
//
// What this does NOT do: prove that a model will print, judge strength or fitness for a purpose, or
// establish medical, assistive or safety-critical suitability. Every report carries that disclaimer.
//
// Upload safety: the file is never written to disk, executed or served back. Only the extension and
// magic bytes are accepted (STL binary/ASCII, 3MF ZIP). ZIP parsing rejects encryption, path traversal,
// too many entries and decompression bombs (bounded inflate). XML with DOCTYPE/ENTITY is rejected.
// A malware scanner on the storage side is still required before files are kept (see docs/APPROVALS.md).
import crypto from 'node:crypto';
import zlib from 'node:zlib';

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;     // 15 MB per file
export const MAX_TRIANGLES = 2_000_000;
export const MAX_ZIP_ENTRIES = 200;
export const MAX_MODEL_XML_BYTES = 120 * 1024 * 1024; // bound for the inflated 3MF model part
export const MAX_COMPRESSION_RATIO = 200;
export const DISCLAIMER = 'Geometry checks only. Passing does not prove the model will print successfully, is strong enough for its use, or is safe for medical, assistive or safety-critical use.';

export const PRINTERS = Object.freeze({
  '256x256x256': Object.freeze({ id: '256x256x256', label: '256 × 256 × 256 mm (typical of Bambu Lab X1/P1 series)', size: [256, 256, 256] }),
  '250x210x220': Object.freeze({ id: '250x210x220', label: '250 × 210 × 220 mm (typical of Prusa MK4)', size: [250, 210, 220] }),
  '220x220x250': Object.freeze({ id: '220x220x250', label: '220 × 220 × 250 mm (typical of Creality Ender-3 V3 SE)', size: [220, 220, 250] }),
  '180x180x180': Object.freeze({ id: '180x180x180', label: '180 × 180 × 180 mm (typical of compact printers)', size: [180, 180, 180] }),
});

const UNIT_TO_MM = Object.freeze({ micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 });
const bad = (status, message) => Object.assign(new Error(message), { status });

// ---------------------------------------------------------------- detection
export function detectFormat(buf, filename = '') {
  if (!Buffer.isBuffer(buf)) throw bad(400, 'Expected file bytes');
  if (buf.length === 0) throw bad(400, 'The file is empty');
  if (buf.length > MAX_UPLOAD_BYTES) throw bad(413, `File is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB`);
  const ext = String(filename).toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  if (ext !== 'stl' && ext !== '3mf') throw bad(415, 'Only .stl and .3mf files are accepted');
  if (ext === '3mf') {
    if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) throw bad(415, 'This .3mf file is not a valid 3MF (ZIP) package');
    return '3mf';
  }
  if (buf.length >= 84 && 84 + buf.readUInt32LE(80) * 50 === buf.length) return 'stl-binary';
  const head = buf.subarray(0, Math.min(buf.length, 512)).toString('latin1');
  if (/^\s*solid\b/i.test(head) && /\bfacet\b/i.test(buf.subarray(0, Math.min(buf.length, 4096)).toString('latin1'))) return 'stl-ascii';
  throw bad(415, 'This .stl file is neither valid binary STL nor ASCII STL');
}

// ---------------------------------------------------------------- STL
function parseBinaryStl(buf) {
  const n = buf.readUInt32LE(80);
  if (n === 0) throw bad(422, 'The STL contains no triangles');
  if (n > MAX_TRIANGLES) throw bad(422, `Too many triangles (${n}); the limit is ${MAX_TRIANGLES}`);
  const coords = new Float64Array(n * 9);
  for (let i = 0; i < n; i++) {
    const base = 84 + i * 50 + 12; // skip the stored normal
    for (let k = 0; k < 9; k++) coords[i * 9 + k] = buf.readFloatLE(base + k * 4);
  }
  return { coords, unit: 'millimeter', unitAssumed: true };
}

function parseAsciiStl(buf) {
  const text = buf.toString('latin1');
  const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi;
  const vals = [];
  let m;
  while ((m = re.exec(text))) {
    if (vals.length / 9 >= MAX_TRIANGLES) throw bad(422, `Too many triangles; the limit is ${MAX_TRIANGLES}`);
    vals.push(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  if (vals.length === 0) throw bad(422, 'The STL contains no triangles');
  if (vals.length % 9 !== 0) throw bad(422, 'The ASCII STL has an incomplete facet (vertex count is not a multiple of 3)');
  return { coords: Float64Array.from(vals), unit: 'millimeter', unitAssumed: true };
}

// ---------------------------------------------------------------- 3MF (ZIP + XML)
function readZipEntries(buf) {
  // End of central directory: last 22 bytes + up to 65535 bytes of comment.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw bad(422, '3MF package is damaged (no ZIP directory)');
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw bad(422, 'ZIP64 packages are not supported');
  if (count > MAX_ZIP_ENTRIES) throw bad(422, `3MF package has too many parts (${count})`);
  if (cdOffset + cdSize > eocd) throw bad(422, '3MF package is damaged (directory out of range)');
  const entries = [];
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw bad(422, '3MF package is damaged (bad directory entry)');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    if (flags & 1) throw bad(422, 'Encrypted 3MF packages are not accepted');
    if (!name || name.includes('..') || name.startsWith('/') || name.includes('\\') || /[\u0000-\u001f]/.test(name)) {
      throw bad(422, '3MF package contains an unsafe file path');
    }
    entries.push({ name, method, compSize, size, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function readZipEntry(buf, e, maxBytes) {
  const o = e.localOffset;
  if (o + 30 > buf.length || buf.readUInt32LE(o) !== 0x04034b50) throw bad(422, '3MF package is damaged (bad local header)');
  const start = o + 30 + buf.readUInt16LE(o + 26) + buf.readUInt16LE(o + 28);
  if (start + e.compSize > buf.length) throw bad(422, '3MF package is damaged (truncated part)');
  if (e.size > maxBytes) throw bad(422, `3MF model part is too large when unpacked (${e.size} bytes)`);
  if (e.compSize > 0 && e.size / e.compSize > MAX_COMPRESSION_RATIO) throw bad(422, '3MF model part has a suspicious compression ratio');
  const data = buf.subarray(start, start + e.compSize);
  if (e.method === 0) return data;
  if (e.method !== 8) throw bad(422, `Unsupported ZIP compression method ${e.method}`);
  try {
    // maxOutputLength bounds the real output even if the declared size lies (decompression-bomb guard).
    return zlib.inflateRawSync(data, { maxOutputLength: maxBytes });
  } catch (err) {
    if (err instanceof RangeError || err.code === 'ERR_BUFFER_TOO_LARGE') throw bad(422, '3MF model part is too large when unpacked');
    throw bad(422, '3MF model part could not be decompressed');
  }
}

const attr = (tag, name) => tag.match(new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`))?.[1];

function parse3mf(buf) {
  const entries = readZipEntries(buf);
  if (!entries.some(e => e.name.toLowerCase() === '[content_types].xml')) throw bad(422, 'Not a 3MF package ([Content_Types].xml is missing)');
  const modelEntry = entries.find(e => e.name.toLowerCase() === '3d/3dmodel.model')
    || entries.find(e => /^3d\/[^/]+\.model$/i.test(e.name));
  if (!modelEntry) throw bad(422, 'Not a 3MF package (3D/3dmodel.model is missing)');
  const xml = readZipEntry(buf, modelEntry, MAX_MODEL_XML_BYTES).toString('utf8');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw bad(422, '3MF model XML with DOCTYPE or ENTITY declarations is rejected');
  const modelTag = xml.match(/<model\b[^>]*>/i)?.[0];
  if (!modelTag) throw bad(422, '3MF model part has no <model> element');
  const unit = (attr(modelTag, 'unit') || 'millimeter').toLowerCase();
  if (!UNIT_TO_MM[unit]) throw bad(422, `Unknown 3MF unit "${unit}"`);

  const out = [];
  let meshes = 0, triTotal = 0;
  const meshRe = /<mesh\b[^>]*>([\s\S]*?)<\/mesh>/gi;
  let mm;
  while ((mm = meshRe.exec(xml))) {
    meshes++;
    const body = mm[1];
    const verts = [];
    for (const v of body.matchAll(/<vertex\b[^>]*\/?>/gi)) verts.push([Number(attr(v[0], 'x')), Number(attr(v[0], 'y')), Number(attr(v[0], 'z'))]);
    for (const t of body.matchAll(/<triangle\b[^>]*\/?>/gi)) {
      if (++triTotal > MAX_TRIANGLES) throw bad(422, `Too many triangles; the limit is ${MAX_TRIANGLES}`);
      const idx = ['v1', 'v2', 'v3'].map(k => attr(t[0], k));
      if (idx.some(s => !/^\d+$/.test(s ?? ''))) throw bad(422, '3MF triangle has a missing or invalid vertex index');
      for (const i of idx.map(Number)) {
        const v = verts[i];
        if (!v) throw bad(422, '3MF triangle references a vertex that does not exist');
        out.push(v[0], v[1], v[2]);
      }
    }
  }
  if (meshes === 0 || out.length === 0) throw bad(422, 'The 3MF contains no mesh triangles');
  const usesTransforms = /\stransform\s*=\s*"/i.test(xml) || /<components\b/i.test(xml);
  return { coords: Float64Array.from(out), unit, unitAssumed: false, meshes, usesTransforms };
}

// ---------------------------------------------------------------- geometry
export function analyzeTriangles(coords, { unit = 'millimeter', printer = '256x256x256' } = {}) {
  const scale = UNIT_TO_MM[unit] ?? 1;
  const n = coords.length / 9;
  for (let i = 0; i < coords.length; i++) if (!Number.isFinite(coords[i])) throw bad(422, 'The model contains invalid (non-finite) coordinates');

  // Weld vertices that share a position (to 1 micron) so edges can be matched across triangles.
  const keyOf = (x, y, z) => `${Math.round(x * scale * 1000)},${Math.round(y * scale * 1000)},${Math.round(z * scale * 1000)}`;
  const ids = new Map();
  const idx = new Uint32Array(n * 3);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < n * 3; v++) {
    const x = coords[v * 3] * scale, y = coords[v * 3 + 1] * scale, z = coords[v * 3 + 2] * scale;
    const k = keyOf(coords[v * 3], coords[v * 3 + 1], coords[v * 3 + 2]);
    let id = ids.get(k);
    if (id === undefined) { id = ids.size; ids.set(k, id); }
    idx[v] = id;
    if (x < min[0]) min[0] = x; if (y < min[1]) min[1] = y; if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x; if (y > max[1]) max[1] = y; if (z > max[2]) max[2] = z;
  }

  let degenerate = 0, area = 0, volume6 = 0;
  const undirected = new Map(); // "a,b" (a<b) -> count
  const directed = new Map();   // "a>b" -> count
  for (let t = 0; t < n; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    const p = i => [coords[(t * 3 + i) * 3] * scale, coords[(t * 3 + i) * 3 + 1] * scale, coords[(t * 3 + i) * 3 + 2] * scale];
    const [p0, p1, p2] = [p(0), p(1), p(2)];
    const u = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    const w = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
    const cr = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const triArea = Math.hypot(cr[0], cr[1], cr[2]) / 2;
    if (a === b || b === c || a === c || triArea < 1e-9) { degenerate++; continue; }
    area += triArea;
    volume6 += p0[0] * (p1[1] * p2[2] - p1[2] * p2[1]) - p0[1] * (p1[0] * p2[2] - p1[2] * p2[0]) + p0[2] * (p1[0] * p2[1] - p1[1] * p2[0]);
    for (const [s, e] of [[a, b], [b, c], [c, a]]) {
      const uk = s < e ? `${s},${e}` : `${e},${s}`;
      undirected.set(uk, (undirected.get(uk) || 0) + 1);
      const dk = `${s}>${e}`;
      directed.set(dk, (directed.get(dk) || 0) + 1);
    }
  }
  let openEdges = 0, nonManifoldEdges = 0, flippedEdges = 0;
  for (const c of undirected.values()) { if (c === 1) openEdges++; else if (c > 2) nonManifoldEdges++; }
  for (const c of directed.values()) if (c > 1) flippedEdges += c - 1;

  const size = [0, 1, 2].map(i => +(max[i] - min[i]).toFixed(3));
  const watertight = openEdges === 0 && nonManifoldEdges === 0 && degenerate < n;
  const signedVolume = volume6 / 6;
  const profile = PRINTERS[printer] || PRINTERS['256x256x256'];
  const fitsAsIs = size.every((d, i) => d <= profile.size[i]);
  const sortedModel = [...size].sort((x, y) => x - y), sortedBed = [...profile.size].sort((x, y) => x - y);
  const fitsRotated = sortedModel.every((d, i) => d <= sortedBed[i]);

  const warnings = [];
  if (degenerate) warnings.push(`${degenerate} degenerate (zero-area) triangle(s): usually harmless, but repair tools can remove them.`);
  if (openEdges) warnings.push(`${openEdges} open edge(s): the mesh has holes, so it is not watertight. Most slicers need a closed mesh to print it as a solid.`);
  if (nonManifoldEdges) warnings.push(`${nonManifoldEdges} non-manifold edge(s): more than two faces share an edge. Repair before slicing.`);
  if (flippedEdges) warnings.push(`${flippedEdges} edge(s) with inconsistent winding: some faces may point inward. Use your slicer's "fix model" or recalculate normals.`);
  if (watertight && signedVolume < 0) warnings.push('The mesh is inside-out (negative volume). Flip the normals before printing.');
  if (!fitsRotated) warnings.push(`The model (${size.join(' × ')} mm) is larger than the ${profile.size.join(' × ')} mm build volume, even if rotated. Scale it down or split it into parts.`);
  else if (!fitsAsIs) warnings.push('The model fits the build volume only if you rotate it.');
  if (Math.min(...size) < 1) warnings.push('One dimension is under 1 mm. Check the units: the model may need scaling.');
  if (Math.max(...size) > 0 && Math.max(...size) < 5) warnings.push('The whole model is under 5 mm across. Check the units (the file may be in inches or meters).');

  const status = !watertight || nonManifoldEdges || flippedEdges ? 'needs_repair' : fitsRotated ? 'geometry_ok' : 'too_large';
  return {
    status,
    triangles: n,
    vertices: ids.size,
    sizeMm: { x: size[0], y: size[1], z: size[2] },
    watertight,
    openEdges, nonManifoldEdges, inconsistentWindingEdges: flippedEdges, degenerateTriangles: degenerate,
    volumeCm3: watertight ? +(Math.abs(signedVolume) / 1000).toFixed(3) : null,
    surfaceAreaCm2: +(area / 100).toFixed(3),
    printer: { id: profile.id, label: profile.label, fitsAsIs, fitsRotated },
    warnings,
  };
}

// Full pipeline: detect, parse, analyse. Returns a JSON-safe report. Never stores the file.
export function inspectModel(buf, filename, { printer } = {}) {
  const format = detectFormat(buf, filename);
  const parsed = format === '3mf' ? parse3mf(buf) : format === 'stl-binary' ? parseBinaryStl(buf) : parseAsciiStl(buf);
  const report = analyzeTriangles(parsed.coords, { unit: parsed.unit, printer });
  const notes = [];
  if (parsed.unitAssumed) notes.push('STL files have no units; millimeters are assumed.');
  if (parsed.usesTransforms) notes.push('This 3MF uses components or transforms. Sizes are measured from raw mesh coordinates, so check the placed size in your slicer.');
  return {
    file: { name: String(filename).slice(0, 120), format, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') },
    unit: parsed.unit,
    ...report,
    notes,
    disclaimer: DISCLAIMER,
    stored: false,
  };
}
