// SoCleanSocial isolated preview server (zero dependencies). Local only: no external network calls,
// no real payments, no production deploy, and no connection to any existing site or database.
// Run: npm start -> http://localhost:3100
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TestModeBilling } from './billing.js';
import { DevAuth } from './auth.js';
import { publicCatalog, PRODUCTS, getProduct } from './catalog.js';
import { dailyLimit, DailyUsage } from './entitlements.js';
import { parseAttribution } from './utm.js';
import { inspectModel, MAX_UPLOAD_BYTES, PRINTERS } from './meshcheck.js';
import { DBot } from './dbot.js';
import { Marketplace, POLICY, CATEGORIES, LICENSES } from './marketplace.js';
import { CheckinFeed } from './community.js';
import { ServiceDesk } from './services.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web');
const KIT = path.join(ROOT, 'products', 'maker-launch-kit');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.md': 'text/markdown; charset=utf-8', '.csv': 'text/csv; charset=utf-8' };
const PAGES = { '/': 'index.html', '/kit': 'kit.html', '/app': 'app.html' };
const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'cross-origin-opener-policy': 'same-origin',
};
const MAX_JSON = 64 * 1024;
const httpError = (status, message) => Object.assign(new Error(message), { status });

export function createApp({
  now = () => Date.now(), auth = new DevAuth({ now }), billing = new TestModeBilling({ now }),
  adminToken = process.env.SOCLEANSOCIAL_ADMIN_TOKEN || null, testMode = true,
} = {}) {
  if (!billing.acquisition.promos.has('FOUNDINGMAKER')) {
    billing.acquisition.createPromo('FOUNDINGMAKER', { pctOff: 20, maxUses: 50, items: ['maker_launch_kit'] });
  }
  const hasFeature = (uid, f) => billing.hasFeature(uid, f);
  const tierOf = uid => billing.entitlements(uid).tier;
  const usage = new DailyUsage({ now });
  const dbot = new DBot({ now, usage, limitFor: uid => dailyLimit('dbotMessages', tierOf(uid)) });
  const market = new Marketplace({ now, hasFeature });
  const feed = new CheckinFeed({ now });
  const desk = new ServiceDesk({ now, hasFeature });
  const printChecks = []; // metadata only: { userId, sha256, name, format, status, at } (files are never stored)

  const staticFiles = new Map();
  for (const dir of ['', 'assets']) {
    const abs = path.join(WEB, dir);
    if (!fs.existsSync(abs)) continue;
    for (const f of fs.readdirSync(abs)) if (TYPES[path.extname(f)] && !Object.values(PAGES).includes(f)) staticFiles.set(`/${dir ? dir + '/' : ''}${f}`, path.join(abs, f));
  }

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { ...SECURITY_HEADERS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
  // Reads at most `limit` bytes. Oversized bodies are drained (not buffered) so the client still gets a clean 413.
  const readRaw = (req, limit = MAX_JSON) => new Promise((resolve, reject) => {
    if (Number(req.headers['content-length']) > limit) { req.resume(); return reject(httpError(413, 'Request too large')); }
    let size = 0, tooBig = false; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) tooBig = true; else chunks.push(c); });
    req.on('end', () => (tooBig ? reject(httpError(413, 'Request too large')) : resolve(Buffer.concat(chunks))));
    req.on('error', reject);
  });
  const readJson = async req => {
    if (!/^application\/json/.test(req.headers['content-type'] || '')) throw httpError(415, 'Content-Type must be application/json');
    const raw = (await readRaw(req)).toString('utf8');
    try { return raw ? JSON.parse(raw) : {}; } catch { throw httpError(400, 'Invalid JSON'); }
  };
  const userFrom = req => {
    const h = req.headers.authorization || '';
    const id = auth.verify(h.startsWith('Bearer ') ? h.slice(7) : null);
    if (!feed.users.has(id)) throw httpError(401, 'Sign in required');
    return id;
  };
  const requireAdmin = req => { if (!adminToken || req.headers['x-admin-token'] !== adminToken) throw httpError(403, 'Forbidden'); };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    let m;
    try {
      if (req.method === 'GET' && (PAGES[p] || staticFiles.has(p))) {
        const file = PAGES[p] ? path.join(WEB, PAGES[p]) : staticFiles.get(p);
        res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': TYPES[path.extname(file)], 'cache-control': 'no-cache' });
        return fs.createReadStream(file).pipe(res);
      }
      if (!p.startsWith('/api/')) return send(res, 404, { error: 'Not found' });

      // ---------- public ----------
      if (req.method === 'GET' && p === '/api/health') return send(res, 200, { ok: true, brand: 'socleansocial', testMode, liveBilling: false });
      if (req.method === 'GET' && p === '/api/catalog') return send(res, 200, publicCatalog());
      if (req.method === 'GET' && p === '/api/printers') return send(res, 200, { printers: Object.values(PRINTERS), maxUploadBytes: MAX_UPLOAD_BYTES, formats: ['stl', '3mf'] });
      if (req.method === 'GET' && p === '/api/marketplace/policy') return send(res, 200, { policy: POLICY, categories: CATEGORIES, licenses: LICENSES });
      if (req.method === 'GET' && p === '/api/marketplace/listings') return send(res, 200, { listings: market.publicListings(), checkoutEnabled: POLICY.checkoutEnabled });

      if (req.method === 'POST' && p === '/api/auth/dev-login') {
        const s = auth.signIn(await readJson(req));
        feed.registerUser({ id: s.userId, displayName: s.displayName });
        return send(res, 201, { token: s.token, user: { id: s.userId, displayName: s.displayName }, devOnly: true });
      }
      if (req.method === 'POST' && p === '/api/webhooks/billing') {
        const raw = (await readRaw(req)).toString('utf8');
        return send(res, 200, billing.receiveWebhook(raw, String(req.headers['x-socleansocial-signature'] || '')));
      }

      // ---------- admin (owner only, token from env) ----------
      if (p.startsWith('/api/admin/')) {
        requireAdmin(req);
        if (req.method === 'GET' && p === '/api/admin/metrics') {
          return send(res, 200, {
            ...billing.metrics(), services: desk.metrics(), marketplace: market.counts(),
            printChecks: printChecks.length, dbotMessages: dbot.messages, signedInTestUsers: feed.users.size,
            feedPosts: feed.posts.size, openReports: feed.reportQueue().length,
          });
        }
        if (req.method === 'GET' && p === '/api/admin/queue') return send(res, 200, { listings: market.pending(), reports: feed.reportQueue(), services: [...desk.requests.values()] });
        if ((m = p.match(/^\/api\/admin\/listings\/([\w-]+)\/review$/)) && req.method === 'POST') return send(res, 200, { listing: market.review(m[1], await readJson(req)) });
        if ((m = p.match(/^\/api\/admin\/posts\/([\w-]+)\/moderate$/)) && req.method === 'POST') return send(res, 200, { post: feed.moderate(m[1], (await readJson(req)).action) });
        if ((m = p.match(/^\/api\/admin\/services\/([\w-]+)\/status$/)) && req.method === 'POST') return send(res, 200, { request: desk.setStatus(m[1], (await readJson(req)).status) });
        return send(res, 404, { error: 'Not found' });
      }

      // ---------- everything below requires sign-in ----------
      const uid = userFrom(req);

      if (req.method === 'GET' && p === '/api/me') {
        const tier = tierOf(uid);
        return send(res, 200, {
          user: feed.users.get(uid), entitlements: billing.entitlements(uid), referralCode: billing.acquisition.referralCodeFor(uid),
          blocked: feed.blockedUsers(uid), dbot: dbot.status(uid),
          printChecks: { limit: dailyLimit('printChecks', tier), remainingToday: Math.max(0, dailyLimit('printChecks', tier) - usage.used('printChecks', uid)) },
          printForMeInterest: desk.interest.has(uid),
        });
      }

      if (req.method === 'POST' && p === '/api/print-check') {
        if (!/^application\/octet-stream/.test(req.headers['content-type'] || '')) throw httpError(415, 'Upload the file as application/octet-stream');
        const name = String(url.searchParams.get('name') || '');
        const buf = await readRaw(req, MAX_UPLOAD_BYTES);
        const quota = usage.consume('printChecks', uid, dailyLimit('printChecks', tierOf(uid)));
        const report = inspectModel(buf, name, { printer: url.searchParams.get('printer') || undefined });
        printChecks.push({ userId: uid, sha256: report.file.sha256, name: report.file.name, format: report.file.format, status: report.status, at: new Date(now()).toISOString() });
        return send(res, 200, { report, remainingToday: quota.remaining });
      }
      if (req.method === 'GET' && p === '/api/print-checks') return send(res, 200, { checks: printChecks.filter(c => c.userId === uid).map(({ userId, ...c }) => c) });

      if (req.method === 'GET' && p === '/api/dbot/status') return send(res, 200, dbot.status(uid));
      if (req.method === 'POST' && p === '/api/dbot/message') return send(res, 200, dbot.reply(uid, (await readJson(req)).text));
      if (req.method === 'POST' && p === '/api/dbot/consent') return send(res, 200, { consent: dbot.setConsent(uid, (await readJson(req)).readAloud) });

      if (p === '/api/feed' && req.method === 'GET') return send(res, 200, { posts: feed.list(uid) });
      if (p === '/api/feed' && req.method === 'POST') return send(res, 201, { post: feed.post(uid, await readJson(req)) });
      if ((m = p.match(/^\/api\/feed\/([\w-]+)\/(cheer|report)$/)) && req.method === 'POST') {
        if (m[2] === 'cheer') return send(res, 200, feed.cheer(uid, m[1]));
        return send(res, 201, feed.report(uid, m[1], (await readJson(req)).reason));
      }
      if (p === '/api/blocks' && req.method === 'POST') return send(res, 200, feed.block(uid, (await readJson(req)).targetId));
      if ((m = p.match(/^\/api\/blocks\/([\w-]+)$/)) && req.method === 'DELETE') return send(res, 200, feed.unblock(uid, m[1]));

      if (p === '/api/checkout' && req.method === 'POST') {
        const b = await readJson(req);
        const item = b.productId ? { productId: b.productId } : { tier: b.tier, interval: b.interval };
        const utm = b.landingUrl ? parseAttribution(b.landingUrl) : undefined;
        return send(res, 201, { session: billing.createCheckout(uid, item, { promoCode: b.promoCode || undefined, referralCode: b.referralCode || undefined, utm }), testMode: true });
      }
      if (p === '/api/test-mode/simulate' && req.method === 'POST') {
        if (!testMode) throw httpError(404, 'Not found');
        const { sessionId, outcome } = await readJson(req);
        const s = billing.sessions.get(sessionId);
        if (!s || s.customerId !== uid) throw httpError(404, 'Session not found');
        const type = { succeeded: 'checkout.session.completed', failed: 'checkout.session.payment_failed',
          canceled: 'checkout.session.canceled', refunded: 'charge.refunded' }[outcome];
        if (!type) throw httpError(400, 'outcome must be succeeded, failed, canceled or refunded');
        const d = billing.buildDelivery(type, { sessionId });
        const result = billing.receiveWebhook(d.payload, d.signature);
        if (result.action === 'revoked' && s.productId && PRODUCTS[s.productId].kind === 'service') desk.cancelForRefund(uid, s.productId);
        return send(res, 200, { result, entitlements: billing.entitlements(uid), testMode: true });
      }
      if (p === '/api/subscription/cancel' && req.method === 'POST') return send(res, 200, billing.cancelSubscription(uid));
      if (p === '/api/subscription/resume' && req.method === 'POST') return send(res, 200, billing.resumeSubscription(uid));
      if (p === '/api/entitlements' && req.method === 'GET') return send(res, 200, billing.entitlements(uid));

      if ((m = p.match(/^\/api\/downloads\/maker-launch-kit\/([\w.-]+)$/)) && req.method === 'GET') {
        if (!billing.hasFeature(uid, 'download.maker_launch_kit')) throw httpError(403, 'Purchase the Maker Launch Kit to download this file');
        const name = m[1];
        if (!PRODUCTS.maker_launch_kit.files.includes(name)) throw httpError(404, 'File not found');
        res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': TYPES[path.extname(name)] || 'application/octet-stream',
          'content-disposition': `attachment; filename="socleansocial-${name}"`, 'cache-control': 'private, no-store' });
        return fs.createReadStream(path.join(KIT, name)).pipe(res);
      }

      if (p === '/api/services/requests' && req.method === 'GET') return send(res, 200, { requests: desk.mine(uid) });
      if (p === '/api/services/requests' && req.method === 'POST') {
        const b = await readJson(req);
        getProduct(b.productId);
        return send(res, 201, { request: desk.request(uid, b.productId, b) });
      }
      if (p === '/api/print-for-me/interest' && req.method === 'POST') return send(res, 200, { interest: desk.registerInterest(uid, await readJson(req)), charged: false });

      if (p === '/api/marketplace/mine' && req.method === 'GET') return send(res, 200, { listings: market.mine(uid) });
      if (p === '/api/marketplace/listings' && req.method === 'POST') return send(res, 201, { listing: market.submit(uid, await readJson(req)) });
      if ((m = p.match(/^\/api\/marketplace\/listings\/([\w-]+)\/(withdraw|purchase)$/)) && req.method === 'POST') {
        if (m[2] === 'withdraw') return send(res, 200, { listing: market.withdraw(uid, m[1]) });
        market.purchase();
      }
      return send(res, 404, { error: 'Not found' });
    } catch (e) {
      const status = e.status || 500;
      if (status === 500) console.error(e);
      const headers = e.retryAfterMs ? { 'retry-after': String(Math.ceil(e.retryAfterMs / 1000)) } : {};
      return send(res, status, { error: status === 500 ? 'Internal error' : e.message, retryAfterMs: e.retryAfterMs, feature: e.feature }, headers);
    }
  });
  server.services = { billing, auth, dbot, market, feed, desk, usage, printChecks };
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3100;
  createApp().listen(port, '127.0.0.1', () => console.log(`SoCleanSocial preview (TEST MODE, local only): http://localhost:${port}`));
}
