// Test-mode billing for SoCleanSocial (its own ledger; never shared with SmokeSesh or MEGOSHOWDJ). It never contacts a payment processor and never moves money.
// It models what a real processor integration must do (brand-scoped Stripe/Shopify, after owner approval):
//   - checkout sessions for subscriptions (weekly/monthly) and one-time products
//   - signed webhooks (HMAC-SHA256, timestamped) with idempotent processing (duplicate delivery safe)
//   - entitlement grant on success; no grant on failed/canceled checkout; revocation on refund,
//     processor cancellation, or unpaid renewal after a grace period
//   - transparent cancellation: access continues until the end of the paid period
import crypto from 'node:crypto';
import { getTier, getInterval, getProduct, priceFor, monthlyEquivalentCents } from './catalog.js';
import { featuresFor } from './entitlements.js';
import { AcquisitionEngine } from './acquisition.js';

const DAY = 864e5;
export const GRACE_DAYS = 3;
export const REFERRAL_PCT_OFF = 50;        // referred customer: 50% off the first period or the one-time product
export const REFERRAL_REWARD_CENTS = 499;  // referrer: credit worth one week of Maker Plus
export const WEBHOOK_TOLERANCE_MS = 5 * 60e3;

const httpError = (status, message) => Object.assign(new Error(message), { status });
const rid = prefix => `${prefix}_${crypto.randomBytes(9).toString('base64url')}`;

export class TestModeBilling {
  constructor({ now = () => Date.now(), acquisition, webhookSecret = crypto.randomBytes(32).toString('hex') } = {}) {
    this.now = now;
    this.acquisition = acquisition || new AcquisitionEngine({ now });
    this.live = false;
    this.#secret = webhookSecret;
    this.customers = new Map(); // customerId -> { subscription, products: Map<productId, sessionId> }
    this.sessions = new Map();  // sessionId -> session
    this.ledger = [];           // { id, type: charge|refund, customerId, sessionId, amountCents, at, live:false }
    this.processed = new Map(); // eventId -> result (idempotency store; a DB table with a unique key in production)
  }

  #secret;

  #customer(id) {
    if (!this.customers.has(id)) this.customers.set(id, { subscription: null, products: new Map() });
    return this.customers.get(id);
  }

  // ---------- checkout ----------
  createCheckout(customerId, item, { promoCode, referralCode, utm } = {}) {
    if (typeof customerId !== 'string' || !/^[\w.-]{1,64}$/.test(customerId)) throw httpError(400, 'Invalid customer');
    if (promoCode && referralCode) throw httpError(400, 'Use either a promo code or a referral code, not both');
    const c = this.#customer(customerId);
    let kind, itemId, baseCents, tier = null, interval = null, productId = null;
    if (item && item.productId) {
      const p = getProduct(item.productId);
      if (c.products.has(p.id)) throw httpError(409, 'You already own this product');
      kind = 'product'; itemId = productId = p.id; baseCents = p.priceCents;
    } else {
      const t = getTier(item?.tier); const i = getInterval(item?.interval);
      if (t.id === 'free') throw httpError(400, 'The free tier needs no checkout');
      if (c.subscription && this.#entitled(c.subscription)) throw httpError(409, 'Already subscribed; schedule a plan change instead');
      kind = 'subscription'; itemId = tier = t.id; interval = i.id; baseCents = priceFor(t.id, i.id);
    }
    let { priceCents } = this.acquisition.applyPromo(promoCode, { itemId, priceCents: baseCents });
    if (referralCode) {
      this.acquisition.checkReferral(referralCode, customerId);
      priceCents = Math.round(baseCents * (1 - REFERRAL_PCT_OFF / 100));
    }
    const session = {
      id: rid('cs_test'), customerId, kind, itemId, tier, interval, productId,
      listPriceCents: baseCents, amountCents: priceCents, status: 'open',
      promoCode: promoCode ? String(promoCode).toUpperCase() : null,
      referralCode: referralCode ? String(referralCode).toUpperCase() : null,
      utm: utm || null, createdAt: this.now(), live: false,
    };
    this.sessions.set(session.id, session);
    return { ...session };
  }

  // ---------- webhooks ----------
  sign(payload, timestamp = this.now()) {
    const v1 = crypto.createHmac('sha256', this.#secret).update(`${timestamp}.${payload}`).digest('hex');
    return `t=${timestamp},v1=${v1}`;
  }

  // Test helper standing in for the processor: builds a signed event delivery.
  buildDelivery(type, data) {
    const event = { id: rid('evt_test'), type, created: this.now(), livemode: false, data };
    const payload = JSON.stringify(event);
    return { event, payload, signature: this.sign(payload) };
  }

  receiveWebhook(payload, signature) {
    if (typeof payload !== 'string' || typeof signature !== 'string') throw httpError(400, 'Invalid signature');
    const parts = Object.fromEntries(signature.split(',').map(kv => kv.split('=')));
    const t = Number(parts.t);
    if (!Number.isFinite(t) || !/^[0-9a-f]{64}$/.test(parts.v1 || '')) throw httpError(400, 'Invalid signature');
    const expected = Buffer.from(this.sign(payload, t).split('v1=')[1], 'hex');
    if (!crypto.timingSafeEqual(expected, Buffer.from(parts.v1, 'hex'))) throw httpError(400, 'Invalid signature');
    if (Math.abs(this.now() - t) > WEBHOOK_TOLERANCE_MS) throw httpError(400, 'Stale webhook');
    let event;
    try { event = JSON.parse(payload); } catch { throw httpError(400, 'Invalid JSON'); }
    if (event.livemode !== false) throw httpError(400, 'Live-mode events are rejected in test mode');
    if (this.processed.has(event.id)) return { duplicate: true, ...this.processed.get(event.id) };
    const result = { eventId: event.id, type: event.type, ...this.#apply(event) };
    this.processed.set(event.id, result);
    return { duplicate: false, ...result };
  }

  #apply({ type, data = {} }) {
    const session = data.sessionId ? this.sessions.get(data.sessionId) : null;
    switch (type) {
      case 'checkout.session.completed': {
        if (!session) return { action: 'ignored', reason: 'unknown session' };
        if (session.status !== 'open') return { action: 'ignored', reason: `session ${session.status}` };
        const c = this.#customer(session.customerId);
        if (session.kind === 'product' && c.products.has(session.productId)) return { action: 'ignored', reason: 'already owned' };
        session.status = 'paid'; session.paidAt = this.now();
        this.#charge(session.customerId, session.id, session.amountCents, 'checkout');
        this.acquisition.consumePromo(session.promoCode);
        if (session.referralCode) this.acquisition.redeemReferral(session.referralCode, session.customerId, session.id, REFERRAL_REWARD_CENTS);
        this.acquisition.track(session.id, session.customerId, { ...(session.utm || {}), referralCode: session.referralCode, promoCode: session.promoCode });
        if (session.kind === 'product') {
          c.products.set(session.productId, session.id);
        } else {
          c.subscription = {
            tier: session.tier, interval: session.interval, status: 'active', sessionId: session.id,
            startedAt: this.now(), currentPeriodEnd: this.now() + getInterval(session.interval).days * DAY,
            cancelAtPeriodEnd: false, graceEndsAt: null, pendingChange: null, endedAt: null, endReason: null,
          };
        }
        return { action: 'granted', customerId: session.customerId, itemId: session.itemId };
      }
      case 'checkout.session.payment_failed':
      case 'checkout.session.expired':
      case 'checkout.session.canceled': {
        if (!session) return { action: 'ignored', reason: 'unknown session' };
        if (session.status !== 'open') return { action: 'ignored', reason: `session ${session.status}` };
        session.status = type === 'checkout.session.payment_failed' ? 'failed' : 'canceled';
        return { action: 'no_entitlement', customerId: session.customerId, status: session.status };
      }
      case 'invoice.paid': {
        const sub = this.customers.get(data.customerId)?.subscription;
        if (!sub || !['active', 'past_due'].includes(sub.status)) return { action: 'ignored', reason: 'no renewable subscription' };
        if (sub.cancelAtPeriodEnd) return { action: 'ignored', reason: 'subscription set to cancel' };
        if (sub.pendingChange) { Object.assign(sub, sub.pendingChange); sub.pendingChange = null; }
        const price = priceFor(sub.tier, sub.interval);
        const credit = this.acquisition.spendCredit(data.customerId, price);
        const charge = this.#charge(data.customerId, sub.sessionId, price - credit, 'renewal');
        sub.currentPeriodEnd = Math.max(sub.currentPeriodEnd, this.now()) + getInterval(sub.interval).days * DAY;
        sub.status = 'active'; sub.graceEndsAt = null;
        return { action: 'renewed', customerId: data.customerId, amountCents: charge.amountCents, creditUsedCents: credit };
      }
      case 'invoice.payment_failed': {
        const sub = this.customers.get(data.customerId)?.subscription;
        if (!sub || sub.status !== 'active') return { action: 'ignored', reason: 'no active subscription' };
        sub.status = 'past_due'; sub.graceEndsAt = this.now() + GRACE_DAYS * DAY;
        return { action: 'past_due', customerId: data.customerId, graceEndsAt: sub.graceEndsAt };
      }
      case 'charge.refunded': {
        if (!session) return { action: 'ignored', reason: 'unknown session' };
        if (session.status !== 'paid') return { action: 'ignored', reason: `session ${session.status}` };
        session.status = 'refunded'; session.refundedAt = this.now();
        this.ledger.push({ id: rid('re_test'), type: 'refund', customerId: session.customerId, sessionId: session.id, amountCents: session.amountCents, at: this.now(), live: false });
        this.acquisition.revokeReferral(session.id);
        const c = this.#customer(session.customerId);
        if (session.kind === 'product') c.products.delete(session.productId);
        else if (c.subscription?.sessionId === session.id) this.#end(c.subscription, 'refunded');
        return { action: 'revoked', customerId: session.customerId, itemId: session.itemId };
      }
      case 'customer.subscription.deleted': {
        const sub = this.customers.get(data.customerId)?.subscription;
        if (!sub || !this.#entitled(sub)) return { action: 'ignored', reason: 'no active subscription' };
        this.#end(sub, 'canceled_by_processor');
        return { action: 'revoked', customerId: data.customerId };
      }
      default:
        return { action: 'ignored', reason: 'unhandled event type' };
    }
  }

  #charge(customerId, sessionId, amountCents, reason) {
    const entry = { id: rid('ch_test'), type: 'charge', reason, customerId, sessionId, amountCents, at: this.now(), live: false };
    this.ledger.push(entry);
    return entry;
  }

  #end(sub, reason) { sub.status = 'ended'; sub.endedAt = this.now(); sub.endReason = reason; }

  #entitled(sub) {
    if (!sub) return false;
    const now = this.now();
    if (sub.status === 'active') {
      if (now < sub.currentPeriodEnd) return true;
      // Awaiting the renewal event: short grace unless the member canceled.
      return !sub.cancelAtPeriodEnd && now < sub.currentPeriodEnd + GRACE_DAYS * DAY;
    }
    if (sub.status === 'past_due') return now < sub.graceEndsAt;
    return false;
  }

  // ---------- member actions ----------
  cancelSubscription(customerId) {
    const sub = this.customers.get(customerId)?.subscription;
    if (!sub || !this.#entitled(sub)) throw httpError(404, 'No active subscription');
    sub.cancelAtPeriodEnd = true;
    return { accessUntil: sub.currentPeriodEnd, renews: false };
  }

  resumeSubscription(customerId) {
    const sub = this.customers.get(customerId)?.subscription;
    if (!sub || !this.#entitled(sub) || this.now() >= sub.currentPeriodEnd) throw httpError(404, 'Nothing to resume');
    sub.cancelAtPeriodEnd = false;
    return { renewsAt: sub.currentPeriodEnd };
  }

  // Plan or interval change takes effect at the next renewal (no surprise mid-period charges).
  scheduleChange(customerId, tier, interval) {
    const sub = this.customers.get(customerId)?.subscription;
    if (!sub || !this.#entitled(sub)) throw httpError(404, 'No active subscription');
    if (getTier(tier).id === 'free') throw httpError(400, 'Cancel instead of switching to free');
    getInterval(interval);
    sub.pendingChange = { tier, interval };
    return { effectiveAt: sub.currentPeriodEnd, ...sub.pendingChange };
  }

  // Marks lapsed subscriptions as ended (run on a schedule in production). Returns changes.
  sweep() {
    const changes = [];
    for (const [customerId, c] of this.customers) {
      const sub = c.subscription;
      if (!sub || !['active', 'past_due'].includes(sub.status) || this.#entitled(sub)) continue;
      this.#end(sub, sub.status === 'past_due' ? 'payment_failed' : sub.cancelAtPeriodEnd ? 'canceled_by_member' : 'not_renewed');
      changes.push({ customerId, endReason: sub.endReason });
    }
    return changes;
  }

  dueRenewals() {
    return [...this.customers].filter(([, c]) => c.subscription?.status === 'active' && !c.subscription.cancelAtPeriodEnd
      && this.now() >= c.subscription.currentPeriodEnd).map(([id]) => id);
  }

  // ---------- entitlements ----------
  entitlements(customerId) {
    const c = this.customers.get(customerId);
    const sub = c?.subscription;
    const tier = sub && this.#entitled(sub) ? sub.tier : 'free';
    const products = c ? [...c.products.keys()] : [];
    return {
      tier, products, features: [...featuresFor({ tier, products })],
      subscription: sub ? {
        tier: sub.tier, interval: sub.interval, status: sub.status, entitled: this.#entitled(sub),
        currentPeriodEnd: sub.currentPeriodEnd, cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
        pendingChange: sub.pendingChange, endReason: sub.endReason,
      } : null,
      live: false,
    };
  }

  hasFeature(customerId, feature) { return this.entitlements(customerId).features.includes(feature); }


  // ---------- reporting (test data only; never reported as revenue) ----------
  metrics() {
    const subs = [...this.customers.values()].map(c => c.subscription).filter(Boolean);
    const entitled = subs.filter(s => this.#entitled(s));
    const sessions = [...this.sessions.values()];
    const sum = type => this.ledger.filter(e => e.type === type).reduce((s, e) => s + e.amountCents, 0);
    const paid = sessions.filter(s => s.status === 'paid');
    return {
      live: false,
      note: 'Test mode: simulated events only. These are not sales, revenue or customers.',
      activeSubscribers: { weekly: entitled.filter(s => s.interval === 'weekly').length, monthly: entitled.filter(s => s.interval === 'monthly').length },
      activeByTier: Object.fromEntries(['maker_plus', 'creator_pro'].map(t => [t, entitled.filter(s => s.tier === t).length])),
      mrrCents: entitled.filter(s => !s.cancelAtPeriodEnd).reduce((n, s) => n + monthlyEquivalentCents(s.tier, s.interval), 0),
      grossCents: sum('charge'), refundedCents: sum('refund'), netBeforeFeesCents: sum('charge') - sum('refund'),
      orders: {
        paid: paid.length, refunded: sessions.filter(s => s.status === 'refunded').length,
        failed: sessions.filter(s => s.status === 'failed').length, canceled: sessions.filter(s => s.status === 'canceled').length,
        open: sessions.filter(s => s.status === 'open').length,
      },
      productOrders: Object.fromEntries([...new Set(sessions.filter(s => s.kind === 'product').map(s => s.productId))]
        .map(id => [id, paid.filter(s => s.productId === id).length])),
      churned: subs.filter(s => s.status === 'ended').length,
      paidOrdersBySource: this.acquisition.bySource(new Set(paid.map(s => s.id))),
      referralLeaderboard: this.acquisition.leaderboard().slice(0, 10),
      webhookEventsProcessed: this.processed.size,
    };
  }
}
