import { readFile } from "node:fs/promises";

const names = {
  SITE_HEADER: "site-header",
  SITE_FOOTER: "site-footer",
  LEARNING_NAV: "learning-nav",
};
const templates = Object.fromEntries(await Promise.all(
  Object.entries(names).map(async ([name, file]) => [
    name, (await readFile(new URL("../templates/" + file + ".html", import.meta.url), "utf8")).trimEnd(),
  ])
));

// Ready-made teams from the team page (dist/jamoa-tuzish.html), shown on each character page
// that is part of one; other characters get a link to try them in the team builder.
const teamArticles = await readFile(new URL("../dist/jamoa-tuzish.html", import.meta.url), "utf8")
  .then((page) => page.match(/<article class="build-panel"><h3>[\s\S]*?<\/article>/g) ?? [])
  .catch(() => []);

function characterTeams(html) {
  // character pages carry the build panel ("starter-build") and their art under /assets/characters/<slug>.webp
  const panel = html.match(/<section class="build-panel" aria-labelledby="starter-build">[\s\S]*?<\/section>/)?.[0];
  const slug = html.match(/src="\/assets\/characters\/([a-z0-9-]+)\.webp"/)?.[1];
  if (!panel || !slug || html.includes('class="build-panel character-teams"')) return html;
  const teams = teamArticles.filter((article) => article.includes('href="/personaj-' + slug + '.html"'))
    .map((article) => article.replace('<article class="build-panel">', '<article class="character-team">'));
  const tryLink = '<a class="button ' + (teams.length ? "secondary" : "primary") + '" href="/jamoa-tuzish.html?tarkib=' + slug +
    '#team-builder">Jamoa tuzuvchida sinash</a>';
  const section = '<section class="build-panel character-teams" aria-labelledby="teams-title"><h2 id="teams-title">Mos jamoalar</h2>' +
    (teams.length ? teams.join("") : '<p>Bu personaj uchun tayyor jamoa hali qo‘shilmagan. Jamoa tuzuvchida o‘zingiz tarkib yig‘ib ko‘ring.</p>') +
    '<div class="actions">' + tryLink + '<a class="text-link" href="/jamoa-tuzish.html">Barcha tayyor jamoalar</a></div></section>\n';
  return html.replace(panel, () => panel + "\n" + section);
}

export function renderPage(html) {
  return characterTeams(html).replace(
    /<!-- (SITE_HEADER|SITE_FOOTER|LEARNING_NAV)(?: (\/[^ :]*):(page|true))? -->/g,
    (_, name, path, state) => {
      const template = templates[name];
      if (!path) return template;
      const link = 'href="' + path + '"';
      if (!template.includes(link)) throw new Error("Missing active page in " + name + ": " + path);
      const target = template.includes('<a ' + link) ? '<a ' + link : link;
      return template.replace(target, target + ' aria-current="' + state + '"');
    }
  );
}
