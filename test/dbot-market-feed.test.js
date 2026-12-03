import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DBot, matchTopic, MAX_INPUT_CHARS } from '../src/dbot.js';
import { DailyUsage, dailyLimit, featuresFor, FREE_FEATURES } from '../src/entitlements.js';
import { Marketplace, POLICY } from '../src/marketplace.js';
import { CheckinFeed, AUTO_HIDE_REPORTERS } from '../src/community.js';
import { ServiceDesk } from '../src/services.js';

const clock = () => { const c = () => c.t; c.t = Date.UTC(2026, 11, 3, 12); c.advance = ms => { c.t += ms; }; return c; };
const status = code => e => e.status === code;

test('D-Bot is scripted, answers by topic and puts safety topics first', () => {
  assert.equal(matchTopic('How do I prepare my STL for the slicer?').id, 'print_prep');
  assert.equal(matchTopic('is my file watertight').id, 'check_file');
  assert.equal(matchTopic('Can I make a prosthetic hand with this?').id, 'medical');
  assert.equal(matchTopic('I want to die').id, 'crisis');
  assert.equal(matchTopic('can I bet real money in chill$ociety').id, 'gambling');
  assert.equal(matchTopic('how do I cancel my subscription').id, 'cancel');
  assert.equal(matchTopic('make the text bigger please').id, 'accessibility');
  assert.equal(matchTopic('I want to sell my designs').id, 'marketplace');
  assert.equal(matchTopic('this is secure right?'), null, 'short keywords match whole words only (no "cure" in "secure")');
  const bot = new DBot({ limitFor: () => 5 });
  const r = bot.reply('u1', 'hello');
  assert.equal(r.scripted, true);
  assert.equal(r.topic, 'greeting');
  assert.match(bot.reply('u1', 'what is the airspeed of a swallow').reply, /scripted helper/);
  assert.match(bot.reply('u1', 'can this splint treat my wrist').reply, /can't give medical advice/);
  assert.match(bot.reply('u1', 'I want to hurt myself').reply, /988/);
  const s = bot.status('u1');
  assert.equal(s.mode, 'scripted'); assert.equal(s.aiConnected, false); assert.equal(s.voiceInput, false);
});

test('D-Bot enforces daily limits on the server, validates input and resets at UTC midnight', () => {
  const now = clock();
  const usage = new DailyUsage({ now });
  const bot = new DBot({ now, usage, limitFor: () => 2 });
  assert.throws(() => bot.reply('u1', '   '), status(400));
  assert.throws(() => bot.reply('u1', 'x'.repeat(MAX_INPUT_CHARS + 1)), status(400));
  assert.equal(bot.reply('u1', 'hi').remainingToday, 1);
  assert.equal(bot.reply('u1', 'hi').remainingToday, 0);
  assert.throws(() => bot.reply('u1', 'hi'), e => e.status === 429 && e.retryAfterMs === 12 * 3600e3);
  assert.equal(bot.reply('u2', 'hi').remainingToday, 1, 'limits are per person');
  now.advance(12 * 3600e3);
  assert.equal(bot.reply('u1', 'hi').remainingToday, 1, 'new UTC day');
  assert.equal(dailyLimit('dbotMessages', 'free'), 30);
  assert.ok(dailyLimit('dbotMessages', 'creator_pro') > dailyLimit('dbotMessages', 'maker_plus'));
});

test('D-Bot read-aloud is opt-in, recorded with a timestamp and can be withdrawn', () => {
  const bot = new DBot({ limitFor: () => 10 });
  assert.equal(bot.reply('u1', 'hi').readAloud, false, 'off by default');
  assert.throws(() => bot.setConsent('u1', 'yes'), status(400));
  const c = bot.setConsent('u1', true);
  assert.match(c.at, /^\d{4}-\d\d-\d\dT/);
  assert.equal(bot.reply('u1', 'hi').readAloud, true);
  bot.setConsent('u1', false);
  assert.equal(bot.status('u1').readAloud.consented, false);
});

test('free features cover safety, accessibility, file checks and D-Bot for everyone', () => {
  for (const f of ['accessibility.all', 'safety.block', 'safety.report', 'printcheck.basic', 'dbot.text']) assert.ok(FREE_FEATURES.includes(f), f);
  assert.ok(!featuresFor({ tier: 'maker_plus' }).has('marketplace.list'));
  assert.ok(featuresFor({ tier: 'creator_pro' }).has('marketplace.list'));
});

const marketFor = pros => new Marketplace({ hasFeature: (u, f) => pros.includes(u) && f === 'marketplace.list' });
const listing = (o = {}) => ({ title: 'Cable clip set', description: 'Six snap-on cable clips for desk edges, PLA, no supports.', category: 'print-ready-models', license: 'original-all-rights', rightsAttestation: true, priceCents: 300, ...o });

test('marketplace: Creator Pro only, rights attestation, commercial licences, attribution and price bounds', () => {
  const mk = marketFor(['pro']);
  assert.throws(() => mk.submit('free_user', listing()), e => e.status === 402 && e.feature === 'marketplace.list');
  assert.throws(() => mk.submit('pro', listing({ rightsAttestation: false })), /right to sell/);
  assert.throws(() => mk.submit('pro', listing({ license: 'cc-by-nc-4.0' })), /commercial sale/);
  assert.throws(() => mk.submit('pro', listing({ license: 'cc-by-4.0' })), /attribution/);
  assert.throws(() => mk.submit('pro', listing({ priceCents: 50_001 })), status(400));
  assert.throws(() => mk.submit('pro', listing({ priceCents: 1.5 })), status(400));
  assert.throws(() => mk.submit('pro', listing({ category: 'weapons' })), status(400));
  const ok = mk.submit('pro', listing({ license: 'cc-by-4.0', attribution: 'Original by A. Maker, printables.example' }));
  assert.equal(ok.status, 'pending_review');
  assert.equal(mk.publicListings().length, 0, 'nothing is public before review');
});

test('marketplace: prohibited items rejected; health/safety claims need a recorded qualified reviewer', () => {
  const mk = marketFor(['pro']);
  assert.throws(() => mk.submit('pro', listing({ title: 'Pistol suppressor adapter' })), /Weapons/);
  assert.throws(() => mk.submit('pro', listing({ description: 'A stylish desktop bong with a matching grinder for weed' })), /Smoking/);
  const claim = mk.submit('pro', listing({ title: 'Adaptive grip', description: 'Pen grip that provides pain relief for arthritis and is food-safe.', category: 'accessibility-aids-non-medical' }));
  assert.equal(claim.needsQualifiedReview, true);
  assert.throws(() => mk.review(claim.id, { approve: true }), status(409));
  const approved = mk.review(claim.id, { approve: true, qualifiedReviewer: 'OT reviewer (placeholder for test)', note: 'claims verified' });
  assert.equal(approved.status, 'approved');
  assert.throws(() => mk.review(claim.id, { approve: false }), status(409));
  const plain = mk.submit('pro', listing());
  mk.review(plain.id, { approve: true });
  const pub = mk.publicListings();
  assert.equal(pub.length, 2);
  assert.ok(pub.every(l => l.purchasable === false && !('sellerId' in l)));
  assert.throws(() => mk.purchase(plain.id), status(403));
  assert.equal(POLICY.checkoutEnabled, false);
  assert.equal(mk.withdraw('pro', plain.id).status, 'withdrawn');
  assert.throws(() => mk.withdraw('someone_else', claim.id), status(404));
});

test('check-ins feed: post, cheer, report auto-hide, block and spam controls', () => {
  const now = clock();
  const f = new CheckinFeed({ now });
  for (const id of ['a', 'b', 'c', 'd', 'e']) f.registerUser({ id, displayName: id.toUpperCase() });
  assert.throws(() => f.post('ghost', { body: 'hi' }), status(401));
  assert.throws(() => f.post('a', { body: '  ' }), status(400));
  const p = f.post('a', { body: 'Finished my first PETG print today!‮', kind: 'showcase' });
  assert.equal(p.body, 'Finished my first PETG print today!');
  assert.throws(() => f.post('a', { body: 'finished my first petg print today!' }), status(429));
  assert.equal(f.cheer('b', p.id).cheers, 1);
  assert.equal(f.cheer('b', p.id).cheers, 0, 'cheer toggles');
  assert.throws(() => f.report('a', p.id, 'spam'), status(400));
  assert.throws(() => f.report('b', p.id, 'because'), status(400));
  f.report('b', p.id, 'spam');
  assert.throws(() => f.report('b', p.id, 'spam'), status(409));
  assert.ok(f.report('c', p.id, 'self_harm').crisisNote.includes('988'));
  assert.equal(AUTO_HIDE_REPORTERS, 3);
  f.report('d', p.id, 'other');
  assert.equal(f.list('e').length, 0, 'hidden after 3 distinct reports');
  assert.equal(f.list('a')[0].hiddenPendingReview, true, 'author still sees it, marked');
  f.moderate(p.id, 'restore');
  assert.equal(f.list('e').length, 1);
  f.block('e', 'a');
  assert.equal(f.list('e').length, 0, 'blocked author hidden for the blocker only');
  assert.equal(f.list('b').length, 1);
  assert.throws(() => f.block('e', 'e'), status(400));
  for (let i = 0; i < 4; i++) f.post('b', { body: `update ${i}` });
  f.post('b', { body: 'update 4' });
  assert.throws(() => f.post('b', { body: 'update 5' }), e => e.status === 429 && e.retryAfterMs > 0);
});

test('services: intake needs a purchase, rejects secrets, tracks turnaround; print-for-me interest is unique per person', () => {
  const now = clock();
  const owned = new Set(['u1:service.print_readiness_review']);
  const desk = new ServiceDesk({ now, hasFeature: (u, f) => owned.has(`${u}:${f}`) });
  assert.throws(() => desk.request('u2', 'print_readiness_review', { details: 'Please review my bracket file for printing.' }), status(402));
  assert.throws(() => desk.request('u1', 'maker_launch_kit', { details: 'x'.repeat(30) }), status(400));
  assert.throws(() => desk.request('u1', 'print_readiness_review', { details: 'my password is hunter2 please log in for me' }), /passwords/);
  const r = desk.request('u1', 'print_readiness_review', { details: 'Please review my bracket file for a PLA print.' });
  assert.equal(r.status, 'requested');
  assert.throws(() => desk.request('u1', 'print_readiness_review', { details: 'A second request for the same purchase.' }), status(409));
  now.advance(26 * 3600e3);
  desk.setStatus(r.id, 'delivered');
  assert.throws(() => desk.setStatus(r.id, 'in_progress'), status(409));
  const m = desk.metrics();
  assert.equal(m.requests.delivered, 1); assert.equal(m.medianFulfillmentHours, 26); assert.equal(m.onTime, 1);
  assert.equal(desk.registerInterest('u1', { material: 'petg' }).alreadyRegistered, false);
  assert.equal(desk.registerInterest('u1', { material: 'pla' }).alreadyRegistered, true);
  desk.registerInterest('u2', { material: 'plutonium' });
  assert.equal(desk.interest.get('u2').material, 'not_sure');
  assert.equal(desk.metrics().printForMeUniqueInquiries, 2);
});
