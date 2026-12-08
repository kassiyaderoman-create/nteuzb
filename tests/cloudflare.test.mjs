import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { signedRequest } from "./helpers.mjs";

const { d1Bucket } = await import("../cloudflare/d1-store.mjs");
const { default: site, isDynamic } = await import("../cloudflare/index.mjs");

// Minimal stand-in for the Cloudflare D1 binding, on Node's built-in SQLite.
function fakeD1() {
  const sqlite = new DatabaseSync(":memory:");
  const statement = (sql, args = []) => ({
    bind: (...values) => statement(sql, values),
    async run() { sqlite.prepare(sql).run(...args); return {success: true}; },
    async all() { return {results: sqlite.prepare(sql).all(...args)}; },
    async first() { return sqlite.prepare(sql).get(...args) ?? null; },
  });
  return {prepare: (sql) => statement(sql)};
}

const secret = "s".repeat(40);
const env = (db = fakeD1()) => ({DB: db, CONTENT_API_SECRET: secret, NTE_ADMIN_PASSWORD: "p".repeat(30),
  ASSETS: {fetch: async (request) => new Response("asset " + new URL(request.url).pathname)}});

test("D1 bucket creates its table on first use and lists by prefix", async () => {
  const bucket = d1Bucket(fakeD1());
  assert.deepEqual((await bucket.list({prefix: "promos/"})).objects, []);
  await bucket.put("promos/a", JSON.stringify({id: "a"}));
  await bucket.put("promos_b/x", "{}");
  await bucket.put("feed/news", [1, 2]);
  assert.deepEqual((await bucket.list({prefix: "promos/"})).objects, [{key: "promos/a"}]);
  assert.deepEqual(await (await bucket.get("feed/news")).json(), [1, 2]);
  await bucket.delete("promos/a");
  assert.equal(await bucket.get("promos/a"), null);
  assert.equal(await d1Bucket(fakeD1()).get("nothing"), null, "a fresh database works too");
});

test("static files go to the assets binding, pages and the Content API to the worker", async () => {
  assert.equal(isDynamic("/olam.html"), false);
  assert.equal(isDynamic("/"), true);
  assert.equal(isDynamic("/personaj-adler.html"), true);
  assert.equal(isDynamic("/api/content/v1/news.json"), true);
  const e = env();
  assert.equal(await (await site.fetch(new Request("https://x.test/olam.html"), e)).text(), "asset /olam.html");
  const home = await site.fetch(new Request("https://x.test/"), e);
  assert.equal(home.status, 200);
  assert.match(home.headers.get("content-type"), /text\/html/);
  const html = await home.text();
  assert.match(html, /<meta property="og:image" content="https:\/\/x\.test\/assets\/hero\.webp">/);
  assert.ok(home.headers.get("content-security-policy"), "security headers kept");
});

test("signed store endpoint reads and writes allowed keys only", async () => {
  const e = env();
  const call = (payload, key = secret) => site.fetch(signedRequest("https://x.test/api/content/v1/admin/store",
    {method: "POST", body: JSON.stringify(payload), secret: key}), e);
  assert.equal((await call({op: "set", key: "feed/news", value: [{url: "https://a"}]})).status, 200);
  assert.deepEqual((await (await call({op: "get", key: "feed/news"})).json()).value, [{url: "https://a"}]);
  assert.deepEqual((await (await call({op: "list", prefix: "feed/"})).json()).keys, ["feed/news"]);
  assert.equal((await call({op: "set", key: "admin-sessions/x", value: {}})).status, 400);
  assert.equal((await call({op: "get", key: "feed/news"}, "w".repeat(40))).status, 401);
  const record = {id: "11111111-1111-4111-8111-111111111111", created: "2026-12-01T00:00:00.000Z", title: "Test"};
  assert.equal((await call({op: "set", key: "promos/" + record.id, value: record})).status, 200);
  const listed = await site.fetch(signedRequest("https://x.test/api/content/v1/admin/records?kind=promos", {secret}), e);
  assert.deepEqual((await listed.json()).items, [record]);
});

test("manual sync without a GitHub token says the jobs run on schedule", async () => {
  const response = await site.fetch(signedRequest("https://x.test/api/content/v1/admin/sync",
    {method: "POST", body: JSON.stringify({job: "news"}), secret}), env());
  assert.equal(response.status, 409);
  assert.equal((await response.json()).skipped, true);
});

test("cron and manual sync start the GitHub workflow when a token is set", async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push([String(url), JSON.parse(init.body)]); return new Response(null, {status: 204}); };
  try {
    const e = {...env(), GITHUB_SYNC_TOKEN: "t", GITHUB_REPOSITORY: "o/r"};
    const waits = [];
    await site.scheduled({}, e, {waitUntil: (p) => waits.push(p)});
    await Promise.all(waits);
    const manual = await site.fetch(signedRequest("https://x.test/api/content/v1/admin/sync",
      {method: "POST", body: JSON.stringify({job: "news"}), secret}), e);
    assert.equal(manual.status, 200);
    assert.deepEqual(calls.map(([url, body]) => [url.endsWith("/repos/o/r/actions/workflows/sync.yml/dispatches"), body.inputs.job]),
      [[true, "scheduled"], [true, "news"]]);
  } finally {
    globalThis.fetch = realFetch;
  }
});
