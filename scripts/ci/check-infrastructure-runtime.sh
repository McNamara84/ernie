#!/usr/bin/env bash
set -euo pipefail
mysql_image=${1:?Specify the patched MySQL image}
redis_image=${2:?Specify the patched Redis image}
base=$(docker compose -f docker-compose.dev.yml config --images db)
[[ "$base" =~ ^mysql:9\.7\.[0-9]+@sha256:[0-9a-f]{64}$ ]]

# Only start the replacement if it contains the exact pinned server binary.
server_hash() {
    docker run --rm --network none --entrypoint sh "$1" -ec 'sha256sum "$(command -v mysqld)"'
}
base_hash=$(server_hash "$base")
patched_hash=$(server_hash "$mysql_image")
if [[ "$patched_hash" != "$base_hash" ]]; then
    echo 'The patched MySQL image must contain the pinned development server binary.' >&2
    exit 1
fi

db=
redis=
volume=$(docker volume create)
cleanup() {
    if [[ -n "$redis" ]]; then docker rm -fv "$redis" >/dev/null; fi
    if [[ -n "$db" ]]; then docker rm -fv "$db" >/dev/null; fi
    docker volume rm "$volume" >/dev/null
}
trap cleanup EXIT

query() {
    docker exec -i -e MYSQL_PWD=fixture "$db" mysql --protocol=tcp -h 127.0.0.1 -u fixture -Ns fixture "$@"
}

start_mysql() {
    db=$(docker run -d --network none --mount "type=volume,source=$volume,target=/var/lib/mysql" \
        -e MYSQL_RANDOM_ROOT_PASSWORD=yes -e MYSQL_DATABASE=fixture -e MYSQL_USER=fixture -e MYSQL_PASSWORD=fixture "$1")
    for _ in {1..90}; do
        if query -e 'SELECT 1' >/dev/null 2>&1; then return; fi
        sleep 1
    done
    echo 'MySQL did not accept connections on the fixture volume.' >&2
    return 1
}

stop_mysql() {
    docker stop --time 60 "$db" >/dev/null
    docker rm "$db" >/dev/null
    db=
}

start_mysql "$base"
query -e "CREATE TABLE records (id INT PRIMARY KEY, value VARCHAR(32)); INSERT INTO records VALUES (1,'preserved-data');"
stop_mysql

start_mysql "$mysql_image"
[[ "$(query -e 'SELECT value FROM records WHERE id=1')" = preserved-data ]]
dump=$(docker exec -e MYSQL_PWD=fixture "$db" mysqldump --protocol=tcp -h 127.0.0.1 -u fixture \
    --single-transaction --no-tablespaces --set-gtid-purged=OFF --skip-masking-policies fixture)
query -e 'DROP TABLE records'
query <<< "$dump"
[[ "$(query -e 'SELECT value FROM records WHERE id=1')" = preserved-data ]]
stop_mysql

start_mysql "$base"
[[ "$(query -e 'SELECT value FROM records WHERE id=1')" = preserved-data ]]
echo 'MySQL binary, existing data volume, SQL dump/restore and return to the original image passed.'

redis=$(docker run -d --network none "$redis_image")
for _ in {1..30}; do
    if [[ "$(docker exec "$redis" redis-cli ping 2>/dev/null)" = PONG ]]; then break; fi
    sleep 1
done
[[ "$(docker exec "$redis" redis-cli set ernie:fixture patched)" = OK ]]
[[ "$(docker exec "$redis" redis-cli get ernie:fixture)" = patched ]]
echo 'Redis startup and read/write passed.'
