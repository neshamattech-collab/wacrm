import { toolDefinitions, runTool } from './tools.js';
import { todayIn } from './events.js';

const MAX_ITERATIONS = 6;
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/**
 * The conversation engine: one Claude call per user message, with a small tool loop.
 * Only plain text turns are persisted between messages (see db.history), so thinking
 * blocks and tool exchanges never need to be replayed across requests.
 */
export class Brain {
  constructor({ client, cfg, systemPrompt, log = console }) {
    this.client = client;
    this.cfg = cfg;
    this.systemPrompt = systemPrompt;
    this.log = log;
  }

  #params(messages) {
    const c = this.cfg.claude;
    const params = {
      model: c.model,
      max_tokens: c.maxTokens,
      // Stable prefix first (tools -> system), so it can be cached across conversations.
      system: [{ type: 'text', text: this.systemPrompt, cache_control: { type: 'ephemeral' } }],
      tools: toolDefinitions,
      output_config: { effort: c.effort },
      messages,
    };
    if (c.fallbacks) {
      params.betas = [FALLBACK_BETA];
      params.fallbacks = 'default';
    }
    return params;
  }

  /**
   * @param {object} a
   * @param {string} a.phone
   * @param {{role:'user'|'assistant', text:string}[]} a.history  prior text turns (oldest first)
   * @param {string} a.userText
   * @param {object} a.ctx  tool context (db, platform, cfg, escalate)
   * @returns {Promise<{text: string|null, reason?: 'refusal'|'exhausted'}>}
   */
  async reply({ phone, history, userText, ctx }) {
    const messages = history.map((m) => ({ role: m.role, content: m.text }));
    messages.push({
      role: 'user',
      content: [
        // Changes every day, so it lives after the cached prefix and outside the system prompt.
        { type: 'text', text: `[Server context] Today (Israel): ${todayIn(this.cfg.timezone)}.` },
        { type: 'text', text: userText },
      ],
    });

    for (let i = 0; i < MAX_ITERATIONS; i++) {
      const res = await this.client.beta.messages.create(this.#params(messages));

      this.log.info?.('claude_usage', {
        in: res.usage?.input_tokens,
        out: res.usage?.output_tokens,
        cache_read: res.usage?.cache_read_input_tokens,
        stop: res.stop_reason,
      });

      if (res.stop_reason === 'refusal') return { text: null, reason: 'refusal' };

      // Append the assistant turn exactly as returned (keeps thinking blocks valid inside this loop).
      messages.push({ role: 'assistant', content: res.content });

      const toolUses = res.content.filter((b) => b.type === 'tool_use');
      if (res.stop_reason === 'tool_use' && toolUses.length) {
        const results = [];
        for (const t of toolUses) {
          try {
            const out = await runTool(t.name, t.input, { ...ctx, phone });
            results.push({ type: 'tool_result', tool_use_id: t.id, content: out });
          } catch (err) {
            this.log.error?.('tool_error', { tool: t.name, error: err.message });
            results.push({ type: 'tool_result', tool_use_id: t.id, is_error: true, content: `Tool failed: ${err.message}` });
          }
        }
        // All results for one assistant turn go back in a single user message.
        messages.push({ role: 'user', content: results });
        continue;
      }

      const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
      return { text: text || null };
    }
    return { text: null, reason: 'exhausted' };
  }
}
