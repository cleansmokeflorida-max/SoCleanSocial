// CLEANSMOKE Makers marketplace: a REVIEW QUEUE only. Checkout stays closed.
// The owner brief requires seller rights, review, fulfillment and refund rules, plus owner approval,
// before any marketplace checkout. Creator Pro members submit listings; an admin approves or rejects them.
// This storefront is distinct from SmokeSesh and MEGOSHOWDJ: separate listings, sellers and ledger.
import crypto from 'node:crypto';

export const CHECKOUT_ENABLED = false;
export const CATEGORIES = Object.freeze(['print-ready-models', 'maker-guides', 'templates', 'accessibility-aids-non-medical']);
// Only licences that allow commercial sale. Non-commercial (NC) and no-derivatives (ND) licences are not accepted.
export const LICENSES = Object.freeze({
  'original-all-rights': 'Original work: I own all rights',
  'cc-by-4.0': 'CC BY 4.0 (attribution required)',
  'cc-by-sa-4.0': 'CC BY-SA 4.0 (attribution, share-alike)',
  'cc0-1.0': 'CC0 1.0 (public domain dedication)',
});
const PROHIBITED = [
  [/\b(gun|firearm|receiver|suppressor|silencer|ammo|ammunition|bump stock|switch for glock|auto sear)\b/i, 'Weapons, weapon parts and accessories are not allowed'],
  [/\b(vape|vaporizer|bong|dab rig|grinder for weed|pipe for smoking|rolling tray|cannabis|weed|nicotine|e-?cig)\b/i, 'Smoking, vaping and drug accessories are not allowed'],
  [/\b(casino chips? for cash|real[- ]money (bet|gambl))/i, 'Real-money gambling items are not allowed'],
  [/\b(counterfeit|replica of (a )?brand|knock-?off|bootleg)\b/i, 'Counterfeit or knock-off items are not allowed'],
];
// Claims that need qualified (clinical/engineering) review before a listing can be approved.
const QUALIFIED_REVIEW = /\b(medical|prosthe\w*|orthotic|orthosis|splint|brace|therap\w*|clinical|fda|cures?|treats?|diagnos\w*|pain relief|load[- ]rated|safety[- ]certified|child[- ]safe|food[- ]safe|guaranteed to print)\b/i;

export const POLICY = Object.freeze({
  checkoutEnabled: CHECKOUT_ENABLED,
  status: 'Review queue only. No purchases can be made yet.',
  sellerRequirements: [
    'Creator Pro membership (test mode in this preview).',
    'You confirm you own the design or hold a licence that allows commercial sale (CC BY, CC BY-SA, CC0 or original work).',
    'Attribution is shown on the listing when the licence requires it.',
    'No medical, therapeutic or safety-certification claims without qualified review. No guaranteed print outcomes.',
    'No weapons or weapon parts, smoking, vaping or drug accessories, counterfeit goods or real-money gambling items.',
  ],
  review: 'A person reviews every listing before it appears. Listings with health or safety claims are held for qualified review.',
  fulfillment: 'Digital files are delivered by download after payment. Physical prints are not offered until print-for-me demand, costs and shipping terms are validated and approved.',
  refunds: 'Digital items: refund within 14 days if the file is defective or not as described, and access is removed. Final terms are published before checkout opens.',
  beforeCheckoutOpens: [
    'Seller payouts through a SoCleanSocial payment account (owner-approved).',
    'Published seller agreement, refund policy and takedown (copyright) process.',
    'Tax handling confirmed for digital goods.',
    'Owner approval.',
  ],
});

const bad = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000B-\u001F\u007F‪-‮⁦-⁩]/g, '').trim().slice(0, max + 1);

export class Marketplace {
  /** @param {{ now?: () => number, hasFeature: (userId: string, feature: string) => boolean }} opts */
  constructor({ now = () => Date.now(), hasFeature }) {
    this.now = now; this.hasFeature = hasFeature;
    this.listings = new Map();
  }

  submit(sellerId, input = {}) {
    if (!this.hasFeature(sellerId, 'marketplace.list')) throw bad(402, 'Listing tools are part of Creator Pro', { feature: 'marketplace.list' });
    const title = clean(input.title, 80), description = clean(input.description, 1000);
    if (title.length < 3 || title.length > 80) throw bad(400, 'Title must be 3-80 characters');
    if (description.length < 20 || description.length > 1000) throw bad(400, 'Description must be 20-1000 characters');
    if (!CATEGORIES.includes(input.category)) throw bad(400, 'Choose a listed category');
    if (!LICENSES[input.license]) throw bad(400, 'Choose a licence that allows commercial sale');
    if (input.rightsAttestation !== true) throw bad(400, 'You must confirm you own the design or have the right to sell it');
    if (!Number.isSafeInteger(input.priceCents) || input.priceCents < 0 || input.priceCents > 50_000) throw bad(400, 'Price must be between $0 and $500');
    const attribution = clean(input.attribution, 200);
    if (['cc-by-4.0', 'cc-by-sa-4.0'].includes(input.license) && attribution.length < 3) throw bad(400, 'This licence requires attribution: name the original creator and source');
    const text = `${title} ${description}`;
    for (const [re, reason] of PROHIBITED) if (re.test(text)) throw bad(400, reason);
    const pending = [...this.listings.values()].filter(l => l.sellerId === sellerId && l.status === 'pending_review').length;
    if (pending >= 10) throw bad(429, 'You have 10 listings waiting for review. Please wait for decisions first.');
    const listing = {
      id: `lst_${crypto.randomBytes(8).toString('base64url')}`, sellerId, title, description,
      category: input.category, license: input.license, attribution: attribution || null, priceCents: input.priceCents,
      status: 'pending_review', needsQualifiedReview: QUALIFIED_REVIEW.test(text),
      submittedAt: new Date(this.now()).toISOString(), decidedAt: null, decisionNote: null,
    };
    this.listings.set(listing.id, listing);
    return { ...listing };
  }

  // Admin decision. A listing with health/safety claims needs a recorded qualified-review note to be approved.
  review(listingId, { approve, note, qualifiedReviewer } = {}) {
    const l = this.listings.get(listingId);
    if (!l) throw bad(404, 'Listing not found');
    if (l.status !== 'pending_review') throw bad(409, `Listing is already ${l.status}`);
    if (typeof approve !== 'boolean') throw bad(400, 'approve must be true or false');
    if (approve && l.needsQualifiedReview && !clean(qualifiedReviewer, 120)) {
      throw bad(409, 'This listing makes health or safety claims. Record the qualified reviewer before approving, or ask the seller to remove the claims.');
    }
    l.status = approve ? 'approved' : 'rejected';
    l.decidedAt = new Date(this.now()).toISOString();
    l.decisionNote = clean(note, 300) || null;
    if (approve && l.needsQualifiedReview) l.qualifiedReviewer = clean(qualifiedReviewer, 120);
    return { ...l };
  }

  withdraw(sellerId, listingId) {
    const l = this.listings.get(listingId);
    if (!l || l.sellerId !== sellerId) throw bad(404, 'Listing not found');
    if (l.status === 'withdrawn') throw bad(409, 'Listing is already withdrawn');
    l.status = 'withdrawn';
    return { ...l };
  }

  publicListings() {
    return [...this.listings.values()].filter(l => l.status === 'approved')
      .map(({ sellerId, decisionNote, ...l }) => ({ ...l, licenseLabel: LICENSES[l.license], purchasable: CHECKOUT_ENABLED }));
  }

  mine(sellerId) { return [...this.listings.values()].filter(l => l.sellerId === sellerId).map(l => ({ ...l })); }

  pending() { return [...this.listings.values()].filter(l => l.status === 'pending_review').map(l => ({ ...l })); }

  purchase() {
    throw bad(403, 'Marketplace checkout is not open yet. It needs seller payouts, a published refund policy and owner approval.');
  }

  counts() {
    const out = { pending_review: 0, approved: 0, rejected: 0, withdrawn: 0, needsQualifiedReview: 0 };
    for (const l of this.listings.values()) { out[l.status] += 1; if (l.needsQualifiedReview && l.status === 'pending_review') out.needsQualifiedReview += 1; }
    return out;
  }
}
