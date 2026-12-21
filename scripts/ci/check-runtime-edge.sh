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
# A restarted or recreated Traefik receives a new address. Follow it by its
# container name on the edge network.
proxy_name="ernie-edge-proxy-$(basename "$scratch")"
proxy_host="$proxy_name.$(docker network inspect --format '{{.Name}}' "$network")"
proxy=$(docker run -d --name "$proxy_name" --network "$network" --entrypoint sleep "$nginx_image" 300)
containers+=("$proxy")
follow=$(docker run -d --network "$network" --network-alias follow -e APP_URL=https://ernie.example \
    -e "ERNIE_TRAEFIK_HOST=$proxy_host" -e ERNIE_TRAEFIK_RESOLVE_INTERVAL=1 "$nginx_image")
containers+=("$follow")
status_via() {
    docker exec "$1" curl -s --retry 5 --retry-connrefused -o /dev/null -w '%{http_code}' -H 'Host: ernie.example' http://follow/health
}
await_status() {
    for _ in {1..40}; do
        if [[ "$(status_via "$1")" = "$2" ]]; then return 0; fi
        sleep 0.5
    done
    echo "Expected HTTP $2 through $1 after the Traefik address changed." >&2
    exit 1
}
await_log() {
    for _ in {1..40}; do
        logs=$(docker logs "$follow" 2>&1)
        if grep -Fxq "$1" <<< "$logs"; then return 0; fi
        sleep 0.5
    done
    echo "Missing the log line: $1" >&2
    exit 1
}
await_status "$proxy" 200
old_ip=$(docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$proxy")
# The renamed container keeps the old address, so the new owner of the name needs another one.
docker rename "$proxy_name" "$proxy_name-old"
moved=$(docker run -d --name "$proxy_name" --network "$network" --entrypoint sleep "$nginx_image" 300)
containers+=("$moved")
new_ip=$(docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$moved")
await_status "$moved" 200
[[ "$(status_via "$proxy")" = 403 ]]
# A second owner of the name, such as a network alias, makes it ambiguous.
squatter=$(docker run -d --network "$network" --network-alias "$proxy_name" --entrypoint sleep "$nginx_image" 300)
containers+=("$squatter")
await_status "$moved" 403
# While Traefik is away, the alias is the only answer. Its reverse lookup names
# another container, so it is not trusted.
docker network disconnect "$network" "$moved"
await_log "nginx error edge_peer_mismatch $proxy_host"
[[ "$(status_via "$squatter")" = 403 ]]
# A failed lookup trusts nobody. On this internal network, Docker answers a name
# without an owner with SERVFAIL instead of NXDOMAIN.
docker network disconnect "$network" "$squatter"
await_log "nginx error edge_peer_unresolved $proxy_host"
# Nginx can accept the reload signal and still keep its old configuration, here
# because it cannot bind an extra listener. The change is reported once and
# retried until it takes effect.
docker rename "$proxy_name" "$proxy_name-moved"
docker exec "$follow" sh -c 'cp /etc/nginx/ernie/host.inc /tmp/host.inc && echo "listen 192.0.2.1:8080;" >> /etc/nginx/ernie/host.inc'
returned=$(docker run -d --name "$proxy_name" --network "$network" --entrypoint sleep "$nginx_image" 300)
containers+=("$returned")
returned_ip=$(docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$returned")
await_log "nginx error edge_peer_update_failed $proxy_host"
[[ "$(status_via "$returned")" = 403 ]]
docker exec "$follow" cp /tmp/host.inc /etc/nginx/ernie/host.inc
await_status "$returned" 200
# Requests stay held while a change is pending, so a failed update cannot leave
# the former peer trusted.
docker exec "$follow" sh -c 'echo "listen 192.0.2.1:8080;" >> /etc/nginx/ernie/host.inc'
docker network connect --alias "$proxy_name" "$network" "$squatter"
await_status "$returned" 403
docker exec "$follow" cp /tmp/host.inc /etc/nginx/ernie/host.inc
docker network disconnect "$network" "$squatter"
await_status "$returned" 200
# A former worker still finishes a request whose headers had partly arrived
# before a reload, and it answers with the former configuration. Requests stay
# held until every former worker has exited.
worker_pids() {
    docker exec "$follow" ps -o pid,args | awk '$2 == "nginx:" && $3 == "worker" { print $1 }'
}
await_reload() {
    local pid
    for _ in {1..40}; do
        for pid in $(worker_pids); do
            grep -Fxq "$pid" <<< "$initial_workers" || return 0
        done
        sleep 0.5
    done
    echo 'Nginx did not reload after the Traefik name changed.' >&2
    exit 1
}
# Ports below Docker's ephemeral range keep the partial requests apart from curl.
await_connection() {
    for _ in {1..40}; do
        if docker exec "$follow" netstat -tn | grep -Eq "[[:space:]]${returned_ip//./[.]}:$1[[:space:]]+ESTABLISHED"; then return 0; fi
        sleep 0.5
    done
    echo "The partial request from port $1 did not connect." >&2
    exit 1
}
initial_workers=$(worker_pids)
docker exec -d "$returned" sh -c '{ printf "GET /health HTTP/1.1\r\nHost: ernie.example\r\n"; until [ -e /tmp/go ]; do sleep 0.1; done; printf "Connection: close\r\n\r\n"; sleep 5; } | nc -p 20001 follow 80 > /tmp/partial'
await_connection 20001
docker network connect --alias "$proxy_name" "$network" "$squatter"
await_reload
# Without the hold, the former worker would accept the returned proxy by now.
sleep 1
docker exec "$returned" touch /tmp/go
for _ in {1..40}; do
    partial=$(docker exec "$returned" cat /tmp/partial)
    if [[ -n "$partial" ]]; then break; fi
    sleep 0.5
done
[[ "$partial" == 'HTTP/1.1 403 '* ]] || { echo "A former worker answered a held request with: ${partial%%$'\r'*}" >&2; exit 1; }
# A request that never completes keeps its former worker for ten seconds at
# most. Then the worker is stopped and the hold ends.
docker exec -d "$returned" sh -c '{ printf "GET /health HTTP/1.1\r\nHost: ernie.example\r\n"; sleep 60; } | nc -p 20002 follow 80'
await_connection 20002
docker network disconnect "$network" "$squatter"
await_status "$returned" 200
follow_out=$(docker logs "$follow" 2>/dev/null)
follow_err=$(docker logs "$follow" 2>&1 >/dev/null)
[[ "$(grep '^Trusted Traefik peer: ' <<< "$follow_out" | tail -n 1)" = "Trusted Traefik peer: $returned_ip" ]] || { echo 'Missing the retried Traefik address.' >&2; exit 1; }
[[ "$(grep -Fxc "nginx error edge_peer_update_failed $proxy_host" <<< "$follow_err")" = 2 ]] || { echo 'Each failed update was not reported exactly once.' >&2; exit 1; }
grep -Fxq "Following Traefik container: $proxy_host" <<< "$follow_out" || { echo 'Missing the followed Traefik container.' >&2; exit 1; }
grep -Fxq "Trusted Traefik peer: $old_ip" <<< "$follow_out" || { echo 'Missing the initial Traefik address.' >&2; exit 1; }
grep -Fxq "Trusted Traefik peer: $new_ip" <<< "$follow_out" || { echo 'Missing the changed Traefik address.' >&2; exit 1; }
grep -Fxq "nginx error edge_peer_rejected $old_ip" <<< "$follow_err" || { echo 'Missing the refused former Traefik address.' >&2; exit 1; }
grep -Fxq "nginx error edge_peer_ambiguous $proxy_host" <<< "$follow_err" || { echo 'Missing the ambiguous Traefik name.' >&2; exit 1; }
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
echo 'Canonical origin, client address, peer, followed, mismatched, unresolved, held and refused peers, host, referrer, portal limits and sanitized logs verified.'
