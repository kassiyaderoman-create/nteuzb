import { getStore } from "@netlify/blobs";
import { runJob } from "../lib/sync-jobs.mjs";

export const config = {schedule: "*/30 * * * *"};

export default async function syncNews() {
  const store = getStore({name: "nteuzb-content", consistency: "strong"});
  const status = await runJob(store, "news");
  return new Response(null, {status: status.ok || status.skipped ? 204 : 502});
}
