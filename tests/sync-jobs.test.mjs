import { test } from "node:test";
import assert from "node:assert/strict";
import { memoryStore } from "./helpers.mjs";

const { jobs, runJob } = await import("../netlify/lib/sync-jobs.mjs");

test("runJob records success and last success time", async () => {
  const store = memoryStore();
  jobs.news = async () => ({ok: true, failed: []});
  const status = await runJob(store, "news", "manual");
  assert.equal(status.ok, true);
  const saved = await store.get("sync-status/news");
  assert.equal(saved.trigger, "manual");
  assert.equal(saved.lastSuccessAt, saved.startedAt);
  assert.equal(await store.get("sync-locks/news"), null, "lock released");
});

test("runJob keeps last success when a later run fails", async () => {
  const store = memoryStore();
  jobs.catalog = async () => ({ok: true, failed: []});
  const first = await runJob(store, "catalog");
  jobs.catalog = async () => { throw new Error("source down"); };
  const second = await runJob(store, "catalog");
  assert.equal(second.ok, false);
  assert.equal(second.error, "source down");
  assert.equal((await store.get("sync-status/catalog")).lastSuccessAt, first.startedAt);
  assert.equal(await store.get("sync-locks/catalog"), null);
});

test("runJob refuses to overlap a running job", async () => {
  const store = memoryStore();
  await store.setJSON("sync-locks/news", {expires: Date.now() + 60000});
  let ran = false;
  jobs.news = async () => { ran = true; return {ok: true}; };
  const status = await runJob(store, "news");
  assert.equal(status.skipped, true);
  assert.equal(ran, false);
});

test("unknown jobs throw", async () => {
  await assert.rejects(runJob(memoryStore(), "../x"), /Unknown sync job/);
});
