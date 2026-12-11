# rackettap-site

Marketing landing page + legal/support pages for **RacketTap**, published on GitHub Pages and at rackettap.app.

## Files

- `index.html` — landing page
- `privacy/index.html` — Privacy Policy (linked from App Store Connect)
- `support/index.html` — Support page (linked from App Store Connect)
- `style.css` — shared styles
- `icon.png` — app icon (1024×1024)

## Local preview

```sh
python3 -m http.server 8000
# open http://localhost:8000/
```

## Where things are served

- `https://rackettap.app/` is served by a Cloudflare Worker (`edge/worker.js`) from `dist/`: HTML for people, Markdown twins (`index.md`) for AI visitors. Covers `/`, `/apple-watch-padel-scoring/`, `/support/`, `/privacy/`, `/club/`, `/club/privacy/`.
- `/live/` and `/tournament/` are not served from `dist/`. The Worker redirects them to GitHub Pages, keeping path and query.
- GitHub Pages (`https://matan504123.github.io/rackettap-site/`) still publishes the same pages from `main`. Keep relative links relative; only canonical, `og:*`, JSON-LD, hreflang, `sitemap.xml`, `robots.txt` and `llms.txt` use `https://rackettap.app/`.

## Build and deploy

```sh
/usr/bin/python3 edge/build.py                  # writes dist/ (gitignored)
npx wrangler@4 deploy -c edge/wrangler.toml     # publishes the Worker and dist/
```

Tests: `/usr/bin/python3 -m unittest edge/test/test_build.py` and `node --test edge/test/worker.test.js`.

**Never add a `CNAME` file or a GitHub Pages custom domain to this repo.** `live/` and `tournament/` are origin-locked to `matan504123.github.io`; a custom Pages domain would break them.
