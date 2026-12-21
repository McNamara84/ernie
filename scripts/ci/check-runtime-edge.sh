#!/usr/bin/env bash
# Exercise the built images on a fresh internal network without host ports or application data.
set -euo pipefail
app_image=${1:?Specify the PHP runtime}
nginx_image=${2:?Specify the Nginx runtime}
scratch=$(mktemp -d)
network=$(docker network create --internal "ernie-edge-check-$(basename "$scratch")")
containers=()
cleanup() {
    for ((i=${#containers[@]}-1; i>=0; i--)); do docker rm -fv "${containers[i]}" >/dev/null; done
    docker network rm "$network" >/dev/null
    rm -f "$scratch/index.php"
    rmdir "$scratch"
}
trap cleanup EXIT
cat > "$scratch/index.php" <<'PHP'
<?php
if (str_starts_with($_SERVER['REQUEST_URI'], '/welcome/')) {
    header('Location: /health');
    exit;
}
header('Content-Type: text/plain');
echo implode('|', [$_SERVER['REMOTE_ADDR'], $_SERVER['HTTPS'], $_SERVER['HTTP_HOST']]);
PHP
# Keep the upstream address reachable after PHP-FPM stops so Nginx sees a
# refused TCP connection (502) even on hosts that time out a removed address.
upstream=$(docker run -d --network "$network" --network-alias app --entrypoint sleep "$nginx_image" 300)
containers+=("$upstream")
app=$(docker create --network "container:$upstream" --entrypoint php-fpm "$app_image")
containers+=("$app")
# docker cp also works with remote Docker daemons and Windows worktrees.
tar -C "$scratch" -cf - index.php | docker cp - "$app:/var/www/html/public/"
docker start "$app" >/dev/null
peer=$(docker run -d --network "$network" --network-alias edge --entrypoint sleep "$nginx_image" 300)
containers+=("$peer")
peer_ip=$(docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$peer")
web=$(docker run -d --network "$network" --network-alias web -e APP_URL=https://ernie.example -e "ERNIE_TRAEFIK_PEER=$peer_ip" "$nginx_image")
containers+=("$web")
for _ in {1..30}; do
    if docker exec "$web" nginx -t >/dev/null 2>&1; then break; fi
    sleep 1
done
docker exec "$web" nginx -t
marker=synthetic-ernie-marker
trusted=(docker exec "$peer" curl -sS --retry 5 --retry-connrefused -H 'Host: ernie.example' -H 'X-Real-IP: 192.0.2.24')
[[ "$("${trusted[@]}" "http://web/reset-password/$marker?email=$marker")" = '192.0.2.24|on|ernie.example' ]]
[[ "$("${trusted[@]}" -o /dev/null -w '%{http_code}' "http://web/welcome/$marker?signature=$marker")" = 302 ]]
headers=$("${trusted[@]}" -D - -o /dev/null -e "https://ernie.example/welcome/?signature=$marker" http://web/health)
grep -iq '^Referrer-Policy: no-referrer' <<< "$headers"
[[ "$(docker exec "$web" curl -s -o /dev/null -w '%{http_code}' -H 'Host: ernie.example' http://127.0.0.1/health)" = 403 ]]
[[ "$(docker exec "$peer" curl -s -o /dev/null -w '%{http_code}' -X PROPFIND -H "Host: $marker.example.test" http://web/health)" = 421 ]]
# One visitor can browse both portals in a short burst. The PHP stub always
# returns 200, so a subsequent 429 can only come from the shared Nginx zone.
pages=$("${trusted[@]}" --retry 0 -w '%{http_code}\n' -o /dev/null 'http://web/doi-search?page=[1-8]' -o /dev/null 'http://web/igsn-search?page=[1-8]')
[[ "$(grep -cx 200 <<< "$pages")" = 16 ]]
overflow=$("${trusted[@]}" --retry 0 -w '%{http_code}\n' -o /dev/null 'http://web/igsn-search?page=[1-12]')
grep -qx 429 <<< "$overflow"
docker exec "$web" logger -p local7.crit -t ernie "Unclassified diagnostic containing $marker"
docker stop "$app" >/dev/null
[[ "$("${trusted[@]}" --retry 0 -o /dev/null -w '%{http_code}' -e "https://ernie.example/$marker" "http://web/welcome/$marker?signature=$marker")" = 502 ]]
access=$(docker logs "$web" 2>/dev/null)
grep -Eq '^GET account 200 ' <<< "$access"
grep -Eq '^GET account 302 ' <<< "$access"
grep -Eq '^GET account 502 ' <<< "$access"
grep -Eq '^OTHER health 421 ' <<< "$access"
grep -Eq '^GET health 403 ' <<< "$access"
grep -Fxq "Trusted Traefik peer: $peer_ip" <<< "$access" || { echo 'Missing the trusted Traefik peer at startup.' >&2; exit 1; }
# Syslog delivery is asynchronous. Check stderr independently of the access records.
for _ in {1..10}; do
    errors=$(docker logs "$web" 2>&1 >/dev/null)
    if grep -Fxq 'nginx error upstream_connect_failed' <<< "$errors"; then break; fi
    sleep 0.5
done
grep -Fxq 'nginx error upstream_connect_failed' <<< "$errors" || { echo 'Missing sanitized Nginx upstream error on stderr.' >&2; exit 1; }
grep -Fxq 'nginx error rate_limited' <<< "$errors" || { echo 'Missing portal rate-limit diagnostic.' >&2; exit 1; }
grep -Fxq 'nginx crit runtime_error' <<< "$errors" || { echo 'Missing sanitized diagnostic for an unclassified critical error.' >&2; exit 1; }
# Only the refused loopback request names its peer, never the trusted Traefik address.
grep -Fxq 'nginx error edge_peer_rejected 127.0.0.1' <<< "$errors" || { echo 'Missing the refused edge peer.' >&2; exit 1; }
if grep -Fxq "nginx error edge_peer_rejected $peer_ip" <<< "$errors"; then
    echo 'The trusted Traefik peer was reported as refused.' >&2
    exit 1
fi
fpm=$(docker logs "$app" 2>&1)
if grep -Fq "$marker" <<< "$access$errors$fpm"; then
    echo 'A synthetic credential reached an access or error log.' >&2
    exit 1
fi
echo 'Canonical origin, client address, peer, refused peer, host, referrer, portal limits and sanitized logs verified.'
