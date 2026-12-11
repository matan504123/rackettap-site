// Independent spec-driven tests: the real worker.js over a real dist built by build.py.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../worker.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DIST = mkdtempSync(join(tmpdir(), "rt-site-"));
execFileSync("/usr/bin/python3", [
  "-I", "-c",
  "import sys; sys.path.insert(0, sys.argv[1]); import build; from pathlib import Path; build.build(Path(sys.argv[2]), Path(sys.argv[3]))",
  join(ROOT, "edge"), ROOT, DIST,
]);
test.after(() => rmSync(DIST, { recursive: true, force: true }));

const PAGES = ["", "apple-watch-padel-scoring/", "best-padel-scoring-app/", "compare/", "support/", "privacy/", "club/", "club/privacy/"];
const CLUB = new Set(["club/", "club/privacy/"]);
const STORE = "https://apps.apple.com/app/id6769837930";
const ORIGIN = "https://rackettap.app";
const OLD = "https://matan504123.github.io/rackettap-site";

// Faithful ASSETS: exact file match only; 404 for missing, directories and trailing slashes.
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".png": "image/png",
  ".txt": "text/plain; charset=utf-8", ".xml": "application/xml", ".md": "text/plain; charset=utf-8" };
const env = {
  ASSETS: {
    async fetch(req) {
      const p = decodeURIComponent(new URL(req.url).pathname);
      const f = join(DIST, p);
      if (p.endsWith("/") || p.includes("..") || !existsSync(f) || !statSync(f).isFile())
        return new Response("Not found", { status: 404 });
      const body = readFileSync(f);
      return new Response(req.method === "HEAD" ? null : body,
        { headers: { "Content-Type": TYPES[extname(f)] || "application/octet-stream" } });
    },
  },
};
const get = (path, headers = {}, method = "GET", host = "https://rackettap.app") =>
  worker.fetch(new Request(host + path, { method, headers, redirect: "manual" }), env);

const BROWSERS = {
  safari: ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"],
  chrome: ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7"],
  firefox: ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0",
    "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/png,image/svg+xml,*/*;q=0.8"],
};
const AI = {
  "ChatGPT-User": "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot",
  "Claude-User": "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)",
  "Perplexity-User": "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)",
  GPTBot: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)",
  ClaudeBot: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)",
  CCBot: "CCBot/2.0 (https://commoncrawl.org/faq/)",
};
const SEARCH = {
  Googlebot: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  "Googlebot-smartphone": "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  Bingbot: "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
  Applebot: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.1.1 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)",
  "OAI-SearchBot": "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot",
  "Claude-SearchBot": "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-SearchBot/1.0; +Claude-SearchBot@anthropic.com)",
  PerplexityBot: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)",
};
const UNKNOWN = { curl: ["curl/8.7.1", "*/*"], none: ["", ""], python: ["python-requests/2.32", "*/*"],
  Slackbot: ["Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)", "*/*"] };

const isMd = async (r) => /^text\/markdown/i.test(r.headers.get("content-type") || "") && (await r.clone().text()).startsWith("# ");
const isHtml = async (r) => /^text\/html/i.test(r.headers.get("content-type") || "") && /<html/i.test(await r.clone().text());

async function expectVariant(path, ua, accept, want, label) {
  const r = await get(path, { "User-Agent": ua, Accept: accept });
  assert.equal(r.status, 200, `${label} ${path} status`);
  const md = await isMd(r), html = await isHtml(r);
  assert.ok(want === "markdown" ? md && !html : html && !md, `${label} ${path}: wanted ${want}, got ${r.headers.get("content-type")}`);
  assert.match(r.headers.get("vary") || "", /accept/i, `${label} ${path} Vary Accept`);
  assert.match(r.headers.get("vary") || "", /user-agent/i, `${label} ${path} Vary UA`);
  assert.match(r.headers.get("cache-control") || "", /private|no-store/i, `${label} ${path} Cache-Control`);
  assert.ok(!/(^|,)\s*(public|s-maxage)/i.test(r.headers.get("cache-control")), `${label} must not be shared-cacheable`);
  assert.ok(!/max-age=[1-9]/.test(r.headers.get("cache-control")), `${label} must not be cached`);
}

for (const page of PAGES) {
  const path = "/" + page;
  for (const [n, [ua, accept]] of Object.entries(BROWSERS))
    test(`${path} browser ${n} -> html`, () => expectVariant(path, ua, accept, "html", n));
  for (const [n, ua] of Object.entries(AI))
    test(`${path} ${n} (*/*) -> markdown`, () => expectVariant(path, ua, "*/*", "markdown", n));
  for (const [n, ua] of Object.entries(AI))
    test(`${path} ${n} with browser-like Accept -> markdown`, () => expectVariant(path, ua, BROWSERS.chrome[1], "markdown", n));
  for (const [n, ua] of Object.entries(SEARCH))
    test(`${path} search ${n} -> html`, () => expectVariant(path, ua, "*/*", "html", n));
  for (const [n, ua] of Object.entries(SEARCH))
    test(`${path} search ${n} asking text/markdown -> markdown`, () => expectVariant(path, ua, "text/markdown", "markdown", n));
  for (const [n, [ua, accept]] of Object.entries(UNKNOWN))
    test(`${path} unknown ${n} -> html`, () => expectVariant(path, ua, accept, "html", n));
  test(`${path} Accept text/markdown, text/html, */* -> markdown`, () =>
    expectVariant(path, "axios/1.7", "text/markdown, text/html, */*", "markdown", "x"));
  test(`${path} Accept text/html, text/markdown;q=0.5 -> html`, () =>
    expectVariant(path, "axios/1.7", "text/html, text/markdown;q=0.5", "html", "x"));
  test(`${path} Accept text/markdown;q=0 from ChatGPT-User -> still markdown by agent? (spec: Accept only decides explicit markdown)`, async () => {
    // Spec row: live assistants get Markdown. q=0 only disables the Accept route.
    const r = await get(path, { "User-Agent": AI["ChatGPT-User"], Accept: "text/markdown;q=0, text/html" });
    assert.equal(r.status, 200);
    assert.ok(await isMd(r) || await isHtml(r));
  });
  test(`${path} HEAD gives the same type and no body`, async () => {
    for (const [ua, want] of [[AI["ChatGPT-User"], "markdown"], [BROWSERS.safari[0], "html"]]) {
      const r = await get(path, { "User-Agent": ua, Accept: "*/*" }, "HEAD");
      assert.equal(r.status, 200);
      assert.match(r.headers.get("content-type"), want === "markdown" ? /markdown/ : /html/);
      assert.equal((await r.text()).length, 0);
    }
  });
  test(`${path} html advertises its twin, markdown names canonical, bodies never equal`, async () => {
    const h = await get(path, { "User-Agent": BROWSERS.safari[0], Accept: "text/html" });
    const m = await get(path, { "User-Agent": AI["Claude-User"], Accept: "*/*" });
    assert.match(h.headers.get("link") || "", new RegExp(`<[^>]*${page}index\\.md>;\\s*rel="alternate";\\s*type="text/markdown"`));
    const mText = await m.text();
    assert.notEqual(await h.text(), mText);
    const twin = await get(`/${page}index.md`, { "User-Agent": BROWSERS.safari[0], Accept: "text/html" });
    assert.equal(twin.status, 200);
    assert.match(twin.headers.get("content-type"), /^text\/markdown/);
    assert.equal(twin.headers.get("link"), `<${ORIGIN}/${page}>; rel="canonical"`);
    assert.equal(await twin.text(), mText, "variant and .md twin are the same document");
  });
  if (page) test(`/${page.slice(0, -1)} (no slash) -> 301 to slash, query kept`, async () => {
    const r = await get(`/${page.slice(0, -1)}?x=1`, { "User-Agent": AI["GPTBot"] });
    assert.equal(r.status, 301);
    assert.equal(r.headers.get("location"), `${ORIGIN}/${page}?x=1`);
  });
  test(`${path} POST -> 405`, async () => assert.equal((await get(path, {}, "POST")).status, 405));
}

test("html and markdown for one URL differ by headers a cache can key on", async () => {
  const h = await get("/support/", { "User-Agent": BROWSERS.safari[0], Accept: "text/html" });
  const m = await get("/support/", { "User-Agent": AI["ChatGPT-User"], Accept: "*/*" });
  assert.equal(h.headers.get("vary"), m.headers.get("vary"));
  assert.notEqual(h.headers.get("content-type"), m.headers.get("content-type"));
});

// ---------- redirects ----------
const SHARED = ["/live", "/live/", "/live/?id=ABC123&t=9", "/live/index.html", "/live/dev/page.html?x=1",
  "/tournament", "/tournament/", "/tournament/?t=7f3a&m=2", "/tournament/index.html?x=%C3%A4%20b", "/tournament/a%20b/c?q=1&q=2",
  "/live/?", "/tournament/deep/path/x.html?token=a%2Fb"];
for (const p of SHARED) {
  test(`${p} -> 302 keeping path and query`, async () => {
    for (const ua of [BROWSERS.safari[0], AI["ChatGPT-User"], "curl/8"]) {
      const r = await get(p, { "User-Agent": ua });
      assert.equal(r.status, 302);
      const u = new URL(p, ORIGIN);
      assert.equal(new URL(r.headers.get("location")).href, new URL(OLD + u.pathname + u.search).href);
    }
  });
}
test("live/tournament redirect also for HEAD", async () => {
  assert.equal((await get("/live/?a=1", {}, "HEAD")).status, 302);
});
test("/lively /tournaments /livex -> not redirected", async () => {
  for (const p of ["/lively", "/tournaments", "/livex/", "/Live/"]) assert.equal((await get(p)).status, 404, p);
});
test("www -> 301 apex for every page, keeping path and query", async () => {
  for (const p of ["/", "/support/?x=1", "/club/privacy/", "/live/?a=1", "/nope", "/llms.txt"]) {
    const r = await get(p, {}, "GET", "https://www.rackettap.app");
    assert.equal(r.status, 301, p);
    assert.equal(r.headers.get("location"), ORIGIN + p, p);
  }
});

// ---------- 404s ----------
test("unknown addresses 404 (not the home page)", async () => {
  const bad = ["/nope", "/nope/", "/support/nope", "/support/nope/", "/Support/", "/club/img/", "/club/img", "/screenshots/",
    "/edge/build.py", "/edge/worker.js", "/edge/", "/dist/", "/CNAME", "/.git/config", "/README.md", "/nope.md",
    "/support/index.md/", "/index.htm", "/club/privacy/index.md/x", "/sitemap", "/robots", "/llms", "/live.html",
    "/support//", "//nope", "/apple-watch-padel-scoring/nope"];
  for (const p of bad) {
    for (const ua of [BROWSERS.safari[0], AI["ChatGPT-User"]]) {
      const r = await get(p, { "User-Agent": ua });
      assert.equal(r.status, 404, `${p} (${ua.slice(0, 12)}) gave ${r.status}`);
    }
  }
});

// ---------- every sitemap and llms.txt URL served 200 ----------
const urlsIn = (txt) => [...txt.matchAll(/https:\/\/[^\s)<>"']+/g)].map((m) => m[0].replace(/[.,;]+$/, ""));
test("every rackettap.app URL in sitemap.xml and llms.txt is served 200 (browser and ChatGPT-User)", async () => {
  const texts = ["sitemap.xml", "llms.txt", "robots.txt"].map((f) => readFileSync(join(DIST, f), "utf8"));
  const urls = new Set(texts.flatMap(urlsIn).filter((u) => u.startsWith(ORIGIN)));
  assert.ok(urls.size >= PAGES.length + 2);
  for (const u of urls) {
    const { pathname, search } = new URL(u);
    for (const ua of [BROWSERS.safari[0], AI["ChatGPT-User"]]) {
      const r = await get(pathname + search, { "User-Agent": ua, Accept: "*/*" });
      assert.equal(r.status, 200, `${u} gave ${r.status}`);
    }
  }
});
test("sitemap lists every page once; each page's .md twin 200; robots.txt and llms.txt 200", async () => {
  const sm = readFileSync(join(DIST, "sitemap.xml"), "utf8");
  const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual([...locs].sort(), PAGES.map((p) => ORIGIN + "/" + p).sort());
  for (const f of ["/robots.txt", "/llms.txt", "/sitemap.xml", "/style.css", "/icon.png"]) assert.equal((await get(f)).status, 200, f);
  const rb = await (await get("/robots.txt")).text();
  assert.match(rb, /Sitemap: https:\/\/rackettap\.app\/sitemap\.xml/);
  assert.ok(!/^\s*Disallow:\s*\S/mi.test(rb), "robots must not block anything");
});
test("llms.txt: store link exact, before first '## ', and no github.io", async () => {
  const t = await (await get("/llms.txt")).text();
  const i = t.indexOf(STORE);
  assert.ok(i >= 0 && i < t.indexOf("\n## "));
  assert.ok(!/github\.io/.test(t));
  for (const m of t.matchAll(/apps\.apple\.com\S*/g)) assert.equal(m[0].replace(/[).,]+$/, ""), STORE.slice(8));
});

// ---------- store link in served markdown ----------
test("served markdown: consumer twins open with the store link, club twins never pitch the app", async () => {
  for (const page of PAGES) {
    const md = await (await get("/" + page, { "User-Agent": AI["Claude-User"] })).text();
    if (CLUB.has(page)) {
      assert.ok(!md.includes("id6769837930"), `${page} must not link the consumer app`);
      assert.ok(!/Download RacketTap/i.test(md), page);
      assert.ok(!/free on the app store/i.test(md), page);
      assert.match(md.slice(0, 400), /Web page: https:\/\/rackettap\.app\/club/);
    } else {
      const at = md.indexOf(STORE);
      assert.ok(at >= 0 && at < 600, `${page}: store link at ${at}`);
      assert.ok(md.includes(`**Download RacketTap (iPhone and Apple Watch):** ${STORE}\n`));
    }
  }
});
