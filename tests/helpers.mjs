import { createHash, createHmac } from "node:crypto";

export function memoryBucket() {
  const store = new Map();
  return {
    store,
    async list({prefix}) { return {objects: [...store.keys()].filter(k => k.startsWith(prefix)).map(key => ({key})), truncated: false}; },
    async get(key) { return store.has(key) ? {json: async () => JSON.parse(store.get(key))} : null; },
    async put(key, value) { store.set(key, typeof value === "string" ? value : JSON.stringify(value)); },
    async delete(key) { store.delete(key); },
  };
}

// Netlify Blobs-like store used by sync-jobs (get with {type:"json"}, setJSON, delete).
export function memoryStore() {
  const data = new Map();
  return {
    data,
    async get(key) { return data.has(key) ? structuredClone(data.get(key)) : null; },
    async setJSON(key, value) { data.set(key, structuredClone(value)); },
    async delete(key) { data.delete(key); },
  };
}

export function signedRequest(url, {method = "GET", body = "", secret, timestamp = Date.now()} = {}) {
  const parsed = new URL(url);
  const message = method + "\n" + parsed.pathname + parsed.search + "\n" + timestamp + "\n" + createHash("sha256").update(body).digest("hex");
  const signature = createHmac("sha256", secret).update(message).digest("hex");
  return new Request(url, {method, body: method === "GET" ? undefined : body,
    headers: {"x-content-timestamp": String(timestamp), "x-content-signature": signature, "content-type": "application/json"}});
}
