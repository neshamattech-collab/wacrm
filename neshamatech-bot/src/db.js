import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const now = () => Date.now();

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS users (
      phone TEXT PRIMARY KEY,
      name TEXT,
      lang TEXT,
      opted_out INTEGER NOT NULL DEFAULT 0,
      human_until INTEGER NOT NULL DEFAULT 0,
      last_inbound_at INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone TEXT NOT NULL,
      role TEXT NOT NULL,           -- user | assistant | admin
      text TEXT NOT NULL,
      ts INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS messages_phone_ts ON messages(phone, id);
    CREATE TABLE IF NOT EXISTS seen (id TEXT PRIMARY KEY, ts INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS escalations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone TEXT NOT NULL,
      category TEXT NOT NULL,
      summary TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      created_at INTEGER NOT NULL,
      resolved_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS suggestions (
      id TEXT PRIMARY KEY,
      phone TEXT NOT NULL,
      lang TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'sent',   -- sent | yes | no
      sent_at INTEGER NOT NULL,
      responded_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS interests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone TEXT NOT NULL,
      city TEXT,
      age_range TEXT,
      note TEXT,
      ts INTEGER NOT NULL
    );
  `);

  const q = {
    getUser: db.prepare('SELECT * FROM users WHERE phone = ?'),
    insUser: db.prepare('INSERT OR IGNORE INTO users (phone, name, lang, created_at) VALUES (?, ?, ?, ?)'),
    touchUser: db.prepare('UPDATE users SET last_inbound_at = ?, name = COALESCE(?, name) WHERE phone = ?'),
    setLang: db.prepare('UPDATE users SET lang = ? WHERE phone = ?'),
    setOptOut: db.prepare('UPDATE users SET opted_out = ? WHERE phone = ?'),
    setHuman: db.prepare('UPDATE users SET human_until = ? WHERE phone = ?'),
    addMsg: db.prepare('INSERT INTO messages (phone, role, text, ts) VALUES (?, ?, ?, ?)'),
    hist: db.prepare('SELECT role, text FROM messages WHERE phone = ? ORDER BY id DESC LIMIT ?'),
    seen: db.prepare('INSERT OR IGNORE INTO seen (id, ts) VALUES (?, ?)'),
    addEsc: db.prepare('INSERT INTO escalations (phone, category, summary, created_at) VALUES (?, ?, ?, ?)'),
    openEsc: db.prepare("SELECT * FROM escalations WHERE status = 'open' ORDER BY id"),
    closeEsc: db.prepare("UPDATE escalations SET status = 'resolved', resolved_at = ? WHERE phone = ? AND status = 'open'"),
    getSug: db.prepare('SELECT * FROM suggestions WHERE id = ?'),
    addSug: db.prepare('INSERT OR IGNORE INTO suggestions (id, phone, lang, sent_at) VALUES (?, ?, ?, ?)'),
    setSug: db.prepare("UPDATE suggestions SET status = ?, responded_at = ? WHERE id = ? AND status = 'sent'"),
    addInterest: db.prepare('INSERT INTO interests (phone, city, age_range, note, ts) VALUES (?, ?, ?, ?, ?)'),
    purgeMsgs: db.prepare('DELETE FROM messages WHERE ts < ?'),
    purgeSeen: db.prepare('DELETE FROM seen WHERE ts < ?'),
  };

  return {
    raw: db,
    close: () => db.close(),

    /** Returns true the first time an id is seen (WhatsApp redelivers webhooks). */
    markSeen: (id) => q.seen.run(id, now()).changes === 1,

    getUser: (phone) => q.getUser.get(phone),
    touchUser(phone, name) {
      q.insUser.run(phone, name ?? null, null, now());
      q.touchUser.run(now(), name ?? null, phone);
      return q.getUser.get(phone);
    },
    setLang: (phone, lang) => q.setLang.run(lang, phone),
    setOptOut: (phone, v) => q.setOptOut.run(v ? 1 : 0, phone),
    setHumanUntil: (phone, ts) => q.setHuman.run(ts, phone),

    addMessage: (phone, role, text) => q.addMsg.run(phone, role, text, now()),
    /** Oldest-first list of {role, text}, trimmed so it starts with a user turn. */
    history(phone, limit = 20) {
      const rows = q.hist.all(phone, limit).reverse();
      while (rows.length && rows[0].role !== 'user') rows.shift();
      return rows.map((r) => ({ role: r.role === 'user' ? 'user' : 'assistant', text: r.text }));
    },

    createEscalation: (phone, category, summary) => Number(q.addEsc.run(phone, category, summary, now()).lastInsertRowid),
    openEscalations: () => q.openEsc.all(),
    resolveEscalations: (phone) => q.closeEsc.run(now(), phone).changes,

    getSuggestion: (id) => q.getSug.get(id),
    /** Returns false if this suggestion id was already sent. */
    createSuggestion: (id, phone, lang) => q.addSug.run(id, phone, lang, now()).changes === 1,
    /** Returns false if it was already answered. */
    answerSuggestion: (id, status) => q.setSug.run(status, now(), id).changes === 1,

    addInterest: (phone, city, ageRange, note) => q.addInterest.run(phone, city ?? null, ageRange ?? null, note ?? null, now()),

    purge(retentionDays) {
      const cutoff = now() - retentionDays * 86_400_000;
      q.purgeMsgs.run(cutoff);
      q.purgeSeen.run(now() - 7 * 86_400_000);
    },
  };
}
