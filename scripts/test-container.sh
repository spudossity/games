#!/usr/bin/env bash
set -euo pipefail

image="${1:?image}"
name="games-container-test"
csp="default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'"
fixture="$(mktemp)"

cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  rm -f "$fixture"
}
trap cleanup EXIT
cleanup

cat > "$fixture" <<'EOF'
location = /games/sudoku {
  include /etc/nginx/games/headers.conf;
  return 301 /games/sudoku/;
}
EOF
chmod 644 "$fixture"

docker run -d --name "$name" --read-only --tmpfs /tmp \
  -v "$fixture:/etc/nginx/games/redirects.conf:ro" \
  -p 18080:8080 "$image" >/dev/null

for _ in $(seq 1 30); do
  if curl -fsS -o /dev/null http://127.0.0.1:18080/games/; then
    break
  fi
  sleep 1
done

test "$(docker inspect -f '{{.Config.User}}' "$name")" = "101"
test "$(docker inspect -f '{{.HostConfig.ReadonlyRootfs}}' "$name")" = "true"
test "$(docker exec "$name" id -u)" = "101"
docker inspect -f '{{json .Config.ExposedPorts}}' "$name" | grep -q '"8080/tcp"'

headers() {
  curl -sS -D - -o /dev/null -H 'Accept-Encoding: identity' "$1"
}

expect_status() {
  local url=$1 want=$2
  local got
  got=$(curl -sS -o /dev/null -w '%{http_code}' "$url")
  if [ "$got" != "$want" ]; then
    echo "status $got for $url, want $want" >&2
    docker logs "$name" >&2 || true
    exit 1
  fi
}

header_value() {
  local url=$1 name=$2
  headers "$url" | tr -d '\r' | awk -v n="$name" 'BEGIN{IGNORECASE=1} tolower($0) ~ "^" n ":" {sub(/^[^:]*:[[:space:]]*/, ""); print}'
}

expect_csp() {
  local url=$1
  local count value
  count=$(headers "$url" | tr -d '\r' | grep -ci '^content-security-policy:' || true)
  if [ "$count" != "1" ]; then
    echo "expected one CSP header on $url, got $count" >&2
    headers "$url" >&2
    exit 1
  fi
  value=$(header_value "$url" "content-security-policy")
  if [ "$value" != "$csp" ]; then
    echo "unexpected CSP on $url: $value" >&2
    exit 1
  fi
}

expect_cache() {
  local url=$1 want=$2
  local value
  value=$(header_value "$url" "cache-control")
  if [ "$value" != "$want" ]; then
    echo "Cache-Control on $url is '$value', want '$want'" >&2
    exit 1
  fi
}

expect_location() {
  local url=$1 want=$2
  local value
  value=$(header_value "$url" "location")
  if [ "$value" != "$want" ]; then
    echo "Location on $url is '$value', want '$want'" >&2
    exit 1
  fi
}

base=http://127.0.0.1:18080

expect_status "$base/" 404
expect_status "$base/games" 301
expect_status "$base/games/" 200
expect_status "$base/games/sudoku" 301
expect_status "$base/games/missing-page" 404

expect_location "$base/games" "/games/"
expect_location "$base/games/sudoku" "/games/sudoku/"

for path in / /games /games/ /games/sudoku /games/missing-page; do
  expect_csp "$base$path"
done

expect_cache "$base/games/" "no-cache"
expect_cache "$base/games/games.json" "no-cache"

asset=$(docker exec "$name" sh -c 'find /usr/share/nginx/html/games -path "*/assets/*" -type f | head -n 1')
test -n "$asset"
rel=${asset#/usr/share/nginx/html}
expect_status "$base$rel" 200
expect_csp "$base$rel"
expect_cache "$base$rel" "public, max-age=31536000, immutable"

expect_csp "$base/games/sw.js"
if headers "$base/games/sw.js" | tr -d '\r' | grep -qi '^service-worker-allowed:'; then
  echo "Service-Worker-Allowed must not be sent" >&2
  exit 1
fi
if docker exec "$name" test -f /usr/share/nginx/html/games/sw.js; then
  expect_cache "$base/games/sw.js" "no-cache"
fi

if docker exec "$name" test -f /usr/share/nginx/html/games/manifest.webmanifest; then
  expect_csp "$base/games/manifest.webmanifest"
  expect_cache "$base/games/manifest.webmanifest" "no-cache"
  ctype=$(header_value "$base/games/manifest.webmanifest" "content-type")
  case "$ctype" in
    application/manifest+json*) ;;
    *) echo "manifest content-type $ctype" >&2; exit 1 ;;
  esac
fi

echo "container checks passed"
