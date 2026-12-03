import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { boxTriangles, binaryStl } from './fixtures.js';

let app, base;
const ADMIN = 'test-admin-token-not-a-secret';
before(async () => {
  app = createApp({ adminToken: ADMIN });
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.address().port}`;
});
after(() => app.close());

const call = async (path, { method = 'GET', token, body, raw, type, headers = {} } = {}) => {
  const h = { ...headers };
  if (token) h.authorization = `Bearer ${token}`;
  if (raw) h['content-type'] = type || 'application/octet-stream';
  else if (body !== undefined) h['content-type'] = 'application/json';
  const res = await fetch(base + path, { method, headers: h, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined) });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, headers: res.headers, data: ct.includes('json') ? await res.json() : await res.text() };
};
const signIn = async name => (await call('/api/auth/dev-login', { method: 'POST', body: { displayName: name, ageConfirmed: true } })).data.token;
const buy = async (token, item) => {
  const s = (await call('/api/checkout', { method: 'POST', token, body: item })).data.session;
  const r = await call('/api/test-mode/simulate', { method: 'POST', token, body: { sessionId: s.id, outcome: 'succeeded' } });
  assert.equal(r.data.result.action, 'granted');
  return s;
};

test('pages and assets are served with strict security headers; unknown paths 404', async () => {
  for (const p of ['/', '/kit', '/app', '/styles.css', '/a11y.js', '/app.js', '/landing.js', '/assets/socleansocial-logo.webp', '/assets/favicon.png']) {
    const r = await call(p);
    assert.equal(r.status, 200, p);
    assert.match(r.headers.get('content-security-policy'), /default-src 'self'; script-src 'self'; style-src 'self'/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  }
  assert.equal((await call('/../package.json')).status, 404);
  assert.equal((await call('/src/server.js')).status, 404);
  assert.equal((await call('/api/nope')).status, 401, 'unknown API paths still require sign-in first');
});

test('public API: health, catalog and printers say test mode and never live billing', async () => {
  const h = await call('/api/health');
  assert.deepEqual(h.data, { ok: true, brand: 'socleansocial', testMode: true, liveBilling: false });
  const c = await call('/api/catalog');
  assert.equal(c.data.liveBilling, false);
  assert.deepEqual(c.data.tiers.map(t => t.id), ['free', 'maker_plus', 'creator_pro']);
  assert.equal(c.data.products.find(p => p.id === 'maker_launch_kit').priceCents, 1500);
  assert.ok(!JSON.stringify(c.data).includes('"files"'), 'download file names are not exposed publicly');
  const p = await call('/api/printers');
  assert.equal(p.data.maxUploadBytes, 15 * 1024 * 1024);
});

test('sign-in requires 13+ confirmation and a valid name; protected routes need a token', async () => {
  assert.equal((await call('/api/auth/dev-login', { method: 'POST', body: { displayName: 'Kid' } })).status, 400);
  assert.equal((await call('/api/auth/dev-login', { method: 'POST', body: { displayName: 'x', ageConfirmed: true } })).status, 400);
  assert.equal((await call('/api/auth/dev-login', { method: 'POST', raw: '{}', type: 'text/plain' })).status, 415);
  assert.equal((await call('/api/me')).status, 401);
  assert.equal((await call('/api/me', { token: 'forged.token' })).status, 401);
  const t = await signIn('Maker Amy');
  const me = await call('/api/me', { token: t });
  assert.equal(me.status, 200);
  assert.equal(me.data.entitlements.tier, 'free');
  assert.ok(me.data.entitlements.features.includes('accessibility.all'));
  assert.match(me.data.referralCode, /^ORBIT-/);
});

test('print-file check: real upload works, wrong type 415, oversized 413, daily quota 429 with Retry-After', async () => {
  const t = await signIn('Uploader');
  const stl = binaryStl(boxTriangles(40, 30, 20).tris);
  const ok = await call('/api/print-check?name=box.stl&printer=180x180x180', { method: 'POST', token: t, raw: stl });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.report.status, 'geometry_ok');
  assert.equal(ok.data.report.volumeCm3, 24);
  assert.equal(ok.data.report.stored, false);
  assert.equal(ok.data.remainingToday, 2);
  assert.equal((await call('/api/print-check?name=box.stl', { method: 'POST', token: t, raw: stl, type: 'text/plain' })).status, 415);
  const big = await call('/api/print-check?name=big.stl', { method: 'POST', token: t, raw: Buffer.alloc(15 * 1024 * 1024 + 1) });
  assert.equal(big.status, 413);
  const junk = await call('/api/print-check?name=notes.stl', { method: 'POST', token: t, raw: Buffer.from('hello world, not a mesh') });
  assert.equal(junk.status, 415, 'files that are not STL or 3MF are rejected');
  await call('/api/print-check?name=box.stl', { method: 'POST', token: t, raw: stl });
  const limited = await call('/api/print-check?name=box.stl', { method: 'POST', token: t, raw: stl });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  const hist = await call('/api/print-checks', { token: t });
  assert.ok(hist.data.checks.every(c => !('userId' in c) && c.sha256), 'history is metadata only');
});

test('Maker Launch Kit: failed payment grants nothing, success unlocks allow-listed downloads, refund revokes', async () => {
  const t = await signIn('Kit Buyer');
  assert.equal((await call('/api/downloads/maker-launch-kit/README.md', { token: t })).status, 403);
  const s1 = (await call('/api/checkout', { method: 'POST', token: t, body: { productId: 'maker_launch_kit', promoCode: 'FOUNDINGMAKER' } })).data.session;
  assert.equal(s1.amountCents, 1200, '20% founding discount');
  assert.equal(s1.live, false);
  const failed = await call('/api/test-mode/simulate', { method: 'POST', token: t, body: { sessionId: s1.id, outcome: 'failed' } });
  assert.notEqual(failed.data.result.action, 'granted');
  assert.equal((await call('/api/downloads/maker-launch-kit/README.md', { token: t })).status, 403);
  const s2 = await buy(t, { productId: 'maker_launch_kit' });
  for (const f of ['README.md', '01-print-prep-checklist.md', '02-project-planner.csv', '02-project-planner.html', '03-licensed-resource-guide.md']) {
    const d = await call(`/api/downloads/maker-launch-kit/${f}`, { token: t });
    assert.equal(d.status, 200, f);
    assert.match(d.headers.get('content-disposition'), new RegExp(`attachment; filename="socleansocial-${f.replace('.', '\\.')}"`));
    assert.ok(d.data.length > 300, `${f} has real content`);
  }
  assert.equal((await call('/api/downloads/maker-launch-kit/..%2Fpackage.json', { token: t })).status, 404);
  assert.equal((await call('/api/downloads/maker-launch-kit/server.js', { token: t })).status, 404);
  const other = await signIn('Not A Buyer');
  assert.equal((await call('/api/downloads/maker-launch-kit/README.md', { token: other })).status, 403, 'sessions are per customer');
  assert.equal((await call('/api/test-mode/simulate', { method: 'POST', token: other, body: { sessionId: s2.id, outcome: 'refunded' } })).status, 404);
  const ref = await call('/api/test-mode/simulate', { method: 'POST', token: t, body: { sessionId: s2.id, outcome: 'refunded' } });
  assert.equal(ref.data.result.action, 'revoked');
  assert.equal((await call('/api/downloads/maker-launch-kit/README.md', { token: t })).status, 403);
});

test('memberships: weekly and monthly checkout, upgrade gates, cancel at period end and resume', async () => {
  const t = await signIn('Weekly Maker');
  const w = await buy(t, { tier: 'maker_plus', interval: 'weekly' });
  assert.equal(w.amountCents, 499);
  let me = (await call('/api/me', { token: t })).data;
  assert.equal(me.entitlements.tier, 'maker_plus');
  assert.equal(me.printChecks.limit, 25);
  assert.equal(me.dbot.dailyLimit, 150);
  assert.equal((await call('/api/checkout', { method: 'POST', token: t, body: { tier: 'creator_pro', interval: 'monthly' } })).status, 409);
  const c = await call('/api/subscription/cancel', { method: 'POST', token: t });
  assert.equal(c.data.renews, false);
  me = (await call('/api/me', { token: t })).data;
  assert.equal(me.entitlements.subscription.cancelAtPeriodEnd, true);
  assert.equal(me.entitlements.tier, 'maker_plus', 'access continues to the end of the paid period');
  assert.equal((await call('/api/subscription/resume', { method: 'POST', token: t })).status, 200);

  const m = await signIn('Monthly Creator');
  const s = await buy(m, { tier: 'creator_pro', interval: 'monthly' });
  assert.equal(s.amountCents, 3499);
  assert.equal((await call('/api/checkout', { method: 'POST', token: m, body: { tier: 'free', interval: 'monthly' } })).status, 400);
});

test('marketplace over HTTP: 402 without Creator Pro, review queue, admin approval, purchase always 403', async () => {
  const free = await signIn('Free Seller');
  const l = { title: 'Cable clip set', description: 'Six snap-on cable clips for desk edges, PLA, no supports.', category: 'print-ready-models', license: 'original-all-rights', rightsAttestation: true, priceCents: 300 };
  const denied = await call('/api/marketplace/listings', { method: 'POST', token: free, body: l });
  assert.equal(denied.status, 402);
  const pro = await signIn('Pro Seller');
  await buy(pro, { tier: 'creator_pro', interval: 'weekly' });
  const sub = await call('/api/marketplace/listings', { method: 'POST', token: pro, body: l });
  assert.equal(sub.status, 201);
  assert.equal((await call('/api/marketplace/listings')).data.listings.length, 0);
  assert.equal((await call('/api/admin/queue')).status, 403);
  assert.equal((await call('/api/admin/queue', { headers: { 'x-admin-token': 'wrong' } })).status, 403);
  const q = await call('/api/admin/queue', { headers: { 'x-admin-token': ADMIN } });
  assert.equal(q.data.listings.length, 1);
  const rv = await call(`/api/admin/listings/${sub.data.listing.id}/review`, { method: 'POST', headers: { 'x-admin-token': ADMIN }, body: { approve: true, note: 'ok' } });
  assert.equal(rv.data.listing.status, 'approved');
  const pub = (await call('/api/marketplace/listings')).data;
  assert.equal(pub.checkoutEnabled, false);
  assert.equal(pub.listings[0].purchasable, false);
  assert.ok(!('sellerId' in pub.listings[0]));
  assert.equal((await call(`/api/marketplace/listings/${sub.data.listing.id}/purchase`, { method: 'POST', token: free })).status, 403);
});

test('services: intake only after purchase, refund cancels open work, admin can deliver', async () => {
  const t = await signIn('Service Buyer');
  const details = 'Please review my wall bracket STL for a PETG print on a 256 mm bed.';
  assert.equal((await call('/api/services/requests', { method: 'POST', token: t, body: { productId: 'print_readiness_review', details } })).status, 402);
  const s = await buy(t, { productId: 'print_readiness_review' });
  const r = await call('/api/services/requests', { method: 'POST', token: t, body: { productId: 'print_readiness_review', details } });
  assert.equal(r.status, 201);
  assert.equal((await call('/api/services/requests', { method: 'POST', token: t, body: { productId: 'nope', details } })).status, 400);
  await call('/api/test-mode/simulate', { method: 'POST', token: t, body: { sessionId: s.id, outcome: 'refunded' } });
  assert.equal((await call('/api/services/requests', { token: t })).data.requests[0].status, 'canceled');

  const u = await signIn('Audit Buyer');
  await buy(u, { productId: 'accessibility_quick_audit' });
  const a = await call('/api/services/requests', { method: 'POST', token: u, body: { productId: 'accessibility_quick_audit', details: 'Audit five pages of my shop for WCAG 2.1 AA issues.' } });
  const d = await call(`/api/admin/services/${a.data.request.id}/status`, { method: 'POST', headers: { 'x-admin-token': ADMIN }, body: { status: 'delivered' } });
  assert.equal(d.data.request.status, 'delivered');
  const metrics = (await call('/api/admin/metrics', { headers: { 'x-admin-token': ADMIN } })).data;
  assert.equal(metrics.services.requests.delivered, 1);
  assert.ok(metrics.signedInTestUsers >= 1);
});

test('D-Bot, consent, feed, report, block and print-for-me interest over HTTP', async () => {
  const a = await signIn('Ada'); const b = await signIn('Bo');
  const r = await call('/api/dbot/message', { method: 'POST', token: a, body: { text: 'how do I prepare my STL for slicing?' } });
  assert.equal(r.data.topic, 'print_prep'); assert.equal(r.data.scripted, true); assert.equal(r.data.readAloud, false);
  const c = await call('/api/dbot/consent', { method: 'POST', token: a, body: { readAloud: true } });
  assert.equal(c.data.consent.readAloud, true);
  assert.equal((await call('/api/dbot/message', { method: 'POST', token: a, body: { text: 'hi' } })).data.readAloud, true);
  const p = await call('/api/feed', { method: 'POST', token: a, body: { body: 'First PETG print done!', kind: 'showcase' } });
  assert.equal(p.status, 201);
  assert.equal((await call(`/api/feed/${p.data.post.id}/cheer`, { method: 'POST', token: b })).data.cheers, 1);
  const rep = await call(`/api/feed/${p.data.post.id}/report`, { method: 'POST', token: b, body: { reason: 'self_harm' } });
  assert.match(rep.data.crisisNote, /988/);
  const ada = (await call('/api/me', { token: a })).data.user.id;
  await call('/api/blocks', { method: 'POST', token: b, body: { targetId: ada } });
  assert.equal((await call('/api/feed', { token: b })).data.posts.length, 0);
  const i1 = await call('/api/print-for-me/interest', { method: 'POST', token: a, body: { material: 'petg' } });
  assert.equal(i1.data.charged, false);
  assert.equal((await call('/api/print-for-me/interest', { method: 'POST', token: a, body: {} })).data.interest.alreadyRegistered, true);
});

test('webhook endpoint rejects unsigned or forged events; oversized JSON is 413', async () => {
  assert.equal((await call('/api/webhooks/billing', { method: 'POST', raw: '{"id":"evt_x","type":"checkout.session.completed"}', type: 'application/json' })).status, 400);
  assert.equal((await call('/api/webhooks/billing', { method: 'POST', raw: '{}', type: 'application/json', headers: { 'x-socleansocial-signature': 't=1,v1=deadbeef' } })).status, 400);
  const t = await signIn('Big Body');
  assert.equal((await call('/api/feed', { method: 'POST', token: t, raw: JSON.stringify({ body: 'x'.repeat(70_000) }), type: 'application/json' })).status, 413);
});
