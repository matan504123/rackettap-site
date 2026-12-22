// rackettap.app edge: serves dist/ (HTML + Markdown twins) and picks the version.
// Add new public pages to PAGES only (the build script keeps its own matching list).
export const PAGES = ["", "apple-watch-padel-scoring/", "compare/", "support/", "privacy/", "club/", "club/privacy/"];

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

const okish = (res) => res.ok || res.status === 304; // 304: conditional hit on the twin

const NOT_FOUND_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Page not found - RacketTap</title></head><body><h1>Page not found</h1><p>That page does not exist.</p><p><a href="/">RacketTap home</a> &middot; <a href="/support/">Support</a></p></body></html>`;
const NOT_FOUND_MD = "# Page not found\n\nThat page does not exist. Home: https://rackettap.app/ . Support: https://rackettap.app/support/\n";

function notFound(request) {
  const md = chooseVariant(request.headers.get("Accept") || "", request.headers.get("User-Agent") || "") === "markdown";
  return new Response(request.method === "HEAD" ? null : md ? NOT_FOUND_MD : NOT_FOUND_HTML, {
    status: 404,
    headers: { ...PAGE_HEADERS, "Content-Type": md ? MD_TYPE : "text/html; charset=utf-8" },
  });
}

// Single byte range of a file of `size` bytes: [start, end], "unsatisfiable", or null (serve it all).
function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/i.exec((header || "").trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  if (m[1] === "") {
    const n = parseInt(m[2], 10);
    return n === 0 ? "unsatisfiable" : [Math.max(0, size - n), size - 1];
  }
  const start = parseInt(m[1], 10);
  const end = m[2] === "" ? size - 1 : parseInt(m[2], 10);
  if (m[2] !== "" && end < start) return null;
  return start >= size ? "unsatisfiable" : [start, Math.min(end, size - 1)];
}

async function serveVideo(env, request, path) {
  // Fetch the whole file with a clean request: Range / If-None-Match would break slicing here.
  const u = new URL(request.url);
  u.pathname = path;
  u.search = "";
  const res = await env.ASSETS.fetch(new Request(u, { method: "GET" }));
  if (!res.ok) return notFound(request);
  const bytes = await res.arrayBuffer();
  const size = bytes.byteLength;
  const h = new Headers(res.headers);
  h.set("Content-Type", "video/mp4");
  h.set("Accept-Ranges", "bytes");
  h.delete("Content-Encoding");
  const head = request.method === "HEAD";
  const r = parseRange(request.headers.get("Range"), size);
  if (r === "unsatisfiable") {
    h.set("Content-Range", `bytes */${size}`);
    h.set("Content-Length", "0");
    return new Response(null, { status: 416, headers: h });
  }
  if (r) {
    const body = bytes.slice(r[0], r[1] + 1);
    h.set("Content-Range", `bytes ${r[0]}-${r[1]}/${size}`);
    h.set("Content-Length", String(body.byteLength));
    return new Response(head ? null : body, { status: 206, headers: h });
  }
  h.set("Content-Length", String(size));
  return new Response(head ? null : bytes, { status: 200, headers: h });
}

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

    if (url.protocol === "http:" && (url.hostname === "rackettap.app" || url.hostname === "www.rackettap.app")) {
      return Response.redirect(ORIGIN + url.pathname + url.search, 301);
    }
    if (url.hostname === "www.rackettap.app") {
      return Response.redirect(ORIGIN + url.pathname + url.search, 301);
    }
    if (/^\/(live|tournament)(\/|$)/.test(url.pathname)) {
      return Response.redirect(OLD_BASE + url.pathname + url.search, 302);
    }

    // Merged into /compare/ on 2026-12-22.
    if (/^\/best-padel-scoring-app(\/|\/index\.(html|md))?$/.test(url.pathname)) {
      return Response.redirect(ORIGIN + (url.pathname.endsWith(".md") ? "/compare/index.md" : "/compare/") + url.search, 301);
    }

    const path = url.pathname;
    if (path === "/llms.txt") return asset(env, request, path);
    if (path.endsWith(".md")) {
      const res = await asset(env, request, path);
      if (res.status === 404) return notFound(request);
      if (!okish(res)) return res;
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
        if (okish(res)) {
          return withHeaders(res, {
            ...PAGE_HEADERS,
            "Content-Type": MD_TYPE,
            Link: `<${ORIGIN}/${page}>; rel="canonical"`,
          });
        }
      }
      const res = await asset(env, request, `/${page}index.html`);
      if (res.status === 404) return notFound(request);
      if (!okish(res)) return res;
      const extra = { ...PAGE_HEADERS };
      const md = await asset(env, new Request(request.url, { method: "HEAD" }), `/${page}index.md`);
      if (md.ok) extra.Link = `</${page}index.md>; rel="alternate"; type="text/markdown"`;
      return withHeaders(res, extra);
    }

    if (path.toLowerCase().endsWith(".mp4")) return serveVideo(env, request, path);
    const res = await asset(env, request, path);
    return res.status === 404 ? notFound(request) : res;
  },
};
