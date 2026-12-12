#!/usr/bin/env bash
# Uji adapter staging EZRAB (lokal / di server staging).
# Memakai kode akses UJI sekali pakai — bukan kredensial asli.
# Prasyarat: node >= 20, curl. Jalankan dari folder paket.
set -u
cd "$(dirname "$0")"
PORT="${PORT:-3100}"
BASE="http://127.0.0.1:${PORT}"
API_DIR="${EZRAB_API_DIR:-$HOME/workspace/ezrab-unified/api}"
DIST_DIR="${EZRAB_DIST_DIR:-/tmp/ezrab-fixture-dist}"
TEST_CODE="kode-uji-staging-123"
PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); echo "  LOLOS  $1"; }
bad()  { FAIL=$((FAIL+1)); echo "  GAGAL  $1  (dapat: $2)"; }
code() { curl -s -o /tmp/ezrab-test-body -w '%{http_code}' "$@"; }

start_adapter() {
  env -i PATH="$PATH" HOME="$HOME" PORT="$PORT" \
    EZRAB_API_DIR="$API_DIR" EZRAB_DIST_DIR="$DIST_DIR" \
    "$@" node app/server.mjs > /tmp/ezrab-adapter.log 2>&1 &
  echo $!
}
wait_up() { for i in $(seq 1 30); do curl -s -o /dev/null "$BASE/api/ai/engine-status" && return 0; sleep 0.3; done; return 1; }

echo "== Fase 1: gerbang TERKONFIGURASI (kode uji) =="
PID=$(start_adapter EZRAB_ACCESS_CODE="$TEST_CODE" EZRAB_ACCESS_SESSION_SECRET="rahasia-uji-minimal-16-karakter" CORS_ALLOWED_ORIGINS="$BASE")
wait_up || { echo "adapter tidak naik"; cat /tmp/ezrab-adapter.log; exit 1; }

C=$(code "$BASE/"); [ "$C" = 200 ] && grep -qi ezrab /tmp/ezrab-test-body && ok "GET / 200 + index" || bad "GET /" "$C"
C=$(code "$BASE/favicon.png"); [ "$C" = 200 ] && ok "GET /favicon.png 200 (berkas nyata)" || bad "favicon" "$C"
F=$(find "$DIST_DIR/fonts" -name '*.woff2' | head -1 | sed "s|$DIST_DIR||")
C=$(code "$BASE$F"); [ "$C" = 200 ] && ok "GET font woff2 200 ($F)" || bad "font" "$C"
V=$(find "$DIST_DIR/videos" -name '*.mp4' | head -1 | sed "s|$DIST_DIR||")
C=$(curl -s -o /dev/null -w '%{http_code}' -H 'Range: bytes=0-99' "$BASE$V"); [ "$C" = 206 ] && ok "Range video 206 ($V)" || bad "range" "$C"
C=$(code "$BASE/fitur"); [ "$C" = 200 ] && ok "SPA fallback /fitur 200" || bad "spa fallback" "$C"
C=$(code "$BASE/assets/tidak-ada-xyz.js"); [ "$C" = 404 ] && ok "aset hilang 404 jujur" || bad "aset hilang" "$C"
C=$(code "$BASE/app/dashboard"); LOC=$(curl -s -o /dev/null -w '%{redirect_url}' "$BASE/app/dashboard")
[ "$C" = 307 ] && case "$LOC" in *"/access?next="*) ok "/app tanpa sesi 307 -> /access";; *) bad "redirect app" "$LOC";; esac || bad "/app tanpa sesi" "$C"
C=$(code "$BASE/access"); [ "$C" = 200 ] && ok "GET /access 200 (halaman gerbang)" || bad "/access" "$C"
C=$(code "$BASE/api/ai/engine-status"); grep -q '"no_keys"' /tmp/ezrab-test-body && ok "engine-status publik jujur no_keys" || bad "engine-status" "$C $(cat /tmp/ezrab-test-body)"
C=$(code "$BASE/api/credits/usage"); [ "$C" = 401 ] && grep -q ACCESS_REQUIRED /tmp/ezrab-test-body && ok "API sensitif tanpa sesi 401 ACCESS_REQUIRED" || bad "api tanpa sesi" "$C"
C=$(code -X POST -H 'Content-Type: application/json' -d '{"code":"salah"}' "$BASE/api/access/verify")
[ "$C" = 401 ] && ok "kode salah 401 INVALID_CODE" || bad "kode salah" "$C"
C=$(curl -s -c /tmp/ezrab-cookies -o /tmp/ezrab-test-body -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d "{\"code\":\"$TEST_CODE\"}" "$BASE/api/access/verify")
[ "$C" = 200 ] && grep -q ezrab_access /tmp/ezrab-cookies && ok "kode benar 200 + cookie sesi" || bad "kode benar" "$C"
C=$(code -b /tmp/ezrab-cookies "$BASE/app/dashboard"); [ "$C" = 200 ] && ok "/app dengan sesi 200" || bad "/app dengan sesi" "$C"
C=$(code -b /tmp/ezrab-cookies "$BASE/api/credits/usage"); grep -qE 'AUTH_REQUIRED|CREDITS_NOT_CONFIGURED' /tmp/ezrab-test-body && ok "usage lolos gerbang, handler menolak jujur (tanpa JWT / meter dorman)" || bad "usage dengan sesi" "$C $(cat /tmp/ezrab-test-body)"
C=$(code -b /tmp/ezrab-cookies -X POST -H 'Content-Type: application/json' -d '{"feature":"chat"}' "$BASE/api/credits/estimate")
grep -q AUTH_REQUIRED /tmp/ezrab-test-body && ok "credits/estimate menolak jujur tanpa JWT" || bad "estimate" "$C $(cat /tmp/ezrab-test-body)"
C=$(code -b /tmp/ezrab-cookies -X POST -H 'Content-Type: application/json' -d '{"message":"halo"}' "$BASE/api/ai/chat")
grep -qiE 'AI_UNAVAILABLE|tidak tersedia|no_keys|belum|provider|kunci|gateway|auth|token' /tmp/ezrab-test-body && ok "ai/chat tanpa kunci AI menolak jujur (tanpa panggilan berbayar)" || bad "ai/chat" "$C $(head -c 200 /tmp/ezrab-test-body)"
C=$(code "$BASE/api/tidak-ada"); [ "$C" = 404 ] && ok "endpoint tak dikenal 404" || bad "endpoint tak dikenal" "$C"
C=$(curl -s -o /dev/null -w '%{http_code}' -H 'Origin: https://situs-jahat.example' "$BASE/api/ai/engine-status")
[ "$C" = 403 ] && ok "CORS origin asing 403" || bad "cors asing" "$C"
kill "$PID" 2>/dev/null; sleep 0.5

echo "== Fase 2: gerbang TIDAK terkonfigurasi (fail-closed) =="
PID=$(start_adapter)
wait_up || { echo "adapter tidak naik"; cat /tmp/ezrab-adapter.log; exit 1; }
C=$(code "$BASE/api/credits/usage"); [ "$C" = 503 ] && grep -q ACCESS_NOT_CONFIGURED /tmp/ezrab-test-body && ok "API tanpa konfigurasi 503 ACCESS_NOT_CONFIGURED" || bad "api tak terkonfigurasi" "$C"
C=$(code "$BASE/app/dashboard"); [ "$C" = 307 ] && ok "/app tanpa konfigurasi tetap tertutup (307)" || bad "/app tak terkonfigurasi" "$C"
C=$(code -X POST -H 'Content-Type: application/json' -d '{"code":"apa saja"}' "$BASE/api/access/verify")
[ "$C" = 503 ] && ok "verify tanpa konfigurasi 503" || bad "verify tak terkonfigurasi" "$C"
kill "$PID" 2>/dev/null

echo
echo "Hasil: $PASS lolos, $FAIL gagal"
[ "$FAIL" = 0 ]
