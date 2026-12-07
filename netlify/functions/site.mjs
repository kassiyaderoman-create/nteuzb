import { getStore } from "@netlify/blobs";
import worker, { readLimitedBody, verifyContentSignature } from "../../.netlify-site/worker.mjs";
import { jobs, runJob } from "../lib/sync-jobs.mjs";

export const config = {path: [
  "/", "/index.html", "/admin", "/admin/", "/admin.html",
  "/yangiliklar.html", "/videolar.html", "/jamoa.html",
  "/personajlar.html", "/arclar.html", "/katalog.html", "/personaj-:slug.html",
  "/promokodlar", "/promokodlar/", "/promokodlar.html", "/missiya-videolari.json", "/reyting-versiyasi.json",
  "/api/content/v1/*",
], preferStatic: false};
const routes = config.path;

function bucket(store) {
  return {
    async list({prefix}) {
      const {blobs} = await store.list({prefix});
      return {objects: blobs, truncated: false};
    },
    async get(key) {
      const value = await store.get(key, {type: "json"});
      return value === null ? null : {json: async () => value};
    },
    put: (key, value) => store.set(key, value),
    delete: (key) => store.delete(key),
  };
}

const json = (data, status) => new Response(JSON.stringify(data), {
  status, headers: {"content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff"},
});

// Signed manual trigger for the scheduled sync jobs (used by the assistant admin panel).
async function manualSync(request, store, secret) {
  if (request.method !== "POST") return json({error: {code: "method_not_allowed"}}, 405);
  const body = await readLimitedBody(request, 1024);
  if (body === null) return json({error: {code: "too_large"}}, 413);
  if (!(await verifyContentSignature(request, secret, body))) return json({error: {code: "bad_signature"}}, 401);
  let name;
  try { name = JSON.parse(body).job; } catch { return json({error: {code: "bad_json"}}, 400); }
  if (!Object.hasOwn(jobs, name)) return json({error: {code: "bad_job"}}, 400);
  const status = await runJob(store, name, "manual");
  return json(status, status.skipped ? 409 : status.ok ? 200 : 502);
}

export default async function handler(request) {
  const path = new URL(request.url).pathname;
  const content = path.startsWith("/api/content/v1/");
  if (!content && !routes.includes(path) && !/^\/personaj-[a-z0-9-]+\.html$/.test(path)) return new Response("Sahifa topilmadi.", {status: 404});
  const password = process.env.NTE_ADMIN_PASSWORD;
  const contentSecret = process.env.CONTENT_API_SECRET;
  const store = getStore({name: "nteuzb-content", consistency: "strong"});
  if (path === "/api/content/v1/admin/sync") return manualSync(request, store, contentSecret);
  return worker.fetch(request, {
    BUCKET: bucket(store),
    netlify: true,
    NTE_ADMIN_PASSWORD: password?.length >= 24 ? password : undefined,
    CONTENT_API_SECRET: contentSecret?.length >= 32 ? contentSecret : undefined,
  });
}
