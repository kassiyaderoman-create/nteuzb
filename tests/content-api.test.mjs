import { test } from "node:test";
import assert from "node:assert/strict";
import { memoryBucket, signedRequest } from "./helpers.mjs";

const { default: worker, verifyContentSignature } = await import(new URL("../dist/server/index.js", import.meta.url));
const secret = "s".repeat(40);
const origin = "https://nteuzb.example";
const id = "0d6f6c55-5a4c-4c8e-9a3a-0e6f2b0f1a11";

function env(bucket = memoryBucket()) {
  return {BUCKET: bucket, netlify: true, NTE_ADMIN_PASSWORD: "p".repeat(24), CONTENT_API_SECRET: secret};
}
const get = async (path, e) => {
  const response = await worker.fetch(new Request(origin + path), e);
  return {status: response.status, body: await response.json(), headers: response.headers};
};

test("public content endpoints return real curated data", async () => {
  const e = env();
  const news = await get("/api/content/v1/news.json", e);
  assert.equal(news.status, 200);
  assert.ok(news.body.items.length >= 17, "curated news archive is exposed");
  assert.match(news.body.items[0].id, /^[a-f0-9]{16}$/);
  const characters = await get("/api/content/v1/catalog/characters.json", e);
  assert.ok(characters.body.items.some(item => item.title === "Adler" && item.url === "/personaj-adler.html"));
  const arcs = await get("/api/content/v1/catalog/arcs.json", e);
  assert.ok(arcs.body.items.length >= 53);
  const game = await get("/api/content/v1/game.json", e);
  assert.ok(game.body.banners.length > 0);
  assert.ok(["active", "upcoming", "ended"].includes(game.body.banners[0].status));
  const missions = await get("/api/content/v1/missions.json", e);
  assert.equal(missions.body.quests.length, 380);
  assert.equal(missions.headers.get("content-type"), "application/json; charset=utf-8");
});

test("promocodes merge admin and Telegram codes without duplicates", async () => {
  const bucket = memoryBucket();
  await bucket.put("promos/" + id, {id, created: "2026-12-01T00:00:00Z", title: "ABC123", url: "https://t.me/nteuzb/1", expiry: "2026-01-01"});
  await bucket.put("feed/telegram", [
    {title: "a", date: "2026-12-01", url: "https://t.me/nteuzb/170", promo: {title: "abc123", expiry: "2099-01-01"}},
    {title: "b", date: "2026-12-02", url: "https://t.me/nteuzb/171", promo: {title: "NEWCODE", expiry: "2099-01-01"}},
  ]);
  const {body} = await get("/api/content/v1/promocodes.json", env(bucket));
  assert.deepEqual(body.items.map(item => item.code), ["ABC123", "NEWCODE"]);
  assert.equal(body.items[0].origin, "admin");
  assert.equal(body.items[1].origin, "telegram");
  assert.match(body.today, /^\d{4}-\d{2}-\d{2}$/);
});

test("unknown endpoints and writes without signature are rejected", async () => {
  const e = env();
  assert.equal((await get("/api/content/v1/nope.json", e)).status, 404);
  const post = await worker.fetch(new Request(origin + "/api/content/v1/news.json", {method: "POST"}), e);
  assert.equal(post.status, 405);
  const unsigned = await worker.fetch(new Request(origin + "/api/content/v1/admin/records", {method: "POST", body: "{}"}), e);
  assert.equal(unsigned.status, 401);
  const forged = signedRequest(origin + "/api/content/v1/admin/records", {method: "POST", body: "{}", secret: "w".repeat(40)});
  assert.equal((await worker.fetch(forged, e)).status, 401);
  const stale = signedRequest(origin + "/api/content/v1/admin/records?kind=promos", {secret, timestamp: Date.now() - 10 * 60 * 1000});
  assert.equal((await worker.fetch(stale, e)).status, 401);
  const noSecret = {...e, CONTENT_API_SECRET: undefined};
  assert.equal((await worker.fetch(signedRequest(origin + "/api/content/v1/admin/records?kind=promos", {secret}), noSecret)).status, 401);
});

test("signature covers the query string and body", async () => {
  const request = signedRequest(origin + "/api/content/v1/admin/records?kind=promos", {secret});
  assert.equal(await verifyContentSignature(request, secret, ""), true);
  const tampered = new Request(origin + "/api/content/v1/admin/records?kind=news", {headers: request.headers});
  assert.equal(await verifyContentSignature(tampered, secret, ""), false);
  assert.equal(await verifyContentSignature(request, secret, "x"), false);
});

test("signed write uses the same validation as the HTML admin and is idempotent", async () => {
  const bucket = memoryBucket();
  const e = env(bucket);
  const write = (payload) => worker.fetch(signedRequest(origin + "/api/content/v1/admin/records",
    {method: "POST", body: JSON.stringify(payload), secret}), e).then(async r => ({status: r.status, body: await r.json()}));
  const bad = await write({action: "save", kind: "promos", id, mode: "create", fields: {title: "bad code!", url: "https://t.me/x"}});
  assert.equal(bad.status, 422);
  const insecure = await write({action: "save", kind: "promos", id, mode: "create", fields: {title: "OK1", url: "http://t.me/x"}});
  assert.equal(insecure.status, 422);
  const created = await write({action: "save", kind: "promos", id, mode: "create", fields: {title: "NTEUZB2026", url: "https://t.me/nteuzb/5", expiry: "2099-12-31"}});
  assert.equal(created.status, 200);
  assert.equal(created.body.record.title, "NTEUZB2026");
  const replay = await write({action: "save", kind: "promos", id, mode: "create", fields: {title: "OTHER", url: "https://t.me/nteuzb/5"}});
  assert.equal(replay.body.replayed, true);
  assert.equal(replay.body.record.title, "NTEUZB2026");
  const html = await worker.fetch(new Request(origin + "/promokodlar"), e).then(r => r.text());
  assert.ok(html.includes("NTEUZB2026"), "record written by the API appears on the website");
  const list = await worker.fetch(signedRequest(origin + "/api/content/v1/admin/records?kind=promos", {secret}), e).then(r => r.json());
  assert.equal(list.items.length, 1);
  const missing = await write({action: "save", kind: "promos", id: "9d6f6c55-5a4c-4c8e-9a3a-0e6f2b0f1a11", mode: "update", fields: {title: "X1", url: "https://t.me/a"}});
  assert.equal(missing.status, 404);
  const deleted = await write({action: "delete", kind: "promos", id});
  assert.equal(deleted.body.deleted, true);
  assert.equal(bucket.store.size, 0);
  assert.equal((await write({action: "save", kind: "../etc", id})).status, 400);
});

test("oversized signed bodies are refused", async () => {
  const body = JSON.stringify({pad: "x".repeat(20000)});
  const response = await worker.fetch(signedRequest(origin + "/api/content/v1/admin/records", {method: "POST", body, secret}), env());
  assert.equal(response.status, 413);
});
