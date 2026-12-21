#!/bin/sh
set -eu
out=/etc/nginx/ernie
mkdir -p "$out"
origin=${APP_URL:?Set the canonical APP_URL}
case "$origin" in
    https://*) authority=${origin#https://}; https=on ;;
    http://*) authority=${origin#http://}; https=off ;;
    *) echo "Invalid APP_URL scheme" >&2; exit 1 ;;
esac
# Reject credentials, path, whitespace, and configuration delimiters.
case "$authority" in ''|*[!a-zA-Z0-9.:-]*) echo "Invalid APP_URL authority" >&2; exit 1 ;; esac
printf '%s\n' "$authority" | grep -Exq '[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?(:[0-9]{1,5})?' || exit 1
host=${authority%%:*}
printf 'server_name %s;\n' "$host" > "$out/host.inc"
printf 'fastcgi_param HTTPS %s;\nfastcgi_param HTTP_HOST %s;\n' "$https" "$authority" > "$out/fastcgi.inc"

if [ "${ERNIE_EDGE_MODE:-traefik}" = loopback-candidate ]; then
    # This isolated Compose project publishes solely on the host's loopback interface.
    printf 'map $remote_addr $ernie_edge_peer { default 1; }\n' > "$out/peers.inc"
    exit 0
fi
[ "$https" = on ] || { echo "The Traefik origin must use HTTPS" >&2; exit 1; }
peer=${ERNIE_TRAEFIK_PEER:?Set the exact Traefik address on the shared edge network}
# A shared-network DNS alias can have multiple owners. Accept one literal peer.
case "$peer" in
    *[!0-9A-Fa-f:.]*|'') echo "Expected a single Traefik IP address" >&2; exit 1 ;;
    *:*|*.*.*.*) ;;
    *) echo "Expected a single Traefik IP address" >&2; exit 1 ;;
esac
{
    printf 'set_real_ip_from %s;\nreal_ip_header X-Real-IP;\n' "$peer"
    printf 'geo $realip_remote_addr $ernie_edge_peer {\n default 0;\n %s 1;\n}\n' "$peer"
} > "$out/peers.inc"
# Nginx logs each refused address as edge_peer_rejected; compare it with this one.
printf 'Trusted Traefik peer: %s\n' "$peer"
