// One-time copy of the admin-made content from the old Netlify site to the Cloudflare site.
// Reads the signed Content API of the old site (admin/records, admin/discovery) and writes the same
// records, with the same ids and dates, through the new site's signed store endpoint.
// Usage: OLD_SITE_URL=https://nteuzb.netlify.app SITE_URL=https://… CONTENT_API_SECRET=… node scripts/migrate-from-netlify.mjs
import { remoteStore, settings, signedFetch } from "./remote-store.mjs";

const kinds = ["promos", "videos", "missions", "links", "news", "profiles", "banners"];
const {base, secret} = settings();
const old = process.env.OLD_SITE_URL;
if (!old) throw new Error("OLD_SITE_URL kerak.");
const store = remoteStore(base, secret);

async function read(path) {
  const response = await signedFetch(old, secret, path);
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return (await response.json()).items;
}

let copied = 0;
for (const kind of kinds) {
  const items = await read("/api/content/v1/admin/records?kind=" + kind);
  for (const item of items) {
    if (!/^[a-f0-9-]{36}$/.test(item?.id ?? "")) continue;
    await store.setJSON(kind + "/" + item.id, item);
    copied++;
  }
  console.log(`${kind}: ${items.length}`);
}
const discovery = await read("/api/content/v1/admin/discovery");
await store.setJSON("feed/discovery", discovery);
console.log(`discovery: ${discovery.length}`);
console.log(`done: ${copied} records copied`);
