// Development-only sign-in for the isolated preview. Production uses Supabase Auth in a
// DEDICATED SoCleanSocial project (never the mixed CLEAN SOCIAL project). Tokens are HMAC-signed and expire.
import crypto from 'node:crypto';

export const MIN_AGE = 13; // age-appropriate protection: no accounts for children under 13
const TTL_MS = 12 * 3600e3;
const httpError = (status, message) => Object.assign(new Error(message), { status });

export class DevAuth {
  constructor({ secret = crypto.randomBytes(32).toString('hex'), now = () => Date.now() } = {}) {
    this.#secret = secret; this.now = now;
  }

  #secret;

  #sig(data) { return crypto.createHmac('sha256', this.#secret).update(data).digest('base64url'); }

  // Creates a pseudonymous dev identity. No email, password or personal data is collected.
  signIn({ displayName, ageConfirmed } = {}) {
    if (ageConfirmed !== true) throw httpError(400, `You must confirm you are ${MIN_AGE} or older`);
    const name = String(displayName ?? '').replace(/[\u0000-\u001F\u007F]/g, '').trim();
    if (name.length < 2 || name.length > 32) throw httpError(400, 'Display name must be 2-32 characters');
    const userId = `u_${crypto.randomBytes(9).toString('base64url')}`;
    return { userId, displayName: name, token: this.issue(userId) };
  }

  issue(userId) {
    const body = Buffer.from(JSON.stringify({ sub: userId, iat: this.now(), exp: this.now() + TTL_MS })).toString('base64url');
    return `${body}.${this.#sig(body)}`;
  }

  verify(token) {
    if (typeof token !== 'string' || !token.includes('.')) throw httpError(401, 'Sign in required');
    const [body, sig] = token.split('.');
    const expected = this.#sig(body);
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) throw httpError(401, 'Invalid session');
    let claims;
    try { claims = JSON.parse(Buffer.from(body, 'base64url').toString()); } catch { throw httpError(401, 'Invalid session'); }
    if (!(claims.exp > this.now())) throw httpError(401, 'Session expired');
    return claims.sub;
  }
}
