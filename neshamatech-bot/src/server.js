import express from 'express';
import crypto from 'node:crypto';
import { verifySignature, extractMessages } from './whatsapp.js';
import { digits } from './config.js';

const OPT_OUT = new Set(['stop', 'unsubscribe', 'הפסק', 'הסר', 'הסרה', 'הפסקה']);
const OPT_IN = new Set(['start', 'התחל']);

const T = {
  he: {
    optedOut: 'הוסרת מהתראות. אפשר להמשיך לשלוח לנו הודעות ואשמח לעזור. כדי לחזור לקבל התראות כתבו: התחל',
    optedIn: 'מעולה, חזרת לקבל התראות מ-NeshamaTech.',
    unsupported: 'קיבלתי את ההודעה, אבל אני יכול לקרוא רק טקסט כרגע. אפשר לכתוב לי במילים?',
    error: 'סליחה, משהו השתבש אצלנו. ניסיתי להעביר את הפנייה לצוות, ונחזור אליך כאן.',
    busy: 'שלחת הרבה הודעות בזמן קצר. נחזור לשוחח עוד מעט.',
    sugYes: 'תודה, רשמנו שאתה/את מעוניין/ת. נעדכן כשיש תשובה מהצד השני. פרטי הקשר נפתחים רק כששני הצדדים מעוניינים.',
    sugNo: 'תודה על התשובה, רשמנו. נמשיך לחפש עבורך.',
    sugDone: 'כבר קיבלנו תשובה להצעה הזאת, תודה.',
    sugUnknown: 'לא מצאתי את ההצעה הזאת. אפשר לענות עליה גם באפליקציה.',
    sugFail: 'לא הצלחנו לשמור את התשובה כרגע. נסו שוב בעוד כמה דקות או דרך האפליקציה.',
    yes: 'מעוניין/ת',
    no: 'לא כרגע',
  },
  en: {
    optedOut: "You won't get notifications from us any more. You can still message us any time. To turn them back on, reply START.",
    optedIn: "Done, notifications from NeshamaTech are back on.",
    unsupported: "I got your message, but I can only read text for now. Could you write it out?",
    error: "Sorry, something went wrong on our side. I've passed this to the team and we'll get back to you here.",
    busy: "You've sent a lot of messages in a short time. We'll pick this up again shortly.",
    sugYes: "Thanks, we've noted that you're interested. We'll let you know when the other side answers. Contact details open only when both sides are interested.",
    sugNo: "Thanks for letting us know. We'll keep looking for you.",
    sugDone: "We already have your answer on this suggestion, thank you.",
    sugUnknown: "I couldn't find that suggestion. You can also answer it in the app.",
    sugFail: "We couldn't save your answer right now. Please try again in a few minutes or use the app.",
    yes: 'Interested',
    no: 'Not now',
  },
};
const tr = (lang) => T[lang === 'en' ? 'en' : 'he'];
const detectLang = (text) => (/[\u0590-\u05FF]/.test(text) ? 'he' : /[A-Za-z]/.test(text) ? 'en' : null);

/** Runs jobs for one phone number strictly in order, different numbers in parallel. */
class KeyedQueue {
  #tails = new Map();
  run(key, fn) {
    const prev = this.#tails.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn).finally(() => {
      if (this.#tails.get(key) === next) this.#tails.delete(key);
    });
    this.#tails.set(key, next);
    return next;
  }
  async idle() {
    while (this.#tails.size) await Promise.allSettled([...this.#tails.values()]);
  }
}

class RateLimiter {
  #hits = new Map();
  constructor({ max, windowMs }) {
    this.max = max;
    this.windowMs = windowMs;
  }
  /** Returns 'ok', 'warn' (first excess message) or 'drop'. */
  check(key, t = Date.now()) {
    const hits = (this.#hits.get(key) ?? []).filter((x) => t - x < this.windowMs);
    hits.push(t);
    this.#hits.set(key, hits);
    if (hits.length <= this.max) return 'ok';
    return hits.length === this.max + 1 ? 'warn' : 'drop';
  }
}

export function createApp({ cfg, db, wa, brain, platform, log = console }) {
  const queue = new KeyedQueue();
  const limiter = new RateLimiter(cfg.rateLimit);
  const isAdmin = (phone) => cfg.adminPhones.includes(phone);

  // ---------- helpers ----------
  async function notifyAdmins(text) {
    for (const admin of cfg.adminPhones) {
      try {
        await wa.sendText(admin, text);
      } catch (err) {
        log.warn?.('admin_notify_failed', { error: err.message });
        const t = cfg.templates.adminAlert;
        if (t) {
          try {
            await wa.sendTemplate(admin, t.name, t.lang, [text]);
          } catch (err2) {
            log.error?.('admin_template_failed', { error: err2.message });
          }
        }
      }
    }
  }

  async function escalate(phone, category, summary) {
    const user = db.getUser(phone);
    const id = db.createEscalation(phone, category, summary);
    db.setHumanUntil(phone, Date.now() + cfg.humanTakeoverHours * 3_600_000);
    await notifyAdmins(
      `New case #${id} [${category}]\n+${phone}${user?.name ? ` (${user.name})` : ''}\n${summary}\n\n` +
        `Reply to them: /reply ${phone} <text>\nHand back to bot: /resume ${phone}`,
    );
    return id;
  }

  const send = async (phone, text) => {
    await wa.sendText(phone, text);
    db.addMessage(phone, 'assistant', text);
  };

  // ---------- admin commands (from ADMIN_PHONES only) ----------
  async function handleAdmin(from, text) {
    const [cmd, arg1, ...rest] = text.trim().split(/\s+/);
    switch (cmd.toLowerCase()) {
      case '/open': {
        const open = db.openEscalations();
        const body = open.length
          ? open.map((e) => `#${e.id} [${e.category}] +${e.phone}: ${e.summary.slice(0, 120)}`).join('\n')
          : 'No open cases.';
        return wa.sendText(from, body);
      }
      case '/reply': {
        const to = digits(arg1);
        const msg = rest.join(' ').trim();
        if (!to || !msg) return wa.sendText(from, 'Usage: /reply <phone> <text>');
        try {
          await wa.sendText(to, msg);
        } catch (err) {
          return wa.sendText(from, `Not delivered: ${err.message}. If more than 24h passed since they wrote, WhatsApp only allows approved templates.`);
        }
        db.touchUser(to, null);
        db.addMessage(to, 'admin', msg);
        db.setHumanUntil(to, Date.now() + cfg.humanTakeoverHours * 3_600_000);
        return wa.sendText(from, `Sent to +${to}.`);
      }
      case '/resume': {
        const to = digits(arg1);
        if (!to) return wa.sendText(from, 'Usage: /resume <phone>');
        db.setHumanUntil(to, 0);
        db.resolveEscalations(to);
        return wa.sendText(from, `Bot resumed for +${to}.`);
      }
      case '/pause': {
        const to = digits(arg1);
        if (!to) return wa.sendText(from, 'Usage: /pause <phone>');
        db.touchUser(to, null);
        db.setHumanUntil(to, Date.now() + cfg.humanTakeoverHours * 3_600_000);
        return wa.sendText(from, `Bot paused for +${to} for ${cfg.humanTakeoverHours}h.`);
      }
      default:
        return wa.sendText(from, 'Commands: /open, /reply <phone> <text>, /resume <phone>, /pause <phone>');
    }
  }

  // ---------- suggestion yes/no buttons ----------
  async function handleSuggestionButton(user, buttonId) {
    const [, answer, id] = buttonId.split(':');
    const sug = id ? db.getSuggestion(id) : null;
    const lang = sug?.lang ?? user.lang;
    const t = tr(lang);
    if (!sug || sug.phone !== user.phone || !['yes', 'no'].includes(answer)) return send(user.phone, t.sugUnknown);
    if (sug.status !== 'sent') return send(user.phone, t.sugDone);
    try {
      const out = await platform.recordSuggestionResponse({ suggestionId: id, phone: user.phone, response: answer });
      if (out?.ok === false) throw new Error('platform rejected');
    } catch (err) {
      log.error?.('suggestion_response_failed', { id, error: err.message });
      return send(user.phone, t.sugFail);
    }
    db.answerSuggestion(id, answer);
    return send(user.phone, answer === 'yes' ? t.sugYes : t.sugNo);
  }

  // ---------- inbound ----------
  async function handleInbound(msg) {
    if (!db.markSeen(msg.id)) return; // duplicate delivery
    const phone = msg.from;
    const user = db.touchUser(phone, msg.name);
    wa.markReadTyping(msg.id);

    if (msg.buttonId?.startsWith('sug:')) return handleSuggestionButton(user, msg.buttonId);

    if (msg.type !== 'text' && !msg.text) {
      return send(phone, tr(user.lang).unsupported);
    }
    const text = (msg.text ?? '').trim();
    if (!text) return;

    if (isAdmin(phone) && text.startsWith('/')) return handleAdmin(phone, text);

    const lang = detectLang(text);
    if (lang && lang !== user.lang) db.setLang(phone, lang);
    const t = tr(lang ?? user.lang);

    const keyword = text.toLowerCase().replace(/[.!\s]+$/g, '');
    if (OPT_OUT.has(keyword)) {
      db.setOptOut(phone, true);
      return send(phone, t.optedOut);
    }
    if (OPT_IN.has(keyword)) {
      db.setOptOut(phone, false);
      return send(phone, t.optedIn);
    }

    db.addMessage(phone, 'user', text);

    // Human has the conversation: stay quiet and forward to the team.
    if (user.human_until > Date.now()) {
      await notifyAdmins(`+${phone}${user.name ? ` (${user.name})` : ''}: ${text}\n\n/reply ${phone} <text>   |   /resume ${phone}`);
      return;
    }

    const verdict = limiter.check(phone);
    if (verdict === 'drop') return;
    if (verdict === 'warn') return send(phone, t.busy);

    try {
      // history() already contains the message we just stored; the brain adds it itself.
      const history = db.history(phone, 21).slice(0, -1);
      const ctx = { db, platform, cfg, escalate };
      const out = await brain.reply({ phone, history, userText: text, ctx });
      if (out.text) return await send(phone, out.text);
      throw new Error(`no reply (${out.reason ?? 'empty'})`);
    } catch (err) {
      log.error?.('reply_failed', { error: err.message });
      const already = db.getUser(phone).human_until > Date.now();
      if (!already) await escalate(phone, 'other', `Bot error while answering: ${err.message}`).catch(() => {});
      await send(phone, t.error).catch(() => {});
    }
  }

  // ---------- http ----------
  const app = express();
  app.disable('x-powered-by');

  app.get('/healthz', (_req, res) => res.json({ ok: true }));

  // Meta webhook verification handshake
  app.get('/webhook', (req, res) => {
    const ok = req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === cfg.wa.verifyToken;
    return ok ? res.status(200).send(String(req.query['hub.challenge'])) : res.sendStatus(403);
  });

  app.post('/webhook', express.raw({ type: '*/*', limit: '1mb' }), (req, res) => {
    if (!verifySignature(req.body, req.get('x-hub-signature-256'), cfg.wa.appSecret)) return res.sendStatus(401);
    res.sendStatus(200); // acknowledge fast; Meta retries on slow responses
    let payload;
    try {
      payload = JSON.parse(req.body.toString('utf8'));
    } catch {
      return;
    }
    for (const m of extractMessages(payload)) {
      queue.run(m.from, () => handleInbound(m)).catch((err) => log.error?.('inbound_failed', { error: err.message }));
    }
  });

  // Internal API for the NeshamaTech platform
  const requireToken = (req, res, next) => {
    const given = Buffer.from(req.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '');
    const want = Buffer.from(cfg.internalApiToken);
    if (given.length === want.length && crypto.timingSafeEqual(given, want)) return next();
    return res.sendStatus(401);
  };
  const api = express.Router();
  api.use(requireToken, express.json({ limit: '100kb' }));

  /**
   * POST /api/suggestions  { suggestionId, phone, lang: 'he'|'en', text }
   * `text` is what the user will read; the platform decides how much it reveals.
   * Inside the 24h window we send interactive buttons, otherwise an approved template.
   */
  api.post('/suggestions', async (req, res) => {
    const { suggestionId, phone: rawPhone, lang = 'he', text } = req.body ?? {};
    const phone = digits(rawPhone);
    if (!/^[\w-]{1,64}$/.test(suggestionId ?? '') || !phone || typeof text !== 'string' || !text.trim() || !['he', 'en'].includes(lang)) {
      return res.status(400).json({ error: 'invalid_body' });
    }
    const user = db.getUser(phone);
    if (user?.opted_out) return res.status(409).json({ error: 'opted_out' });
    if (!db.createSuggestion(suggestionId, phone, lang)) return res.status(200).json({ status: 'duplicate' });

    const t = tr(lang);
    const payloads = [`sug:yes:${suggestionId}`, `sug:no:${suggestionId}`];
    try {
      const windowOpen = user && Date.now() - user.last_inbound_at < 24 * 3_600_000;
      if (windowOpen) {
        await wa.sendButtons(phone, text, [
          { id: payloads[0], title: t.yes },
          { id: payloads[1], title: t.no },
        ]);
      } else {
        const name = cfg.templates.suggestion[lang];
        if (!name) throw new Error(`no suggestion template configured for "${lang}"`);
        await wa.sendTemplate(phone, name, lang, [text], payloads);
      }
    } catch (err) {
      log.error?.('suggestion_send_failed', { suggestionId, error: err.message });
      db.raw.prepare('DELETE FROM suggestions WHERE id = ?').run(suggestionId); // allow a retry
      return res.status(502).json({ error: 'send_failed', detail: err.message });
    }
    return res.status(202).json({ status: 'sent' });
  });

  /**
   * POST /api/notify  { phone, template, lang, params: string[] }
   * Generic business-initiated message (e.g. event reminders). The template must be listed in NOTIFY_TEMPLATES.
   */
  api.post('/notify', async (req, res) => {
    const { phone: rawPhone, template, lang = 'he', params = [] } = req.body ?? {};
    const phone = digits(rawPhone);
    if (!phone || !cfg.templates.notifyAllowed.includes(template) || !Array.isArray(params)) {
      return res.status(400).json({ error: 'invalid_body_or_template_not_allowed' });
    }
    if (db.getUser(phone)?.opted_out) return res.status(409).json({ error: 'opted_out' });
    try {
      await wa.sendTemplate(phone, template, lang, params.map(String));
      return res.status(202).json({ status: 'sent' });
    } catch (err) {
      return res.status(502).json({ error: 'send_failed', detail: err.message });
    }
  });

  app.use('/api', api);

  return { app, handleInbound, idle: () => queue.idle(), notifyAdmins };
}
