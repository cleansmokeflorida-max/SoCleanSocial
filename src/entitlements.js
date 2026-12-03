// Feature entitlements and server-enforced usage limits.
// Owner rule: basic safety, accessibility and moderation are FREE and no billing event can remove them.
// Every accessibility setting (text size, contrast, motion, spacing, read-aloud) is client-side and free.

export const FREE_FEATURES = Object.freeze([
  'accessibility.all',
  'safety.block',
  'safety.report',
  'community.post',
  'printcheck.basic',
  'dbot.text',
  'marketplace.browse',
  'quotes.request',
]);

const MAKER = ['library.resources', 'checklists.maker', 'collections.saved_projects', 'printcheck.plus', 'dbot.plus'];
const TIER_FEATURES = Object.freeze({
  free: [],
  maker_plus: MAKER,
  creator_pro: [...MAKER, 'creator.portfolio', 'marketplace.list', 'projects.organize', 'review.priority', 'analytics.creator'],
});

const PRODUCT_FEATURES = Object.freeze({
  maker_launch_kit: ['download.maker_launch_kit'],
  print_readiness_review: ['service.print_readiness_review'],
  accessibility_quick_audit: ['service.accessibility_quick_audit'],
  creator_store_setup: ['service.creator_store_setup'],
});

// Daily limits (UTC day). These bound compute and abuse. They are not a paywall on accessibility:
// accessibility settings never count against any limit.
export const DAILY_LIMITS = Object.freeze({
  printChecks: Object.freeze({ free: 3, maker_plus: 25, creator_pro: 50 }),
  dbotMessages: Object.freeze({ free: 30, maker_plus: 150, creator_pro: 300 }),
});

/**
 * @param {{tier?: string, products?: Iterable<string>}} state active tier and owned products
 * @returns {Set<string>}
 */
export function featuresFor({ tier = 'free', products = [] } = {}) {
  const out = new Set(FREE_FEATURES);
  for (const f of TIER_FEATURES[tier] || []) out.add(f);
  for (const p of products) for (const f of PRODUCT_FEATURES[p] || []) out.add(f);
  return out;
}

export function isFreeFeature(feature) {
  return FREE_FEATURES.includes(feature);
}

export function dailyLimit(kind, tier = 'free') {
  const table = DAILY_LIMITS[kind];
  if (!table) throw new Error(`Unknown limit: ${kind}`);
  return table[tier] ?? table.free;
}

// Counts per (kind, user, UTC day). In production this is a DB table updated in the same transaction.
export class DailyUsage {
  constructor({ now = () => Date.now() } = {}) { this.now = now; this.counts = new Map(); }
  #key(kind, userId) { return `${kind}:${userId}:${new Date(this.now()).toISOString().slice(0, 10)}`; }
  used(kind, userId) { return this.counts.get(this.#key(kind, userId)) || 0; }
  msUntilReset() { const d = new Date(this.now()); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - d.getTime(); }
  // Throws 429 when the limit is reached; otherwise records one use and returns what is left.
  consume(kind, userId, limit) {
    const used = this.used(kind, userId);
    if (used >= limit) {
      throw Object.assign(new Error(`Daily limit reached (${limit} per day). It resets at midnight UTC.`), { status: 429, retryAfterMs: this.msUntilReset() });
    }
    this.counts.set(this.#key(kind, userId), used + 1);
    return { used: used + 1, limit, remaining: limit - used - 1 };
  }
}
