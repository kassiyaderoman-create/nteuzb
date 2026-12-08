import { spawnSync } from "node:child_process";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { renderPage } from "./render-page.mjs";

await rm(".netlify-site", {recursive: true, force: true});
await mkdir(".netlify-site", {recursive: true});
const build = spawnSync(process.execPath, ["scripts/build.mjs", "--netlify"], {stdio: "inherit"});
if (build.status !== 0) process.exit(build.status ?? 1);

const excluded = new Set(["server", "admin.html", "promokodlar.html", "yangiliklar.html", "videolar.html", "jamoa.html", "personajlar.html", "arclar.html", "katalog.html"]);
const root = resolve("dist");
await cp(root, ".netlify-site/public", {
  recursive: true,
  filter: (path) => !excluded.has(path.slice(root.length + 1).split("/")[0]),
});

// Public address of the site (Cloudflare build env SITE_URL, or the workers.dev default) for
// share previews and the sitemap.
const siteUrl = (process.env.SITE_URL || "https://nteuzb.kassiyaderoman.workers.dev").replace(/\/+$/, "");
const escapeAttr = (value) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

// Open Graph tags so links shared in Telegram and elsewhere show a title, text and picture.
function withShareTags(html, file) {
  if (html.includes('property="og:title"')) return html;
  const title = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? "nteuzb";
  const description = html.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? "";
  const page = file === "index.html" ? "/" : "/" + file;
  const tags = [
    ["og:type", "website"], ["og:site_name", "nteuzb"], ["og:locale", "uz_UZ"], ["og:title", title],
    ["og:description", description], ["og:url", siteUrl + page], ["og:image", siteUrl + "/assets/hero.webp"],
  ].map(([property, content]) => `<meta property="${property}" content="${escapeAttr(content)}">`)
    .concat('<meta name="twitter:card" content="summary_large_image">');
  return html.replace("</title>", "</title>\n" + tags.join("\n"));
}

const output = ".netlify-site/public";
const sitemapPages = [];
for (const file of await readdir(output)) {
  if (file.endsWith(".html")) {
    const path = join(output, file);
    await writeFile(path, withShareTags(renderPage(await readFile(path, "utf8")), file));
    if (file !== "404.html") sitemapPages.push(file === "index.html" ? "/" : "/" + file);
  }
}
// The dynamic pages are served by the worker but belong in the sitemap too.
for (const page of ["/yangiliklar.html", "/promokodlar.html", "/videolar.html", "/jamoa.html", "/personajlar.html", "/arclar.html"]) {
  if (!sitemapPages.includes(page)) sitemapPages.push(page);
}
sitemapPages.sort((a, b) => (a === "/" ? -1 : b === "/" ? 1 : a.localeCompare(b)));
await writeFile(join(output, "sitemap.xml"), '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  sitemapPages.map((page) => `  <url><loc>${siteUrl}${page}</loc></url>`).join("\n") + "\n</urlset>\n");
await writeFile(join(output, "robots.txt"), `User-agent: *\nDisallow: /admin\nDisallow: /api/\nSitemap: ${siteUrl}/sitemap.xml\n`);

const { default: worker } = await import("../.netlify-site/worker.mjs");
const sample = await worker.fetch(new Request("https://nteuzb.example/"), {});
const names = ["Content-Security-Policy", "X-Content-Type-Options", "Referrer-Policy", "Permissions-Policy", "Strict-Transport-Security"];
await writeFile(".netlify-site/public/_headers", "/*\n" +
  names.map((name) => "  " + name + ": " + sample.headers.get(name)).join("\n") + "\n");
