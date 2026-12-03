import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TestModeBilling, GRACE_DAYS, REFERRAL_REWARD_CENTS } from '../src/billing.js';
import { TIERS, PRODUCTS, monthlyEquivalentCents, monthlySavingsPercent, publicCatalog } from '../src/catalog.js';
import { FREE_FEATURES } from '../src/entitlements.js';
import { plans as starterPlans } from '../recovered/starter-package-v1/plans.mjs';

const DAY = 864e5;
const clock = (t = Date.UTC(2026, 11, 3)) => { const c = () => c.t; c.t = t; c.advance = ms => { c.t += ms; }; return c; };
const setup = () => { const now = clock(); return { now, b: new TestModeBilling({ now }) }; };
const deliver = (b, type, data) => { const d = b.buildDelivery(type, data); return b.receiveWebhook(d.payload, d.signature); };
const buy = (b, customer, item, opts) => { const s = b.createCheckout(customer, item, opts); return { s, r: deliver(b, 'checkout.session.completed', { sessionId: s.id }) }; };

test('catalog matches the owner starter package prices exactly', () => {
  for (const p of starterPlans) {
    const tier = Object.values(TIERS).find(t => t.name === p.name);
    assert.ok(tier, `missing tier ${p.name}`);
    assert.equal(tier.prices.weekly, p.weekly);
    assert.equal(tier.prices.monthly, p.monthly);
  }
  assert.equal(PRODUCTS.maker_launch_kit.priceCents, 1500);
  assert.equal(TIERS.free.prices.monthly, 0);
  assert.equal(monthlyEquivalentCents('maker_plus', 'weekly'), Math.round(499 * 52 / 12));
  assert.equal(monthlySavingsPercent('creator_pro'), Math.round(100 * (1 - 3499 * 12 / (999 * 52))));
  assert.equal(publicCatalog().liveBilling, false);
});

test('successful subscription checkout grants entitlements; free features always present', () => {
  const { b } = setup();
  assert.deepEqual(b.entitlements('alice').features.sort(), [...FREE_FEATURES].sort());
  const { r } = buy(b, 'alice', { tier: 'creator_pro', interval: 'weekly' });
  assert.equal(r.action, 'granted');
  const e = b.entitlements('alice');
  assert.equal(e.tier, 'creator_pro');
  assert.ok(e.features.includes('marketplace.list'));
  for (const f of FREE_FEATURES) assert.ok(e.features.includes(f));
  assert.equal(b.metrics().activeSubscribers.weekly, 1);
});

test('failed and canceled checkouts grant nothing', () => {
  const { b } = setup();
  const s1 = b.createCheckout('bob', { tier: 'maker_plus', interval: 'monthly' });
  assert.equal(deliver(b, 'checkout.session.payment_failed', { sessionId: s1.id }).action, 'no_entitlement');
  assert.equal(b.entitlements('bob').tier, 'free');
  // A late "completed" for a failed session must not grant access.
  assert.equal(deliver(b, 'checkout.session.completed', { sessionId: s1.id }).action, 'ignored');
  const s2 = b.createCheckout('bob', { productId: 'maker_launch_kit' });
  assert.equal(deliver(b, 'checkout.session.canceled', { sessionId: s2.id }).action, 'no_entitlement');
  assert.ok(!b.hasFeature('bob', 'download.maker_launch_kit'));
  const m = b.metrics();
  assert.equal(m.orders.failed, 1); assert.equal(m.orders.canceled, 1); assert.equal(m.grossCents, 0);
});

test('refund revokes the product download and the subscription', () => {
  const { b } = setup();
  const { s: kit } = buy(b, 'cara', { productId: 'maker_launch_kit' });
  assert.ok(b.hasFeature('cara', 'download.maker_launch_kit'));
  assert.equal(deliver(b, 'charge.refunded', { sessionId: kit.id }).action, 'revoked');
  assert.ok(!b.hasFeature('cara', 'download.maker_launch_kit'));
  const { s: sub } = buy(b, 'cara', { tier: 'maker_plus', interval: 'monthly' });
  deliver(b, 'charge.refunded', { sessionId: sub.id });
  assert.equal(b.entitlements('cara').tier, 'free');
  assert.equal(b.entitlements('cara').subscription.endReason, 'refunded');
  for (const f of FREE_FEATURES) assert.ok(b.hasFeature('cara', f), `free feature ${f} must survive refund`);
  const m = b.metrics();
  assert.equal(m.grossCents, 1500 + 1699); assert.equal(m.refundedCents, 1500 + 1699); assert.equal(m.netBeforeFeesCents, 0);
});

test('duplicate webhook delivery is idempotent (no double grant or double charge)', () => {
  const { b } = setup();
  const s = b.createCheckout('dee', { productId: 'maker_launch_kit' });
  const d = b.buildDelivery('checkout.session.completed', { sessionId: s.id });
  const first = b.receiveWebhook(d.payload, d.signature);
  const second = b.receiveWebhook(d.payload, d.signature);
  assert.equal(first.duplicate, false); assert.equal(second.duplicate, true);
  assert.equal(b.ledger.filter(e => e.type === 'charge').length, 1);
  assert.equal(b.metrics().webhookEventsProcessed, 1);
});

test('webhook signature, staleness and live-mode checks', () => {
  const { b, now } = setup();
  const s = b.createCheckout('eve', { productId: 'maker_launch_kit' });
  const d = b.buildDelivery('checkout.session.completed', { sessionId: s.id });
  assert.throws(() => b.receiveWebhook(d.payload, d.signature.replace(/v1=./, 'v1=0')), /Invalid signature/);
  assert.throws(() => b.receiveWebhook(d.payload.replace('"livemode":false', '"livemode":true '), d.signature), /Invalid signature/);
  const forged = new TestModeBilling({ now, webhookSecret: 'attacker' });
  const f = forged.buildDelivery('checkout.session.completed', { sessionId: s.id });
  assert.throws(() => b.receiveWebhook(f.payload, f.signature), /Invalid signature/);
  const live = JSON.stringify({ ...d.event, id: 'evt_live', livemode: true });
  assert.throws(() => b.receiveWebhook(live, b.sign(live)), /Live-mode/);
  now.advance(6 * 60e3);
  assert.throws(() => b.receiveWebhook(d.payload, d.signature), /Stale/);
  assert.ok(!b.hasFeature('eve', 'download.maker_launch_kit'));
});

test('renewal, failed renewal grace period, then lapse', () => {
  const { b, now } = setup();
  buy(b, 'fay', { tier: 'maker_plus', interval: 'weekly' });
  now.advance(7 * DAY);
  assert.deepEqual(b.dueRenewals(), ['fay']);
  assert.equal(deliver(b, 'invoice.paid', { customerId: 'fay' }).action, 'renewed');
  assert.equal(b.entitlements('fay').tier, 'maker_plus');
  now.advance(7 * DAY);
  assert.equal(deliver(b, 'invoice.payment_failed', { customerId: 'fay' }).action, 'past_due');
  assert.equal(b.entitlements('fay').tier, 'maker_plus', 'access continues during grace');
  now.advance(GRACE_DAYS * DAY + 1);
  assert.equal(b.entitlements('fay').tier, 'free');
  assert.deepEqual(b.sweep(), [{ customerId: 'fay', endReason: 'payment_failed' }]);
  assert.equal(b.metrics().churned, 1);
});

test('cancel at period end keeps access until the paid period ends; plan change waits for renewal', () => {
  const { b, now } = setup();
  buy(b, 'gus', { tier: 'maker_plus', interval: 'monthly' });
  const { accessUntil } = b.cancelSubscription('gus');
  assert.equal(b.entitlements('gus').tier, 'maker_plus');
  assert.equal(deliver(b, 'invoice.paid', { customerId: 'gus' }).action, 'ignored');
  b.resumeSubscription('gus');
  b.scheduleChange('gus', 'creator_pro', 'monthly');
  assert.equal(b.entitlements('gus').tier, 'maker_plus', 'change is not applied mid-period');
  now.t = accessUntil;
  deliver(b, 'invoice.paid', { customerId: 'gus' });
  assert.equal(b.entitlements('gus').tier, 'creator_pro');
  b.cancelSubscription('gus');
  now.advance(31 * DAY);
  assert.equal(b.entitlements('gus').tier, 'free');
  assert.equal(b.sweep()[0].endReason, 'canceled_by_member');
});

test('processor cancellation revokes; checkout guards', () => {
  const { b } = setup();
  buy(b, 'hal', { tier: 'creator_pro', interval: 'monthly' });
  assert.throws(() => b.createCheckout('hal', { tier: 'maker_plus', interval: 'weekly' }), e => e.status === 409);
  assert.equal(deliver(b, 'customer.subscription.deleted', { customerId: 'hal' }).action, 'revoked');
  assert.equal(b.entitlements('hal').tier, 'free');
  assert.throws(() => b.createCheckout('hal', { tier: 'free', interval: 'weekly' }), e => e.status === 400);
  assert.throws(() => b.createCheckout('hal', { tier: 'gold', interval: 'weekly' }), e => e.status === 400);
  buy(b, 'hal', { productId: 'maker_launch_kit' });
  assert.throws(() => b.createCheckout('hal', { productId: 'maker_launch_kit' }), e => e.status === 409);
});

test('promo and referral pricing, referral reward credit, and refund clawback', () => {
  const { b, now } = setup();
  b.acquisition.createPromo('FOUNDINGMAKER', { pctOff: 25, maxUses: 1, items: ['maker_launch_kit'] });
  const { s: p } = buy(b, 'ivy', { productId: 'maker_launch_kit' }, { promoCode: 'foundingmaker' });
  assert.equal(p.amountCents, 1125);
  assert.throws(() => b.createCheckout('jo', { productId: 'maker_launch_kit' }, { promoCode: 'FOUNDINGMAKER' }), /promo/i);
  assert.throws(() => b.createCheckout('jo', { productId: 'maker_launch_kit' }, { promoCode: 'X', referralCode: 'Y' }), e => e.status === 400);

  const code = b.acquisition.referralCodeFor('ivy');
  assert.throws(() => b.createCheckout('ivy', { tier: 'maker_plus', interval: 'weekly' }, { referralCode: code }), /own|self/i);
  const { s: ref } = buy(b, 'jo', { tier: 'maker_plus', interval: 'weekly' }, { referralCode: code });
  assert.equal(ref.amountCents, Math.round(499 * 0.5));
  assert.equal(b.acquisition.leaderboard()[0].ownerId, 'ivy');
  // Referrer's credit is spent on their own renewal.
  buy(b, 'ivy', { tier: 'maker_plus', interval: 'weekly' });
  now.advance(7 * DAY);
  const r = deliver(b, 'invoice.paid', { customerId: 'ivy' });
  assert.equal(r.creditUsedCents, REFERRAL_REWARD_CENTS);
  assert.equal(r.amountCents, 0);
  // Refunding the referred order claws back the referral (no double counting).
  const { s: ref2 } = buy(b, 'kai', { productId: 'maker_launch_kit' }, { referralCode: code });
  deliver(b, 'charge.refunded', { sessionId: ref2.id });
  assert.equal(b.acquisition.leaderboard()[0].signups, 1);
});

test('UTM attribution counts each paid order once by source', () => {
  const { b } = setup();
  const utm = { source: 'tiktok', medium: 'referral', campaign: 'blackwell_socleansocial_launch' };
  const s = b.createCheckout('lu', { productId: 'maker_launch_kit' }, { utm });
  const d = b.buildDelivery('checkout.session.completed', { sessionId: s.id });
  b.receiveWebhook(d.payload, d.signature); b.receiveWebhook(d.payload, d.signature);
  const m = b.metrics();
  assert.equal(m.paidOrdersBySource['tiktok/referral/blackwell_socleansocial_launch'], 1);
  assert.equal(m.live, false);
  assert.match(m.note, /not sales/);
});

test('services are one-time products: purchase unlocks intake, refund revokes it', () => {
  const { b } = setup();
  const { s } = buy(b, 'sam', { productId: 'accessibility_quick_audit' });
  assert.equal(s.amountCents, 14900);
  assert.ok(b.hasFeature('sam', 'service.accessibility_quick_audit'));
  assert.ok(!b.hasFeature('sam', 'download.maker_launch_kit'), 'a service does not unlock the kit');
  deliver(b, 'charge.refunded', { sessionId: s.id });
  assert.ok(!b.hasFeature('sam', 'service.accessibility_quick_audit'));
  assert.equal(b.metrics().productOrders.accessibility_quick_audit, 0);
});

test('catalog is SoCleanSocial-only and every paid tier keeps the free features', () => {
  const c = publicCatalog();
  assert.equal(c.brand, 'socleansocial');
  assert.deepEqual(c.tiers.map(t => t.id), ['free', 'maker_plus', 'creator_pro']);
  assert.ok(!JSON.stringify(c).match(/smokesesh|megoshow|community_plus|creator_studio/i));
  assert.ok(c.products.every(p => p.priceCents > 0 && Number.isInteger(p.priceCents)));
  for (const tier of ['maker_plus', 'creator_pro']) {
    const { b } = setup(); buy(b, 'u1', { tier, interval: 'monthly' });
    for (const f of FREE_FEATURES) assert.ok(b.hasFeature('u1', f), `${tier} keeps ${f}`);
  }
});
