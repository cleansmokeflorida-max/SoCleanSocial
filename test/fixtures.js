// Test fixtures: generated meshes and 3MF packages (no third-party files are committed).
import zlib from 'node:zlib';

// 12 triangles of an axis-aligned box with outward winding (counter-clockwise seen from outside).
export function boxTriangles(sx = 20, sy = 20, sz = 20) {
  const v = [[0, 0, 0], [sx, 0, 0], [sx, sy, 0], [0, sy, 0], [0, 0, sz], [sx, 0, sz], [sx, sy, sz], [0, sy, sz]];
  const faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return { vertices: v, faces, tris: faces.map(f => f.map(i => v[i])) };
}

export function binaryStl(tris) {
  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.write('generated test fixture', 0, 'latin1');
  buf.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => t.flat().forEach((c, k) => buf.writeFloatLE(c, 84 + i * 50 + 12 + k * 4)));
  return buf;
}

export function asciiStl(tris, name = 'fixture') {
  const lines = [`solid ${name}`];
  for (const t of tris) {
    lines.push('  facet normal 0 0 0', '    outer loop');
    for (const p of t) lines.push(`      vertex ${p.join(' ')}`);
    lines.push('    endloop', '  endfacet');
  }
  lines.push(`endsolid ${name}`);
  return Buffer.from(lines.join('\n'), 'latin1');
}

export function modelXml({ vertices, faces }, unit = 'millimeter', extra = '') {
  return `<?xml version="1.0" encoding="UTF-8"?>${extra}
<model unit="${unit}" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
 <resources><object id="1" type="model"><mesh><vertices>
${vertices.map(([x, y, z]) => `  <vertex x="${x}" y="${y}" z="${z}" />`).join('\n')}
 </vertices><triangles>
${faces.map(([a, b, c]) => `  <triangle v1="${a}" v2="${b}" v3="${c}" />`).join('\n')}
 </triangles></mesh></object></resources>
 <build><item objectid="1" /></build>
</model>`;
}

// Minimal ZIP writer (deflate or store) for building 3MF packages in tests.
export function zip(files, { method = 8, lieAboutSize } = {}) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const data = method === 8 ? zlib.deflateRawSync(raw) : raw;
    const nameBuf = Buffer.from(name, 'utf8');
    const size = lieAboutSize ?? raw.length;
    const crc = zlib.crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6); local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(size, 22);
    local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0, 8);
    central.writeUInt16LE(method, 10); central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(size, 24);
    central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

export const CONTENT_TYPES = '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>';

export function threeMf(mesh, unit = 'millimeter', extraFiles = {}) {
  return zip({ '[Content_Types].xml': CONTENT_TYPES, '3D/3dmodel.model': modelXml(mesh, unit), ...extraFiles });
}
