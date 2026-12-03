// SoCleanSocial preview app. Test mode only. All text goes through textContent (no innerHTML).
const $ = id => document.getElementById(id);
const TOKEN_KEY = 'socleansocial_dev_token';
let token = null;
try { token = sessionStorage.getItem(TOKEN_KEY); } catch { /* storage unavailable */ }
const params = new URLSearchParams(location.search);
const sessionsByItem = new Map(); // itemId -> last paid test session id (for refunds)
let catalog = null;
let me = null;
let openCheckout = null;
let readAloudOn = false;

const fmt = cents => `$${(cents / 100).toFixed(2)}`;
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
const setStatus = (id, msg, kind = '') => { const s = $(id); s.textContent = msg; s.className = `status ${kind}`.trim(); };

async function api(path, { method = 'GET', body, raw, contentType } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (raw) headers['content-type'] = contentType || 'application/octet-stream';
  else if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(path, { method, headers, body: raw || (body !== undefined ? JSON.stringify(body) : undefined) });
  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  const data = isJson ? await res.json() : res;
  if (!res.ok) {
    const err = new Error((isJson && data.error) || `Request failed (${res.status})`);
    err.status = res.status; err.retryAfterMs = isJson ? data.retryAfterMs : undefined;
    if (res.status === 401) signOut();
    throw err;
  }
  return data;
}
const explain = e => (e.status === 429 && e.retryAfterMs ? `${e.message}. Try again in about ${Math.ceil(e.retryAfterMs / 60000)} minutes.` : e.message);

function signOut() {
  token = null;
  try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
  $('app').classList.add('hidden'); $('signin').classList.remove('hidden');
}

// ---------- sign-in ----------
$('signin-form').addEventListener('submit', async ev => {
  ev.preventDefault();
  const displayName = $('dn').value.trim();
  if (!displayName) return setStatus('signin-status', 'Enter a display name.', 'error');
  if (!$('age').checked) return setStatus('signin-status', 'You need to be 13 or older to use SoCleanSocial.', 'error');
  try {
    const r = await api('/api/auth/dev-login', { method: 'POST', body: { displayName, ageConfirmed: true } });
    token = r.token;
    try { sessionStorage.setItem(TOKEN_KEY, token); } catch { /* ignore */ }
    await start();
  } catch (e) { setStatus('signin-status', explain(e), 'error'); }
});

async function start() {
  $('signin').classList.add('hidden'); $('app').classList.remove('hidden');
  if (!catalog) catalog = await api('/api/catalog');
  await Promise.all([loadMe(), loadPrinters(), loadFeed(), loadMarket(), loadRequests()]);
  fillBuyOptions();
  const focus = location.hash ? document.querySelector(location.hash) : null;
  if (focus) focus.scrollIntoView();
}

async function loadMe() {
  me = await api('/api/me');
  const ent = me.entitlements;
  const tierName = catalog.tiers.find(t => t.id === ent.tier)?.name || ent.tier;
  $('me-line').textContent = `Signed in as ${me.user.displayName} (test account) · Plan: ${tierName}`;
  $('check-quota').textContent = `${me.printChecks.remainingToday} of ${me.printChecks.limit} checks left today.`;
  $('dbot-quota').textContent = `${me.dbot.remainingToday} of ${me.dbot.dailyLimit} messages left today.`;
  readAloudOn = !!me.dbot.readAloud?.consented;
  $('readaloud').checked = readAloudOn;
  $('ref-code').textContent = me.referralCode;
  renderSubscription(ent);
  renderOwned(ent);
  fillServiceOptions(ent);
  if (me.printForMeInterest) setStatus('pfm-status', 'Thanks, your interest is registered.', 'ok');
}

// ---------- print-file check ----------
async function loadPrinters() {
  const r = await api('/api/printers');
  const sel = $('printer'); sel.replaceChildren();
  for (const p of r.printers) { const o = el('option', p.label); o.value = p.id; sel.append(o); }
  $('check-form').dataset.max = String(r.maxUploadBytes);
}

$('check-form').addEventListener('submit', async ev => {
  ev.preventDefault();
  const f = $('file').files[0];
  if (!f) return setStatus('check-status', 'Choose an STL or 3MF file first.', 'error');
  if (f.size > Number($('check-form').dataset.max)) return setStatus('check-status', 'That file is over 15 MB. Try exporting with fewer triangles.', 'error');
  setStatus('check-status', 'Checking…');
  try {
    const buf = await f.arrayBuffer();
    const q = new URLSearchParams({ name: f.name, printer: $('printer').value });
    const r = await api(`/api/print-check?${q}`, { method: 'POST', raw: buf });
    renderReport(r.report);
    setStatus('check-status', `Done. ${r.remainingToday} checks left today.`, 'ok');
    $('check-quota').textContent = `${r.remainingToday} of ${me.printChecks.limit} checks left today.`;
  } catch (e) { setStatus('check-status', explain(e), 'error'); }
});

function renderReport(rep) {
  $('report').classList.remove('hidden');
  const badge = $('report-badge');
  const label = { geometry_ok: ['Geometry looks OK', 'ok'], needs_repair: ['Needs repair', 'warn'], too_large: ['Too large for this bed', 'bad'] }[rep.status] || [rep.status, 'warn'];
  badge.textContent = label[0]; badge.className = `badge ${label[1]}`;
  $('report-name').textContent = `${rep.file.name} (${rep.file.format.toUpperCase()})`;
  const dl = $('report-dl'); dl.replaceChildren();
  const rows = [
    ['Triangles', rep.triangles.toLocaleString()],
    ['Size (mm)', rep.sizeMm.map(n => n.toFixed(1)).join(' × ')],
    ['Watertight', rep.watertight ? 'Yes' : 'No'],
    ['Open edges', String(rep.openEdges)],
    ['Non-manifold edges', String(rep.nonManifoldEdges)],
    ['Flipped faces (edges)', String(rep.inconsistentWindingEdges)],
    ['Volume', rep.volumeCm3 == null ? 'Not available (model is not watertight)' : `${rep.volumeCm3} cm³`],
    ['Surface area', `${rep.surfaceAreaCm2} cm²`],
    ['Fits printer bed', rep.printer.fitsAsIs ? `Yes (${rep.printer.label})` : rep.printer.fitsRotated ? `Only if rotated (${rep.printer.label})` : `No (${rep.printer.label})`],
  ];
  for (const [k, v] of rows) dl.append(el('dt', k), el('dd', v));
  const ul = $('report-warnings'); ul.replaceChildren();
  for (const w of [...rep.warnings, ...rep.notes]) ul.append(el('li', w));
  $('report-disclaimer').textContent = rep.disclaimer;
}

// ---------- D-Bot ----------
function addChat(who, text) {
  const li = el('li', text, who === 'me' ? 'me' : 'bot');
  li.prepend(el('span', who === 'me' ? 'You: ' : 'D-Bot: ', 'muted'));
  $('chat').append(li);
  $('chat').scrollTop = $('chat').scrollHeight;
}
async function ask(text) {
  if (!text.trim()) return;
  addChat('me', text);
  try {
    const r = await api('/api/dbot/message', { method: 'POST', body: { text } });
    addChat('bot', r.reply);
    $('dbot-quota').textContent = `${r.remainingToday} messages left today.`;
    if (r.readAloud && readAloudOn && 'speechSynthesis' in window) {
      speechSynthesis.cancel();
      speechSynthesis.speak(new SpeechSynthesisUtterance(r.reply));
    }
    setStatus('dbot-status', '');
  } catch (e) { setStatus('dbot-status', explain(e), 'error'); }
}
$('dbot-form').addEventListener('submit', ev => { ev.preventDefault(); const t = $('dbot-text').value; $('dbot-text').value = ''; ask(t); });
document.querySelectorAll('[data-ask]').forEach(b => b.addEventListener('click', () => ask(b.dataset.ask)));
$('readaloud').addEventListener('change', async () => {
  try {
    const r = await api('/api/dbot/consent', { method: 'POST', body: { readAloud: $('readaloud').checked } });
    readAloudOn = r.consent.readAloud;
    if (!readAloudOn && 'speechSynthesis' in window) speechSynthesis.cancel();
    setStatus('dbot-status', readAloudOn ? `Read-aloud is on (recorded ${new Date(r.consent.at).toLocaleString()}). Uncheck to turn it off.` : 'Read-aloud is off.', 'ok');
    if (readAloudOn && !('speechSynthesis' in window)) setStatus('dbot-status', 'Read-aloud is on, but this browser has no speech voice. Replies stay on screen as text.', 'error');
  } catch (e) { $('readaloud').checked = readAloudOn; setStatus('dbot-status', explain(e), 'error'); }
});

// ---------- check-ins feed ----------
const REASONS = [['spam', 'Spam'], ['harassment', 'Harassment'], ['hate', 'Hate'], ['self_harm', 'Self-harm concern'], ['medical_misinformation', 'Medical misinformation'], ['other', 'Something else']];
async function loadFeed() {
  const r = await api('/api/feed');
  const ul = $('posts'); ul.replaceChildren();
  if (!r.posts.length) ul.append(el('li', 'No check-ins yet. Be the first to share what you are making.', 'muted'));
  for (const p of r.posts) {
    const li = el('li');
    li.append(el('p', `${p.author.displayName} · ${p.kind === 'showcase' ? 'Showcase' : 'Check-in'} · ${new Date(p.at).toLocaleString()}${p.hiddenPendingReview ? ' · hidden while reports are reviewed' : ''}`, 'meta'), el('p', p.body ?? 'Removed by a moderator.'));
    const row = el('div', null, 'row');
    const cheer = el('button', `Cheer (${p.cheers})`, 'btn small'); cheer.type = 'button';
    cheer.setAttribute('aria-pressed', String(!!p.cheeredByMe));
    cheer.addEventListener('click', async () => { try { await api(`/api/feed/${p.id}/cheer`, { method: 'POST' }); loadFeed(); } catch (e) { setStatus('feed-status', explain(e), 'error'); } });
    row.append(cheer);
    if (!p.mine) {
      const sel = el('select'); sel.setAttribute('aria-label', `Reason for reporting the post by ${p.author.displayName}`);
      for (const [v, t] of REASONS) { const o = el('option', t); o.value = v; sel.append(o); }
      const rep = el('button', 'Report', 'btn small'); rep.type = 'button';
      rep.addEventListener('click', async () => {
        try { const x = await api(`/api/feed/${p.id}/report`, { method: 'POST', body: { reason: sel.value } }); setStatus('feed-status', x.crisisNote || 'Thanks. A moderator will review this post.', 'ok'); loadFeed(); }
        catch (e) { setStatus('feed-status', explain(e), 'error'); }
      });
      const blk = el('button', `Block ${p.author.displayName}`, 'btn small'); blk.type = 'button';
      blk.addEventListener('click', async () => { try { await api('/api/blocks', { method: 'POST', body: { targetId: p.author.id } }); setStatus('feed-status', `${p.author.displayName} is blocked. You will not see their posts.`, 'ok'); loadFeed(); } catch (e) { setStatus('feed-status', explain(e), 'error'); } });
      row.append(sel, rep, blk);
    }
    li.append(row); ul.append(li);
  }
}
$('feed-form').addEventListener('submit', async ev => {
  ev.preventDefault();
  try { await api('/api/feed', { method: 'POST', body: { body: $('post-body').value, kind: $('post-kind').value } }); $('post-body').value = ''; setStatus('feed-status', 'Posted.', 'ok'); loadFeed(); }
  catch (e) { setStatus('feed-status', explain(e), 'error'); }
});

// ---------- memberships and purchases ----------
function fillBuyOptions() {
  const sel = $('item'); sel.replaceChildren();
  for (const t of catalog.tiers.filter(t => t.id !== 'free')) {
    for (const i of ['weekly', 'monthly']) { const o = el('option', `${t.name}, ${i}: ${fmt(t.prices[i])} per ${i === 'weekly' ? 'week' : 'month'}`); o.value = `sub:${t.id}:${i}`; sel.append(o); }
  }
  for (const p of catalog.products) { const o = el('option', `${p.name}: ${fmt(p.priceCents)} one-time`); o.value = `product:${p.id}`; sel.append(o); }
  const want = params.get('buy') ? `product:${params.get('buy')}` : params.get('plan') ? `sub:${params.get('plan')}:${params.get('interval') || 'monthly'}` : null;
  if (want && [...sel.options].some(o => o.value === want)) sel.value = want;
}

function renderSubscription(ent) {
  const line = $('sub-line'); const actions = $('sub-actions'); actions.replaceChildren();
  const s = ent.subscription;
  if (!s || !s.entitled) { line.textContent = s?.endReason ? `Your membership ended (${s.endReason.replace(/_/g, ' ')}). You are on the free tier.` : 'You are on the free tier. Free features never expire.'; return; }
  const name = catalog.tiers.find(t => t.id === s.tier)?.name || s.tier;
  const end = new Date(s.currentPeriodEnd).toLocaleDateString();
  line.textContent = s.cancelAtPeriodEnd ? `${name} (${s.interval}) is canceled and stays active until ${end}.` : `${name} (${s.interval}) renews on ${end}. Status: ${s.status.replace(/_/g, ' ')}.`;
  const b = el('button', s.cancelAtPeriodEnd ? 'Keep my membership' : 'Cancel membership', 'btn'); b.type = 'button';
  b.addEventListener('click', async () => {
    try { await api(`/api/subscription/${s.cancelAtPeriodEnd ? 'resume' : 'cancel'}`, { method: 'POST' }); await loadMe(); }
    catch (e) { setStatus('buy-status', explain(e), 'error'); }
  });
  actions.append(b);
}

function renderOwned(ent) {
  const ul = $('owned'); ul.replaceChildren();
  if (!ent.products.length) { ul.append(el('li', 'Nothing yet.', 'muted')); return; }
  for (const id of ent.products) {
    const p = catalog.products.find(x => x.id === id);
    const li = el('li'); li.append(el('strong', p ? p.name : id));
    const row = el('div', null, 'row');
    if (id === 'maker_launch_kit') {
      for (const file of ['README.md', '01-print-prep-checklist.md', '02-project-planner.csv', '02-project-planner.html', '03-licensed-resource-guide.md']) {
        const b = el('button', `Download ${file}`, 'btn small'); b.type = 'button';
        b.addEventListener('click', () => download(file));
        row.append(b);
      }
    } else if (p?.kind === 'service') {
      row.append(el('span', 'Send your details in Technical services below.', 'small muted'));
    }
    const sid = sessionsByItem.get(id);
    if (sid) {
      const r = el('button', 'Request refund (test)', 'btn small'); r.type = 'button';
      r.addEventListener('click', () => simulate(sid, 'refunded'));
      row.append(r);
    }
    li.append(row); ul.append(li);
  }
}

async function download(file) {
  try {
    const res = await api(`/api/downloads/maker-launch-kit/${encodeURIComponent(file)}`);
    const blob = await res.blob();
    const a = el('a'); a.href = URL.createObjectURL(blob); a.download = `socleansocial-${file}`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  } catch (e) { setStatus('buy-status', explain(e), 'error'); }
}

$('buy-form').addEventListener('submit', async ev => {
  ev.preventDefault();
  const [kind, a, b] = $('item').value.split(':');
  const code = $('promo').value.trim();
  const body = kind === 'product' ? { productId: a } : { tier: a, interval: b };
  if (code) body[/^ORBIT-/i.test(code) ? 'referralCode' : 'promoCode'] = code;
  body.landingUrl = location.href;
  try {
    const r = await api('/api/checkout', { method: 'POST', body });
    openCheckout = r.session;
    const off = r.session.amountCents < r.session.listPriceCents ? ` (was ${fmt(r.session.listPriceCents)})` : '';
    $('checkout-line').textContent = `Test checkout for ${r.session.itemId.replace(/_/g, ' ')}: ${fmt(r.session.amountCents)}${off}. No card is needed and nothing is charged.`;
    $('checkout').classList.remove('hidden');
    setStatus('buy-status', '');
  } catch (e) { setStatus('buy-status', explain(e), 'error'); }
});
document.querySelectorAll('[data-outcome]').forEach(b => b.addEventListener('click', () => openCheckout && simulate(openCheckout.id, b.dataset.outcome)));

async function simulate(sessionId, outcome) {
  try {
    const r = await api('/api/test-mode/simulate', { method: 'POST', body: { sessionId, outcome } });
    const msg = {
      granted: 'Payment succeeded (test). Your access is ready.', revoked: 'Refunded (test). Access to that purchase has ended.',
      payment_failed: 'Payment failed (test). Nothing was granted. You can try again.', canceled: 'Checkout canceled. Nothing was charged.',
    }[r.result.action] || `Result: ${r.result.action}${r.result.reason ? ` (${r.result.reason})` : ''}`;
    if (r.result.action === 'granted' && openCheckout) sessionsByItem.set(openCheckout.itemId, openCheckout.id);
    if (outcome !== 'refunded') { $('checkout').classList.add('hidden'); openCheckout = null; }
    setStatus('buy-status', msg, r.result.action === 'granted' || r.result.action === 'canceled' || r.result.action === 'revoked' ? 'ok' : 'error');
    await loadMe(); await loadRequests();
  } catch (e) { setStatus('buy-status', explain(e), 'error'); }
}

// ---------- services ----------
function fillServiceOptions(ent) {
  const sel = $('service'); sel.replaceChildren();
  const owned = catalog.products.filter(p => p.kind === 'service' && ent.products.includes(p.id));
  if (!owned.length) { const o = el('option', 'Buy a service first (Membership and purchases)'); o.value = ''; sel.append(o); sel.disabled = true; return; }
  sel.disabled = false;
  for (const p of owned) { const o = el('option', p.name); o.value = p.id; sel.append(o); }
}
async function loadRequests() {
  const r = await api('/api/services/requests');
  const ul = $('requests'); ul.replaceChildren();
  for (const q of r.requests) ul.append(el('li', `${q.name}: ${q.status.replace(/_/g, ' ')} · due by ${new Date(q.dueBy).toLocaleDateString()}`));
}
$('service-form').addEventListener('submit', async ev => {
  ev.preventDefault();
  if (!$('service').value) return setStatus('service-status', 'Buy a service first.', 'error');
  try { await api('/api/services/requests', { method: 'POST', body: { productId: $('service').value, details: $('service-details').value } }); $('service-details').value = ''; setStatus('service-status', 'Sent. A person will pick this up; you can see the due date below.', 'ok'); loadRequests(); }
  catch (e) { setStatus('service-status', explain(e), 'error'); }
});

// ---------- marketplace ----------
async function loadMarket() {
  const pol = await api('/api/marketplace/policy');
  $('market-policy').textContent = `${pol.policy.status} Creator Pro members can submit listings. Buying is switched off until seller terms, fulfillment and refund rules are approved.`;
  const cat = $('l-cat'); cat.replaceChildren();
  for (const c of pol.categories) { const o = el('option', c.replace(/-/g, ' ')); o.value = c; cat.append(o); }
  const lic = $('l-lic'); lic.replaceChildren();
  for (const [id, l] of Object.entries(pol.licenses)) { const o = el('option', l); o.value = id; lic.append(o); }
  const mine = await api('/api/marketplace/mine');
  const ul = $('my-listings'); ul.replaceChildren();
  if (!mine.listings.length) ul.append(el('li', 'No listings yet.', 'muted'));
  for (const l of mine.listings) ul.append(el('li', `${l.title}: ${l.status.replace(/_/g, ' ')}${l.needsQualifiedReview ? ' · needs a qualified reviewer for its claims' : ''}`));
  const pub = await api('/api/marketplace/listings');
  const pl = $('public-listings'); pl.replaceChildren();
  if (!pub.listings.length) pl.append(el('li', 'No approved listings yet.', 'muted'));
  for (const l of pub.listings) {
    const li = el('li'); li.append(el('span', `${l.title} · ${fmt(l.priceCents)} `));
    const b = el('button', 'Buying not open yet', 'btn small'); b.type = 'button'; b.disabled = true;
    li.append(b); pl.append(li);
  }
}
$('listing-form').addEventListener('submit', async ev => {
  ev.preventDefault();
  const dollars = Number($('l-price').value);
  try {
    await api('/api/marketplace/listings', { method: 'POST', body: {
      title: $('l-title').value, description: $('l-desc').value, category: $('l-cat').value, license: $('l-lic').value,
      attribution: $('l-attr').value || undefined, priceCents: Math.round(dollars * 100), rightsAttestation: $('l-rights').checked,
    } });
    setStatus('listing-status', 'Submitted for review. Nothing is public until a reviewer approves it.', 'ok');
    loadMarket();
  } catch (e) { setStatus('listing-status', e.status === 402 ? 'Listing tools come with Creator Pro. You can try it in test mode under Membership and purchases.' : explain(e), 'error'); }
});

// ---------- print-for-me ----------
$('pfm-form').addEventListener('submit', async ev => {
  ev.preventDefault();
  try { const r = await api('/api/print-for-me/interest', { method: 'POST', body: { material: $('pfm-material').value, notes: $('pfm-notes').value } }); setStatus('pfm-status', r.interest.alreadyRegistered ? 'You already registered interest. Thanks!' : 'Thanks, your interest is registered. Nothing was ordered or charged.', 'ok'); }
  catch (e) { setStatus('pfm-status', explain(e), 'error'); }
});

if (token) start().catch(() => signOut());
