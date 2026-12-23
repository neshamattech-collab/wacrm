/**
 * Adapter to the NeshamaTech platform (neshamatech.com backend).
 *
 * The endpoints below are a PROPOSED CONTRACT; the platform side has to expose them
 * (see README). When PLATFORM_API_URL is not set the adapter runs in "not connected"
 * mode, so the bot works for FAQ / events / support triage without it.
 */
export class PlatformClient {
  constructor({ baseUrl, token }, fetchImpl = fetch) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.token = token;
    this.fetch = fetchImpl;
  }

  get connected() {
    return Boolean(this.baseUrl);
  }

  async #call(method, path, body) {
    const res = await this.fetch(`${this.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Platform API ${method} ${path} -> ${res.status}`);
    return res.json();
  }

  /**
   * Account status for the WhatsApp sender. Must return ONLY non-sensitive status fields, e.g.
   * { registered, questionnaireCompleted, plan, suggestionsReceived, lastSuggestionAt, pendingSuggestions }
   */
  async getUserStatus(phone) {
    if (!this.connected) return { connected: false };
    const data = await this.#call('GET', `/whatsapp/users/status?phone=${encodeURIComponent(phone)}`);
    return data ? { connected: true, registered: true, ...data } : { connected: true, registered: false };
  }

  /** Record the user's yes/no on a suggestion. Platform decides what happens next (mutual yes etc.). */
  async recordSuggestionResponse({ suggestionId, phone, response }) {
    if (!this.connected) return { ok: true, mock: true };
    const data = await this.#call('POST', '/whatsapp/suggestions/response', { suggestionId, phone, response });
    return data ?? { ok: false };
  }
}
