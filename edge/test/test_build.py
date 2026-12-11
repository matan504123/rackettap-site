import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import build as B  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent.parent
STORE = "https://apps.apple.com/app/id6769837930"


class BuildTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.dist = Path(cls.tmp.name) / "dist"
        B.build(ROOT, cls.dist)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def md(self, page):
        return (self.dist / page / "index.md").read_text(encoding="utf-8")

    def test_every_page_has_html_and_md(self):
        for p in B.PAGES:
            self.assertTrue((self.dist / p / "index.html").is_file(), p)
            self.assertTrue((self.dist / p / "index.md").is_file(), p)

    def test_consumer_md_has_store_link_in_first_600_chars(self):
        for p in B.PAGES:
            if p.startswith("club"):
                continue
            md = self.md(p)
            self.assertIn(STORE, md[:600], p)
            self.assertTrue(md.startswith("# "), p)
            self.assertIn(f"Web page: https://rackettap.app/{p}\n", md[:900], p)

    def test_club_md_has_no_consumer_store_line(self):
        for p in ("club/", "club/privacy/"):
            md = self.md(p)
            self.assertNotIn("Download RacketTap", md)
            self.assertNotIn(STORE, md)
            self.assertIn(f"Web page: https://rackettap.app/{p}\n", md[:400])

    def test_club_en_before_fi(self):
        for p in ("club/", "club/privacy/"):
            md = self.md(p)
            html_ = (self.dist / p / "index.html").read_text(encoding="utf-8")
            self.assertLess(html_.index('lang="en"'), html_.index('lang="fi"'))
            self.assertIn("Tulostaulu" if p == "club/" else "tietosuojaseloste", md)

    def test_club_md_does_not_leak_nav_or_footer(self):
        md = self.md("club/")
        self.assertNotIn("Suomeksi Tietosuoja", md)
        self.assertNotIn("PrivacyTietosuoja", md)
        self.assertNotIn("© 2026", md)
        self.assertNotIn("English Suomeksi", md)

    def test_support_md_contains_every_summary(self):
        html_ = (ROOT / "support/index.html").read_text(encoding="utf-8")
        import html as h
        summaries = [re.sub(r"\s+", " ", h.unescape(re.sub(r"<[^>]+>", "", s))).strip()
                     for s in re.findall(r"<summary[^>]*>(.*?)</summary>", html_, re.S)]
        self.assertGreater(len(summaries), 60)
        md = self.md("support/")
        for s in summaries:
            self.assertIn("### " + s, md)

    def test_faq_heading_keeps_separator(self):
        md = B.html_to_markdown('<main><h3 class="faq-heading">Getting started<span>Installing it.</span></h3></main>')
        self.assertIn("### Getting started — Installing it.", md)

    def test_md_keeps_answer_inside_closed_details(self):
        md = B.html_to_markdown('<main><details><summary>Q?</summary><p>Yes ä</p></details></main>')
        self.assertIn("### Q?", md)
        self.assertIn("Yes ä", md)

    def test_finnish_letters_survive(self):
        md = self.md("club/")
        self.assertIn("ä", md)
        self.assertIn("ö", md)

    def test_md_has_no_tags_or_css(self):
        for p in B.PAGES:
            md = self.md(p)
            for bad in ("<div", "<svg", "<span", "<script", "<!--"):
                self.assertNotIn(bad, md, p)
            self.assertIsNone(re.search(r"\{[^}]*color:", md), p)

    def test_relative_link_becomes_absolute(self):
        md = B.html_to_markdown('<main><a href="support/">S</a></main>')
        self.assertIn("[S](https://rackettap.app/support/)", md)

    def test_dotdot_link_resolves_against_page(self):
        md = B.html_to_markdown('<main><a href="../support/">S</a> <a href="../">H</a></main>', "club/")
        self.assertIn("(https://rackettap.app/support/)", md)
        self.assertIn("(https://rackettap.app/)", md)
        for p in B.PAGES:
            self.assertNotIn("/../", self.md(p))

    def test_live_link_absolute_and_mailto_untouched(self):
        md = B.html_to_markdown('<main><a href="live/">L</a> <a href="mailto:a@b.c">M</a> <a href="https://x.y/">X</a></main>')
        self.assertIn("(https://rackettap.app/live/)", md)
        self.assertIn("(mailto:a@b.c)", md)
        self.assertIn("(https://x.y/)", md)

    def test_entities_br_comments_emphasis(self):
        md = B.html_to_markdown('<main><!-- hidden --><p>Sports &amp; formats<br>line <strong>bold</strong> <em>it</em></p></main>')
        self.assertIn("Sports & formats", md)
        self.assertIn("**bold**", md)
        self.assertIn("*it*", md)
        self.assertNotIn("hidden", md)
        self.assertNotIn("&amp;", md)

    def test_nested_lists_and_tables(self):
        md = B.html_to_markdown('<main><ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>'
                                '<table><tr><th>H</th><th>I</th></tr><tr><td>1</td><td>2</td></tr></table></main>')
        self.assertIn("- a\n  - b\n- c", md)
        self.assertIn("| H | I |", md)
        self.assertIn("| 1 | 2 |", md)

    def test_drops_script_style_svg_nav_images(self):
        md = B.html_to_markdown('<body><nav>NAVTEXT</nav><main><script>SCR</script><style>STY</style>'
                                '<svg><title>SVGT</title></svg><img alt="IMG" src="x.png"><p>kept</p></main>'
                                '<footer>FOOT</footer></body>')
        for bad in ("NAVTEXT", "SCR", "STY", "SVGT", "IMG", "FOOT"):
            self.assertNotIn(bad, md)
        self.assertIn("kept", md)

    def test_without_main_uses_body_minus_nav_footer(self):
        md = B.html_to_markdown('<body><nav>N</nav><div><h1>T</h1><p>body</p></div><footer>F</footer></body>')
        self.assertIn("# T", md)
        self.assertIn("body", md)
        self.assertNotIn("F\n", md)

    def test_live_tournament_dev_and_edge_not_in_dist(self):
        for name in ("live", "tournament", "dev", "edge"):
            self.assertFalse((self.dist / name).exists(), name)

    def test_support_redirect_pages_copied(self):
        self.assertTrue((self.dist / "privacy.html").is_file())
        self.assertTrue((self.dist / "support.html").is_file())

    def test_no_cname_in_repo(self):
        self.assertFalse((ROOT / "CNAME").exists())

    def test_dist_is_gitignored(self):
        self.assertIn("dist/", (ROOT / ".gitignore").read_text().split())


if __name__ == "__main__":
    unittest.main()
