// Technical services intake and print-for-me demand validation.
// - A purchased service unlocks one intake form. A person delivers the work, and the turnaround is tracked.
// - Print-for-me is NOT sold. Signed-in members can register interest once each. That gives a count of
//   verified unique inquiries, which the brief requires before any physical product is offered.
import crypto from 'node:crypto';
import { getProduct } from './catalog.js';

const DAY = 864e5;
const bad = (status, message) => Object.assign(new Error(message), { status });
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000B-\u001F\u007F‪-‮⁦-⁩]/g, '').trim().slice(0, max + 1);
const STATUSES = ['requested', 'in_progress', 'delivered', 'canceled'];

export class ServiceDesk {
  constructor({ now = () => Date.now(), hasFeature }) {
    this.now = now; this.hasFeature = hasFeature;
    this.requests = new Map();
    this.interest = new Map(); // userId -> { at, material, notes }
  }

  request(userId, productId, { details } = {}) {
    const p = getProduct(productId);
    if (p.kind !== 'service') throw bad(400, 'That product is not a service');
    if (!this.hasFeature(userId, `service.${p.id}`)) throw bad(402, `Purchase the ${p.name} first`);
    if ([...this.requests.values()].some(r => r.userId === userId && r.productId === p.id && r.status !== 'canceled')) {
      throw bad(409, 'You already sent the details for this service');
    }
    const text = clean(details, 2000);
    if (text.length < 20 || text.length > 2000) throw bad(400, 'Describe what you need in 20-2000 characters');
    if (/\b(password|passcode|api[_ -]?key|secret key|card number|cvv|ssn|social security)\b/i.test(text)) {
      throw bad(400, 'Please do not send passwords, keys or payment details. We will ask for access safely if it is needed.');
    }
    const r = {
      id: `srv_${crypto.randomBytes(8).toString('base64url')}`, userId, productId: p.id, name: p.name, details: text,
      status: 'requested', requestedAt: this.now(), dueBy: this.now() + p.deliveryDays * DAY, deliveredAt: null,
    };
    this.requests.set(r.id, r);
    return this.#view(r);
  }

  #view(r) {
    return { ...r, requestedAt: new Date(r.requestedAt).toISOString(), dueBy: new Date(r.dueBy).toISOString(), deliveredAt: r.deliveredAt ? new Date(r.deliveredAt).toISOString() : null };
  }

  mine(userId) { return [...this.requests.values()].filter(r => r.userId === userId).map(r => this.#view(r)); }

  setStatus(requestId, status) {
    const r = this.requests.get(requestId);
    if (!r) throw bad(404, 'Request not found');
    if (!STATUSES.includes(status)) throw bad(400, `status must be one of ${STATUSES.join(', ')}`);
    if (r.status === 'delivered' || r.status === 'canceled') throw bad(409, `Request is already ${r.status}`);
    r.status = status;
    if (status === 'delivered') r.deliveredAt = this.now();
    return this.#view(r);
  }

  // Called when a service purchase is refunded: open work stops.
  cancelForRefund(userId, productId) {
    for (const r of this.requests.values()) if (r.userId === userId && r.productId === productId && r.status !== 'delivered') r.status = 'canceled';
  }

  registerInterest(userId, { material, notes } = {}) {
    if (this.interest.has(userId)) return { alreadyRegistered: true, ...this.interest.get(userId) };
    const allowed = ['pla', 'petg', 'tpu', 'not_sure'];
    const m = allowed.includes(material) ? material : 'not_sure';
    const rec = { at: new Date(this.now()).toISOString(), material: m, notes: clean(notes, 300) || null };
    this.interest.set(userId, rec);
    return { alreadyRegistered: false, ...rec };
  }

  metrics() {
    const delivered = [...this.requests.values()].filter(r => r.status === 'delivered');
    const hours = delivered.map(r => (r.deliveredAt - r.requestedAt) / 36e5);
    return {
      requests: Object.fromEntries(STATUSES.map(s => [s, [...this.requests.values()].filter(r => r.status === s).length])),
      medianFulfillmentHours: hours.length ? +hours.sort((a, b) => a - b)[Math.floor((hours.length - 1) / 2)].toFixed(1) : null,
      onTime: delivered.filter(r => r.deliveredAt <= r.dueBy).length,
      printForMeUniqueInquiries: this.interest.size,
    };
  }
}
