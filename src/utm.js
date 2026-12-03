// BLACKWELL cross-promotion links: utm_source=<origin brand or channel>, utm_medium=referral,
// utm_campaign=blackwell_<origin brand>_<test>. Links are always visible (no silent redirects),
// labeled with source -> target, and sponsorship/affiliate links carry a disclosure label.
export const BRANDS = Object.freeze(['smokesesh', 'megoshowdj', 'socleansocial']);

const slug = (v, field) => {
  const s = String(v ?? '').toLowerCase().trim();
  if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(s)) throw new Error(`${field} must be a lowercase slug (a-z, 0-9, _ or -)`);
  return s;
};

/**
 * @param {string} targetUrl https URL of the destination landing page (owner-verified)
 * @param {{ originBrand: string, targetBrand: string, source?: string, test: string, content?: string,
 *           relationship?: 'owned'|'sponsored'|'affiliate' }} opts
 */
export function crossPromoLink(targetUrl, { originBrand, targetBrand, source, test, content, relationship = 'owned' }) {
  const url = new URL(targetUrl);
  if (url.protocol !== 'https:') throw new Error('Target URL must use https');
  const origin = slug(originBrand, 'originBrand');
  const target = slug(targetBrand, 'targetBrand');
  if (!BRANDS.includes(origin) || !BRANDS.includes(target)) throw new Error('Unknown BLACKWELL brand');
  if (origin === target) throw new Error('Cross-promotion needs two different brands');
  if (!['owned', 'sponsored', 'affiliate'].includes(relationship)) throw new Error('Unknown relationship');
  url.searchParams.set('utm_source', slug(source || origin, 'source'));
  url.searchParams.set('utm_medium', 'referral');
  url.searchParams.set('utm_campaign', `blackwell_${origin}_${slug(test, 'test')}`);
  if (content) url.searchParams.set('utm_content', slug(content, 'content'));
  const disclosure = relationship === 'sponsored' ? 'Sponsored' : relationship === 'affiliate' ? 'Affiliate link' : null;
  return {
    url: url.toString(),
    label: `${origin} → ${target}`,
    disclosure,
    // A sibling BLACKWELL brand is a related business, so say so in the link text.
    relatedBusinessNotice: `${target} is a separate BLACKWELL business`,
  };
}

// Campaign link for organic posts pointing at SoCleanSocial's own landing pages.
export function campaignLink(landingUrl, { channel, test, content }) {
  const url = new URL(landingUrl);
  url.searchParams.set('utm_source', slug(channel, 'channel'));
  url.searchParams.set('utm_medium', 'referral');
  url.searchParams.set('utm_campaign', `blackwell_socleansocial_${slug(test, 'test')}`);
  if (content) url.searchParams.set('utm_content', slug(content, 'content'));
  return url.toString();
}

export function parseAttribution(urlOrSearch) {
  const params = new URLSearchParams(String(urlOrSearch).includes('?') ? String(urlOrSearch).split('?')[1] : String(urlOrSearch));
  const pick = k => (params.get(k) || '').toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 64) || null;
  return { source: pick('utm_source') || 'direct', medium: pick('utm_medium') || 'none', campaign: pick('utm_campaign'), content: pick('utm_content') };
}
