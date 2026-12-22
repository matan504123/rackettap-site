#!/usr/bin/python3
"""Build dist/: the public pages plus a Markdown twin for each (stdlib only)."""
import re
import shutil
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin

BASE = "https://rackettap.app/"
STORE = "https://apps.apple.com/app/id6769837930"
TAGLINE = ("RacketTap keeps score for padel, tennis, badminton and pickleball on "
           "Apple Watch and iPhone. Free on the App Store, with an optional "
           "one-time Pro unlock.")
PAGES = ["", "apple-watch-padel-scoring/", "compare/", "support/", "privacy/", "club/", "club/privacy/"]
COPY_FILES = ["style.css", "icon.png", "club/club.css", "robots.txt", "sitemap.xml",
              "llms.txt", "privacy.html", "support.html"]
COPY_DIRS = ["screenshots", "club/img"]

VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta",
        "source", "track", "wbr"}
DROP = {"script", "style", "svg", "video", "nav", "footer", "head", "img", "picture",
        "noscript", "template", "iframe", "button", "form", "source"}
INLINE = {"a", "abbr", "b", "strong", "em", "i", "span", "small", "code", "kbd", "mark",
          "sub", "sup", "u", "s", "q", "cite", "time", "br", "label", "bdi"}


class Node:
    def __init__(self, tag, attrs=None):
        self.tag = tag
        self.attrs = dict(attrs or [])
        self.children = []  # Node or str

    def has_attr_value(self, name, value):
        return self.attrs.get(name) == value


class Tree(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node("#root")
        self.stack = [self.root]

    def handle_starttag(self, tag, attrs):
        node = Node(tag, attrs)
        self.stack[-1].children.append(node)
        if tag not in VOID:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        self.stack[-1].children.append(Node(tag, attrs))

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, 0, -1):
            if self.stack[i].tag == tag:
                del self.stack[i:]
                return

    def handle_data(self, data):
        self.stack[-1].children.append(data)
    # comments, doctype and declarations are ignored by default handlers.


def parse(markup):
    t = Tree()
    t.feed(markup)
    t.close()
    return t.root


def find_all(node, tag):
    out = []
    for c in node.children:
        if isinstance(c, Node):
            if c.tag == tag:
                out.append(c)
            out.extend(find_all(c, tag))
    return out


def dropped(node):
    classes = node.attrs.get("class", "").split()
    if "float-card" in classes:  # decorative chip, but its text is real content
        return False
    return (node.tag in DROP or node.attrs.get("aria-hidden") == "true"
            or "hidden" in node.attrs or "step-num" in classes)


def ws(text):
    return re.sub(r"\s+", " ", text)


PAGE_CTX = [""]  # page path the converter is currently resolving links against


def absolute(href):
    if not href or re.match(r"^[a-z][a-z0-9+.-]*:", href, re.I):
        return href
    return urljoin(BASE + PAGE_CTX[0], href)


def inline(node_or_children, heading=False):
    """Render inline content to a single-line string."""
    children = node_or_children.children if isinstance(node_or_children, Node) else node_or_children
    parts = []
    for idx, c in enumerate(children):
        if isinstance(c, str):
            parts.append(ws(c))
            continue
        if dropped(c):
            continue
        t = c.tag
        if (t == "span" and idx == len(children) - 1 and idx > 0 and parts
                and parts[-1] and not parts[-1][-1].isspace() and inline(c).strip()):
            parts.append(" — " + inline(c).strip())  # <div>Title<span>detail</span></div>
            continue
        if t == "br":
            parts.append("  \n")
        elif t in ("strong", "b"):
            parts.append(wrap("**", inline(c)))
        elif t in ("em", "i"):
            parts.append(wrap("*", inline(c)))
        elif t == "code":
            parts.append("`" + inline(c).strip() + "`")
        elif t == "a":
            text = inline(c).strip()
            href = absolute(c.attrs.get("href", ""))
            parts.append(f"[{text}]({href})" if text and href else text)
        elif t == "span" and heading:
            sub = inline(c).strip()
            if sub:
                parts.append(" — " + sub)
        elif t in INLINE:
            parts.append(inline(c))
        else:  # unexpected block inside inline context
            parts.append(" " + inline(c) + " ")
    return "".join(parts)


def wrap(mark, text):
    stripped = text.strip()
    if not stripped:
        return text
    lead = text[: len(text) - len(text.lstrip())]
    trail = text[len(text.rstrip()):]
    return f"{lead}{mark}{stripped}{mark}{trail}"


def clean(text):
    text = text.replace("\u00ad", "")  # soft hyphens
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r" {2,}(?!\n)", " ", text)
    return text.strip()


def blocks(node, depth=0):
    """Render block children of node into a list of Markdown blocks."""
    out = []
    run = []

    def flush():
        if run:
            text = clean(inline(run))
            if text:
                out.append(text)
            run.clear()

    for c in node.children:
        if isinstance(c, str):
            run.append(c)
            continue
        if dropped(c):
            continue
        if c.tag in INLINE:
            run.append(c)
            continue
        flush()
        out.extend(block(c, depth))
    flush()
    return out


def block(c, depth=0):
    t = c.tag
    if t in ("h1", "h2", "h3", "h4", "h5", "h6"):
        faq = "faq-heading" in c.attrs.get("class", "").split()
        text = clean(inline(c, heading=faq))
        level = 2 if faq else int(t[1])  # FAQ sections ##, their questions ###
        return ["#" * level + " " + text] if text else []
    if t == "p":
        text = lead_strong(clean(inline(c)))
        return [text] if text else []
    if t in ("ul", "ol"):
        text = render_list(c, 0)
        return [text] if text else []
    if t == "details":
        out = []
        rest = Node("details")
        for ch in c.children:
            if isinstance(ch, Node) and ch.tag == "summary":
                title = clean(inline(ch, heading=True))
                if title:
                    out.append("### " + title)
            else:
                rest.children.append(ch)
        return out + blocks(rest, depth)
    if t == "summary":
        title = clean(inline(c, heading=True))
        return ["### " + title] if title else []
    if t == "figcaption":
        text = lead_strong(clean(inline(c)))
        return [text] if text else []
    if "float-card" in c.attrs.get("class", "").split():
        label = []
        for span in (x for x in c.children if isinstance(x, Node) and x.tag == "span"):
            main = clean(inline([k for k in span.children if not (isinstance(k, Node) and k.tag == "small")]))
            small = clean(inline([k for k in span.children if isinstance(k, Node) and k.tag == "small"]))
            label.append(main + (" — " + small if main and small else small))
        text = " ".join(l for l in label if l)
        return [text] if text else []
    if "sports" in c.attrs.get("class", "").split():
        names = [clean(inline(x)) for x in blocks_flat(c)]
        names = [n for n in names if n]
        return ["Sports: " + ", ".join(names)] if names else []
    if t == "hr":
        return ["---"]
    if t == "table":
        return render_table(c)
    if t == "blockquote":
        inner = "\n\n".join(blocks(c, depth))
        return ["\n".join("> " + l if l else ">" for l in inner.split("\n"))] if inner else []
    if t == "pre":
        text = "".join(s for s in flat_text(c))
        return ["```\n" + text.strip("\n") + "\n```"]
    if t == "dl":
        return blocks(c, depth)
    if t == "dt":
        text = clean(inline(c))
        return ["**" + text + "**"] if text else []
    if t == "li":
        return blocks(c, depth)
    return blocks(c, depth)  # div, section, header, main, figure, figcaption, aside...


def lead_strong(text):
    """'**Title**Body' (no space in the source) -> '**Title** — Body'."""
    return re.sub(r"^(\*\*[^*]+\*\*)(?=[^\s.,:;!?)\-—])", r"\1 — ", text)


def blocks_flat(node):
    """Leaf-most element children (used for icon-and-label rows)."""
    for c in node.children:
        if isinstance(c, Node) and not dropped(c):
            kids = [k for k in c.children if isinstance(k, Node) and not dropped(k)]
            if kids and any(k.tag not in INLINE for k in kids):
                yield from blocks_flat(c)
            else:
                yield c


def flat_text(node):
    for c in node.children:
        if isinstance(c, str):
            yield c
        elif not dropped(c):
            yield from flat_text(c)


def render_list(lst, level):
    lines = []
    ordered = lst.tag == "ol"
    n = 0
    for li in lst.children:
        if not isinstance(li, Node) or li.tag != "li" or dropped(li):
            continue
        n += 1
        marker = f"{n}. " if ordered else "- "
        pad = " " * len(marker)
        head = []
        nested = []
        run = []
        for c in li.children:
            if isinstance(c, Node) and c.tag in ("ul", "ol"):
                nested.append(render_list(c, level + 1))
            elif isinstance(c, Node) and c.tag not in INLINE and not dropped(c):
                text = clean(inline(c))
                if text:
                    head.append(text)
            elif isinstance(c, Node) and dropped(c):
                continue
            else:
                run.append(c)
        runtext = clean(inline(run))
        if runtext:
            head.insert(0, runtext)
        first = " — ".join(head).replace("\n", " ") if head else ""
        lines.append(marker + first)
        for nl in nested:
            lines.extend(pad + l for l in nl.split("\n"))
    return "\n".join(lines)


def render_table(tbl):
    rows = []
    for tr in find_all(tbl, "tr"):
        cells = [clean(inline(c)).replace("|", "\\|").replace("\n", " ")
                 for c in tr.children if isinstance(c, Node) and c.tag in ("td", "th")]
        if cells:
            rows.append(cells)
    if not rows:
        return []
    width = max(len(r) for r in rows)
    rows = [r + [""] * (width - len(r)) for r in rows]
    lines = ["| " + " | ".join(rows[0]) + " |", "|" + " --- |" * width]
    lines += ["| " + " | ".join(r) + " |" for r in rows[1:]]
    return ["\n".join(lines)]


def strip_chrome(node):
    """Remove nav/footer etc. recursively is handled by `dropped`; nothing to do."""
    return node


def html_to_markdown(markup, page=""):
    markup = markup.replace("<wbr>", "")  # a line-break hint, not a space
    PAGE_CTX[0] = page
    root = parse(markup)
    body_nodes = find_all(root, "body")
    body = body_nodes[0] if body_nodes else root
    mains = find_all(body, "main")
    out = []
    if mains:
        # Header h1 and tagline that sit outside <main>.
        for header in find_all(body, "header"):
            if any(header in find_all(m, "header") for m in mains):
                continue
            for h1 in find_all(header, "h1"):
                out.extend(block(h1))
        inside = [p for m in mains for p in find_all(m, "p")]
        for p in find_all(body, "p"):
            if any(p is q for q in inside):
                continue
            if {"tagline", "ways-note", "effective-date"} & set(p.attrs.get("class", "").split()):
                out.extend(block(p))
        for m in mains:
            out.extend(blocks(m))
    else:
        out.extend(blocks(body))
    text = "\n\n".join(b for b in out if b.strip())
    return re.sub(r"\n{3,}", "\n\n", text).strip() + "\n"


def with_prelude(md, page):
    lines = md.split("\n")
    h1 = next((i for i, l in enumerate(lines) if l.startswith("# ")), None)
    title = lines[h1][2:].strip() if h1 is not None else "RacketTap"
    if h1 is not None:
        del lines[h1]
    # one H1 per twin: from a second H1 on, headings drop a level
    demote = False
    for i, l in enumerate(lines):
        if l.startswith("# "):
            demote = True
        if demote and re.match(r"#{1,5} ", l):
            lines[i] = "#" + l
    body = re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()
    head = [f"# {title}", ""]
    if not page.startswith("club"):
        head += [f"> {TAGLINE}", "",
                 f"**Download RacketTap (iPhone and Apple Watch):** {STORE}", ""]
    head += [f"Web page: {BASE}{page}", ""]
    return "\n".join(head) + "\n" + body + "\n"


def build(src, out):
    src, out = Path(src), Path(out)
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    for page in PAGES:
        d = out / page
        d.mkdir(parents=True, exist_ok=True)
        markup = (src / page / "index.html").read_text(encoding="utf-8")
        (d / "index.html").write_text(markup, encoding="utf-8")
        (d / "index.md").write_text(with_prelude(html_to_markdown(markup, page), page), encoding="utf-8")
    for f in COPY_FILES:
        if (src / f).exists():
            (out / f).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src / f, out / f)
    for d in COPY_DIRS:
        if (src / d).exists():
            shutil.copytree(src / d, out / d)


if __name__ == "__main__":
    root = Path(__file__).resolve().parent.parent
    build(root, root / "dist")
    print("built", root / "dist", file=sys.stderr)
