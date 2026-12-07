// Local development server for the website (no Netlify account needed).
// Serves the full site through the same worker the Netlify function uses,
// with an in-memory store that can be persisted to a JSON file.
//   node scripts/build.mjs && node scripts/local-server.mjs --port 8888 [--store .local-store.json]
// Env: NTE_ADMIN_PASSWORD (>=24 chars), CONTENT_API_SECRET (>=32 chars).
// Scheduled sync jobs are not run locally (they need the network and Netlify Blobs).
import { createServer } from "node:http";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) =>
  value.startsWith("--") ? [...pairs, [value.slice(2), all[index + 1]]] : pairs, []));
const port = Number(args.port ?? 8888);
const storeFile = args.store ? resolve(args.store) : null;
const { default: worker } = await import(pathToFileURL(resolve("dist/server/index.js")).href);

const store = new Map(storeFile && existsSync(storeFile) ? Object.entries(JSON.parse(readFileSync(storeFile, "utf8"))) : []);
const persist = () => storeFile && writeFileSync(storeFile, JSON.stringify(Object.fromEntries(store)));
const bucket = {
  async list({prefix}) { return {objects: [...store.keys()].filter(k => k.startsWith(prefix)).map(key => ({key})), truncated: false}; },
  async get(key) { return store.has(key) ? {json: async () => JSON.parse(store.get(key))} : null; },
  async put(key, value) { store.set(key, typeof value === "string" ? value : JSON.stringify(value)); persist(); },
  async delete(key) { store.delete(key); persist(); },
};
const env = {
  BUCKET: bucket, netlify: true,
  NTE_ADMIN_PASSWORD: (process.env.NTE_ADMIN_PASSWORD ?? "").length >= 24 ? process.env.NTE_ADMIN_PASSWORD : undefined,
  CONTENT_API_SECRET: (process.env.CONTENT_API_SECRET ?? "").length >= 32 ? process.env.CONTENT_API_SECRET : undefined,
};

createServer(async (incoming, outgoing) => {
  try {
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const url = "http://" + (incoming.headers.host ?? "localhost") + incoming.url;
    if (new URL(url).pathname === "/api/content/v1/admin/sync") {
      outgoing.writeHead(501, {"content-type": "application/json"});
      outgoing.end(JSON.stringify({job: "local", ok: false, error: "Sync jobs run only on Netlify."}));
      return;
    }
    const request = new Request(url, {method: incoming.method, headers: incoming.headers,
      body: ["GET", "HEAD"].includes(incoming.method) ? undefined : body});
    const response = await worker.fetch(request, env);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error(error);
    outgoing.writeHead(500);
    outgoing.end("Local server error");
  }
}).listen(port, "127.0.0.1", () => console.log("nteuzb local site on http://127.0.0.1:" + port));
