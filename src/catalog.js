// SoCleanSocial offer catalog. Prices are integer cents and are TEST HYPOTHESES from the owner's
// brief v1.0, not live prices. A price shown here is not recurring billing.
// This catalog belongs to SoCleanSocial only: no SmokeSesh or MEGOSHOWDJ offers live here.

export const INTERVALS = Object.freeze({
  weekly: Object.freeze({ id: 'weekly', days: 7, label: 'week', perYear: 52 }),
  monthly: Object.freeze({ id: 'monthly', days: 30, label: 'month', perYear: 12 }),
});

export const TIERS = Object.freeze({
  free: Object.freeze({
    id: 'free', name: 'Free', prices: Object.freeze({ weekly: 0, monthly: 0 }),
    benefit: 'Print-file geometry checks, D-Bot text help, check-ins feed, every accessibility setting, block and report',
  }),
  maker_plus: Object.freeze({
    id: 'maker_plus', name: 'Maker Plus', prices: Object.freeze({ weekly: 499, monthly: 1699 }),
    benefit: 'Design resource library, maker checklists, saved project collections and higher print-check limits',
  }),
  creator_pro: Object.freeze({
    id: 'creator_pro', name: 'Creator Pro', prices: Object.freeze({ weekly: 999, monthly: 3499 }),
    benefit: 'Creator portfolio, marketplace listing tools, project organization and priority review queue',
  }),
});

const KIT_FILES = Object.freeze([
  'README.md',
  '01-print-prep-checklist.md',
  '02-project-planner.csv',
  '02-project-planner.html',
  '03-licensed-resource-guide.md',
]);

export const PRODUCTS = Object.freeze({
  maker_launch_kit: Object.freeze({
    id: 'maker_launch_kit', kind: 'digital', name: 'Maker Launch Kit', priceCents: 1500, oneTime: true,
    benefit: 'Non-medical print preparation checklist, project planner and licensed sample resource guide (digital download)',
    files: KIT_FILES,
  }),
  // Technical services: delivered by a person, so each has an intake form and a stated turnaround.
  print_readiness_review: Object.freeze({
    id: 'print_readiness_review', kind: 'service', name: 'Print-readiness review', priceCents: 2500, oneTime: true, deliveryDays: 3,
    benefit: 'A person reviews one STL or 3MF file: geometry report, orientation, supports and material notes. Advice only, no print or outcome guarantee.',
  }),
  accessibility_quick_audit: Object.freeze({
    id: 'accessibility_quick_audit', kind: 'service', name: 'Accessibility quick audit', priceCents: 14900, oneTime: true, deliveryDays: 7,
    benefit: 'WCAG 2.1 AA spot check of up to 5 pages of your site or store, with a prioritized fix list. Not a certification or legal opinion.',
  }),
  creator_store_setup: Object.freeze({
    id: 'creator_store_setup', kind: 'service', name: 'Creator store setup session', priceCents: 9900, oneTime: true, deliveryDays: 5,
    benefit: 'A 60-minute guided session to set up your own storefront account (you keep the account, data and revenue), plus a written checklist.',
  }),
});

const err = (status, message) => Object.assign(new Error(message), { status });

export function getTier(id) {
  const t = TIERS[id];
  if (!t) throw err(400, `Unknown tier: ${id}`);
  return t;
}

export function getInterval(id) {
  const i = INTERVALS[id];
  if (!i) throw err(400, `Unknown interval: ${id}`);
  return i;
}

export function getProduct(id) {
  const p = PRODUCTS[id];
  if (!p) throw err(400, `Unknown product: ${id}`);
  return p;
}

export function priceFor(tierId, intervalId) {
  getInterval(intervalId);
  return getTier(tierId).prices[intervalId];
}

// Normalized monthly recurring revenue for one subscriber (weekly = price * 52 / 12).
export function monthlyEquivalentCents(tierId, intervalId) {
  const i = getInterval(intervalId);
  return Math.round((priceFor(tierId, intervalId) * i.perYear) / 12);
}

// Percent a subscriber saves per year by choosing monthly over weekly.
export function monthlySavingsPercent(tierId) {
  const weeklyYear = priceFor(tierId, 'weekly') * 52;
  const monthlyYear = priceFor(tierId, 'monthly') * 12;
  return weeklyYear === 0 ? 0 : Math.round(100 * (1 - monthlyYear / weeklyYear));
}

export function publicCatalog() {
  return {
    brand: 'socleansocial',
    tiers: Object.values(TIERS).map(t => ({ ...t, monthlySavingsPercent: monthlySavingsPercent(t.id) })),
    products: Object.values(PRODUCTS).map(({ files, ...p }) => ({ ...p, fileCount: files ? files.length : 0 })),
    intervals: Object.values(INTERVALS),
    liveBilling: false,
    note: 'Prices are proposals under test. No live checkout is enabled.',
  };
}
