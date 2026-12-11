import test from "node:test";
import assert from "node:assert/strict";
import worker, { chooseVariant, PAGES } from "../worker.js";

const SAFARI = "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Safari/605.1.15";
const rows = [
  ["text/html,application/xhtml+xml,*/*;q=0.8", SAFARI, "html"], ["*/*", "curl/8", "html"], ["", "", "html"],
  ["text/markdown, text/html;q=0.9", "any", "markdown"], ["text/markdown;q=0, text/html", "any", "html"],
  ["text/html, text/markdown;q=0.5", "any", "html"], ["text/markdown", "Googlebot/2.1", "markdown"],
  ["*/*", "ChatGPT-User/1.0", "markdown"], ["*/*", "Claude-User/1.0", "markdown"], ["*/*", "Perplexity-User/1.0", "markdown"],
  ["*/*", "GPTBot/1.2", "markdown"], ["*/*", "claudebot/1.0", "markdown"], ["*/*", "CCBot/2.0", "markdown"],
  ["*/*", "Googlebot/2.1", "html"], ["*/*", "bingbot/2.0", "html"], ["*/*", "Applebot/0.1", "html"],
  ["*/*", "OAI-SearchBot/1.0", "html"], ["*/*", "Claude-SearchBot/1.0", "html"], ["*/*", "PerplexityBot/1.0", "html"],
];
for (const [accept, ua, want] of rows) {
  test(`chooseVariant(${JSON.stringify(accept)}, ${JSON.stringify(ua)}) -> ${want}`, () => {
    assert.equal(chooseVariant(accept, ua), want);
  });
}

// Fake assets: path -> [body, content-type]
const files = {
  "/index.html": ["<h1>Home</h1>", "text/html; charset=utf-8"],
  "/index.md": ["# Home", "text/markdown"],
  "/support/index.html": ["<h1>Support</h1>", "text/html; charset=utf-8"],
  "/support/index.md": ["# Support", "text/markdown"],
  "/club/index.html": ["<h1>Club</h1>", "text/html; charset=utf-8"], // no md twin
  "/llms.txt": ["llms", "text/plain"],
  "/robots.txt": ["robots", "text/plain"],
};
const env = {
  ASSETS: {
    async fetch(req) {
      const f = files[new URL(req.url).pathname];
      if (!f) return new Response("nf", { status: 404 });
      return new Response(req.method === "HEAD" ? null : f[0], { headers: { "Content-Type": f[1] } });
    },
  },
};
const get = (url, headers = {}, method = "GET") =>
  worker.fetch(new Request(url, { method, headers }), env);
const OLD = "https://matan504123.github.io/rackettap-site";

test("PAGES is the single page list", () => {
  assert.ok(PAGES.includes("") && PAGES.includes("support/"));
});
test("/live/?a=1 -> 302 old base, query kept", async () => {
  const r = await get("https://rackettap.app/live/?a=1");
  assert.equal(r.status, 302);
  assert.equal(r.headers.get("Location"), `${OLD}/live/?a=1`);
});
test("/tournament -> 302 to old base; /lively -> 404", async () => {
  const r = await get("https://rackettap.app/tournament");
  assert.equal(r.status, 302);
  assert.equal(r.headers.get("Location"), `${OLD}/tournament`);
  assert.equal((await get("https://rackettap.app/lively")).status, 404);
});
test("www -> 301 apex with path and query", async () => {
  const r = await get("https://www.rackettap.app/support/?x=1");
  assert.equal(r.status, 301);
  assert.equal(r.headers.get("Location"), "https://rackettap.app/support/?x=1");
});
test("/support -> 301 /support/", async () => {
  const r = await get("https://rackettap.app/support?q=1");
  assert.equal(r.status, 301);
  assert.equal(r.headers.get("Location"), "https://rackettap.app/support/?q=1");
});
test("both variants carry Vary and private Cache-Control; content types differ", async () => {
  const h = await get("https://rackettap.app/", { Accept: "text/html,*/*;q=0.8", "User-Agent": SAFARI });
  const m = await get("https://rackettap.app/", { Accept: "text/markdown" });
  for (const r of [h, m]) {
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("Vary"), "Accept, User-Agent");
    assert.equal(r.headers.get("Cache-Control"), "private, max-age=0, must-revalidate");
  }
  assert.match(h.headers.get("Content-Type"), /text\/html/);
  assert.match(m.headers.get("Content-Type"), /text\/markdown/);
  assert.equal(await h.text(), "<h1>Home</h1>");
  assert.equal(await m.text(), "# Home");
  assert.equal(h.headers.get("Link"), '</index.md>; rel="alternate"; type="text/markdown"');
});
test("support page HTML alternate link", async () => {
  const h = await get("https://rackettap.app/support/");
  assert.equal(h.headers.get("Link"), '</support/index.md>; rel="alternate"; type="text/markdown"');
});
test("page without Markdown twin serves HTML to an assistant", async () => {
  const r = await get("https://rackettap.app/club/", { "User-Agent": "GPTBot/1.2" });
  assert.equal(r.status, 200);
  assert.match(r.headers.get("Content-Type"), /text\/html/);
  assert.equal(r.headers.get("Link"), null);
});
test("/support/index.md -> text/markdown with canonical link", async () => {
  const r = await get("https://rackettap.app/support/index.md");
  assert.equal(r.headers.get("Content-Type"), "text/markdown; charset=utf-8");
  assert.equal(r.headers.get("Link"), '<https://rackettap.app/support/>; rel="canonical"');
  assert.equal(await r.text(), "# Support");
});
test("/index.md canonical is the home page", async () => {
  const r = await get("https://rackettap.app/index.md");
  assert.equal(r.headers.get("Link"), '<https://rackettap.app/>; rel="canonical"');
});
test("/llms.txt served as is", async () => {
  const r = await get("https://rackettap.app/llms.txt");
  assert.equal(r.status, 200);
  assert.equal(await r.text(), "llms");
});
test("other assets pass through", async () => {
  assert.equal(await (await get("https://rackettap.app/robots.txt")).text(), "robots");
});
test("/nope -> 404; missing .md -> 404", async () => {
  assert.equal((await get("https://rackettap.app/nope")).status, 404);
  assert.equal((await get("https://rackettap.app/club/index.md")).status, 404);
});
test("POST / -> 405", async () => {
  assert.equal((await get("https://rackettap.app/", {}, "POST")).status, 405);
});
test("HEAD / with ChatGPT-User -> markdown type, no body", async () => {
  const r = await get("https://rackettap.app/", { "User-Agent": "ChatGPT-User/1.0" }, "HEAD");
  assert.equal(r.status, 200);
  assert.match(r.headers.get("Content-Type"), /text\/markdown/);
  assert.equal(await r.text(), "");
});

test("//support/ is served from the request host, not parsed as a host", async () => {
  const seen = [];
  const spy = { ASSETS: { async fetch(req) { seen.push(new URL(req.url)); return new Response("x"); } } };
  for (const p of ["//support/", "//evil.com/x"]) {
    await worker.fetch(new Request("https://rackettap.app" + p), spy);
  }
  assert.ok(seen.length >= 1);
  for (const u of seen) assert.equal(u.host, "rackettap.app");
  assert.equal(seen[0].pathname, "/support/");
});
test("//evil.com/x never reaches evil.com", async () => {
  const r = await get("https://rackettap.app//evil.com/x");
  assert.ok(r.status === 404 || r.status === 301);
  assert.ok(!(r.headers.get("Location") || "").includes("//evil.com"));
});
test("Markdown at a page URL carries canonical link", async () => {
  const r = await get("https://rackettap.app/support/", { Accept: "text/markdown" });
  assert.match(r.headers.get("Content-Type"), /text\/markdown/);
  assert.equal(r.headers.get("Link"), '<https://rackettap.app/support/>; rel="canonical"');
  const home = await get("https://rackettap.app/", { Accept: "text/markdown" });
  assert.equal(home.headers.get("Link"), '<https://rackettap.app/>; rel="canonical"');
});
test("POST /live and /tournament/x -> 405, not redirect", async () => {
  assert.equal((await get("https://rackettap.app/live", {}, "POST")).status, 405);
  assert.equal((await get("https://rackettap.app/tournament/x", {}, "DELETE")).status, 405);
});
