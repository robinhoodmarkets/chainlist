const fs = require("fs");

// Every value below is interpolated into XML text content, and none of it is
// authored here: chain names arrive from constants/additionalChainRegistry/ (any
// contributor can add one) and from the live https://chainid.network/chains.json
// feed, which this repository does not control.
//
// A single unescaped `&`, `<` or `>` in a chain name makes the whole document
// malformed rather than merely wrong -- an XML parser stops at the first error,
// so one bad name silently costs the site its entire sitemap. Escaping is applied
// to the text content only, so the URL a crawler resolves is unchanged: `&amp;`
// decodes back to `&`.
//
// Checked at the time of writing: no name in the 417 local registry files and
// none of the 2746 names in the live feed contains such a character, so this is
// hardening against the next contribution rather than a fix for a broken build.
function escapeXml(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function generateSiteMap(chains, chainIds) {
  return `<?xml version="1.0" encoding="UTF-8"?>
   <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
     <!--We manually set the two URLs we know already-->
     <url>
       <loc>https://chainlist.org/</loc>
     </url>
     ${chains
       .map(({ chainId }) => {
         return `
       <url>
           <loc>https://chainlist.org/chain/${escapeXml(chainId)}</loc>
       </url>
     `;
       })
       .join("")}
     ${chains
       .map(({ name }) => {
         return `
       <url>
           <loc>https://chainlist.org/chain/${escapeXml(name.toLowerCase().split(" ").join("%20"))}</loc>
       </url>
     `;
       })
       .join("")}
     ${Object.values(chainIds)
       .map((name) => {
         return `
       <url>
           <loc>https://chainlist.org/chain/${escapeXml(name)}</loc>
       </url>
     `;
       })
       .join("")}
       ${Object.values(chainIds)
         .map((name) => {
           return `
       <url>
           <loc>https://chainlist.org/add-network/${escapeXml(name)}</loc>
       </url>
     `;
         })
         .join("")}
     ${Object.values(chainIds)
       .map((name) => {
         return `
       <url>
           <loc>https://chainlist.org/best-rpcs/${escapeXml(name)}</loc>
       </url>
     `;
       })
       .join("")}
     ${Object.values(chainIds)
       .map((name) => {
         return `
       <url>
           <loc>https://chainlist.org/top-rpcs/${escapeXml(name)}</loc>
       </url>
     `;
       })
       .join("")}
   </urlset>
 `;
}

async function writeSiteMap() {
  // Use dynamic import to load ES6 modules
  const chainIdsModule = await import("./constants/chainIds.js");
  const chainIds = chainIdsModule.default;
  const fetchModule = await import("./utils/fetch.js");
  const { generateChainData } = fetchModule;

  const chains = await generateChainData();

  // We generate the XML sitemap with the chains data
  const sitemap = await generateSiteMap(chains, chainIds);

  // We write the sitemap to the next export out folder
  fs.writeFileSync("out/sitemap.xml", sitemap);
}

// `writeSiteMap()` used to be called bare. It is async, so any rejection --
// generateChainData() hitting a non-2xx upstream now that utils/fetch.js checks
// res.ok, or writeFileSync failing because out/ does not exist yet -- surfaced as
// Node's default UnhandledPromiseRejection dump. scripts/post-export.sh runs
// under `set -e` and Node exits non-zero on an unhandled rejection, so the build
// did stop, but it stopped on a stack trace that named neither this script nor
// what it was trying to do.
//
// process.exitCode rather than process.exit(1), so output already queued on a
// piped stdout/stderr is not truncated -- the same reason as in
// .github/scripts/validate-chain-files.js.
writeSiteMap().catch((error) => {
  console.error("Failed to generate out/sitemap.xml:", error.message);
  process.exitCode = 1;
});
