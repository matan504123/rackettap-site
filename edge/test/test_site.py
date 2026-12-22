"""Independent spec-driven tests of the built output (edge/build.py -> temp dir)."""
import json
import re
import subprocess
import sys
import tempfile
import unittest
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlparse

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "edge"))
import build  # noqa: E402

PAGES = ["", "apple-watch-padel-scoring/", "compare/", "support/", "privacy/", "club/", "club/privacy/"]
CLUB = {"club/", "club/privacy/"}
STORE = "https://apps.apple.com/app/id6769837930"
COMPARE_DIRS = ("compare",)  # pages that link other apps
ORIGIN = "https://rackettap.app/"
SKIP = {"script", "style", "svg", "nav", "footer", "head", "noscript", "template"}


class Facts(HTMLParser):
    """Headings (h1-h3, summary) and FAQ answers / paragraphs outside nav/footer."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.skip = 0
        self.stack = []
        self.headings = []
        self.details = []   # [summary_text, answer_text]
        self.paras = []
        self.cur = []       # open collectors: (kind, list)
        self.refs = []      # (tag, attr, value)
        self.ids = set()
        self.ld = []
        self._ld = False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if "id" in a:
            self.ids.add(a["id"])
        for k in ("href", "src", "poster", "data-src"):
            if k in a and tag != "meta":
                self.refs.append((tag, k, a[k]))
        if tag == "meta" and a.get("property") in ("og:image", "og:url") and "content" in a:
            self.refs.append((tag, "og", a["content"]))
        if tag == "script" and a.get("type") == "application/ld+json":
            self._ld = True
            self.ld.append("")
        if "details" in self.stack and tag in ("p", "li", "h1", "h2", "h3", "h4", "h5", "h6", "div", "br"):
            self.details[-1][1] += "\n"
        if tag in SKIP:
            self.skip += 1
        if tag == "details":
            self.details.append(["", ""])
            self.stack.append("details")
        elif tag == "summary" and self.details:
            self.stack.append("summary")
        elif tag in ("h1", "h2", "h3"):
            self.headings.append("")
            self.stack.append("h")
        elif tag in ("p", "li") and not self.skip:
            self.paras.append("")
            self.stack.append("p")

    def handle_endtag(self, tag):
        if tag == "script":
            self._ld = False
        if tag in SKIP and self.skip:
            self.skip -= 1
        if tag in ("details", "summary", "h1", "h2", "h3", "p", "li") and self.stack:
            for i in range(len(self.stack) - 1, -1, -1):
                if {"details": "details", "summary": "summary", "p": "p", "li": "p"}.get(tag, "h") == self.stack[i]:
                    del self.stack[i:]
                    break

    def handle_data(self, d):
        if self._ld:
            self.ld[-1] += d
            return
        if self.skip:
            return
        if "summary" in self.stack:
            self.details[-1][0] += d
        elif "details" in self.stack:
            self.details[-1][1] += d
        if "h" in self.stack:
            self.headings[-1] += d
        if "p" in self.stack:
            self.paras[-1] += d


def facts(markup):
    f = Facts()
    f.feed(markup)
    return f


def norm(s):
    s = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", s)  # markdown links -> text
    return re.sub(r"[^0-9a-zà-ÿ]", "", s.lower())


def first_sentence(text):
    text = next((l for l in text.split("\n") if l.strip()), "")
    text = re.sub(r"\s+", " ", text).strip()
    return re.split(r"(?<=[.!?])\s", text, 1)[0]


class SiteTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.dist = Path(cls.tmp.name)
        build.build(ROOT, cls.dist)
        cls.html = {p: (cls.dist / p / "index.html").read_text(encoding="utf-8") for p in PAGES}
        cls.md = {p: (cls.dist / p / "index.md").read_text(encoding="utf-8") for p in PAGES}

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    # ---- existence / leaks
    def test_every_page_has_both_files(self):
        for p in PAGES:
            self.assertTrue((self.dist / p / "index.html").is_file(), p)
            self.assertTrue((self.dist / p / "index.md").is_file(), p)

    def test_private_and_dev_material_not_in_dist(self):
        for bad in ("live", "tournament", "edge", "dist", "CNAME", ".git", "README.md", "docs", "server"):
            self.assertFalse((self.dist / bad).exists(), bad)
        names = {p.name for p in self.dist.rglob("*")}
        self.assertNotIn("CNAME", names)

    def test_no_cname_anywhere_in_repo(self):
        found = [p for p in ROOT.rglob("CNAME") if ".git" not in p.parts and "node_modules" not in p.parts and "dist" not in p.relative_to(ROOT).parts[:1]]
        self.assertEqual(found, [])
        tracked = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True).stdout.split("\n")
        self.assertFalse([t for t in tracked if t.split("/")[-1] == "CNAME"])

    def test_live_and_tournament_unchanged_versus_main(self):
        ref = subprocess.run(["git", "rev-parse", "--verify", "-q", "main"], cwd=ROOT, capture_output=True)
        if ref.returncode:
            self.skipTest("no local main branch")
        diff = subprocess.run(["git", "diff", "main", "--", "live", "tournament"], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(diff.stdout, "", "live/ or tournament/ differs from main")

    def test_no_old_base_or_github_io_in_dist(self):
        for f in self.dist.rglob("*"):
            if f.suffix in (".html", ".md", ".txt", ".xml", ".css"):
                self.assertNotIn("github.io", f.read_text(encoding="utf-8"), str(f))

    # ---- markdown shape
    def test_md_clean_and_nonempty(self):
        for p, md in self.md.items():
            self.assertGreater(len(md), 800, p)
            self.assertTrue(md.startswith("# "), p)
            self.assertEqual(len(re.findall(r"^# ", md, re.M)), 1, f"{p}: exactly one h1")
            for bad in ("<div", "<svg", "<span", "<script", "<style", "</", "&nbsp;", "&amp;", "&#", "&lt;"):
                self.assertNotIn(bad, md, f"{p}: {bad}")
            self.assertNotRegex(md, r"\{[^}]*:[^}]*;[^}]*\}", p)
            self.assertNotIn("�", md)
            self.assertNotRegex(md, r"\n{3,}", p)  # cosmetic: blank-line runs

    def test_md_not_confusable_with_html(self):
        for p in PAGES:
            self.assertNotIn("<html", self.md[p].lower())
            self.assertNotIn("# ", self.html[p].lstrip()[:2])

    def test_finnish_letters_survive(self):
        joined = "".join(self.md[p] for p in ("club/", "club/privacy/", "support/"))
        self.assertTrue(re.search(r"[äö]", joined), "expected Finnish text with ä/ö in twins")
        for p in PAGES:
            h = "".join(c for c in self.html[p] if c in "äöÄÖ")
            m = "".join(c for c in self.md[p] if c in "äöÄÖ")
            if h:
                self.assertTrue(m, f"{p}: html has Finnish letters but twin has none")

    def test_club_en_block_before_fi_block(self):
        for p in CLUB:
            h = self.html[p]
            en, fi = h.find('lang="en"'), h.find('lang="fi"')
            if en >= 0 and fi >= 0:
                self.assertLess(en, fi)
                # first body text of the twin is the English block
                md = self.md[p]
                fi_marker = norm(first_sentence(facts(h[fi:]).paras[0])) if facts(h[fi:]).paras else None
                en_marker = norm(first_sentence(facts(h[en:fi]).paras[0])) if facts(h[en:fi]).paras else None
                if fi_marker and en_marker:
                    nm = norm(md)
                    if en_marker in nm and fi_marker in nm:
                        self.assertLess(nm.find(en_marker), nm.find(fi_marker), p)

    # ---- facts agree with twin
    def test_every_heading_in_twin(self):
        for p in PAGES:
            f = facts(self.html[p])
            nm = norm(self.md[p])
            self.assertTrue(f.headings, p)
            missing = [h.strip() for h in f.headings if norm(h) and norm(h) not in nm]
            self.assertEqual(missing, [], f"{p}: headings missing from twin")

    def test_every_faq_summary_and_answer_first_sentence_in_twin(self):
        total = 0
        for p in PAGES:
            f = facts(self.html[p])
            nm = norm(self.md[p])
            for q, a in f.details:
                total += 1
                self.assertIn(norm(q), nm, f"{p}: question missing: {q.strip()[:60]}")
                s = first_sentence(a)
                if norm(s):
                    self.assertIn(norm(s), nm, f"{p}: answer to '{q.strip()[:40]}' missing: {s[:80]}")
        self.assertGreater(total, 60)

    def test_support_twin_has_67_questions(self):
        self.assertEqual(len(facts(self.html["support/"]).details), 67)
        self.assertEqual(len(re.findall(r"^### ", self.md["support/"], re.M)), 67)

    def test_paragraph_first_sentences_in_twin(self):
        """Every visible paragraph/list item outside nav/footer must reach the twin (no hidden facts either way)."""
        for p in PAGES:
            f = facts(self.html[p])
            nm = norm(self.md[p])
            missing = [first_sentence(t)[:90] for t in f.paras if len(norm(first_sentence(t))) > 12
                       and norm(first_sentence(t)) not in nm]
            self.assertEqual(missing, [], f"{p}: paragraphs missing from twin")

    def test_twin_numbers_and_prices_come_from_html(self):
        for p in PAGES:
            body = self.md[p].split("\n\n", 4)[-1]  # after prelude
            for num in set(re.findall(r"[€$£]\s?\d[\d.,]*|\b\d+[.,]\d{2}\s?(?:€|EUR|USD)", body)):
                self.assertIn(num, re.sub(r"<[^>]+>", "", self.html[p]), f"{p}: {num} only in twin")

    # ---- store link
    def test_consumer_twin_store_link_exact_and_near_top(self):
        for p in PAGES:
            if p in CLUB:
                continue
            md = self.md[p]
            at = md.find(STORE)
            self.assertTrue(0 <= at < 600, f"{p}: at {at}")
            self.assertIn(f"**Download RacketTap (iPhone and Apple Watch):** {STORE}\n", md)
            self.assertEqual(md.count("\n#"), md.count("\n#"))
            self.assertLess(at, md.find("\n## ") if "\n## " in md else 10 ** 9, p)

    def test_club_twin_has_no_consumer_pitch(self):
        for p in CLUB:
            md = self.md[p]
            self.assertNotIn("id6769837930", md)
            self.assertNotRegex(md, r"(?i)download rackettap")
            self.assertNotRegex(md, r"(?i)free on the app store")
            self.assertNotRegex(md, r"(?i)padel, tennis, badminton and pickleball on apple watch and iphone")
            self.assertRegex(md.split("\n")[2], rf"^Web page: {re.escape(ORIGIN + p)}$")

    def test_club_pages_never_say_club_app_on_app_store(self):
        for p in CLUB:
            for src in (self.md[p], re.sub(r"<[^>]+>", " ", self.html[p])):
                for m in re.finditer(r"(?i)[^.\n]*app store[^.\n]*", src):
                    self.assertNotRegex(m.group(0), r"(?i)club", f"{p}: {m.group(0)[:120]}")

    def test_all_store_links_exact(self):
        for f in self.dist.rglob("*"):
            if f.suffix in (".html", ".md", ".txt", ".xml"):
                rel = f.relative_to(self.dist).as_posix()
                for m in re.finditer(r"https?://apps\.apple\.com[^\s\"'<>)\]]*", f.read_text(encoding="utf-8")):
                    link = m.group(0).rstrip(".,;")
                    # Other apps' store pages are linked only from the comparison pages.
                    if rel.split("/")[0] in COMPARE_DIRS and "id6769837930" not in link:
                        self.assertRegex(link, r"^https://apps\.apple\.com/us/app/[^/]+/id\d+$", rel)
                        continue
                    self.assertEqual(link, STORE, rel)

    # ---- canonical/alternate/ld/robots/sitemap/llms
    def test_canonical_alternate_per_page(self):
        for p in PAGES:
            h = self.html[p]
            canon = re.findall(r'<link[^>]+rel="canonical"[^>]*>', h)
            self.assertEqual(len(canon), 1, p)
            self.assertIn(f'href="{ORIGIN}{p}"', canon[0])
            alt = [l for l in re.findall(r"<link[^>]+>", h) if 'rel="alternate"' in l and "markdown" in l]
            self.assertEqual(len(alt), 1, p)
            self.assertIn(f'href="{ORIGIN}{p}index.md"', alt[0])

    def test_json_ld_valid_and_names_store(self):
        for p in PAGES:
            for blob in facts(self.html[p]).ld:
                json.loads(blob)
        home = " ".join(facts(self.html[""]).ld)
        self.assertIn(STORE, home)

    def test_sitemap_exact_and_robots(self):
        sm = (self.dist / "sitemap.xml").read_text()
        locs = re.findall(r"<loc>([^<]+)</loc>", sm)
        self.assertCountEqual(locs, [ORIGIN + p for p in PAGES])
        rb = (self.dist / "robots.txt").read_text()
        self.assertIn("Sitemap: https://rackettap.app/sitemap.xml", rb)
        self.assertNotRegex(rb, r"(?mi)^\s*Disallow:\s*\S")

    def test_llms_txt(self):
        t = (self.dist / "llms.txt").read_text()
        self.assertTrue(0 <= t.find(STORE) < t.find("\n## "))
        for m in re.findall(r"\]\((https://rackettap\.app/[^)]*)\)", t):
            self.assertTrue(m.endswith(".md") or m.endswith("/") or m.endswith(".txt"), m)
            self.assertTrue(self._exists(urlparse(m).path), m)
        self.assertIn("67", t) if "67 answered" in t else None

    # ---- links and assets
    def _exists(self, path):
        if re.match(r"^/(live|tournament)(/|$)", path):
            return True
        rel = path.lstrip("/")
        if rel == "" or rel.endswith("/"):
            return rel in PAGES
        return (self.dist / rel).is_file()

    def test_every_internal_link_and_asset_exists(self):
        problems = []
        for p in PAGES:
            f = facts(self.html[p])
            base = ORIGIN + p
            for tag, attr, val in f.refs:
                if not val or re.match(r"^(mailto:|tel:|data:|javascript:)", val):
                    continue
                if val.startswith("#"):
                    if val != "#" and val[1:] not in f.ids:
                        problems.append(f"{p}: dead anchor {val}")
                    continue
                u = urlparse(urljoin(base, val))
                if u.netloc and u.netloc != "rackettap.app":
                    continue
                if not self._exists(u.path):
                    problems.append(f"{p}: {tag} {attr}={val} -> {u.path}")
                elif u.fragment and (u.path.lstrip("/") in PAGES):
                    if u.fragment not in facts(self.html[u.path.lstrip("/")]).ids:
                        problems.append(f"{p}: {val} anchor missing")
        self.assertEqual(problems, [])

    def test_md_links_exist_and_are_absolute(self):
        problems = []
        for p, md in self.md.items():
            for text, href in re.findall(r"\[([^\]]*)\]\(([^)\s]*)\)", md):
                if href.startswith(("mailto:", "#")):
                    continue
                if not re.match(r"^https?://", href):
                    problems.append(f"{p}: relative link {href}")
                    continue
                u = urlparse(href)
                if u.netloc == "rackettap.app" and not self._exists(u.path):
                    problems.append(f"{p}: dead {href}")
                if u.netloc.endswith("github.io"):
                    problems.append(f"{p}: github.io {href}")
        self.assertEqual(problems, [])

    def test_css_url_references_exist(self):
        for css in ("style.css", "club/club.css"):
            txt = (self.dist / css).read_text()
            for ref in re.findall(r"url\(['\"]?([^)'\"]+)", txt):
                if ref.startswith(("data:", "http", "#")):
                    continue
                self.assertTrue((self.dist / css).parent.joinpath(ref.split("?")[0]).resolve().is_file(), f"{css}: {ref}")

    def test_md_twin_and_html_of_a_page_share_title_facts(self):
        for p in PAGES:
            h1 = facts(self.html[p]).headings[0]
            self.assertEqual(norm(self.md[p].split("\n")[0][2:]), norm(h1), p)

    def test_every_page_footer_links_every_page(self):
        want = {ORIGIN + p for p in PAGES if p != "club/privacy/"} | {STORE}
        for p in PAGES:
            page_want = want | ({ORIGIN + "club/privacy/"} if p in CLUB else set())
            foot = re.search(r"<footer>.*?</footer>", self.html[p], re.S).group(0)
            links = {urljoin(ORIGIN + p, h) for h in re.findall(r'href="([^"]+)"', foot)}
            self.assertEqual(page_want - links, set(), p)

    def test_home_nav_groups_in_page_links_apart_from_page_links(self):
        nav = re.search(r'<nav class="nav">.*?</nav>', self.html[""], re.S).group(0)
        group = re.search(r'<div class="nav-sections".*?</div>', nav, re.S).group(0)
        inside = re.findall(r'href="([^"]+)"', group)
        outside = re.findall(r'href="([^"]+)"', nav.replace(group, ""))
        self.assertTrue(inside and all(h.startswith("#") for h in inside), inside)
        self.assertFalse([h for h in outside if h.startswith("#")], outside)
        for h in inside:
            self.assertIn(f'id="{h[1:]}"', self.html[""])

    def test_compare_table_has_a_mark_for_every_app_in_every_row(self):
        table = re.search(r'<table class="cmp">.*?</table>', self.html["compare/"], re.S).group(0)
        rows = [r for r in re.findall(r"<tr.*?</tr>", table, re.S) if 'class="group"' not in r]
        apps = len(re.findall(r'<th scope="col"', rows[0])) - 1
        for r in rows[1:]:
            self.assertEqual(len(re.findall(r"<td", r)), apps, r[:90])
        for cls, word in re.findall(r'<span class="m (\w)">([^<]*)</span>', table):
            self.assertEqual({"y": "Yes", "p": "Partly", "n": "–"}[cls], word)
        self.assertNotIn("best-padel-scoring-app", "".join(self.html.values()))
        md = self.md["compare/"]
        self.assertIn("| [RacketTap](", md)
        self.assertNotIn("\u00ad", md)


if __name__ == "__main__":
    unittest.main()
