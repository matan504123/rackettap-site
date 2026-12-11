#!/usr/bin/env bash
# Live checks for the rackettap.app edge. Usage: edge/smoke.sh [BASE_URL]  (default https://rackettap.app)
# Works against a workers.dev preview too: canonical/sitemap URLs name rackettap.app, and are
# fetched from BASE instead. Prints every failure; exits non-zero if any.
BASE="${1:-https://rackettap.app}"; BASE="${BASE%/}"
CANON="https://rackettap.app"
OLD="https://matan504123.github.io/rackettap-site"
STORE="https://apps.apple.com/app/id6769837930"
PAGES=("" "apple-watch-padel-scoring/" "support/" "privacy/" "club/" "club/privacy/")
SAFARI="Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"
CHATGPT="Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot"
GOOGLEBOT="Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"
FAILS=0; CHECKS=0
fail() { echo "FAIL: $*" >&2; FAILS=$((FAILS+1)); }
ok()   { CHECKS=$((CHECKS+1)); }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

# fetch URL UA ACCEPT -> $TMP/h (headers, lower-cased names) $TMP/b (body); echo status
fetch() {
  curl -sS -o "$TMP/b" -D "$TMP/h" -w '%{http_code}' -A "$2" -H "Accept: $3" --max-time 30 "$1" 2>/dev/null || echo 000
}
hdr() { tr -d '\r' < "$TMP/h" | awk -F': ' -v k="$1" 'tolower($1)==k{sub(/^[^:]*: /,"");print}' | tail -1; }

is_club() { case "$1" in club/*) return 0;; esac; return 1; }

for p in "${PAGES[@]}"; do
  u="$BASE/$p"
  # Browser -> HTML
  s=$(fetch "$u" "$SAFARI" "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"); ok
  [ "$s" = 200 ] || fail "browser $u status $s"
  hdr content-type | grep -qi '^text/html' || fail "browser $u content-type $(hdr content-type)"
  grep -qi '<html' "$TMP/b" || fail "browser $u body is not HTML"
  hdr vary | grep -qi accept || fail "browser $u Vary lacks Accept"
  hdr vary | grep -qi user-agent || fail "browser $u Vary lacks User-Agent"
  hdr cache-control | grep -Eqi 'private|no-store' || fail "browser $u Cache-Control not private: $(hdr cache-control)"
  # canonical points at the real domain (not BASE) -- works on workers.dev
  grep -q "<link[^>]*rel=\"canonical\"[^>]*href=\"$CANON/$p\"" "$TMP/b" \
    || grep -q "<link[^>]*href=\"$CANON/$p\"[^>]*rel=\"canonical\"" "$TMP/b" || fail "$u canonical is not $CANON/$p"
  grep -q "github.io" "$TMP/b" && fail "$u HTML mentions github.io"
  # ChatGPT-User -> Markdown
  s=$(fetch "$u" "$CHATGPT" "*/*"); ok
  [ "$s" = 200 ] || fail "ChatGPT-User $u status $s"
  hdr content-type | grep -qi '^text/markdown' || fail "ChatGPT-User $u content-type $(hdr content-type)"
  head -c 1 "$TMP/b" | grep -q '#' || fail "ChatGPT-User $u body does not start with a heading"
  grep -qi '<html' "$TMP/b" && fail "ChatGPT-User $u got HTML"
  hdr vary | grep -qi accept || fail "markdown $u Vary lacks Accept"
  hdr vary | grep -qi user-agent || fail "markdown $u Vary lacks User-Agent"
  hdr cache-control | grep -Eqi 'private|no-store' || fail "markdown $u Cache-Control not private"
  if is_club "$p"; then
    grep -q 'id6769837930' "$TMP/b" && fail "club twin $u links the consumer app"
    grep -qi 'download rackettap' "$TMP/b" && fail "club twin $u pitches the consumer app"
  else
    head -c 600 "$TMP/b" | grep -qF "$STORE" || fail "twin $u lacks $STORE in first 600 bytes"
  fi
  # Googlebot -> HTML; Accept: text/markdown -> Markdown even for Googlebot
  fetch "$u" "$GOOGLEBOT" "*/*" >/dev/null; ok
  hdr content-type | grep -qi '^text/html' || fail "Googlebot $u not HTML ($(hdr content-type))"
  fetch "$u" "$GOOGLEBOT" "text/markdown" >/dev/null; ok
  hdr content-type | grep -qi '^text/markdown' || fail "Accept text/markdown $u not Markdown ($(hdr content-type))"
  # .md address with canonical link back
  s=$(fetch "$u""index.md" "$SAFARI" "text/html"); ok
  [ "$s" = 200 ] || fail "${u}index.md status $s"
  hdr content-type | grep -qi '^text/markdown' || fail "${u}index.md content-type $(hdr content-type)"
  hdr link | grep -qF "<$CANON/$p>; rel=\"canonical\"" || fail "${u}index.md Link header: $(hdr link)"
done

# robots, llms, sitemap
s=$(fetch "$BASE/robots.txt" "$SAFARI" "*/*"); ok; [ "$s" = 200 ] || fail "robots.txt status $s"
grep -qF "Sitemap: $CANON/sitemap.xml" "$TMP/b" || fail "robots.txt lacks sitemap line"
grep -Eqi '^\s*Disallow:\s*\S' "$TMP/b" && fail "robots.txt disallows something"
s=$(fetch "$BASE/llms.txt" "$SAFARI" "*/*"); ok; [ "$s" = 200 ] || fail "llms.txt status $s"
grep -qF "$STORE" "$TMP/b" || fail "llms.txt lacks store link"
LLMS_URLS=$(grep -oE "https://rackettap\.app/[^ )>\"']*" "$TMP/b" | sed 's/[.,;]*$//' | sort -u)
s=$(fetch "$BASE/sitemap.xml" "$SAFARI" "*/*"); ok; [ "$s" = 200 ] || fail "sitemap.xml status $s"
SM_URLS=$(grep -oE '<loc>[^<]+</loc>' "$TMP/b" | sed -E 's#</?loc>##g')
[ "$(echo "$SM_URLS" | grep -c .)" -ge "${#PAGES[@]}" ] || fail "sitemap lists fewer than ${#PAGES[@]} URLs"
for u in $SM_URLS $LLMS_URLS; do
  t="$BASE${u#$CANON}"
  s=$(fetch "$t" "$SAFARI" "*/*"); ok
  [ "$s" = 200 ] || fail "listed URL $u -> $t status $s"
done

# Redirects keep path and query; no loop; unknown 404
for pq in "/live/?id=ABC&t=1" "/tournament/?t=7f3a&m=2" "/live/index.html"; do
  s=$(fetch "$BASE$pq" "$SAFARI" "*/*"); ok
  [ "$s" = 302 ] || fail "$pq status $s (want 302)"
  [ "$(hdr location)" = "$OLD$pq" ] || fail "$pq Location '$(hdr location)' (want $OLD$pq)"
done
for pth in /nope /nope/ /support/nope /CNAME /edge/build.py; do
  s=$(fetch "$BASE$pth" "$SAFARI" "text/html"); ok; [ "$s" = 404 ] || fail "$pth status $s (want 404)"
  s=$(fetch "$BASE$pth" "$CHATGPT" "*/*"); ok; [ "$s" = 404 ] || fail "$pth (ChatGPT-User) status $s (want 404)"
done
s=$(fetch "$BASE/support?x=1" "$SAFARI" "*/*"); ok
{ [ "$s" = 301 ] && [ "$(hdr location)" = "$CANON/support/?x=1" ]; } || fail "/support?x=1 -> $s $(hdr location)"

# Hero video: byte ranges (iPhone Safari needs 206)
VID="$BASE/screenshots/rackettap-anim.mp4"
curl -sS -o "$TMP/b" -D "$TMP/h" -H "Range: bytes=0-1" --max-time 30 "$VID" 2>/dev/null; ok
[ "$(head -1 "$TMP/h" | awk '{print $2}')" = 206 ] || fail "mp4 Range 0-1 status $(head -1 "$TMP/h")"
hdr content-range | grep -Eq '^bytes 0-1/[0-9]+$' || fail "mp4 Content-Range '$(hdr content-range)'"
[ "$(wc -c < "$TMP/b" | tr -d ' ')" = 2 ] || fail "mp4 Range 0-1 body is not 2 bytes"
hdr content-type | grep -qi '^video/mp4' || fail "mp4 content-type $(hdr content-type)"
hdr accept-ranges | grep -qi bytes || fail "mp4 lacks Accept-Ranges"
curl -sS -o /dev/null -D "$TMP/h" -H "Range: bytes=999999999-" --max-time 30 "$VID" 2>/dev/null; ok
head -1 "$TMP/h" | grep -q ' 416' || fail "mp4 unsatisfiable range: $(head -1 "$TMP/h")"
hdr content-range | grep -Eq '^bytes \*/[0-9]+$' || fail "mp4 416 Content-Range '$(hdr content-range)'"

# 404 page is HTML, noindex, linked onward; Markdown visitors get Markdown
fetch "$BASE/nope" "$SAFARI" "text/html" >/dev/null; ok
grep -qi 'noindex' "$TMP/b" && grep -q 'href="/support/"' "$TMP/b" || fail "404 page lacks noindex or support link"
fetch "$BASE/nope" "$CHATGPT" "*/*" >/dev/null; ok
hdr content-type | grep -qi '^text/markdown' || fail "404 for ChatGPT-User not Markdown ($(hdr content-type))"

# http -> https apex (only meaningful on the real domain)
if [ "$BASE" = "$CANON" ]; then
  s=$(fetch "http://rackettap.app/support/?x=1" "$SAFARI" "*/*"); ok
  { [ "$s" = 301 ] && [ "$(hdr location)" = "$CANON/support/?x=1" ]; } || fail "http redirect: $s $(hdr location)"
  s=$(fetch "http://www.rackettap.app/support/?x=1" "$SAFARI" "*/*"); ok
  { [ "$s" = 301 ] && [ "$(hdr location)" = "$CANON/support/?x=1" ]; } || fail "http www redirect: $s $(hdr location)"
fi

# App Store link resolves to RacketTap
final=$(curl -sS -L -o "$TMP/store" -w '%{http_code} %{url_effective}' -A "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15" --max-time 30 "$STORE" 2>/dev/null); ok
case "$final" in 200*id6769837930*) ;; *) fail "App Store link: $final";; esac
grep -qi 'racket' "$TMP/store" || fail "App Store page does not mention RacketTap"

# Old GitHub Pages site unchanged: 200 with no redirect
for pth in / /live/ /tournament/ /support/; do
  s=$(fetch "$OLD$pth" "$SAFARI" "*/*"); ok
  [ "$s" = 200 ] || fail "old site $OLD$pth status $s"
done

# www -> apex only meaningful on the real domain
if [ "$BASE" = "$CANON" ]; then
  s=$(fetch "https://www.rackettap.app/support/?x=1" "$SAFARI" "*/*"); ok
  { [ "$s" = 301 ] && [ "$(hdr location)" = "$CANON/support/?x=1" ]; } || fail "www redirect: $s $(hdr location)"
fi

echo "smoke: $CHECKS checks, $FAILS failures against $BASE"
[ "$FAILS" -eq 0 ]
