// D-Bot: SoCleanSocial's accessibility companion, in SCRIPTED mode.
// - Text is the primary interface. Speech is never required.
// - No AI model is connected (none is approved or budgeted). Answers come from a fixed help library,
//   and every reply says so. Swapping in an AI provider later needs owner approval of the compute budget.
// - Read-aloud is opt-in: the browser's own speech synthesis reads replies only after the person turns it on.
//   That consent is recorded server-side with a timestamp and can be withdrawn at any time.
//   D-Bot never records audio. Voice input stays off until consent, privacy and compute are approved.
// - Usage is limited per person per UTC day (see DAILY_LIMITS) and enforced on the server.
import { DailyUsage } from './entitlements.js';

export const MAX_INPUT_CHARS = 500;
export const MODE = 'scripted';

const T = (id, keywords, reply, links = []) => ({ id, keywords, reply, links });

// Order matters: safety topics are checked first.
export const TOPICS = Object.freeze([
  T('crisis', ['suicide', 'kill myself', 'end my life', 'self-harm', 'self harm', 'hurt myself', 'want to die'],
    "I'm really glad you said something. You deserve support from a person right now. In the US you can call or text 988 (Suicide & Crisis Lifeline), any time. If you are in immediate danger, call 911 or your local emergency number. I'm a scripted helper, so please reach out to one of them."),
  T('medical', ['medical', 'prosthetic', 'prosthesis', 'orthotic', 'brace', 'splint', 'therapy', 'clinical', 'fda', 'cure', 'treat my', 'diagnos', 'implant', 'surgical'],
    "I can't give medical advice, and SoCleanSocial doesn't make or approve medical devices. A 3D-printed part is not a substitute for a device prescribed or fitted by a qualified clinician. For anything you'll rely on for health, mobility or safety, talk to your doctor, therapist or prosthetist first. I can still help with general file preparation."),
  T('gambling', ['bet', 'betting', 'casino', 'gamble', 'gambling', 'real money', 'cash prize', 'wager'],
    'Chill$ociety table games are planned as free-to-play with fictional credits only. There is no cash wagering and there are no money prizes. Credits have no cash value and cannot be bought, sold or withdrawn.'),
  T('accessibility', ['accessib', 'text size', 'bigger', 'larger', 'zoom', 'hard to read', 'hard to see', 'font', 'contrast', 'motion', 'animation', 'screen reader', 'dyslexi', 'spacing', 'read aloud', 'voice', 'captions', 'keyboard'],
    'Open the "Accessibility" menu at the top of any page. You can make text larger, turn on high contrast, reduce motion and increase letter spacing. Every setting is free and works without an account. To have my replies read aloud, tick "Read D-Bot replies aloud". Your browser does the speaking, and I never record audio.', [{ href: '#a11y', label: 'Accessibility settings' }]),
  T('check_file', ['check my', 'check a', 'watertight', 'manifold', 'upload', 'is my file', 'holes', 'repair', 'broken mesh', 'fix model'],
    'Use "Check a print file" in the app. Choose an .stl or .3mf file (up to 15 MB) and your printer size. You get a geometry report: size, watertightness, open or non-manifold edges, and whether it fits the build volume. Passing the check does not prove the part will print well or be strong enough for its job. The file is checked in memory and not kept.', [{ href: '/app#check', label: 'Check a print file' }]),
  T('print_prep', ['stl', '3mf', 'slicer', 'orca', 'prusa', 'slice', 'prepare', 'first print', 'how do i print', 'supports', 'orientation', 'infill'],
    'Four steps: 1) export an STL or 3MF in millimeters, 2) run the free file check here, 3) open it in a slicer such as OrcaSlicer or PrusaSlicer and pick your printer and material, 4) preview the layers before printing. The Maker Launch Kit has a printable checklist for each step.', [{ href: '/kit', label: 'Maker Launch Kit' }]),
  T('materials', ['pla', 'petg', 'tpu', 'abs', 'asa', 'material', 'filament', 'resin'],
    'PLA is the easiest to start with. PETG is tougher and handles more heat. TPU is flexible. ABS and ASA need an enclosure and good ventilation. Always follow the filament maker\'s temperatures. Resin printing needs gloves, ventilation and safe disposal.'),
  T('recycle', ['recycl', 'reuse', 'waste', 'failed print', 'scrap'],
    'Keep PLA and PETG scraps separate, and check with your local program before recycling. Most curbside programs do not take printed plastic. Fewer failed prints means less waste: calibrate, run a test piece first, and repair what you can.'),
  T('cancel', ['cancel', 'stop renewing', 'unsubscribe', 'end my plan'],
    'You can cancel any time in the app under "Memberships & purchases". You keep access until the end of the period you already paid for, and nothing renews after that.'),
  T('refund', ['refund', 'money back', 'return'],
    'Digital products such as the Maker Launch Kit can be refunded within 14 days. The download is removed when the refund goes through. A service can be refunded in full before work starts. After that, a refund depends on the stated deliverable. Marketplace refund rules will be published before marketplace checkout opens.'),
  T('memberships', ['price', 'plan', 'membership', 'subscribe', 'subscription', 'weekly', 'monthly', 'maker plus', 'creator pro', 'cost'],
    'Free stays free: file checks, D-Bot help, the check-ins feed and all accessibility settings. Maker Plus ($4.99/week or $16.99/month, proposed) adds the resource library, checklists, saved collections and higher limits. Creator Pro ($9.99/week or $34.99/month, proposed) adds a portfolio, marketplace listing tools and a priority review queue. This preview runs in test mode, so no real payment is taken.', [{ href: '/#memberships', label: 'Compare plans' }]),
  T('marketplace', ['sell', 'seller', 'marketplace', 'listing', 'shop', 'store', 'storefront', 'millionaire market'],
    'Creator Pro members can submit listings for review. You must confirm you own the design or hold a licence that allows selling it. Listings with medical or safety claims are held for qualified review. Weapons and smoking or drug accessories are not allowed. Marketplace checkout is closed until seller payouts, fulfillment and refund rules are approved.', [{ href: '/app#market', label: 'Marketplace rules' }]),
  T('services', ['audit', 'review', 'service', 'print for me', 'print it for me', 'mail it', 'no printer', 'setup session', 'hire'],
    'Proposed services (test mode only): a print-readiness review ($25, human notes on one file), an accessibility quick audit ($149, up to 5 pages) and a creator store setup session ($99, on your own account). Print-for-me is not open yet. You can register interest in the app, and nothing is charged.', [{ href: '/#services', label: 'Services' }]),
  T('privacy', ['privacy', 'my data', 'delete my', 'tracking', 'personal information', 'cookies'],
    'This preview collects no email address or password. Sign-in uses a pseudonymous test identity. Uploaded print files are checked in memory and not stored. Accessibility preferences stay in your own browser.'),
  T('greeting', ['hello', 'hi', 'hey', 'help', 'who are you', 'what can you do', 'start'],
    "Hi, I'm D-Bot, SoCleanSocial's scripted helper. I can explain print-file checks, preparing an STL or 3MF, materials, recycling, accessibility settings, memberships, refunds, the marketplace rules and the services."),
]);

const FALLBACK = "I'm a scripted helper with a fixed set of topics, so I might not understand that yet. Try asking about: checking a print file, preparing an STL or 3MF, materials, accessibility settings, memberships, refunds, the marketplace or services.";

const normalize = s => ` ${s.toLowerCase().replace(/[^a-z0-9$' -]+/g, ' ').replace(/\s+/g, ' ')} `;

export function matchTopic(text) {
  const t = normalize(text);
  for (const topic of TOPICS) {
    // Short keywords (hi, bet) must be whole words; longer ones may match word prefixes (recycl, dyslexi).
    if (topic.keywords.some(k => (k.length <= 4 ? t.includes(` ${k} `) : t.includes(k)))) return topic;
  }
  return null;
}

export class DBot {
  /** @param {{ now?: () => number, limitFor: (userId: string) => number }} opts */
  constructor({ now = () => Date.now(), limitFor, usage } = {}) {
    if (typeof limitFor !== 'function') throw new Error('limitFor is required');
    this.now = now; this.limitFor = limitFor;
    this.usage = usage || new DailyUsage({ now });
    this.consent = new Map(); // userId -> { readAloud: boolean, at: ISO string }
    this.messages = 0;
  }

  status(userId) {
    const limit = this.limitFor(userId);
    return {
      mode: MODE, aiConnected: false, voiceInput: false,
      readAloud: { available: 'browser speech synthesis, opt-in', consented: this.consent.get(userId)?.readAloud === true },
      dailyLimit: limit, remainingToday: Math.max(0, limit - this.usage.used('dbot', userId)),
    };
  }

  setConsent(userId, readAloud) {
    if (typeof readAloud !== 'boolean') throw Object.assign(new Error('readAloud must be true or false'), { status: 400 });
    const rec = { readAloud, at: new Date(this.now()).toISOString() };
    this.consent.set(userId, rec);
    return rec;
  }

  reply(userId, input) {
    const text = String(input ?? '').replace(/[\u0000-\u0008\u000B-\u001F\u007F‪-‮⁦-⁩]/g, '').trim();
    if (!text) throw Object.assign(new Error('Type a question for D-Bot'), { status: 400 });
    if (text.length > MAX_INPUT_CHARS) throw Object.assign(new Error(`Keep questions under ${MAX_INPUT_CHARS} characters`), { status: 400 });
    const quota = this.usage.consume('dbot', userId, this.limitFor(userId));
    this.messages += 1;
    const topic = matchTopic(text);
    return {
      reply: topic ? topic.reply : FALLBACK,
      topic: topic ? topic.id : 'fallback',
      links: topic ? topic.links : [],
      scripted: true,
      readAloud: this.consent.get(userId)?.readAloud === true,
      remainingToday: quota.remaining,
    };
  }
}
