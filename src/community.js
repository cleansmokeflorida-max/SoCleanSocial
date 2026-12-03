// SOFACTS check-ins: a small, kind, text-first community feed ("How are you doing?" and maker showcases).
// Encouragement only (a "cheer", no dislikes). Block, report and moderation are free for everyone.
// Three reports from different people hide a post until an admin reviews it.
import crypto from 'node:crypto';
import { RateLimiter } from './ratelimit.js';

export const MAX_POST_CHARS = 500;
export const AUTO_HIDE_REPORTERS = 3;
export const REPORT_REASONS = Object.freeze(['spam', 'harassment', 'hate', 'self_harm', 'medical_misinformation', 'other']);
export const CRISIS_NOTE = 'If someone may be in danger, call or text 988 in the US (Suicide & Crisis Lifeline) or your local emergency number.';

const bad = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const sanitize = s => String(s ?? '').replace(/[\u0000-\u0008\u000B-\u001F\u007F‪-‮⁦-⁩]/g, '').replace(/\n{3,}/g, '\n\n').trim();

export class CheckinFeed {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now;
    this.users = new Map();  // id -> { id, displayName }
    this.posts = new Map();  // id -> post
    this.blocks = new Map(); // userId -> Set(blockedId)
    this.limiter = new RateLimiter({ limit: 5, windowMs: 10 * 60e3, now });
  }

  registerUser({ id, displayName }) { this.users.set(id, { id, displayName }); }
  #requireUser(id) { if (!this.users.has(id)) throw bad(401, 'Sign in required'); }
  #blocked(viewer, author) { return this.blocks.get(viewer)?.has(author) || false; }

  post(authorId, { body, kind = 'checkin' } = {}) {
    this.#requireUser(authorId);
    if (!['checkin', 'showcase'].includes(kind)) throw bad(400, 'kind must be checkin or showcase');
    const text = sanitize(body);
    if (!text) throw bad(400, 'Write something first');
    if (text.length > MAX_POST_CHARS) throw bad(400, `Posts are limited to ${MAX_POST_CHARS} characters`);
    const recent = [...this.posts.values()].find(p => p.authorId === authorId && this.now() - p.at < 60e3 && p.body.toLowerCase() === text.toLowerCase());
    if (recent) throw bad(429, 'Duplicate post', { retryAfterMs: 60e3 - (this.now() - recent.at) });
    const rl = this.limiter.hit(authorId);
    if (!rl.allowed) throw bad(429, 'You are posting quickly. Please wait a moment.', { retryAfterMs: rl.retryAfterMs });
    const p = { id: `pst_${crypto.randomBytes(8).toString('base64url')}`, authorId, kind, body: text, at: this.now(), cheers: new Set(), reporters: new Map(), hidden: false, removed: false };
    this.posts.set(p.id, p);
    return this.#view(p, authorId);
  }

  #view(p, viewer) {
    return {
      id: p.id, kind: p.kind, body: p.removed ? null : p.body, at: new Date(p.at).toISOString(),
      author: { id: p.authorId, displayName: this.users.get(p.authorId)?.displayName || 'Member' },
      cheers: p.cheers.size, cheeredByMe: p.cheers.has(viewer), mine: p.authorId === viewer,
      hiddenPendingReview: p.hidden, removed: p.removed,
    };
  }

  list(viewerId, { admin = false, limit = 50 } = {}) {
    return [...this.posts.values()]
      .filter(p => admin || (!p.removed && (!p.hidden || p.authorId === viewerId) && !this.#blocked(viewerId, p.authorId)))
      .sort((a, b) => b.at - a.at).slice(0, Math.min(limit, 100))
      .map(p => this.#view(p, viewerId));
  }

  cheer(userId, postId) {
    this.#requireUser(userId);
    const p = this.posts.get(postId);
    if (!p || p.removed) throw bad(404, 'Post not found');
    if (p.cheers.has(userId)) p.cheers.delete(userId); else p.cheers.add(userId);
    return { cheers: p.cheers.size, cheeredByMe: p.cheers.has(userId) };
  }

  report(userId, postId, reason) {
    this.#requireUser(userId);
    const p = this.posts.get(postId);
    if (!p || p.removed) throw bad(404, 'Post not found');
    if (p.authorId === userId) throw bad(400, 'You cannot report your own post');
    if (!REPORT_REASONS.includes(reason)) throw bad(400, `reason must be one of: ${REPORT_REASONS.join(', ')}`);
    if (p.reporters.has(userId)) throw bad(409, 'You already reported this post');
    p.reporters.set(userId, { reason, at: this.now() });
    if (p.reporters.size >= AUTO_HIDE_REPORTERS) p.hidden = true;
    return { received: true, hiddenPendingReview: p.hidden, ...(reason === 'self_harm' ? { crisisNote: CRISIS_NOTE } : {}) };
  }

  block(userId, targetId) {
    this.#requireUser(userId);
    if (userId === targetId) throw bad(400, 'You cannot block yourself');
    if (!this.users.has(targetId)) throw bad(404, 'Member not found');
    if (!this.blocks.has(userId)) this.blocks.set(userId, new Set());
    this.blocks.get(userId).add(targetId);
    return { blocked: [...this.blocks.get(userId)] };
  }

  unblock(userId, targetId) {
    this.blocks.get(userId)?.delete(targetId);
    return { blocked: [...(this.blocks.get(userId) || [])] };
  }

  blockedUsers(userId) { return [...(this.blocks.get(userId) || [])]; }

  // Admin moderation (behind the admin token in the server).
  moderate(postId, action) {
    const p = this.posts.get(postId);
    if (!p) throw bad(404, 'Post not found');
    if (action === 'remove') { p.removed = true; p.hidden = false; }
    else if (action === 'restore') { p.hidden = false; p.removed = false; p.reporters.clear(); }
    else throw bad(400, 'action must be remove or restore');
    return this.#view(p, null);
  }

  reportQueue() {
    return [...this.posts.values()].filter(p => p.reporters.size > 0 && !p.removed)
      .map(p => ({ ...this.#view(p, null), body: p.body, reports: [...p.reporters.values()].map(r => r.reason) }));
  }
}
