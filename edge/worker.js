// rackettap.app edge: serves dist/ (HTML + Markdown twins) and picks the version.
// Add new public pages to PAGES only (the build script keeps its own matching list).
export const PAGES = ["", "apple-watch-padel-scoring/", "support/", "privacy/", "club/", "club/privacy/"];

const ORIGIN = "https://rackettap.app";
const OLD_BASE = "https://matan504123.github.io/rackettap-site";
const AI_AGENTS = ["chatgpt-user", "claude-user", "perplexity-user", "gptbot", "claudebot", "ccbot"];
const MD_TYPE = "text/markdown; charset=utf-8";
const PAGE_HEADERS = {
  Vary: "Accept, User-Agent",
  "Cache-Control": "private, max-age=0, must-revalidate",
};

function qOf(accept, type) {
  for (const part of accept.split(",")) {
    const [range, ...params] = part.trim().split(";").map((s) => s.trim());
    if (range.toLowerCase() !== type) continue;
    const q = params.find((p) => /^q=/i.test(p));
    const v = q ? parseFloat(q.slice(2)) : 1;
    return Number.isNaN(v) ? 0 : v;
  }
  return 0;
}

export function chooseVariant(accept = "", userAgent = "") {
  const md = qOf(accept || "", "text/markdown");
  if (md > 0 && md >= qOf(accept, "text/html")) return "markdown";
  const ua = (userAgent || "").toLowerCase();
  return AI_AGENTS.some((a) => ua.includes(a)) ? "markdown" : "html";
}

const withHeaders = (res, extra) => {
  const h = new Headers(res.headers);
  for (const [k, v] of Object.entries(extra)) h.set(k, v);
  return new Response(res.body, { status: res.status, headers: h });
};

const asset = (env, request, path) => {
  const u = new URL(request.url);
  u.pathname = "/" + path.replace(/^\/+/, ""); // never parse "//x" as a host
  u.search = "";
  return env.ASSETS.fetch(new Request(u, request));
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
    }

    if (url.hostname === "www.rackettap.app") {
      return Response.redirect(ORIGIN + url.pathname + url.search, 301);
    }
    if (/^\/(live|tournament)(\/|$)/.test(url.pathname)) {
      return Response.redirect(OLD_BASE + url.pathname + url.search, 302);
    }

    const path = url.pathname;
    if (path === "/llms.txt") return asset(env, request, path);
    if (path.endsWith(".md")) {
      const res = await asset(env, request, path);
      if (!res.ok) return res;
      const page = path.slice(1, -"index.md".length);
      const extra = { "Content-Type": MD_TYPE };
      if (path.endsWith("/index.md") || path === "/index.md") {
        extra.Link = `<${ORIGIN}/${page}>; rel="canonical"`;
      }
      return withHeaders(res, extra);
    }

    const page = path.slice(1);
    const withSlash = page.endsWith("/") || page === "" ? page : page + "/";
    if (PAGES.includes(withSlash)) {
      if (withSlash !== page) return Response.redirect(ORIGIN + "/" + withSlash + url.search, 301);
      const accept = request.headers.get("Accept") || "";
      const ua = request.headers.get("User-Agent") || "";
      if (chooseVariant(accept, ua) === "markdown") {
        const res = await asset(env, request, `/${page}index.md`);
        if (res.ok) {
          return withHeaders(res, {
            ...PAGE_HEADERS,
            "Content-Type": MD_TYPE,
            Link: `<${ORIGIN}/${page}>; rel="canonical"`,
          });
        }
      }
      const res = await asset(env, request, `/${page}index.html`);
      if (!res.ok) return res;
      const extra = { ...PAGE_HEADERS };
      const md = await asset(env, new Request(request.url, { method: "HEAD" }), `/${page}index.md`);
      if (md.ok) extra.Link = `</${page}index.md>; rel="alternate"; type="text/markdown"`;
      return withHeaders(res, extra);
    }

    return asset(env, request, path);
  },
};
