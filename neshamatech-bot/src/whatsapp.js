import crypto from 'node:crypto';

export class WhatsAppError extends Error {
  constructor(message, { status, code, details } = {}) {
    super(message);
    this.name = 'WhatsAppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Verify Meta's X-Hub-Signature-256 header against the raw request body. */
export function verifySignature(rawBody, header, appSecret) {
  if (!header || !header.startsWith('sha256=') || !appSecret) return false;
  const expected = crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const got = header.slice('sha256='.length);
  const a = Buffer.from(expected);
  const b = Buffer.from(got);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Flatten a webhook payload into simple inbound messages.
 * Delivery/read "statuses" are ignored.
 */
export function extractMessages(payload) {
  const out = [];
  for (const entry of payload?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value ?? {};
      const names = new Map((value.contacts ?? []).map((c) => [c.wa_id, c.profile?.name]));
      for (const m of value.messages ?? []) {
        const msg = { id: m.id, from: m.from, name: names.get(m.from) ?? null, type: m.type, text: null, buttonId: null };
        if (m.type === 'text') msg.text = m.text?.body ?? '';
        else if (m.type === 'interactive') {
          const r = m.interactive?.button_reply ?? m.interactive?.list_reply;
          msg.buttonId = r?.id ?? null;
          msg.text = r?.title ?? null;
        } else if (m.type === 'button') {
          // quick-reply button on a template message
          msg.buttonId = m.button?.payload ?? null;
          msg.text = m.button?.text ?? null;
        }
        out.push(msg);
      }
    }
  }
  return out;
}

/** Split long replies on paragraph/sentence boundaries; WhatsApp caps text bodies at 4096 chars. */
export function chunkText(text, max = 3800) {
  if (text.length <= max) return [text];
  const chunks = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n\n', max);
    if (cut < max * 0.5) cut = rest.lastIndexOf('\n', max);
    if (cut < max * 0.5) cut = rest.lastIndexOf(' ', max);
    if (cut < max * 0.5) cut = max;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

export class WhatsAppClient {
  constructor({ token, phoneNumberId, apiVersion, graphBase }, fetchImpl = fetch) {
    this.token = token;
    this.url = `${graphBase}/${apiVersion}/${phoneNumberId}/messages`;
    this.fetch = fetchImpl;
  }

  async #post(body) {
    const res = await this.fetch(this.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', ...body }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = data.error ?? {};
      throw new WhatsAppError(e.message ?? `WhatsApp API ${res.status}`, { status: res.status, code: e.code, details: e.error_data?.details });
    }
    return data;
  }

  async sendText(to, text) {
    let last;
    for (const part of chunkText(text)) {
      last = await this.#post({ to, type: 'text', text: { body: part, preview_url: false } });
    }
    return last;
  }

  /** Up to 3 quick-reply buttons; titles are limited to 20 characters. */
  sendButtons(to, text, buttons) {
    return this.#post({
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text },
        action: {
          buttons: buttons.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title.slice(0, 20) } })),
        },
      },
    });
  }

  /**
   * Template message: the only kind you may send outside the 24h customer-service window.
   * Template body variables cannot contain newlines/tabs, so they are flattened.
   */
  sendTemplate(to, name, lang, bodyParams = [], buttonPayloads = []) {
    const components = [];
    if (bodyParams.length) {
      components.push({
        type: 'body',
        parameters: bodyParams.map((t) => ({ type: 'text', text: String(t).replace(/\s+/g, ' ').trim() })),
      });
    }
    buttonPayloads.forEach((payload, i) =>
      components.push({ type: 'button', sub_type: 'quick_reply', index: String(i), parameters: [{ type: 'payload', payload }] }),
    );
    return this.#post({ to, type: 'template', template: { name, language: { code: lang }, components } });
  }

  /** Marks the inbound message as read and shows the "typing…" indicator. Best effort. */
  async markReadTyping(messageId) {
    try {
      await this.#post({ status: 'read', message_id: messageId, typing_indicator: { type: 'text' } });
    } catch {
      /* cosmetic only */
    }
  }
}
