#!/usr/bin/env bash
# Run exclusively against new, isolated containers and their anonymous data volumes.
set -euo pipefail
image=${1:?Specify the 9.7 image to verify}
created=()
cleanup() { for id in "${created[@]}"; do docker rm -fv "$id" >/dev/null; done; }
trap cleanup EXIT
ready() {
    for _ in {1..90}; do
        if docker exec "$1" mysql -h127.0.0.1 -uroot -Nse 'SELECT 1' >/dev/null 2>&1; then return; fi
        sleep 2
    done
    echo 'Isolated database failed to initialize.' >&2
    return 1
}
for _ in 1 2; do
    id=$(docker run -d --network none -e MYSQL_ALLOW_EMPTY_PASSWORD=yes "$image")
    created+=("$id")
    ready "$id"
done
src=${created[0]}
dest=${created[1]}
version=$(docker exec "$src" mysql -Nse 'SELECT VERSION()')
[[ "$version" =~ ^9\.7\. ]]
docker exec "$src" sh -ec 'test "$(stat -c %u /proc/1)" = "$(id -u mysql)"'
docker exec "$src" mysql -e 'CREATE DATABASE restore_check; CREATE TABLE restore_check.sample (id INT PRIMARY KEY); INSERT INTO restore_check.sample VALUES (7);'
docker restart "$src" >/dev/null
ready "$src"
docker exec "$src" mysqldump --databases restore_check | docker exec -i "$dest" mysql
[[ "$(docker exec "$dest" mysql -Nse 'SELECT id FROM restore_check.sample')" = 7 ]]
echo "Verified MySQL $version, process owner, restart and independent restore."
