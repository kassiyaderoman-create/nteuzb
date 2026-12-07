// Shared synchronisation jobs. The scheduled functions in netlify/functions
// and the signed manual trigger (/api/content/v1/admin/sync) both run these,
// so there is exactly one implementation of each job.
import { fetchCatalog, fetchCatalogFacts } from "./catalog-feed.mjs";
import { fetchDiscoveryNews, fetchOfficialNews, fetchSteamNews, fetchTelegramNews } from "./news-feeds.mjs";
import seed from "../../worker/catalog-seed.json" with { type: "json" };

const lockMs = 10 * 60 * 1000;

export async function syncNews(store) {
  const feeds = {official: fetchOfficialNews, telegram: fetchTelegramNews, steam: fetchSteamNews, discovery: fetchDiscoveryNews};
  const settled = await Promise.allSettled(Object.entries(feeds).map(async ([name, fetchNews]) => {
    const key = "feed/" + name;
    const [previous, latest] = await Promise.all([store.get(key, {type: "json"}), fetchNews()]);
    const byUrl = new Map([...(previous ?? []), ...latest].map((item) => [item.url, item]));
    const merged = [...byUrl.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 60);
    await store.setJSON(key, merged);
  }));
  const failed = Object.keys(feeds).filter((_, index) => settled[index].status === "rejected");
  if (failed.length) console.error("Yangilik lentasi yangilanmadi:", failed.join(", "));
  return {ok: !failed.length, failed};
}

export async function syncCatalog(store) {
  const kinds = {characters: 20, arcs: 40};
  const results = await Promise.allSettled(Object.entries(kinds).map(async ([kind, minimum]) => {
    const key = "feed/catalog-" + kind;
    const [previous, next] = await Promise.all([store.get(key, {type: "json"}), fetchCatalog(kind)]);
    if (next.length < Math.max(minimum, Math.ceil((previous?.length ?? 0) * 0.8))) {
      throw new Error("Katalog javobi to‘liq ko‘rinmayapti: " + kind);
    }
    await store.setJSON(key, next);
  }));
  const failed = Object.keys(kinds).filter((_, index) => results[index].status === "rejected");
  for (const result of results) {
    if (result.status === "rejected") console.error(result.reason);
  }
  return {ok: !failed.length, failed};
}

export async function syncCatalogFacts(store) {
  const listed = await Promise.all(Object.keys(seed).map(async (kind) => ({
    kind, rows: (await store.get("feed/catalog-" + kind, {type: "json"})) ?? seed[kind],
  })));
  const existing = (await store.get("feed/catalog-facts", {type: "json"})) ?? [];
  const byId = new Map(existing.map((item) => [item.kind + "/" + item.id, item]));
  const now = Date.now();
  const oldest = (candidate) => byId.get(candidate.kind + "/" + candidate.id)?.checked ?? 0;
  const work = listed.flatMap(({kind, rows}) => rows.map(({id}) => ({kind, id})))
    .sort((a, b) => oldest(a) - oldest(b)).slice(0, 8);
  const results = await Promise.allSettled(work.map(async ({kind, id}) => ({
    kind, id, checked: now, ...(await fetchCatalogFacts(kind, id)),
  })));
  let updates = 0;
  const failed = [];
  for (const [index, result] of results.entries()) {
    const {kind, id} = work[index];
    const key = kind + "/" + id;
    if (result.status === "fulfilled") {
      byId.set(key, result.value);
      updates++;
    } else {
      byId.set(key, {...byId.get(key), kind, id, checked: now});
      failed.push(key);
      console.error("Katalog tafsiloti yangilanmadi:", kind, id, result.reason?.message);
    }
  }
  await store.setJSON("feed/catalog-facts", [...byId.values()]);
  return {ok: updates > 0, failed, updates};
}

export const jobs = {"news": syncNews, "catalog": syncCatalog, "catalog-facts": syncCatalogFacts};

// Runs a job with an overlap lock and records its outcome in sync-status/<job>.
// The lock is best effort (Blobs has no compare-and-swap); it stops the
// scheduled run and a manual run from overlapping in normal conditions.
export async function runJob(store, name, trigger = "schedule") {
  const job = jobs[name];
  if (!job) throw new Error("Unknown sync job: " + name);
  const lockKey = "sync-locks/" + name;
  const lock = await store.get(lockKey, {type: "json"});
  if (lock && lock.expires > Date.now()) {
    return {job: name, ok: false, skipped: true, reason: "already_running"};
  }
  await store.setJSON(lockKey, {expires: Date.now() + lockMs, trigger});
  const started = Date.now();
  let outcome;
  try {
    outcome = await job(store);
  } catch (error) {
    outcome = {ok: false, failed: [], error: String(error?.message ?? error).slice(0, 300)};
  } finally {
    await store.delete(lockKey);
  }
  const status = {
    job: name, trigger, ok: outcome.ok, failed: outcome.failed ?? [], error: outcome.error,
    startedAt: new Date(started).toISOString(), durationMs: Date.now() - started,
  };
  const previous = (await store.get("sync-status/" + name, {type: "json"})) ?? {};
  await store.setJSON("sync-status/" + name, {
    ...status, lastSuccessAt: outcome.ok ? status.startedAt : previous.lastSuccessAt ?? null,
  });
  return status;
}
