import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Owner decision (2026-12-03): images made by Claude are rejected as WRONG / ERROR / BAD and must not ship.
// Every image in the site must be listed in web/assets/approved-images.json with the owner's approval.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web');
const IMAGE = /\.(png|jpe?g|webp|gif|svg|avif|ico)$/i;
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));

test('the site ships no image unless the owner approved it', () => {
  const listFile = path.join(WEB, 'assets', 'approved-images.json');
  const approved = fs.existsSync(listFile) ? JSON.parse(fs.readFileSync(listFile, 'utf8')) : [];
  for (const a of approved) {
    assert.equal(a.approvedBy, 'owner', `${a.file}: approvedBy must be "owner"`);
    assert.notEqual(a.madeBy, 'claude', `${a.file}: Claude-made images are rejected (WRONG / ERROR / BAD)`);
  }
  const ok = new Set(approved.map(a => a.file));
  const images = walk(WEB).filter(f => IMAGE.test(f)).map(f => path.relative(WEB, f));
  assert.deepEqual(images.filter(f => !ok.has(f)), [], 'unapproved images in web/');
});

test('pages reference no image files and no remote images', () => {
  for (const f of fs.readdirSync(WEB).filter(f => f.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(WEB, f), 'utf8');
    assert.doesNotMatch(html, /<img\b/i, `${f} has an <img>`);
    assert.doesNotMatch(html, /rel="icon"/i, `${f} has a favicon image`);
    assert.doesNotMatch(html, /url\(/i, `${f} has an inline background image`);
  }
  assert.doesNotMatch(fs.readFileSync(path.join(WEB, 'styles.css'), 'utf8'), /url\(/i, 'styles.css loads an image');
});
