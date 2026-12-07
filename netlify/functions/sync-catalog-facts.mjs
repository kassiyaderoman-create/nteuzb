import { getStore } from "@netlify/blobs";
import { runJob } from "../lib/sync-jobs.mjs";

export const config = {schedule: "37 * * * *"};

export default async function syncCatalogFacts() {
  const store = getStore({name: "nteuzb-content", consistency: "strong"});
  const status = await runJob(store, "catalog-facts");
  return new Response(null, {status: status.ok || status.skipped ? 204 : 502});
}
