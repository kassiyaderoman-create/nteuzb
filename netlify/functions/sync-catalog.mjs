import { getStore } from "@netlify/blobs";
import { runJob } from "../lib/sync-jobs.mjs";

export const config = {schedule: "17 */2 * * *"};

export default async function syncCatalog() {
  const store = getStore({name: "nteuzb-content", consistency: "strong"});
  const status = await runJob(store, "catalog");
  return new Response(null, {status: status.ok || status.skipped ? 204 : 502});
}
