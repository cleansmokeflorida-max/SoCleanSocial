// Promo codes, referral codes and attribution (brand + channel + campaign).
// Rules: promo and referral cannot be combined; codes are only consumed when a payment
// succeeds; a referred order is attributed exactly once; a refunded referred order
// removes any unused referrer credit.

export class AcquisitionEngine {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now;
    this.promos = new Map();       // CODE -> { code, pctOff, maxUses, uses, items }
    this.referrals = new Map();    // CODE -> { code, ownerId, signups: [{customerId, sessionId, rewardCents}], creditCents }
    this.attribution = new Map();  // sessionId -> { customerId, brand, source, medium, campaign, referralCode, promoCode, at }
  }

  createPromo(code, { pctOff, maxUses = Infinity, items = ['maker_plus', 'creator_pro', 'maker_launch_kit'] }) {
    if (!/^[A-Z0-9-]{3,32}$/i.test(code || '')) throw new Error('Promo code must be 3-32 letters, digits or dashes');
    if (!(pctOff > 0 && pctOff <= 100)) throw new Error('pctOff must be 1-100');
    const key = code.toUpperCase();
    this.promos.set(key, { code: key, pctOff, maxUses, uses: 0, items: [...items] });
    return this.promos.get(key);
  }

  // Price after a promo, without consuming it.
  applyPromo(code, { itemId, priceCents }) {
    if (!code) return { priceCents, promo: null };
    const promo = this.promos.get(String(code).toUpperCase());
    if (!promo) throw Object.assign(new Error('Invalid promo code'), { status: 400 });
    if (promo.uses >= promo.maxUses) throw Object.assign(new Error('Promo code exhausted'), { status: 400 });
    if (!promo.items.includes(itemId)) throw Object.assign(new Error('Promo not valid for this item'), { status: 400 });
    return { priceCents: Math.round(priceCents * (1 - promo.pctOff / 100)), promo };
  }

  consumePromo(code) {
    if (!code) return;
    const promo = this.promos.get(String(code).toUpperCase());
    if (promo) promo.uses += 1;
  }

  referralCodeFor(ownerId) {
    for (const r of this.referrals.values()) if (r.ownerId === ownerId) return r.code;
    const slug = String(ownerId).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'MEMBER';
    const code = `ORBIT-${slug}${this.referrals.size + 1}`;
    this.referrals.set(code, { code, ownerId, signups: [], creditCents: 0 });
    return code;
  }

  // Validation only (used at checkout creation).
  checkReferral(code, newCustomerId) {
    const ref = this.referrals.get(String(code || '').toUpperCase());
    if (!ref) throw Object.assign(new Error('Invalid referral code'), { status: 400 });
    if (ref.ownerId === newCustomerId) throw Object.assign(new Error('Cannot refer yourself'), { status: 400 });
    if (ref.signups.some(s => s.customerId === newCustomerId)) throw Object.assign(new Error('Referral already used'), { status: 400 });
    return ref;
  }

  // Called when the referred payment succeeds.
  redeemReferral(code, newCustomerId, sessionId, rewardCents) {
    const ref = this.checkReferral(code, newCustomerId);
    ref.signups.push({ customerId: newCustomerId, sessionId, rewardCents });
    ref.creditCents += rewardCents;
    return ref;
  }

  // Called when a referred order is refunded: remove the signup and any unused credit.
  revokeReferral(sessionId) {
    for (const ref of this.referrals.values()) {
      const i = ref.signups.findIndex(s => s.sessionId === sessionId);
      if (i === -1) continue;
      const [s] = ref.signups.splice(i, 1);
      ref.creditCents = Math.max(0, ref.creditCents - s.rewardCents);
      return ref;
    }
    return null;
  }

  // Uses up to `maxCents` of the owner's referral credit; returns the amount used.
  spendCredit(ownerId, maxCents) {
    for (const ref of this.referrals.values()) {
      if (ref.ownerId !== ownerId) continue;
      const used = Math.min(ref.creditCents, maxCents);
      ref.creditCents -= used;
      return used;
    }
    return 0;
  }

  // Attribution is keyed by checkout session, so retries and duplicate webhooks never double count.
  track(sessionId, customerId, { source = 'direct', medium = 'none', campaign = null, referralCode = null, promoCode = null } = {}) {
    if (this.attribution.has(sessionId)) return this.attribution.get(sessionId);
    const clean = v => (v == null ? null : String(v).toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 64) || null);
    const row = {
      customerId, brand: 'socleansocial', source: clean(source) || 'direct', medium: clean(medium) || 'none',
      campaign: clean(campaign), referralCode, promoCode, at: new Date(this.now()).toISOString(),
    };
    this.attribution.set(sessionId, row);
    return row;
  }

  leaderboard() {
    return [...this.referrals.values()]
      .map(r => ({ code: r.code, ownerId: r.ownerId, signups: r.signups.length, creditCents: r.creditCents }))
      .sort((a, b) => b.signups - a.signups);
  }

  bySource(sessionIds) {
    const out = {};
    for (const [sid, a] of this.attribution) {
      if (sessionIds && !sessionIds.has(sid)) continue;
      const key = `${a.source}/${a.medium}${a.campaign ? '/' + a.campaign : ''}`;
      out[key] = (out[key] || 0) + 1;
    }
    return out;
  }
}
