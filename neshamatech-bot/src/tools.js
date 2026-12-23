import { upcomingEvents } from './events.js';

export const ESCALATION_CATEGORIES = [
  'payment',
  'verification',
  'suggestion_delay',
  'refund',
  'complaint',
  'matchmaker_request',
  'job_inquiry',
  'partnership',
  'distress',
  'other',
];

export const toolDefinitions = [
  {
    name: 'get_upcoming_events',
    description:
      'Returns NeshamaTech events that have not happened yet (date, city, venue, age range, price, registration link). Call this before answering ANY question about events, dates, prices of events or how to register. Returns an empty list when nothing is scheduled.',
    strict: true,
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'lookup_my_status',
    description:
      "Returns the account status of the person you are chatting with (matched by their WhatsApp number): whether they are registered, whether the questionnaire is complete, their plan, and suggestion counts/dates. Use it for questions like 'did my registration go through', 'why haven't I got a suggestion', 'what plan am I on'. It never returns other people's data.",
    strict: true,
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'record_event_interest',
    description:
      'Saves that this person wants an event or service that does not exist yet (for example an evening for ages 40+, or an event in Jerusalem). Use it when they ask for something we do not offer so the team can see demand. Do not promise that it will happen.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        city: { type: 'string', description: 'City or area, or empty string if unknown' },
        age_range: { type: 'string', description: "Age range such as '40-55', or empty string if unknown" },
        note: { type: 'string', description: 'One short sentence describing the request' },
      },
      required: ['city', 'age_range', 'note'],
      additionalProperties: false,
    },
  },
  {
    name: 'escalate_to_human',
    description:
      'Hands the conversation to the NeshamaTech team and pauses the bot for this person. Use it for payment or card problems, phone-verification problems, refund requests, complaints, requests to speak to a matchmaker/Eytan/a human, job or partnership inquiries, anything you cannot answer from your instructions, and any sign of personal distress. After calling it, tell the person (in their language) that the team will get back to them, without promising a time.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        category: { type: 'string', enum: ESCALATION_CATEGORIES },
        summary: {
          type: 'string',
          description: 'Two or three sentences for the team: who is asking, what they need, what has already been tried. No sensitive details beyond what is needed.',
        },
      },
      required: ['category', 'summary'],
      additionalProperties: false,
    },
  },
];

/**
 * Executes a tool. ctx: { phone, db, platform, cfg, escalate(phone, category, summary) }.
 * Returns a string for the tool_result. Throwing marks the result as an error.
 */
export async function runTool(name, input, ctx) {
  switch (name) {
    case 'get_upcoming_events': {
      const events = upcomingEvents(ctx.cfg.eventsFile, ctx.cfg.timezone);
      return JSON.stringify(
        events.length
          ? { events }
          : { events: [], note: 'No upcoming events are scheduled right now. Do not invent any.' },
      );
    }
    case 'lookup_my_status':
      return JSON.stringify(await ctx.platform.getUserStatus(ctx.phone));
    case 'record_event_interest': {
      ctx.db.addInterest(ctx.phone, input.city, input.age_range, input.note);
      return JSON.stringify({ saved: true });
    }
    case 'escalate_to_human': {
      const category = ESCALATION_CATEGORIES.includes(input.category) ? input.category : 'other';
      await ctx.escalate(ctx.phone, category, String(input.summary ?? '').slice(0, 1000));
      return JSON.stringify({ escalated: true, note: 'The team has been notified. The bot is now paused for this person.' });
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
