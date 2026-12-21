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

# Nginx trusts at most one peer. Without one, it refuses every request. The
# file is replaced only after it has been written completely.
write_peers() {
    trust='' entry=''
    if [ -n "$1" ]; then
        trust="set_real_ip_from $1;"
        entry=" $1 1;"
    fi
    printf '%s\nreal_ip_header X-Real-IP;\ngeo $realip_remote_addr $ernie_edge_peer {\n default 0;\n%s\n}\n' \
        "$trust" "$entry" > "$out/peers.inc.new" && mv -f "$out/peers.inc.new" "$out/peers.inc"
}

# Nginx logs each refused address as edge_peer_rejected; compare it with the trusted one.
report() {
    case "$1" in
        none) echo "nginx error edge_peer_unresolved $proxy" >&2 ;;
        ambiguous) echo "nginx error edge_peer_ambiguous $proxy" >&2 ;;
        *) printf 'Trusted Traefik peer: %s\n' "$1" ;;
    esac
}

proxy=${ERNIE_TRAEFIK_HOST:-}
if [ -z "$proxy" ]; then
    peer=${ERNIE_TRAEFIK_PEER:?Set ERNIE_TRAEFIK_HOST to the Traefik container name or ERNIE_TRAEFIK_PEER to its address}
    case "$peer" in
        *[!0-9A-Fa-f:.]*|'') echo "Expected a single Traefik IP address" >&2; exit 1 ;;
        *:*|*.*.*.*) ;;
        *) echo "Expected a single Traefik IP address" >&2; exit 1 ;;
    esac
    write_peers "$peer"
    report "$peer"
    exit 0
fi

case "$proxy" in
    [!a-zA-Z0-9]*|*[!a-zA-Z0-9_.-]*) echo "Expected the Traefik container name in ERNIE_TRAEFIK_HOST" >&2; exit 1 ;;
esac
interval=${ERNIE_TRAEFIK_RESOLVE_INTERVAL:-5}
case "$interval" in
    ''|0*|*[!0-9]*) echo "Expected whole seconds in ERNIE_TRAEFIK_RESOLVE_INTERVAL" >&2; exit 1 ;;
esac

# Docker's DNS answers with every owner of a name on the shared edge network,
# network aliases included; getent would silently pick one of them. Trust the
# address only if exactly one container answers. Prints the address, "none" or
# "ambiguous". Every failed lookup prints "none", including a timeout and the
# SERVFAIL that an internal network returns for an unknown name, so a former
# address never stays trusted.
resolve() {
    if ! answer=$(nslookup -type=a "$proxy" 127.0.0.11 2>/dev/null); then
        echo none
        return 0
    fi
    addresses=$(printf '%s\n' "$answer" | awk -v name="$proxy" '
        $1 == "Name:" { owner = tolower($2) }
        $1 == "Address:" && owner == tolower(name) && $2 ~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/ { print $2 }
    ' | sort -u)
    case $(printf '%s\n' "$addresses" | grep -c .) in
        0) echo none ;;
        1) echo "$addresses" ;;
        *) echo ambiguous ;;
    esac
}

trusted_peer() {
    case "$1" in none|ambiguous) ;; *) printf '%s' "$1" ;; esac
}

# Prints the IDs of the running Nginx workers, each followed by a space.
workers() {
    ps -o pid,args | awk '$2 == "nginx:" && $3 == "worker" { printf "%s ", $1 }'
}

# Puts a lookup result into effect. "nginx -s reload" succeeds once it has sent
# the signal, even if Nginx then rejects the configuration and keeps the old one.
# Nginx starts new workers only for a configuration it accepted, so a new worker
# confirms the change. Returns 1 if the change did not take effect and 2 while
# Nginx has not started yet.
apply() {
    before=$(workers)
    [ -n "$before" ] || return 2
    write_peers "$(trusted_peer "$1")" || return 1
    nginx -s reload 2>/dev/null || return 1
    tries=50
    while [ "$tries" -gt 0 ]; do
        sleep 0.2
        for pid in $(workers); do
            case " $before" in *" $pid "*) ;; *) return 0 ;; esac
        done
        tries=$((tries - 1))
    done
    return 1
}

current=$(resolve)
echo "Following Traefik container: $proxy"
write_peers "$(trusted_peer "$current")"
report "$current"

# Traefik receives a new address when it is restarted or recreated. Follow it
# without a redeployment. A change that did not take effect is reported once
# and retried with every lookup until Nginx runs the latest answer.
(
    set +e
    failed=''
    while sleep "$interval"; do
        next=$(resolve)
        [ "$next" != "$current" ] || [ -n "$failed" ] || continue
        apply "$next"
        case $? in
            0)
                current=$next failed=''
                report "$current"
                ;;
            1)
                [ "$next" = "$failed" ] || echo "nginx error edge_peer_update_failed $proxy" >&2
                failed=$next
                ;;
        esac
    done
) &
