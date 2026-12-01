// node --test tournament/test
// Regression: Element.replaceChildren(null) inserts the literal text "null" (unlike our h() helper, which skips null).
// buildSheet passed `null` for the PIN field when the PIN was already remembered, so "null" showed under "Your name".
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

class FakeNode { constructor() { this.children = []; } }
class FakeText extends FakeNode { constructor(t) { super(); this.text = t; } get textContent() { return this.text; } }
class FakeEl extends FakeNode {
  constructor(tag) { super(); this.tag = tag; this.attrs = {}; this.hidden = false; }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener() {}
  append(...k) { for (const x of k) this.children.push(x instanceof FakeNode ? x : new FakeText(String(x))); }
  replaceChildren(...k) { this.children = []; this.append(...k); }   // real DOM: null -> "null" text node
  get textContent() { return this.children.map((c) => c.textContent).join(""); }
  set textContent(v) { this.children = v === "" ? [] : [new FakeText(String(v))]; }
}

function loadSheet(storage) {
  const els = {};
  const document = {
    readyState: "loading", hidden: false,
    createElement: (t) => new FakeEl(t),
    getElementById: (id) => (els[id] ||= new FakeEl("div")),
    addEventListener() {},
  };
  const window = { addEventListener() {}, TournamentStandings: require("../standings.js"), location: { search: "", hash: "" } };
  const ctx = vm.createContext({ window, document, Node: FakeNode, localStorage: storage, console,
    setTimeout, clearTimeout, URLSearchParams, AbortController });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../tournament.js"), "utf8")
    + "\n;globalThis.__t = { buildSheet, setState(d, s, id) { data = d; sheetState = s; tournamentID = id; } };", ctx);
  return { t: ctx.__t, panel: els.panel || (els.panel = new FakeEl("div")), els };
}

test("score sheet never renders the text 'null' (PIN already remembered)", () => {
  const { t, els } = loadSheet({ getItem: () => "123456", setItem() {}, removeItem() {} });
  const def = { pointsPerMatch: 32, players: [{ id: "p1", name: "A" }, { id: "p2", name: "B" }, { id: "p3", name: "C" }, { id: "p4", name: "D" }], rounds: [] };
  t.setState({ def, results: {} }, { pinNeeded: false, confirmed: false, busy: false }, "T1");
  els.panel = new FakeEl("div");
  t.buildSheet({ id: "m1", teamA: ["p1", "p2"], teamB: ["p3", "p4"] }, null, 0);
  const texts = [];
  (function walk(n) { if (n instanceof FakeText) texts.push(n.text); else n.children.forEach(walk); })(els.panel);
  assert.ok(texts.length > 0, "sheet rendered");
  assert.ok(!texts.includes("null"), "stray 'null' text node: " + JSON.stringify(texts));
});
