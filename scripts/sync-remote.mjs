// Runs the site's sync jobs (netlify/lib/sync-jobs.mjs) from GitHub Actions against the Cloudflare site.
// Usage: SITE_URL=https://… CONTENT_API_SECRET=… node scripts/sync-remote.mjs news|catalog|catalog-facts|scheduled
// "scheduled" picks the jobs due at the current time: news every 30 min, catalog-facts hourly, catalog every 2 hours.
import { runJob } from "../netlify/lib/sync-jobs.mjs";
import { remoteStore, settings } from "./remote-store.mjs";

const {base, secret} = settings();
const store = remoteStore(base, secret);
const requested = process.argv[2] ?? "scheduled";

function due(now = new Date()) {
  const jobs = ["news"];
  if (now.getUTCMinutes() < 30) jobs.push("catalog-facts");
  if (now.getUTCMinutes() < 30 && now.getUTCHours() % 2 === 0) jobs.push("catalog");
  return jobs;
}

const names = requested === "scheduled" ? due() : [requested];
let failed = 0;
for (const name of names) {
  const status = await runJob(store, name, requested === "scheduled" ? "schedule" : "manual");
  console.log(JSON.stringify(status));
  // One source being down (e.g. Google News) is not a failed run: the other sources were saved.
  if (status.error) failed++;
}
process.exit(failed === names.length ? 1 : 0);
