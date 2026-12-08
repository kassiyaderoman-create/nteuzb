// Storage client for scripts running outside Cloudflare (GitHub Actions): talks to the site's signed
// /api/content/v1/admin/store endpoint (cloudflare/index.mjs). Same interface the sync jobs expect
// (get(key, {type: "json"}), setJSON, delete), plus list(prefix).
import { createHash, createHmac } from "node:crypto";

export function signedFetch(baseUrl, secret, path, {method = "GET", body = ""} = {}) {
  const url = new URL(path, baseUrl);
  const timestamp = String(Date.now());
  const message = method + "\n" + url.pathname + url.search + "\n" + timestamp + "\n" + createHash("sha256").update(body).digest("hex");
  const signature = createHmac("sha256", secret).update(message).digest("hex");
  return fetch(url, {method, body: method === "GET" ? undefined : body, signal: AbortSignal.timeout(30000),
    headers: {"x-content-timestamp": timestamp, "x-content-signature": signature, "content-type": "application/json"}});
}

export function remoteStore(baseUrl, secret) {
  async function call(payload) {
    const response = await signedFetch(baseUrl, secret, "/api/content/v1/admin/store", {method: "POST", body: JSON.stringify(payload)});
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`store ${payload.op} ${payload.key ?? payload.prefix}: HTTP ${response.status} ${data?.error?.code ?? ""}`);
    return data;
  }
  return {
    async get(key) { return (await call({op: "get", key})).value; },
    async setJSON(key, value) { await call({op: "set", key, value}); },
    async delete(key) { await call({op: "delete", key}); },
    async list(prefix) { return (await call({op: "list", prefix})).keys; },
  };
}

export function settings() {
  const base = process.env.SITE_URL;
  const secret = process.env.CONTENT_API_SECRET;
  if (!base || !secret || secret.length < 32) throw new Error("SITE_URL va CONTENT_API_SECRET kerak.");
  return {base, secret};
}
