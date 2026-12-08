// Key-value storage for the site on Cloudflare D1 (free plan, no card needed).
// One table, key -> JSON text. It gives the worker the same small bucket interface it had on
// Netlify Blobs (list / get().json() / put / delete), so worker/index.mjs needs no changes.

const schema = "CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated INTEGER NOT NULL)";
const ready = new WeakMap();

async function ensureTable(db) {
  if (!ready.has(db)) ready.set(db, db.prepare(schema).run().catch((error) => { ready.delete(db); throw error; }));
  return ready.get(db);
}

async function query(db, run) {
  try {
    return await run();
  } catch (error) {
    if (!/no such table/i.test(String(error?.message))) throw error;
    await ensureTable(db);
    return run();
  }
}

const likePrefix = (prefix) => prefix.replace(/[\\%_]/g, (char) => "\\" + char) + "%";

const entry = (text) => ({json: async () => JSON.parse(text), text: async () => text});

// Make one bucket per request: list() also reads the values, so the worker's "list, then get each"
// pattern costs one query instead of one per record.
export function d1Bucket(db) {
  const seen = new Map();
  return {
    async list({prefix = ""} = {}) {
      const {results} = await query(db, () => db.prepare("SELECT key, value FROM kv WHERE key LIKE ?1 ESCAPE '\\' ORDER BY key")
        .bind(likePrefix(prefix)).all());
      for (const {key, value} of results) seen.set(key, value);
      return {objects: results.map(({key}) => ({key})), truncated: false};
    },
    async get(key) {
      if (seen.has(key)) return seen.get(key) === null ? null : entry(seen.get(key));
      const row = await query(db, () => db.prepare("SELECT value FROM kv WHERE key = ?1").bind(key).first());
      seen.set(key, row ? row.value : null);
      return row ? entry(row.value) : null;
    },
    async put(key, value) {
      const text = typeof value === "string" ? value : JSON.stringify(value);
      await query(db, () => db.prepare("INSERT INTO kv (key, value, updated) VALUES (?1, ?2, ?3) " +
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated = excluded.updated").bind(key, text, Date.now()).run());
      seen.set(key, text);
    },
    async delete(key) {
      await query(db, () => db.prepare("DELETE FROM kv WHERE key = ?1").bind(key).run());
      seen.set(key, null);
    },
  };
}
