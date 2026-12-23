# NeshamaTech WhatsApp bot

A WhatsApp assistant for NeshamaTech on the official WhatsApp Business Platform (Cloud API), with Claude answering the conversations.

**v1 does four things**

| Job | How |
|---|---|
| FAQ + sign-up | Answers about how NeshamaTech works, who it is for and prices, from `knowledge/neshamatech.md`, and sends the sign-up link. Hebrew and English. |
| Support triage | Answers simple questions, checks account status (`lookup_my_status`), and hands payment, phone-verification, refund, complaint, job and partnership cases to you with `escalate_to_human`. |
| Events | Reads `knowledge/events.json` (edit it, no restart needed). Records demand for events that do not exist yet ("40+", "Jerusalem"). Event reminders go through `POST /api/notify`. |
| Suggestion alerts + yes/no | Your platform calls `POST /api/suggestions`; the user gets buttons and their tap is sent back to the platform. |

## How a conversation flows

```
WhatsApp user ──► Meta ──► POST /webhook (signature checked) ──► Claude (+ 4 tools) ──► reply
                                                    │
                       escalate_to_human ───────────┴─► alert to ADMIN_PHONES, bot goes quiet for that person
                       you reply from WhatsApp:  /reply <phone> <text>     /resume <phone>     /open
```

Only the plain text of each turn is stored (SQLite, 90 days by default). Messages from people are treated as untrusted, and the bot can never reveal contact details (they open only after a mutual yes, inside the platform).

## 1. WhatsApp account: the part to decide first

You said you have a WhatsApp Business account. If it is the **WhatsApp Business app on a phone**, it is not yet on the Cloud API. Options:

1. **Coexistence** (keep using the app and add the API on the same number). Meta offers this for eligible numbers during "Embedded Signup"; check whether it is offered for your Israeli number.
2. **A new number for the bot** (cleanest; keep your personal Business app number for people who already chat with you).
3. **Migrate the number to the API.** The Business app stops working on that number, so you would answer humans only through this bot's `/reply` commands.

Then in [Meta Business Suite / developers.facebook.com](https://developers.facebook.com):
1. Create an app (type *Business*), add the **WhatsApp** product, connect your WhatsApp Business Account and the number.
2. Create a **System User** and generate a permanent token with `whatsapp_business_messaging` and `whatsapp_business_management` -> `WHATSAPP_TOKEN`.
3. Copy the **Phone number ID** -> `WHATSAPP_PHONE_NUMBER_ID`, and the **App secret** -> `WHATSAPP_APP_SECRET`.
4. Deploy the bot (below), then in WhatsApp > Configuration set the webhook to `https://YOUR-HOST/webhook` with your `WHATSAPP_VERIFY_TOKEN`, and subscribe to the **messages** field.

## 2. Templates to create (WhatsApp Manager > Message templates)

Anything the bot starts itself, more than 24h after the person last wrote, must be an approved template. Create, in category *Utility*:

- `suggestion_he` / `suggestion_en`: body `יש לך הצעה חדשה ב-NeshamaTech: {{1}}` / `You have a new NeshamaTech suggestion: {{1}}`, with **two quick-reply buttons** (`מעוניין/ת` / `לא כרגע`; `Interested` / `Not now`). Put the names in `SUGGESTION_TEMPLATE_HE/EN`.
- Optional `admin_alert`: body `{{1}}`, so you still get alerts when your own 24h window has closed (`ADMIN_ALERT_TEMPLATE`).
- Optional event reminders, for example `event_reminder_he` with `{{1}}`; list the name in `NOTIFY_TEMPLATES`.

Users should have agreed on the platform to receive WhatsApp notifications; the bot honours `STOP` / `הפסק` and refuses to notify opted-out numbers.

## 3. Platform integration (this side still has to be built)

I could not see the NeshamaTech backend, so these are **proposed contracts**; the bot works for FAQ, events and triage without them.

**Platform -> bot** (header `Authorization: Bearer $INTERNAL_API_TOKEN`)

```http
POST /api/suggestions
{ "suggestionId": "sug_123", "phone": "+972521234567", "lang": "he",
  "text": "הצעה חדשה: ... (the platform decides how much to reveal)" }
-> 202 sent | 200 duplicate | 409 opted_out | 502 send_failed

POST /api/notify
{ "phone": "+972521234567", "template": "event_reminder_he", "lang": "he", "params": ["מחר ב-20:00 ברעננה"] }
```

**Bot -> platform** (set `PLATFORM_API_URL`, header `Authorization: Bearer $PLATFORM_API_TOKEN`)

```http
GET  /whatsapp/users/status?phone=972521234567
-> 200 { registered, questionnaireCompleted, plan, suggestionsReceived, lastSuggestionAt, pendingSuggestions }   // non-sensitive only
-> 404 if no account has that phone

POST /whatsapp/suggestions/response
{ "suggestionId": "sug_123", "phone": "972521234567", "response": "yes" | "no" }
-> 200 { "ok": true }
```

Privacy suggestion: send only a teaser such as "A new suggestion is waiting for you" plus a link, rather than the other person's profile text, since WhatsApp messages sit on phones and in backups.

## 4. Run it

```bash
cp .env.example .env     # fill it in
npm install
npm test                 # 24 tests, no network needed
npm run simulate         # chat with the real Claude brain in your terminal (needs ANTHROPIC_API_KEY)
npm start
```

Deploy anywhere with Node 22.13+ and a persistent disk for `DB_PATH` (a `Dockerfile` is included), behind HTTPS. Serve it from a single instance: the rate limiter and per-user ordering are in memory.

## 5. Check before launch

These facts in `knowledge/neshamatech.md` come from NeshamaTech's own published materials; please confirm they are still right: 1,200 NIS / 6 months, 3,000 NIS with mentoring, 59 NIS/month, "first 15 suggestions free", the 5-10 minute sign-up, and the wording about delayed suggestions. Add real upcoming events to `knowledge/events.json` (see `events.example.json`).

Also confirm that WhatsApp's current business terms allow this use. As I understand them, a bot that supports your own service is fine and general-purpose AI assistants are restricted, but terms change.

## Model and cost

Default model is `claude-opus-5-5` at low effort. A typical chat turn is a few thousand input tokens and a short reply. For lower cost set `CLAUDE_MODEL=claude-sonnet-5-5` or `claude-haiku-5-5` and test Hebrew quality with `npm run simulate`. On models that support it the bot opts into the API's server-side refusal fallback.

## Not in v1

Voice notes and images (the bot asks for text), a web dashboard for escalations (use `/open`), per-user daily spend caps, and the platform-side endpoints above.
