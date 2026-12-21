#!/bin/sh
set -eu
out=/etc/nginx/ernie
mkdir -p "$out"
# Nginx refuses every request while this file exists (default.conf). It marks a
# pending change of the trusted peer and must not survive a container restart.
hold=$out/edge-hold
rm -f "$hold"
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
        mismatch) echo "nginx error edge_peer_mismatch $proxy" >&2 ;;
        *) printf 'Trusted Traefik peer: %s\n' "$1" ;;
    esac
}

proxy=${ERNIE_TRAEFIK_HOST:-}
if [ -z "$proxy" ]; then
    peer=${ERNIE_TRAEFIK_PEER:?Set ERNIE_TRAEFIK_HOST to <container>.<network> of Traefik or ERNIE_TRAEFIK_PEER to its address}
    case "$peer" in
        *[!0-9A-Fa-f:.]*|'') echo "Expected a single Traefik IP address" >&2; exit 1 ;;
        *:*|*.*.*.*) ;;
        *) echo "Expected a single Traefik IP address" >&2; exit 1 ;;
    esac
    write_peers "$peer"
    report "$peer"
    exit 0
fi

# The name includes the edge network, as a reverse lookup of Traefik's address shows it.
case "$proxy" in
    [!a-zA-Z0-9]*|*[!a-zA-Z0-9_.-]*|*.|*..*) echo "Expected <container>.<network> in ERNIE_TRAEFIK_HOST" >&2; exit 1 ;;
    *.*) ;;
    *) echo "Expected <container>.<network> in ERNIE_TRAEFIK_HOST" >&2; exit 1 ;;
esac
expected=$(printf '%s' "$proxy" | tr 'A-Z' 'a-z')
interval=${ERNIE_TRAEFIK_RESOLVE_INTERVAL:-5}
case "$interval" in
    ''|0*|*[!0-9]*) echo "Expected whole seconds in ERNIE_TRAEFIK_RESOLVE_INTERVAL" >&2; exit 1 ;;
esac

# Docker's DNS answers with every owner of a name, network aliases included.
# For a bare name it may even answer from the private application network
# alone. It resolves <container>.<network> within that network only, unless a
# container somewhere carries the whole name as an alias. A reverse lookup
# names an address after its container and network, never after an alias, and
# container names are unique on a host. So the address is trusted only if it is
# the single answer and its reverse lookup returns ERNIE_TRAEFIK_HOST. getent
# would pick one of several answers, so the forward lookup uses nslookup.
# Prints the address, "none", "ambiguous" or "mismatch". Every failed lookup
# prints "none", including a timeout and the SERVFAIL that an internal network
# returns for an unknown name, so a former address never stays trusted.
resolve() {
    if ! answer=$(nslookup -type=a "$proxy" 127.0.0.11 2>/dev/null); then
        echo none
        return 0
    fi
    # This BusyBox prints "Address: <ip>"; builds that use the C library's
    # resolver print "Address 1: <ip> <name>" instead.
    addresses=$(printf '%s\n' "$answer" | awk -v name="$expected" '
        $1 == "Name:" { owner = tolower($2) }
        owner != name { next }
        $1 == "Address:" { print $2 }
        $1 == "Address" && $2 ~ /^[0-9]+:$/ { print $3 }
    ' | grep -Ex '[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+' | sort -u)
    case $(printf '%s\n' "$addresses" | grep -c .) in
        0) echo none; return 0 ;;
        1) ;;
        *) echo ambiguous; return 0 ;;
    esac
    # Without a reverse entry, getent prints the address itself as the name.
    reverse=$(getent hosts "$addresses" | awk -v ip="$addresses" '$1 == ip && $2 != ip { print tolower($2); exit }')
    case "$reverse" in
        '') echo none ;;
        "$expected") echo "$addresses" ;;
        *) echo mismatch ;;
    esac
}

trusted_peer() {
    case "$1" in none|ambiguous|mismatch) ;; *) printf '%s' "$1" ;; esac
}

# Prints the IDs of the running Nginx workers, each followed by a space. A
# worker that is shutting down is still listed.
workers() {
    ps -o pid,args | awk '$2 == "nginx:" && $3 == "worker" { printf "%s ", $1 }'
}

# Succeeds once a worker runs that was not running before the reload.
new_worker() {
    for pid in $(workers); do
        case " $before" in *" $pid "*) ;; *) return 0 ;; esac
    done
    return 1
}

# Prints the workers that were running before the reload and still run, each
# followed by a space.
former_workers() {
    for pid in $(workers); do
        case " $before" in *" $pid "*) printf '%s ' "$pid" ;; esac
    done
}

# Succeeds once every worker that was running before the reload has exited.
former_workers_gone() {
    [ -z "$(former_workers)" ]
}

# Runs a check every 0.2 seconds until it succeeds, at most $1 times.
await() {
    tries=$1
    shift
    until "$@"; do
        tries=$((tries - 1))
        [ "$tries" -gt 0 ] || return 1
        sleep 0.2
    done
}

# Puts a lookup result into effect. Every request is held while the change is
# pending, so no worker can keep trusting a former peer if the update fails.
# "nginx -s reload" succeeds once it has sent the signal, even if Nginx then
# rejects the configuration and keeps the old one. Nginx starts new workers
# only for a configuration it accepted, so a new worker confirms the change.
# A former worker still finishes requests that had partly arrived, and it
# answers them with the former configuration. The hold therefore lasts until
# every former worker has exited. Former workers get ten seconds to finish
# their requests. Then they are stopped with TERM, Nginx's fast shutdown,
# because worker_shutdown_timeout does not end a request whose headers are
# still arriving. Returns 1 if the change did not take effect and 2 while Nginx
# has not started yet.
apply() {
    before=$(workers)
    [ -n "$before" ] || return 2
    : > "$hold" || return 1
    write_peers "$(trusted_peer "$1")" || return 1
    nginx -s reload 2>/dev/null || return 1
    await 50 new_worker || return 1
    if ! await 50 former_workers_gone; then
        # A worker may exit by itself in the meantime.
        kill -TERM $(former_workers) 2>/dev/null || :
        await 25 former_workers_gone || return 1
    fi
    rm -f "$hold"
}

current=$(resolve)
echo "Following Traefik container: $proxy"
write_peers "$(trusted_peer "$current")"
report "$current"

# Traefik receives a new address when it is restarted or recreated. Follow it
# without a redeployment. A change that did not take effect is reported once
# and retried with every lookup until Nginx runs the latest answer. Requests
# stay held in the meantime.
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
