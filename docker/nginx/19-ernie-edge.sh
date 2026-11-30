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
peer=${ERNIE_TRAEFIK_PEER:-traefik}
case "$peer" in ''|*[!a-zA-Z0-9.:-]*) echo "Invalid Traefik peer" >&2; exit 1 ;; esac
addresses=$(getent hosts "$peer" | awk '{print $1}' | sort -u)
[ -n "$addresses" ] || { echo "Cannot resolve the configured Traefik peer" >&2; exit 1; }
{
    for ip in $addresses; do
        printf '%s\n' "$ip" | grep -Eq '^[0-9A-Fa-f:.]+$' || exit 1
        printf 'set_real_ip_from %s;\n' "$ip"
    done
    printf 'real_ip_header X-Real-IP;\ngeo $realip_remote_addr $ernie_edge_peer {\n default 0;\n'
    for ip in $addresses; do printf ' %s 1;\n' "$ip"; done
    printf '}\n'
} > "$out/peers.inc"
