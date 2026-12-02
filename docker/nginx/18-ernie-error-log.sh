#!/bin/sh
set -eu

# HTTP errors can contain credentials anywhere in the message, including FastCGI
# output. Send only the severity and a known cause from the private syslog socket
# to container stderr. The pipe is the only destination for the original record.
syslogd -n -f /dev/null -O - -l 4 | while read -r _month _day _time _host priority tag message; do
    [ "$tag" = ernie: ] || continue
    case "$priority" in
        local7.err) level=error ;;
        local7.crit) level=crit ;;
        local7.alert) level=alert ;;
        local7.emerg) level=emerg ;;
        *) continue ;;
    esac

    # Nginx's syslog body starts with its date, time, [level] and pid#tid:.
    # Connection-specific messages also have a "*<number> " prefix.
    case "$message" in
        ????/??/??' '??:??:??' ['*)
            message=${message#*'] '}
            message=${message#*': '}
            ;;
    esac
    case "${message#\** }" in
        'connect() failed'*) cause=upstream_connect_failed ;;
        'upstream timed out'*) cause=upstream_timeout ;;
        'upstream prematurely closed connection'*) cause=upstream_closed ;;
        'upstream sent too big header'*) cause=upstream_header_too_large ;;
        'FastCGI sent in stderr'*) cause=fastcgi_stderr ;;
        'limiting requests'*) cause=rate_limited ;;
        *) cause=runtime_error ;;
    esac
    printf 'nginx %s %s\n' "$level" "$cause"
done >&2 &

# The official entrypoint starts Nginx after this hook returns.
for attempt in 1 2 3 4 5; do
    [ -S /dev/log ] && exit 0
    sleep 1
done
[ -S /dev/log ] || { echo 'Nginx error log socket did not start' >&2; exit 1; }
