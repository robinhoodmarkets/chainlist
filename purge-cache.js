require("dotenv").config();

const fetch = require("node-fetch");
const fs = require("fs");
const path = require("path");

const CF_PURGE_CACHE_AUTH = process.env.CF_PURGE_CACHE_AUTH;
const CF_ZONE = process.env.CF_ZONE;

const OUT_DIR = "out";
const SITE_ORIGIN = "https://chainlist.org";
const URLS_PER_REQUEST = 30;
const REQUEST_TIMEOUT_MS = 30_000;

async function purgeCacheByUrls(urls) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${CF_ZONE}/purge_cache`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${CF_PURGE_CACHE_AUTH}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ files: urls }),
      signal: controller.signal,
    });

    // Read the body as text first and parse defensively. Cloudflare serves an
    // HTML error page for some gateway failures, and the previous
    // `.then((r) => r.json())` turned that into an opaque SyntaxError with no
    // status code, no URL and no response text to debug from.
    const bodyText = await res.text();
    let body;
    try {
      body = JSON.parse(bodyText);
    } catch {
      throw new Error(
        `Cloudflare returned a non-JSON response (${res.status} ${res.statusText}): ${bodyText.slice(0, 200)}`,
      );
    }

    if (!res.ok) {
      throw new Error(`Cloudflare purge request failed: ${res.status} ${res.statusText}`);
    }

    return body;
  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error(`Cloudflare purge request timed out after ${REQUEST_TIMEOUT_MS}ms`);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Collect every file under `dir` as an absolute path.
 *
 * The path-to-URL conversion used to live at the end of this function, which made
 * it run again on the whole accumulator at every level of the recursion while
 * only the outermost result was ever used. It now lives in `toSiteUrls` so that
 * each path is transformed exactly once.
 */
function listFiles(dir, files = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const res = path.resolve(dir, entry.name);
    if (entry.isDirectory()) {
      listFiles(res, files);
    } else {
      files.push(res);
    }
  }

  return files;
}

/**
 * Turn absolute paths under out/ into site-root-relative URL paths.
 */
function toSiteUrls(absolutePaths) {
  const outRoot = path.resolve(OUT_DIR);

  return (
    absolutePaths
      // path.relative + POSIX separators instead of stripping the literal string
      // `process.cwd() + "/out"`. That string only matches on platforms whose
      // separator is "/", so on Windows nothing was stripped and every purge URL
      // was built from a full absolute path.
      .map((file) => "/" + path.relative(outRoot, file).split(path.sep).join("/"))
      .filter((file) => !file.startsWith("/_next"))
      // Replace every space, not just the first. String.replace with a string
      // pattern substitutes a single occurrence, so "/a b c.html" kept its second
      // space and produced a URL Cloudflare rejects.
      .map((file) => file.replace(/ /g, "%20"))
      // Anchored at the end. The unanchored form also rewrote paths that merely
      // contained ".html", so "/docs.html.backup" became "/docs.backup" and the
      // page that actually needed purging was never listed.
      .map((file) => file.replace(/\.html$/, ""))
  );
}

async function getAllUrls() {
  const paths = toSiteUrls(listFiles(OUT_DIR)).map((file) => `${SITE_ORIGIN}${file}`);

  const urls = [`${SITE_ORIGIN}/`, ...paths];

  return urls;
}

async function main() {
  // Fail fast on missing credentials. Without this the script built a request to
  // `/zones/undefined/purge_cache` with an `Authorization: Bearer undefined`
  // header, and reported the resulting rejection as a generic purge failure.
  const missing = [
    !CF_ZONE && "CF_ZONE",
    !CF_PURGE_CACHE_AUTH && "CF_PURGE_CACHE_AUTH",
  ].filter(Boolean);

  if (missing.length > 0) {
    throw new Error(`Missing required environment variable(s): ${missing.join(", ")}`);
  }

  if (!fs.existsSync(OUT_DIR)) {
    throw new Error(`Build output directory "${OUT_DIR}" does not exist -- run the build first`);
  }

  const urls = await getAllUrls();

  for (let i = 0; i < urls.length; i += URLS_PER_REQUEST) {
    const chunk = urls.slice(i, i + URLS_PER_REQUEST);
    const res = await purgeCacheByUrls(chunk);
    if (!res.success) {
      // Throw rather than return. The previous `return` left the process exit
      // code at 0, so a deploy pipeline treated a completely failed cache purge
      // as a success and served stale chain data until the next deploy.
      throw new Error(`Failed to purge cache: ${JSON.stringify(res.errors ?? res, null, 2)}`);
    }
  }

  console.log(`done purging cache (${urls.length} urls)`);
}

// An explicit rejection handler with a non-zero exit code. `main()` was called
// bare, so the outcome depended on Node's unhandled-rejection default rather
// than on anything this script states.
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
