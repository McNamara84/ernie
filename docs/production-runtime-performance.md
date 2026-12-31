# Production runtime performance

This document covers the runtime settings introduced for the resource, PHP/Laravel, and public-portal cache optimizations. The values in Compose are conservative starting points. Validate them on Stage with a production-sized data set before changing Production.

Stage and Production pull prebuilt application, Nginx, and F-UJI images from GHCR.
Stage follows the newest fully validated `dev` commit, while Production promotes
only the highest published stable release after approval and reuses the exact
`main` image digests tested in the isolated release stack. The initial Portainer migrations,
rollback paths, and troubleshooting procedures are documented in
[stage-container-deployment.md](stage-container-deployment.md) and
[production-container-deployment.md](production-container-deployment.md).

## IGSN CSV imports

Deploy one `igsn-import-queue` consumer per stack alongside the updated general
worker. Keep the existing `IGSN_IMPORT_QUEUE` name across the app, workers and
scheduler to preserve queued jobs. The import worker uses the application
database connection and shares the private upload volume. It inherits both
DCAT profile settings. Imports skip reconciliation for samples with neither a
landing page nor an OAI-PMH format record. Real changes to shared metadata
still trigger reconciliation.

| Setting | Default | Effect |
| --- | --- | --- |
| `IGSN_IMPORT_WORKER_CPUS` | `0.5` | Limits the import container to half a logical CPU. MySQL runs in its own container. |
| `IGSN_IMPORT_SQL_BUDGET_MS` | `1500` | If SQL time during a write exceeds this value, defer that run's next job by one second per full budget, up to five seconds. Use `0` to disable the delay. |

The delay applies to the next write after the current transaction commits.
Other runs can advance during that delay. An owner can pause at a batch
boundary and resume within seven days. The deadline runs from the latest
transition to `paused` (`updated_at`). Status checks and repeated pause requests
leave it unchanged. Keep the daily `prune-igsn-csv-import-files` schedule running.
It marks expired runs as failed, removes staged payloads and deletes the private
CSV after commit. A late resume triggers the same cleanup. Already saved samples
remain available. Resume any paused imports before rolling back to a version
that cannot read the paused state.

On Stage, compare the same dashboard and editor requests before and during a
representative import. Record the 95th percentile response time, VM CPU, and
separate CPU readings for the worker and MySQL. Check the total run time and
compare full 20-row batches near the beginning and end. The worker writes one
`IGSN CSV batch processed` entry per batch to
`storage/logs/igsn-imports-YYYY-MM-DD.log` on the shared storage volume. The
file is not part of the `/logs` page and its downloads. An entry includes the
import ID, sequence, phase, cumulative rows processed, elapsed time, SQL count
and duration, and allocated PHP memory. Timings include synchronous work after
commit. If the editor slows
down, lower the CPU allowance for a busy worker or the SQL budget for a busy
database, redeploy and repeat the same test. Change one value at a time.

## FAIR assessment services

F-UJI and the dedicated `assessment-queue` workers are standard services in the Stage and Production Compose files. A normal Portainer stack deployment therefore creates them without a Compose profile. Before deploying an environment in which assessments should be available, configure `FUJI_ENABLED=true`, `FUJI_USERNAME`, and `FUJI_PASSWORD` in the Portainer stack environment. `FUJI_BASE_URL` normally remains at its internal default, `http://fuji:1071`.

The equivalent CLI starts do not require `--profile`. The Stage command is
valid only from a checkout of the generated `deploy/stage` branch. Do not run
it from `main`: that branch intentionally contains unpublished
`deployment-template` image tags. The Production command is likewise valid
only from a checkout of `deploy/prod`. Normal deployments should follow the
documented Portainer flows.

```bash
# Run only from a checkout of refs/heads/deploy/stage.
docker compose -f docker-compose.stage.yml up -d

# Run only from a checkout of refs/heads/deploy/prod.
docker compose -f docker-compose.prod.yml up -d
```

Compose profiles apply only to local development. With the default `FUJI_ENABLED=false`, Stage and Production keep both services running. The application disables new assessments, and F-UJI serves only `GET /fuji/api/v1/ui/` for the container health check. Credentials can be left empty in this mode. With `FUJI_ENABLED=true`, F-UJI checks that the username and password are both non-blank before starting the evaluator.

The workers process one resource per job and share a Redis-backed limiter. The conservative defaults are concurrency `1`, at most `80` request starts per rolling minute, and at least `750` ms between starts. `FUJI_TIMEOUT=300` accommodates slow evaluations, `FUJI_ASSESSMENT_ITEM_TIMEOUT=330` remains above that HTTP timeout, and `FUJI_ASSESSMENT_LEASE_SECONDS=390` plus `FUJI_ASSESSMENT_QUEUE_RETRY_AFTER=390` remain above the item timeout. Validate F-UJI latency, 429 responses, errors, CPU, and memory on Stage before increasing concurrency. On a host that exposes only one logical CPU, keep `FUJI_ASSESSMENT_CONCURRENCY=1` in the Portainer stack environment so the persisted run configuration and deployed worker count remain consistent.

ERNIE distinguishes resource failures from assessment-service errors. HTTP 4xx responses other than 429 are resource failures. DNS and connection failures, HTTP 429, HTTP 5xx, and invalid service payloads are service errors. Short connection failures and retryable HTTP responses retain bounded retries; a cURL 28 response timeout that already consumed the complete evaluation window is not repeated immediately. Each failed run item stores its error code, sanitized underlying detail, HTTP status, and attempt duration. Completed runs with service errors expose `Retry service errors`, which queues only those items and preserves successful results and resource failures.

After updating a Portainer stack, verify that `fuji` is healthy and that the configured number of `assessment-queue` containers is running. The application caches the F-UJI health result for up to 30 seconds, and the scheduler recovers active persistent runs every minute. Leave an existing `preparing`, `queued`, or `running` run in place: once the workers are available, it resumes without deleting its snapshot or results. If progress does not advance after those two windows, inspect the F-UJI and assessment-worker logs for authentication failures, HTTP 429 responses, timeouts, restarts, or memory pressure.

## Editor requests during background checks

Assistant discovery uses the persistent `assistance` connection and its own
`assistance-queue` service. Its default CPU limit is 0.5 CPU; adjust
`ASSISTANCE_WORKER_CPUS` only after measuring foreground latency and scan progress.
FAIR assessments retain their separate `assessment-queue` workers.

Deploy the new service alongside the existing workers. Jobs already queued on
`default` retain their original destination and must finish on the general worker;
do not purge them. `ASSISTANCE_QUEUE` must match in dispatchers and the consumer.
`ASSISTANCE_JOB_TIMEOUT` defaults to 3600 seconds and its reservation is at least
60 seconds longer. The general database queue now forwards
`DB_QUEUE_RETRY_AFTER` (7260 seconds by default) to cover its existing 7200-second
worker timeout. Recreate app, queue and scheduler services after changing these
settings so their cached configuration agrees.

Authenticated web requests share a 90-second external-operation budget. DataCite
keeps up to ten percent of its configured request window available for interactive
calls, capped by `DATACITE_INTERACTIVE_RESERVED_REQUESTS` (30 by default).
`DATACITE_INTERACTIVE_MAX_WAIT_MS` bounds editor limiter waits (5000 ms by default).
Background requests still obey the total shared quota and yield to waiting editor
requests. A provider-imposed cooldown also applies to interactive requests.
Successful ORCID checks are reused for five minutes; invalid format/checksum and
known missing identifiers remain blocking. The ORCID preflight has a twenty-second
aggregate network budget, followed by the existing explicit warning confirmation
when a provider cannot be checked. No sleeping process retains the ORCID limiter
lock. The editor-facing ORCID API endpoints use the same interactive budget;
cached successful and missing identifiers are still checked after the network
deadline and during warning confirmation.

DataCite releases DOI locks before capacity waits. Lifecycle reads and final
writes each obtain admission immediately before sending. A newer write invalidates
older waiting operations and retries under the DOI lock; a superseded editor
request returns HTTP 409 instead of replaying stale metadata. Tombstone outbox
work also rechecks its lifecycle revision and remote-read version before writing.

Public DataCite reads from relation discovery and correction share a separate
300-request/five-minute budget and provider cooldown across their modules.
Concurrent failures can extend an active cooldown but cannot shorten it.
Other relation sources continue to be queried;
a completed scan during such an outage may have incomplete Event Data suggestions.
Retry discovery after provider recovery when complete supplementary results matter.

## Initial runtime budgets

| Setting | Stage default | Production default | Validation signal |
| --- | ---: | ---: | --- |
| PHP-FPM `pm.max_children` | 3 | 6 | p95 worker RSS, listen queue, `max children reached` |
| PHP-FPM `pm.max_requests` | 500 | 500 | worker RSS trend |
| InnoDB buffer pool | 1 GiB | 3 GiB | physical reads, MySQL RSS, host free memory |
| MySQL `max_connections` | 40 | 60 | peak connected/running threads |
| Free host reserve | at least 15% target | at least 15% target | RSS peaks, filesystem cache, no swap/OOM |

Override the starting values through `PHP_FPM_MAX_CHILDREN`, `PHP_FPM_START_SERVERS`, `PHP_FPM_MIN_SPARE_SERVERS`, `PHP_FPM_MAX_SPARE_SERVERS`, `PHP_FPM_MAX_REQUESTS`, `MYSQL_INNODB_BUFFER_POOL_SIZE`, and `MYSQL_MAX_CONNECTIONS`. The entrypoint accepts positive integers only for FPM settings and validates the generated pool with `php-fpm -tt` before startup. Queue and scheduler containers do not apply FPM overrides.

The PHP memory limit remains 2 GiB per process. It is a safety ceiling, not the memory budget used to calculate worker count.

## Production caches

The production image enables OPcache with timestamp validation and JIT disabled. Each application, queue, and scheduler container owns its own `bootstrap/cache`; restarting one container cannot delete another container's Laravel caches. Only the app role runs migrations. Every production container then runs `php artisan optimize --no-interaction`, and a failure aborts startup.

Useful checks after deployment:

```bash
docker compose -f docker-compose.prod.yml exec app php --ri "Zend OPcache"
docker compose -f docker-compose.prod.yml exec app php-fpm -tt
docker compose -f docker-compose.prod.yml exec app ls -la bootstrap/cache
docker compose -f docker-compose.prod.yml exec db mysql -u root -p -e "SHOW VARIABLES WHERE Variable_name IN ('innodb_buffer_pool_size','max_connections');"
```

Do not expose `opcache_get_status()` through a web route. All long-running PHP containers must be recreated during deployment so their immutable OPcache state matches the application image.

## Host VM resource history

The administrator Logs page records aggregate CPU and RAM utilization for the
entire Linux VM. Production and Stage default
`SYSTEM_METRICS_ENABLED` to `true`; local development defaults it to `false`.
Only the scheduler mounts `/proc/stat` and `/proc/meminfo`, both read-only and
with `create_host_path: false`. Do not replace these narrow mounts with the
Docker socket, a privileged container, or the host PID namespace.

The collector runs once per minute. CPU usage is calculated from consecutive
aggregate counter deltas, while RAM usage is `MemTotal - MemAvailable`. Raw
samples remain for `SYSTEM_METRICS_RETENTION_DAYS` (30 by default) and a daily
task removes older rows. The UI treats samples older than three minutes as
stale and leaves scheduler gaps visible.

After recreating the services, validate the mounts and collect two consecutive
samples:

```bash
docker compose -f docker-compose.prod.yml exec scheduler test -r /host/proc/stat
docker compose -f docker-compose.prod.yml exec scheduler test -r /host/proc/meminfo
docker compose -f docker-compose.prod.yml exec --user www-data scheduler php artisan system-metrics:collect
docker compose -f docker-compose.prod.yml exec --user www-data -e XDG_CONFIG_HOME=/var/www/html/storage/framework/.config app php artisan tinker --execute="dump(App\\Models\\SystemMetricSample::query()->latest('recorded_at')->first()?->only(['recorded_at', 'cpu_usage_percent', 'memory_usage_percent']));"
```

The first CPU value is intentionally empty because it establishes the baseline.
After the next scheduled minute, compare the displayed percentages with `top`
and `free` on the VM. Never expose raw CPU counters or host paths through a web
endpoint.

## Anonymous public traffic history

The Logs page aggregates estimated unique signed-out visitors for published
landing pages and both public portals. Production and Stage default
`PUBLIC_TRAFFIC_ENABLED` to `true`. Visitor deduplication uses short-lived Redis
keys scoped to the current UTC hour. MySQL receives only three hourly counters:
landing pages, portal, and a separately deduplicated combined value. The raw
source IP and user agent are never stored or logged by the analytics recorder.
The HMAC identifier exists only in short-lived Redis key names and expires
shortly after its UTC hour; it is never written to MySQL or application logs.

The scheduler requests `PUBLIC_TRAFFIC_HEALTH_URL` once per minute and only
marks that minute after the public endpoint, Redis, and MySQL path succeed. A
completed hour must have all 60 observations before it enters the Berlin-time
heatmap. Missing observations are excluded rather than interpreted as zero
traffic. `PUBLIC_TRAFFIC_RETENTION_DAYS` defaults to 400, which covers the
52-week view with operational margin; pruning runs daily.

Validate collection after deployment:

```bash
docker compose -f docker-compose.prod.yml exec --user www-data scheduler php artisan public-traffic:observe-availability
docker compose -f docker-compose.prod.yml exec --user www-data -e XDG_CONFIG_HOME=/var/www/html/storage/framework/.config app php artisan tinker --execute="dump(App\\Models\\PublicTrafficHourlyStatistic::query()->latest('bucket_started_at')->first()?->only(['bucket_started_at', 'observed_minute_count']));"
```

If `/logs` reports gaps, check the scheduler, the externally routed health URL,
Redis, and MySQL. Changing `APP_URL`, DNS, TLS, reverse-proxy routing, or
`/health` can invalidate availability observations even when the scheduler
container itself is running.

## Public portal caches

Portal page payloads use a configurable fresh/stale window and an atomic cold-miss lock:

- `BOT_PROTECTION_PORTAL_CACHE_FRESH_TTL` (default 60 seconds)
- `BOT_PROTECTION_PORTAL_CACHE_TTL` (total stale lifetime, default 120 seconds)
- `BOT_PROTECTION_PORTAL_CACHE_LOCK_SECONDS` (default 15 seconds)
- `BOT_PROTECTION_PORTAL_CACHE_LOCK_WAIT_SECONDS` (default 10 seconds)

Explicit model invalidation increments a version per portal scope and cache area immediately after commit. This makes old stale values unreachable after publish, depublish, or relevant published-metadata changes. Page, count, map payload, and map extent namespaces are independent.

Warm all standard DOI and IGSN entries after deployment:

```bash
docker compose -f docker-compose.prod.yml exec --user www-data app php artisan portal:cache-warm
```

Limit warm-up when only one area or portal was invalidated:

```bash
php artisan portal:cache-warm --scope=igsn --area=page --area=map-extent
php artisan portal:cache-warm --scope=doi --area=count --area=facets
```

The command calls application services directly and performs no HTTP request to the public domain. It is idempotent and is intentionally not scheduled periodically.

## Stage measurement and rollout

For cold and warm runs, record p50/p95/p99 TTFB, SQL time, query count, response size, service CPU/RSS, FPM queue state, MySQL buffer-pool reads, Redis hits/misses/evictions, restarts, swap, and OOM events. Use the same approximately 75,000-resource data set and the same request mix for every comparison.

Increase either FPM workers or the InnoDB buffer pool only one step at a time. Keep at least 15% host memory free under peak load. Before Production, confirm the database backup and restore path, retain the previous image and Compose settings, and repeat the smoke tests listed in `post-merge-testing.md` and `pre-release-testing.md`.
