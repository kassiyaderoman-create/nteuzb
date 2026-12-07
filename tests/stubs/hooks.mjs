const stubs = {cheerio: "./cheerio.mjs", json5: "./json5.mjs"};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return {url: new URL(stubs[specifier], import.meta.url).href, shortCircuit: true};
  return next(specifier, context);
}
