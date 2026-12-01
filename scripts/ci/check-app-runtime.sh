#!/usr/bin/env bash
# Exercise the release entrypoint and both dump clients against a disposable development-version server.
set -euo pipefail
image=${1:?Specify the application runtime image}
scratch=$(mktemp -d)
network=$(docker network create --internal "ernie-dump-$(basename "$scratch")")
db=
cleanup() {
    if [[ -n "$db" ]]; then docker rm -fv "$db" >/dev/null; fi
    docker network rm "$network" >/dev/null
    rm -f "$scratch/dump.sql"
    rmdir "$scratch"
}
trap cleanup EXIT
server=$(docker compose -f docker-compose.dev.yml config --images db)
[[ "$server" =~ ^mysql:9\.7\.[0-9]+@sha256:[0-9a-f]{64}$ ]]
db=$(docker run -d --network "$network" --network-alias db --tmpfs /var/lib/mysql \
    -e MYSQL_RANDOM_ROOT_PASSWORD=yes -e MYSQL_DATABASE=fixture -e MYSQL_USER=fixture -e MYSQL_PASSWORD=fixture "$server")
sql=(docker exec -i -e MYSQL_PWD=fixture "$db" mysql --protocol=tcp -h 127.0.0.1 -u fixture -Ns fixture)
for _ in {1..90}; do
    if "${sql[@]}" -e 'SELECT 1' >/dev/null 2>&1; then break; fi
    sleep 1
done
[[ "$("${sql[@]}" -e 'SELECT VERSION()')" == 9.7.* ]]
"${sql[@]}" -e "CREATE TABLE records (id INT PRIMARY KEY, value VARCHAR(32)); INSERT INTO records VALUES (1,'candidate-dump'); CREATE TABLE usage_events LIKE records; INSERT INTO usage_events VALUES (2,'excluded-event');"

# The worker must boot Laravel through the real entrypoint and drop to the deployed UID/GID.
docker run --rm --network "$network" -e ERNIE_CONTAINER_ROLE=queue \
    -e APP_KEY=base64:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA= \
    -e DB_HOST=db -e DB_DATABASE=fixture -e DB_USERNAME=fixture -e DB_PASSWORD=fixture \
    -e CACHE_STORE=array -e SESSION_DRIVER=array -e QUEUE_CONNECTION=sync \
    "$image" php -d memory_limit=2G -r '
        require "vendor/autoload.php";
        $app = require "bootstrap/app.php";
        $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
        if (posix_geteuid() !== 33 || posix_getegid() !== 33) throw new RuntimeException("Incorrect worker identity");
        if (Illuminate\Support\Facades\DB::table("records")->value("value") !== "candidate-dump") throw new RuntimeException("PDO read failed");
        $ca = openssl_x509_fingerprint(file_get_contents("/usr/local/share/ca-certificates/sumariopmd-ca.crt"));
        $bundle = file_get_contents(openssl_get_cert_locations()["default_cert_file"]);
        preg_match_all("~-----BEGIN CERTIFICATE-----.+?-----END CERTIFICATE-----~s", $bundle, $certificates);
        if (!in_array($ca, array_map("openssl_x509_fingerprint", $certificates[0]), true)) throw new RuntimeException("Legacy CA missing from default trust store");
    '

dump=(docker run --rm --network "$network" --user 33:33 -e MYSQL_PWD=fixture)
flags=(--protocol=tcp -h db -u fixture --single-transaction --quick --no-tablespaces --skip-comments --hex-blob --routines --events --triggers)
for client in mysqldump mysql-legacy-mysqldump; do
    options=(--ssl --skip-ssl-verify-server-cert --ignore-table-data=fixture.usage_events)
    if [[ "$client" == mysql-legacy-mysqldump ]]; then
        options=(--ssl-mode=REQUIRED --column-statistics=0 --set-gtid-purged=OFF)
    fi
    "${dump[@]}" --entrypoint "$client" "$image" "${flags[@]}" "${options[@]}" fixture > "$scratch/dump.sql"
    grep -q 'candidate-dump' "$scratch/dump.sql"
    if [[ "$client" == mysqldump ]] && grep -q 'excluded-event' "$scratch/dump.sql"; then exit 1; fi
    "${sql[@]}" -e 'DROP TABLE records, usage_events'
    "${sql[@]}" < "$scratch/dump.sql"
    [[ "$("${sql[@]}" -e 'SELECT value FROM records WHERE id=1')" == candidate-dump ]]
done
echo 'Laravel worker, PDO, legacy CA installation and both dump/restore paths passed.'
