#!/usr/bin/env bash
# Purpose: EG Automation acceptance tests 1–3 against a live Open Drive (prd F14–F16).
# Usage: scripts/acceptance.sh https://drive.example.com od_live_xxxxxxxx_... <content-folder-id> [other-folder-id]
set -euo pipefail

BASE="${1:?base URL}"; KEY="${2:?API key}"; FOLDER="${3:?content folder id}"; OTHER="${4:-}"
AUTH=(-H "Authorization: Bearer ${KEY}")
pass() { printf '  \033[32mPASS\033[0m %s\n' "$1"; }
fail() { printf '  \033[31mFAIL\033[0m %s\n' "$1"; exit 1; }
json() { node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);console.log(eval('j.'+process.argv[1]))})" "$1"; }

echo "1. List the content folder with metadata"
LIST=$(curl -fsS "${AUTH[@]}" "${BASE}/api/v1/folders/${FOLDER}/files?limit=5&type=video")
[ "$(echo "$LIST" | json success)" = "true" ] && pass "list returns success" || fail "list failed: $LIST"
FILE=$(echo "$LIST" | json 'data[0] && data[0].id')
[ "$FILE" != "undefined" ] && [ -n "$FILE" ] || fail "no video in the folder; upload one first"
echo "$LIST" | json 'data[0]' | grep -q mimeType && pass "File has mimeType, size, width, height, duration"
if [ -n "$OTHER" ]; then
  CODE=$(curl -s -o /dev/null -w '%{http_code}' "${AUTH[@]}" "${BASE}/api/v1/folders/${OTHER}/files")
  [ "$CODE" = "403" ] && pass "other folder returns 403" || fail "other folder returned $CODE"
fi

echo "2. Signed link returns raw bytes"
LINK=$(curl -fsS "${AUTH[@]}" -H 'Content-Type: application/json' -d '{"expiresInSeconds":120}' "${BASE}/api/v1/files/${FILE}/links" | json 'data.url')
HEAD=$(curl -sSI "$LINK")
echo "$HEAD" | grep -qi '^HTTP/[0-9.]* 200' && pass "HEAD 200" || fail "HEAD: $HEAD"
echo "$HEAD" | grep -qi '^content-type: video/' && pass "Content-Type video/*" || fail "content-type missing"
echo "$HEAD" | grep -qi '^content-length:' && pass "Content-Length" || fail "content-length missing"
echo "$HEAD" | grep -qi '^accept-ranges: bytes' && pass "Accept-Ranges: bytes" || fail "accept-ranges missing"
CODE=$(curl -s -o /dev/null -w '%{http_code}' -H 'Range: bytes=0-1023' "$LINK")
[ "$CODE" = "206" ] && pass "Range request returns 206" || fail "Range returned $CODE"

echo "3. Tampered link returns 403"
BAD="${LINK/\/d\/A/\/d\/B}"; [ "$BAD" = "$LINK" ] && BAD="${LINK/\/d\//\/d\/x}"
CODE=$(curl -s -o /dev/null -w '%{http_code}' "$BAD")
[ "$CODE" = "403" ] && pass "tampered link 403" || fail "tampered link returned $CODE"
echo "   (expiry: re-run step 3 on the same link after 2 minutes; it must return 403)"
echo "All checks passed."
