import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { inspectModel, detectFormat, MAX_UPLOAD_BYTES, DISCLAIMER } from '../src/meshcheck.js';
import { boxTriangles, binaryStl, asciiStl, threeMf, zip, modelXml, CONTENT_TYPES } from './fixtures.js';

const status = code => e => e.status === code;

test('binary STL box: watertight, correct size, volume and area; disclaimer always present', () => {
  const r = inspectModel(binaryStl(boxTriangles(20, 30, 40).tris), 'box.stl');
  assert.equal(r.file.format, 'stl-binary');
  assert.equal(r.triangles, 12);
  assert.equal(r.vertices, 8);
  assert.deepEqual(r.sizeMm, { x: 20, y: 30, z: 40 });
  assert.equal(r.watertight, true);
  assert.equal(r.openEdges, 0);
  assert.equal(r.nonManifoldEdges, 0);
  assert.equal(r.inconsistentWindingEdges, 0);
  assert.equal(r.volumeCm3, 24);           // 20*30*40 mm3 = 24 cm3
  assert.equal(r.surfaceAreaCm2, 52);      // 2(600+800+1200) mm2 = 52 cm2
  assert.equal(r.status, 'geometry_ok');
  assert.equal(r.disclaimer, DISCLAIMER);
  assert.match(r.disclaimer, /not prove the model will print/);
  assert.match(r.disclaimer, /medical, assistive or safety-critical/);
  assert.equal(r.stored, false);
  assert.match(r.file.sha256, /^[0-9a-f]{64}$/);
  assert.ok(r.notes.some(n => /millimeters are assumed/.test(n)));
});

test('ASCII STL parses the same box', () => {
  const r = inspectModel(asciiStl(boxTriangles().tris), 'Box.STL');
  assert.equal(r.file.format, 'stl-ascii');
  assert.equal(r.watertight, true);
  assert.equal(r.volumeCm3, 8);
});

test('open mesh, flipped face and inside-out mesh are reported as needing repair', () => {
  const { tris } = boxTriangles();
  const open = inspectModel(binaryStl(tris.slice(0, 11)), 'open.stl');
  assert.equal(open.watertight, false);
  assert.equal(open.openEdges, 3);
  assert.equal(open.volumeCm3, null, 'no volume claim for an open mesh');
  assert.equal(open.status, 'needs_repair');
  assert.ok(open.warnings.some(w => /not watertight/.test(w)));

  const flipped = tris.map((t, i) => (i === 0 ? [t[0], t[2], t[1]] : t));
  const f = inspectModel(binaryStl(flipped), 'flipped.stl');
  assert.ok(f.inconsistentWindingEdges > 0);
  assert.equal(f.status, 'needs_repair');

  const inverted = inspectModel(binaryStl(tris.map(t => [t[0], t[2], t[1]])), 'inverted.stl');
  assert.equal(inverted.watertight, true);
  assert.ok(inverted.warnings.some(w => /inside-out/.test(w)));
});

test('non-manifold edges and degenerate triangles are counted', () => {
  const { tris } = boxTriangles();
  const extra = [[0, 0, 0], [20, 0, 0], [10, -10, 0]];          // a fin sharing an existing edge
  const zero = [[1, 1, 1], [1, 1, 1], [2, 2, 2]];                // zero area
  const r = inspectModel(binaryStl([...tris, extra, zero]), 'nm.stl');
  assert.ok(r.nonManifoldEdges >= 1);
  assert.equal(r.degenerateTriangles, 1);
  assert.equal(r.status, 'needs_repair');
});

test('build-volume fit: as-is, rotated and too large', () => {
  const tall = inspectModel(binaryStl(boxTriangles(100, 240, 20).tris), 'tall.stl', { printer: '250x210x220' });
  assert.equal(tall.printer.fitsAsIs, false);
  assert.equal(tall.printer.fitsRotated, true);
  assert.equal(tall.status, 'geometry_ok');
  const huge = inspectModel(binaryStl(boxTriangles(300, 300, 300).tris), 'huge.stl');
  assert.equal(huge.printer.fitsRotated, false);
  assert.equal(huge.status, 'too_large');
  const tiny = inspectModel(binaryStl(boxTriangles(0.8, 0.8, 0.8).tris), 'tiny.stl');
  assert.ok(tiny.warnings.some(w => /Check the units/.test(w)));
});

test('3MF: deflated package parses with units and matches the STL result', () => {
  const box = boxTriangles(20, 30, 40);
  const r = inspectModel(threeMf(box), 'box.3mf');
  assert.equal(r.file.format, '3mf');
  assert.equal(r.unit, 'millimeter');
  assert.equal(r.volumeCm3, 24);
  assert.equal(r.watertight, true);
  const inches = inspectModel(threeMf(boxTriangles(1, 1, 1), 'inch'), 'in.3mf');
  assert.deepEqual(inches.sizeMm, { x: 25.4, y: 25.4, z: 25.4 });
  const stored = inspectModel(zip({ '[Content_Types].xml': CONTENT_TYPES, '3D/3dmodel.model': modelXml(box) }, { method: 0 }), 'stored.3mf');
  assert.equal(stored.triangles, 12);
});

test('3MF safety: XXE/DOCTYPE, path traversal, bad index, missing parts and decompression bombs are rejected', () => {
  const box = boxTriangles();
  const xxe = zip({ '[Content_Types].xml': CONTENT_TYPES, '3D/3dmodel.model': modelXml(box, 'millimeter', '<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]>') });
  assert.throws(() => inspectModel(xxe, 'xxe.3mf'), e => e.status === 422 && /DOCTYPE/.test(e.message));
  const traversal = zip({ '[Content_Types].xml': CONTENT_TYPES, '../evil.sh': 'echo hi', '3D/3dmodel.model': modelXml(box) });
  assert.throws(() => inspectModel(traversal, 't.3mf'), e => /unsafe file path/.test(e.message));
  const badIdx = zip({ '[Content_Types].xml': CONTENT_TYPES, '3D/3dmodel.model': modelXml({ vertices: box.vertices, faces: [[0, 1, 99]] }) });
  assert.throws(() => inspectModel(badIdx, 'b.3mf'), e => /does not exist/.test(e.message));
  assert.throws(() => inspectModel(zip({ '3D/3dmodel.model': modelXml(box) }), 'm.3mf'), e => /Content_Types/.test(e.message));
  assert.throws(() => inspectModel(zip({ '[Content_Types].xml': CONTENT_TYPES }), 'n.3mf'), e => /3dmodel/.test(e.message));
  // 200 MB of zeros compresses to ~200 KB: rejected by the ratio check before inflating.
  const bomb = zip({ '[Content_Types].xml': CONTENT_TYPES, '3D/3dmodel.model': Buffer.alloc(200 * 1024 * 1024) });
  assert.throws(() => inspectModel(bomb, 'bomb.3mf'), status(422));
  // Same bomb, but the archive lies about the unpacked size: the bounded inflate still stops it.
  const liar = zip({ '[Content_Types].xml': CONTENT_TYPES, '3D/3dmodel.model': Buffer.alloc(130 * 1024 * 1024) }, { lieAboutSize: 1000 });
  assert.throws(() => inspectModel(liar, 'liar.3mf'), e => e.status === 422 && /too large/.test(e.message));
});

test('type, size and content validation', () => {
  const stl = binaryStl(boxTriangles().tris);
  assert.throws(() => detectFormat(stl, 'model.obj'), status(415));
  assert.throws(() => detectFormat(stl, 'model.stl.exe'), status(415));
  assert.throws(() => detectFormat(Buffer.from('MZ\x90\x00 not a model'), 'model.stl'), status(415));
  assert.throws(() => detectFormat(stl, 'model.3mf'), status(415), 'extension must match content');
  assert.throws(() => detectFormat(Buffer.alloc(0), 'empty.stl'), status(400));
  assert.throws(() => detectFormat(Buffer.alloc(MAX_UPLOAD_BYTES + 1), 'big.stl'), status(413));
  const nan = binaryStl([[[0, 0, 0], [NaN, 0, 0], [0, 1, 0]]]);
  assert.throws(() => inspectModel(nan, 'nan.stl'), e => /non-finite/.test(e.message));
  const partial = Buffer.from('solid x\nfacet normal 0 0 0\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nendloop\nendfacet\nendsolid x');
  assert.throws(() => inspectModel(partial, 'p.stl'), e => /incomplete facet/.test(e.message));
  const lying = binaryStl(boxTriangles().tris); lying.writeUInt32LE(5_000_000, 80);
  assert.throws(() => inspectModel(lying, 'lie.stl'), status(415), 'triangle count must match file length');
});

test('a 3MF with an unknown unit or no triangles is rejected', () => {
  const box = boxTriangles();
  assert.throws(() => inspectModel(threeMf(box, 'parsec'), 'u.3mf'), e => /Unknown 3MF unit/.test(e.message));
  assert.throws(() => inspectModel(zip({ '[Content_Types].xml': CONTENT_TYPES, '3D/3dmodel.model': modelXml({ vertices: [], faces: [] }) }), 'e.3mf'), status(422));
  assert.equal(zlib.crc32('ok') > 0, true);
});
