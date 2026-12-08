// Cloudflare Worker entry for nteuzb (replaces netlify/functions/site.mjs).
// - Static files (.netlify-site/public) are served by Workers Static Assets; only the dynamic pages
//   and the Content API reach this code (see run_worker_first in wrangler.jsonc).
// - Storage is Cloudflare D1 (cloudflare/d1-store.mjs) instead of Netlify Blobs.
// - The sync jobs run in GitHub Actions (.github/workflows/sync.yml) and write through the signed
//   /api/content/v1/admin/store endpoint below, because the free Workers plan allows only a few
//   milliseconds of CPU per run — too little for parsing news pages.
import worker, { readLimitedBody, verifyContentSignature } from "../.netlify-site/worker.mjs";
import { d1Bucket } from "./d1-store.mjs";

const dynamic = new Set([
  "/", "/index.html", "/admin", "/admin/", "/admin.html",
  "/yangiliklar.html", "/videolar.html", "/jamoa.html",
  "/personajlar.html", "/arclar.html", "/katalog.html",
  "/promokodlar", "/promokodlar/", "/promokodlar.html", "/missiya-videolari.json", "/reyting-versiyasi.json",
]);
const jobs = ["news", "catalog", "catalog-facts"];
const storeKey = /^(feed|sync-status|sync-locks|promos|videos|missions|links|news|profiles|banners)\/[A-Za-z0-9._-]{1,120}$/;
const storePrefix = /^(feed|sync-status|sync-locks|promos|videos|missions|links|news|profiles|banners)\/$/;
const maxStoreBody = 4 * 1024 * 1024;

const json = (data, status) => new Response(JSON.stringify(data), {
  status, headers: {"content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff"},
});

export const isDynamic = (path) => dynamic.has(path) || path.startsWith("/api/content/v1/") || /^\/personaj-[a-z0-9-]+\.html$/.test(path);

function secrets(env) {
  const password = env.NTE_ADMIN_PASSWORD;
  const content = env.CONTENT_API_SECRET;
  return {
    password: typeof password === "string" && password.length >= 24 ? password : undefined,
    content: typeof content === "string" && content.length >= 32 ? content : undefined,
  };
}

// Raw storage access for the GitHub Actions sync jobs and the one-time move from Netlify.
async function rawStore(request, bucket, secret) {
  if (request.method !== "POST") return json({error: {code: "method_not_allowed"}}, 405);
  const body = await readLimitedBody(request, maxStoreBody);
  if (body === null) return json({error: {code: "too_large"}}, 413);
  if (!(await verifyContentSignature(request, secret, body))) return json({error: {code: "bad_signature"}}, 401);
  let op, key, prefix, value;
  try { ({op, key, prefix, value} = JSON.parse(body)); } catch { return json({error: {code: "bad_json"}}, 400); }
  if (op === "list") {
    if (!storePrefix.test(prefix ?? "")) return json({error: {code: "bad_prefix"}}, 400);
    return json({keys: (await bucket.list({prefix})).objects.map((item) => item.key)}, 200);
  }
  if (!storeKey.test(key ?? "")) return json({error: {code: "bad_key"}}, 400);
  if (op === "get") {
    const entry = await bucket.get(key);
    return json({key, value: entry ? await entry.json() : null}, 200);
  }
  if (op === "set") {
    if (value === undefined) return json({error: {code: "missing_value"}}, 400);
    await bucket.put(key, JSON.stringify(value));
    return json({ok: true}, 200);
  }
  if (op === "delete") {
    await bucket.delete(key);
    return json({ok: true}, 200);
  }
  return json({error: {code: "bad_op"}}, 400);
}

// Starts the GitHub Actions sync workflow (needs GITHUB_SYNC_TOKEN: a fine-grained token with
// "Actions: read and write" on this repository). Used by the admin "run now" button and the cron below,
// because GitHub's own schedule can be delayed by hours.
function dispatchSync(env, job) {
  return fetch(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}/actions/workflows/sync.yml/dispatches`, {
    method: "POST",
    headers: {"authorization": "Bearer " + env.GITHUB_SYNC_TOKEN, "accept": "application/vnd.github+json",
      "user-agent": "nteuzb-site", "content-type": "application/json"},
    body: JSON.stringify({ref: "main", inputs: {job}}),
  });
}

// The assistant admin panel's "run now" button.
async function manualSync(request, env, secret) {
  if (request.method !== "POST") return json({error: {code: "method_not_allowed"}}, 405);
  const body = await readLimitedBody(request, 1024);
  if (body === null) return json({error: {code: "too_large"}}, 413);
  if (!(await verifyContentSignature(request, secret, body))) return json({error: {code: "bad_signature"}}, 401);
  let name;
  try { name = JSON.parse(body).job; } catch { return json({error: {code: "bad_json"}}, 400); }
  if (!jobs.includes(name)) return json({error: {code: "bad_job"}}, 400);
  const started = new Date().toISOString();
  if (!env.GITHUB_SYNC_TOKEN || !env.GITHUB_REPOSITORY) {
    return json({job: name, trigger: "manual", ok: false, skipped: true, reason: "scheduled_only",
      error: "Sinxronlash GitHub Actions jadvali bo‘yicha ishlaydi.", startedAt: started}, 409);
  }
  const response = await dispatchSync(env, name);
  const ok = response.status === 204;
  return json({job: name, trigger: "manual", ok, queued: ok, failed: [], startedAt: started,
    error: ok ? undefined : "GitHub Actions ishga tushmadi (" + response.status + ")."}, ok ? 200 : 502);
}

const escapeAttr = (value) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

// Open Graph tags for the pages the worker renders (the static pages get them at build time),
// so links shared in Telegram show a title, text and picture.
export async function withShareTags(response, url) {
  if (!(response.headers.get("content-type") || "").startsWith("text/html") || url.pathname.startsWith("/admin")) return response;
  const html = await response.text();
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  const init = {status: response.status, statusText: response.statusText, headers};
  if (html.includes('property="og:title"')) return new Response(html, init);
  const title = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? "nteuzb";
  const description = html.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? "";
  const tags = [["og:type", "website"], ["og:site_name", "nteuzb"], ["og:locale", "uz_UZ"], ["og:title", title],
    ["og:description", description], ["og:url", url.origin + url.pathname], ["og:image", url.origin + "/assets/hero.webp"]]
    .map(([property, content]) => `<meta property="${property}" content="${escapeAttr(content)}">`)
    .concat('<meta name="twitter:card" content="summary_large_image">').join("\n");
  return new Response(html.replace("</title>", "</title>\n" + tags), init);
}

export default {
  // Cron Trigger (wrangler.jsonc): every 30 minutes start the "scheduled" sync run in GitHub Actions.
  async scheduled(_event, env, ctx) {
    if (!env.GITHUB_SYNC_TOKEN || !env.GITHUB_REPOSITORY) return;
    ctx.waitUntil(dispatchSync(env, "scheduled").then((response) => {
      if (response.status !== 204) console.error("Sync dispatch failed:", response.status);
    }));
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (!isDynamic(path)) return env.ASSETS.fetch(request);
    const {password, content} = secrets(env);
    const bucket = d1Bucket(env.DB);
    if (path === "/api/content/v1/admin/store") return rawStore(request, bucket, content);
    if (path === "/api/content/v1/admin/sync") return manualSync(request, env, content);
    const response = await worker.fetch(request, {BUCKET: bucket, netlify: true, NTE_ADMIN_PASSWORD: password, CONTENT_API_SECRET: content});
    return withShareTags(response, url);
  },
};
