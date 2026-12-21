# Production deployment from validated main artifacts

Production does not build ERNIE images on its Portainer host. A published
stable GitHub release promotes the exact application, Nginx, F-UJI, MySQL and Redis image digests
recorded for the tested `main` commit and creates a machine-managed
`deploy/prod` commit. Portainer follows that branch and therefore deploys only
immutable, release-approved images.

## Deployment flow

1. A normal pull request is merged into `main`.
2. The Security, Pest, MySQL, Vitest, lint/PHPStan, and Playwright workflows validate
   the `main` commit.
3. `Publish Validated Images` builds and scans all five images, then records their
   exact digests and application version in
   `<source-sha>.json` on `artifacts/main`. Repeated publication reuses that record.
   Stage independently follows `dev` through `deploy/stage`.
4. Test these exact images in the [isolated release stack](release-candidate-testing.md),
   record the candidate SHA and digests, and obtain the release Go/No-Go decision.
5. Publish a stable GitHub release for that fixed commit to authorize Production
   deployment. The read-only `Production Release Signal` workflow records the event.
6. `Promote Production Release`, loaded from the default branch through
   `workflow_run`, verifies the release and exact `main` CI results in `validate`.
7. Its read-only `inspect` job reads the immutable `artifacts/main` record,
   requires its version to match the release tag, verifies the recorded image
   manifests, and scans them again for HIGH and CRITICAL vulnerabilities.
8. After those checks pass, `promote` receives repository write access, verifies
   that the release is still the latest and highest stable release, writes those
   same digests into `docker-compose.prod.yml`, and advances `deploy/prod` with a
   compare-and-swap push.
9. Portainer detects the changed deployment commit and recreates Production
   from the tested images. No additional approval in Actions is required.

Historical `v1.2.2` and one-time Stage scan exceptions apply to the legacy image
workflow. Builds with the patched MySQL and Redis images run the full Trivy scan.
Historical three-image artifact records take their MySQL and Redis digests from
the corresponding source Compose file.

No developer works on or merges into `deploy/prod`. Its commits record the
release tag and source SHA, retain the validated source commit as a parent,
and form a linear deployment history. The generated Compose file references
all five images as `ghcr.io/...@sha256:<digest>`.

## First rollout of the patched MySQL and Redis images

The MySQL image derives from the exact MySQL 9.7 digest pinned in
`docker-compose.dev.yml`. It updates SQLite libraries, rebuilds `gosu`, and
removes the optional MySQL Shell. Use `mysql` and `mysqldump` in the container
for database access and logical backups. CI compares the `mysqld` binary hash
with the upstream image before starting the candidate on a populated disposable
volume. It verifies logical dump and restore and starts the original image on
the same volume again. Deployment pins the runtime manifest digest independently
of build provenance.

Verify the first rollout on Stage with its existing data volume and confirm
Portainer can pull `ernie-db` and `ernie-redis`. Before releasing to Production,
verify a restorable backup, schedule the database restart, and confirm the
existing `dockerized-laravel-data` volume is mounted at `/var/lib/mysql` under
the same stack name. Check database health and application reads after the restart.

## Persistent OAI-PMH identifiers

`APP_URL` defines the current public endpoint, `https://dataservices.gfz.de`.
`OAI_IDENTIFIER_PREFIX` defines a persistent repository namespace and remains
`oai:ernie.rz-vm499.gfz.de` on Production. Its historical hostname is intentional:
OAI identifiers are names, rather than endpoint URLs, and must remain stable
after a domain change. The public OAI documentation displays this configured
namespace independently of its Base URL.

Keep the same prefix in app, queue and scheduler, including any Portainer stack
override. Changing it renames active records, makes their previous identifiers
unrecognizable to `GetRecord`, and leaves stored deleted-record identifiers in
the previous namespace. A namespace change therefore needs a separate migration
and harvester transition; do not change it when updating the public hostname.

See the [OAI identifier specification](https://www.openarchives.org/OAI/2.0/guidelines-oai-identifier.htm).

## Laravel process users and log permissions

The PHP entrypoint performs filesystem/FPM setup as root, then runs all startup
Artisan commands and the queue/scheduler commands as `www-data`. The PHP-FPM
master retains root; its request workers run as `www-data`. The storage link is
created during filesystem setup, so `public/` does not need to become writable
by the web user.
Setup rejects a symbolic link at `public/` before creating or replacing the
storage link. Docker build contexts exclude `.env-key.*` files left by interrupted
development key generation.

Stage and Production require one non-empty `APP_KEY` in the Portainer stack
environment, shared by app, all queue services and scheduler. Compose rejects
missing or empty values, and the PHP entrypoint independently refuses startup
before changing files or running Artisan. The image's `.env` is a template;
containers do not generate their own fallback keys. Retain the existing key
when redeploying so encrypted data remains readable.

For a new installation only, generate one key on a workstation with Node.js:

```bash
node -e "console.log('base64:' + require('node:crypto').randomBytes(32).toString('base64'))"
```

Store that value as `APP_KEY` in the stack environment before deployment. Stage
and Production each use their own key. CI validates Compose templates with a
non-secret placeholder scoped to the validation command; it is never written
to the deployment file.

Startup recursively repairs only `storage/framework`, `storage/logs` and
`bootstrap/cache`. It prepares the `storage`, `storage/app`, `storage/app/private`
and `storage/app/public` directories without traversing uploaded data. Any
required permission migration for imported data is a separate, one-time
administrative task, rather than work repeated by every container restart.
Startup rejects symbolic links at the managed runtime directories and their
parents before changing files. Recursive permission repair does not follow
links nested inside the runtime directories.
`storage/logs` has group `www-data` and mode `2775`; Laravel's single/daily log
files use `0664`. New daily files therefore remain writable by web workers even
if a root CLI invocation creates the file first. Recreating app, all queue services and scheduler with
the corrected image applies this to the shared storage volume. Merely
restarting the old image or changing the service's Compose `user` is insufficient.

Run manual commands through the application identity on the Docker host:

```bash
docker exec --user www-data --env XDG_CONFIG_HOME=/var/www/html/storage/framework/.config --workdir /var/www/html dockerized-laravel-app php artisan list
```

For Portainer consoles, select `www-data`, or run `su -s /bin/sh www-data` from
the root console. For Tinker, set
`export XDG_CONFIG_HOME=/var/www/html/storage/framework/.config` in that shell.
After deployment, check `stat -c '%U:%G %a %n' storage/logs`
in the app container: expect `www-data:www-data 2775`. Check the actual worker
processes with `docker top dockerized-laravel-queue -eo user,pid,args` and
`docker top dockerized-laravel-scheduler -eo user,pid,args` on the Docker host;
their Laravel processes must run as `www-data`. A plain `docker exec ... id`
without `--user` still reports the image's setup identity and does not inspect
the running worker. Verify that the next UTC day's log is writable by
`www-data` and that both web and background activity reach it.

## Search portal rate limits

Stage and Production share the search portal limits. Deploy the application and
Nginx images from the same build. Check the Portainer stack environment for an
explicit `BOT_PROTECTION_PUBLIC_PORTAL_PER_MINUTE=20` before upgrading to 1.3.0.
Remove that override or set it to `90` to enable the new browsing allowance.
`BOT_PROTECTION_PUBLIC_PORTAL_AUX_PER_MINUTE` defaults to `20` for each of two
independent quotas, one for result counts and one for previews and analytics.
Both portals share each quota per IP. Nginx allows 120 list visits per minute
with a burst of 20. Redeploy after changing stack variables. On Stage, compare
the list response codes and p95 latency for the same browsing sequence before
and after the rollout. For rollback, restore the previous images and stack values.

## Public page routing and feature switches

ERNIE handles the public `/`, `/find`, `/communities`, and
`/communities/description` routes on `dataservices.gfz.de`. Each page has its own
environment switch applied when the app container is deployed.

| Portainer stack variable | ERNIE route | Production default |
| --- | --- | --- |
| `PUBLIC_HOME_ENABLED` | `/` | `false` |
| `PUBLIC_FIND_ENABLED` | `/find` | `true` |
| `PUBLIC_COMMUNITIES_ENABLED` | `/communities` | `true` |
| `PUBLIC_COMMUNITY_DESCRIPTION_ENABLED` | `/communities/description` | `true` |

With `PUBLIC_HOME_ENABLED=false`, GET and HEAD requests to `/` return HTTP 302
with `Location: https://gfz-data-services.gfz.de/`, including requests with query
parameters. The public **Home** menu item links directly to the same address.
With `true`, both open the local ERNIE homepage. An explicit `true` in Portainer
takes precedence over the production default. Each of the other three switches
serves its local page when enabled and returns HTTP 404 when disabled.

The two Community switches fall back to `PUBLIC_DATA_CENTRES_ENABLED` and
`PUBLIC_DATA_CENTRE_DESCRIPTION_ENABLED` respectively when their new value is
absent. An explicit `false` is respected. GET and HEAD requests to
`/data-centres` and `/data-centres/description` redirect permanently to the
corresponding enabled page, preserving the query and browser fragment.
When the catalogue is disabled, the Find menu links to the external GFZ catalogue.

## Sitemap and robots.txt

ERNIE serves `/sitemap.xml` for search engines (since 1.3.2). It is a sitemap
index that references `/sitemaps/static-1.xml`, `/sitemaps/doi-N.xml` and
`/sitemaps/igsn-N.xml`. The files list the public static pages that are switched
on, and every published Resource and IGSN landing page with a DOI. Drafts,
tombstones and external landing pages are left out. `lastmod` is the OAI-PMH
datestamp of the Resource. All URLs use `APP_URL`, so Production must keep
`APP_URL=https://dataservices.gfz.de`.

`/robots.txt` is no longer a static file in `public/`. ERNIE serves the rules
from `resources/robots/robots.txt` and adds the line
`Sitemap: {APP_URL}/sitemap.xml`. Edit the crawler rules in that file.

| Portainer stack variable | Purpose | Default |
| --- | --- | --- |
| `SITEMAP_ENABLED` | `false` returns HTTP 404 for the sitemap and removes the `Sitemap` line | `true` |
| `SITEMAP_CACHE_TTL` | Seconds until publications and depublications appear | `3600` |
| `SITEMAP_URLS_PER_FILE` | URLs per sitemap file, at most 50,000 | `50000` |
| `BOT_PROTECTION_PUBLIC_SITEMAP_PER_MINUTE` | Sitemap requests per minute and client | `30` |

After the first Production deployment, submit
`https://dataservices.gfz.de/sitemap.xml` in Google Search Console and Bing
Webmaster Tools.

### Deploying the Communities schema change

1. Rehearse the upgrade and rollback on a Stage copy. Record the Resource and IGSN
   assignments by ID, both landing-page template IDs, alias rows and listing
   projections and verify a restorable backup. Prepare the previous application
   image to serve both new catalogue paths directly with its original catalogue
   controllers. Map the incoming `community` query to `datacenter` before the
   previous portal's list, count, map and cluster handlers run. Give the new key
   precedence. On the description page resolve `community-<hash>` to the old
   `datacenter-<hash>` panel. Check new bookmarks using a browser that already
   cached the forward 301 redirects.
2. Take the site into maintenance, drain writes and stop workers and the scheduler.
   Deploy the matching application and assets and run the migrations. Compare the
   recorded values, then restart workers and warm both portals with
   `php artisan portal:cache-warm`. Verify an existing assignment, a template,
   an old filtered URL in each portal and a bookmarked catalogue description.
3. For rollback, stop writes and workers again, inspect the applied migrations,
   and reverse the Communities migration with the new release before switching
   to the prepared rollback application. Compare the assignments by ID again,
   including edits made since the upgrade. Restore service after checking cached
   redirects and both generations of search links.

Configure overrides in the Portainer stack environment and redeploy the stack. Restarting an existing container does not apply changed stack variables. The entrypoint rebuilds configuration and route caches. Other public pages and the two search portals remain independently available.

Production Traefik labels permanently redirect GET requests for `/portal` and `/igsn-new`
to `https://dataservices.gfz.de/doi-search` and
`https://dataservices.gfz.de/igsn-search`, respectively, with HTTP 301. Both
redirects include the trailing-slash variants and all subpaths, discarding the
old subpath and every query parameter to open the corresponding search start
page. Similar names such as `/portals` and `/igsn-newer` are not captured.
These search segments are excluded from the legacy router; other confirmed
legacy segments such as `/web/` continue to redirect temporarily to
`dataservices.gfz-potsdam.de`. `/elmo` and `/elmo-msl` remain owned by their
separate stacks.

After deployment, check the first GET to `/` for the expected 302 and exact
destination, or HTTP 200 with local topic images when the ERNIE homepage is
enabled. Open **Home** from `/doi-search` in the desktop and mobile menus.
Check the individual Find and community routes, both search portals and the
legacy redirects.

Verify the search redirects with GET requests, including both base paths,
trailing slashes, nested paths and query parameters. For example:

```bash
curl --silent --show-error --dump-header - --output /dev/null 'https://dataservices.gfz.de/portal/index.php?q=granite'
curl --silent --show-error --dump-header - --output /dev/null 'https://dataservices.gfz.de/igsn-new/portal/results?page=2'
```

Expect HTTP 301 and the exact absolute search URL in `Location`, without a
trailing slash, subpath or query. Each redirect must reach its search page in
one step, and both search pages must return HTTP 200. Use GET rather than
`curl -I`: Traefik's permanent redirect middleware returns HTTP 308 for HEAD
and other non-GET methods. Deploy the updated `webserver` definition to apply
the labels; changing only the application image does not apply routing changes.

Homepage news are stored in `news`, with one regular selection in
`homepage_news_state`. Deploy the migrations
`2026_11_18_000001_create_news_tables.php` and
`2026_11_18_000002_seed_homepage_news.php` before serving the new application and
frontend. The data migration preserves the existing ELMO announcement as the
active regular news on both upgrades and fresh installations. Further deployments
do not overwrite editorial changes. Verify the singleton row (`id = 1`) references
an existing, unarchived regular contribution before releasing traffic.

Active Admins and Group Leaders manage content under `/manage-news`, reached
through Administration → Configuration → Manage News. New contributions are
drafts until explicitly activated or scheduled. Temporary announcements use
Europe/Berlin time, are stored in UTC and override the regular selection only
within their planned interval (inclusive start, exclusive end). Overlapping
schedules are rejected. Selection happens at request time without a scheduler or
queue worker; an already open page updates on its next request. Do not add a
full-page cache or intermediary cache that ignores the homepage's `no-store`
response. Preview and public display share the same server-side Markdown renderer;
external images load directly in the browser from HTTPS URLs.

Check `/` publicly, then `/manage-news` with each authorized role and a denied
role. In a test environment, verify a temporary override and the return to the
then selected regular news. Archive and restore preserve content without
republishing it. Roll back application code without dropping the news tables:
rolling back the schema migration removes editorial content. The data migration's
rollback intentionally preserves contributions.

Homepage topic definitions
live in `App\Enums\ScienceTopic`; GCMD topics resolve against the current local
Science Keywords vocabulary, preserving alternative matching branches. A missing
or disabled vocabulary produces no matches rather than an unfiltered result set.

## Release eligibility

### Promotion requirements

Automatic Production promotion requires all of the following:

- the GitHub release was published and is neither a draft nor a prerelease;
- GitHub reports it as the latest release;
- its tag has the strict stable format `vMAJOR.MINOR.PATCH` without leading
  zeroes;
- its numeric version is the highest published stable semantic version, even
  if GitHub's mutable latest designation points to an older release;
- its version is not lower than the release recorded by the current
  `deploy/prod` head, including when that deployed release was later deleted
  from GitHub;
- the tag resolves to a commit contained in `main`;
- all six deployment-blocking push workflows succeeded for that exact
  commit;
- `artifacts/main` contains a validated record for that exact source SHA;
- the recorded application version equals the stable release version;
- the recorded image manifests still exist and all five runtime images pass the new digest scan;
- the release remains latest immediately before `deploy/prod` is updated.

Publishing a prerelease, an older release, or a release for an unvalidated or
unrecorded candidate commit cannot change `deploy/prod`. The workflow compares
numeric semantic versions rather than trusting GitHub's mutable latest label
and repeats the deployed-version guard before creating the compare-and-swap
update. Deleting or reclassifying a release also does not automatically roll
Production back; rollback remains an explicit operational action.

The release event is intentionally separated from the privileged promotion.
A release workflow runs in the context of its tag, whereas the
`workflow_run` promotion is loaded from the default branch. The promotion
does not trust the signal workflow's code or artifacts: its read-only jobs
query the latest release, resolve the tag, check `main` and all CI results,
inspect the immutable main artifact record, and rescan all five images before a
separate job receives write access.

Neither workflow offers `workflow_dispatch`. This prevents a branch copy of a
write-capable workflow from being dispatched manually.

## One-time rollout

For an existing `deploy/prod` installation, keep its Portainer settings and
volumes unchanged. Merge the workflow changes through the normal reviewed PR
process; no `production` environment setup is required. An existing environment
is not referenced by this workflow and can remain in place. The current
Production deployment stays active during the transition. Old releases without
`artifacts/main` records cannot be promoted through the new workflow. Do not
rebuild or retag an old release to bypass candidate testing.

For a first deployment, perform the following steps in order. `main` contains
unpublished `deployment-template` markers and is never a direct deployment target.

### 1. Pause the current Production auto-update

Before merging this implementation, temporarily disable Git polling or
auto-fetch for the existing Production stack. Do not delete the stack,
containers, named volumes, or database volume. Record or export the existing
stack environment variables before editing its Git settings.

Production needs outbound HTTPS access to the Git repository, `ghcr.io`, and
the GHCR authentication endpoint when the packages are private. No inbound
connection from GitHub to the Production Portainer server is required.

### 2. Test the intended release commit

Merge the implementation through the normal pull-request process. Publishing
the tested stable GitHub release is the Production authorization; there is no
separate environment approval. See
[Branching and Releases](branching-and-releases.md#3-one-time-preparation) for the
full rollout setup.

Wait until all six validation workflows and `Publish Validated Images` succeed
for the exact release commit. Finalize the first changelog entry to the stable
version before building. Test that candidate using
[Release Candidate Testing](release-candidate-testing.md). Stage may show a
newer minor version and is not evidence that the `main` candidate was tested.

The release tag must point to a commit that already contains these Production
workflows. An older tag such as `v1.0.8` does not bootstrap the new process;
the first new published stable release does.

### 3. Publish the stable GitHub release

Create or publish the release using a strict stable tag such as `v1.0.9`:

- target the exact tested `main` commit;
- leave **Set as a pre-release** disabled;
- ensure GitHub marks it as the latest release;
- publish the release only after the tag, title, notes, and target commit are
  correct.

Wait for:

1. `Production Release Signal` to finish successfully;
2. `Promote Production Release` to finish successfully with `validate`,
   `inspect`, and `promote` executed rather than skipped.

The following inspection and promotion steps must be green:

- `Resolve the exact main image artifacts`;
- `Scan the exact promoted image digests`;
- `Confirm that the release is still latest`;
- `Create the digest-pinned Production deployment commit`;
- `Advance the digest-pinned Production deployment branch`.

Afterwards, `deploy/prod` must exist and its newest commit message must look
like `Deploy Production v1.0.9 from <source-sha>`.

### 4. Change the existing Portainer Production stack

Edit the existing stack; do not delete or recreate it:

- repository: unchanged;
- repository reference: `refs/heads/deploy/prod`;
- Compose path: `docker-compose.prod.yml`;
- existing stack environment variables: retain them unchanged;
- `ERNIE_PROD_APP_IMAGE`, `ERNIE_PROD_FUJI_IMAGE`, and
  `ERNIE_PROD_NGINX_IMAGE`: leave all three unset during normal operation;
  remove stale values because these variables override the
  release-managed digests and are reserved for an explicit rollback;
- registry: reuse the GHCR registry already configured for Stage when the
  packages are private;
- automatic polling: leave it disabled for the first manual deployment;
- re-pull images: enable it when the installed Portainer version exposes the
  option.

The Compose file also sets `pull_policy: always`. Its generated image
references are immutable digests, so every actual stack update requests the
exact promoted manifests.

The DOI and IGSN portals and landing pages use the public OpenFreeMap service without an API key. The default style is Liberty. Landing pages and previews switch to Dark with the system color scheme. To use a compatible self-hosted OpenFreeMap instance, set these URLs in the Production stack environment and redeploy.

```dotenv
PORTAL_MAP_BASEMAP_STYLE_URL=https://maps.example.org/styles/liberty
LANDING_PAGE_MAP_DARK_STYLE_URL=https://maps.example.org/styles/dark
```

With a custom base URL, leaving the dark URL blank reuses the custom style in both themes. An explicitly empty base URL disables both backgrounds. The public OpenFreeMap service has no SLA.

### COUNTER usage collection

After validating collection and aggregation on Stage, configure a separate
`COUNTER_SESSION_SECRET` (at least 32 random characters) in the Production stack
environment and redeploy all PHP services. Keep it independent of `APP_KEY`.
Migrations leave collection inactive. Plan the one-time
`php artisan counter:activate` in the app container at a UTC day boundary,
then verify `php artisan counter:tracking status` and scheduler operation.
Legacy counters remain frozen after activation, including during pauses.
Follow the [activation and recovery guide](counter-usage.md) for raw-data backup
exclusions, retention, recovery and the restriction on rolling back to old images.

### 5. Verify the first deployment

Save the changes and manually select **Pull and redeploy** for the stack.
Portainer must show:

- `app`, `queue`, `igsn-import-queue`, `curation-queue`, `assistance-queue`, `elmo-cache-refresh`, `assessment-queue`, and `scheduler`:
  `ghcr.io/mcnamara84/ernie-app@sha256:<digest>`;
- `webserver`: `ghcr.io/mcnamara84/ernie-nginx@sha256:<digest>`;
- `fuji`: `ghcr.io/mcnamara84/ernie-fuji@sha256:<digest>`;
- `db`: `ghcr.io/mcnamara84/ernie-db@sha256:<digest>`;
- `redis`: `ghcr.io/mcnamara84/ernie-redis@sha256:<digest>`.

Compare all five digests with the promoted references in the same
`deploy/prod` commit before declaring the deployment complete.

There must be no local ERNIE Docker build in the deployment log. Verify that:

- `app`, MySQL, Redis, and F-UJI become healthy;
- all queue and scheduler containers remain running;
- `https://dataservices.gfz.de/health` succeeds;
- the expected database migration ran once in the `app` container;
- the public application and background processing work normally;
- CPU, RAM, disk space, and container restart counts remain stable.

After this verification, re-enable the existing Portainer polling mechanism.
Further `dev` commits update Stage. A `main` build only records candidate images;
Production changes when an eligible latest stable release is published and its
automatic promotion checks pass.

## Normal release operation

For each later Production release:

1. merge reviewed changes into `main`;
2. wait for all CI validation and the immutable `artifacts/main` image record;
3. test the exact candidate in the isolated release stack and obtain Go/No-Go;
4. tag that fixed SHA and publish the next stable GitHub release;
5. watch the automatic validation, image inspection, and promotion;
6. verify the automatic Portainer deployment and health checks.

If a newer stable release appears while an older promotion is running, the
concurrency guard cancels the older run. The final latest-release check and
compare-and-swap branch update prevent a superseded run from overwriting a
newer deployment. Every deployment commit remains internally consistent
because all image references are immutable digests from one main candidate record.

## Manual retry

For a transient failure, use GitHub Actions' **Re-run all jobs** on the failed
`Promote Production Release` run. Re-running `Production Release Signal` also
causes a new promotion attempt after it completes. Every retry independently
revalidates the current latest stable release, CI results, main artifact record,
image manifests, and vulnerability scan.

Do not add a manual dispatch trigger to the privileged workflow and do not
create another release merely to retry an infrastructure failure.

## Rollback

Every `deploy/prod` commit records a release tag and immutable image digests. To
restore a previous deployment, read all references from the corresponding
deployment commit and set these stack variables in Portainer:

- `ERNIE_PROD_APP_IMAGE=ghcr.io/mcnamara84/ernie-app@sha256:<good-digest>`
- `ERNIE_PROD_FUJI_IMAGE=ghcr.io/mcnamara84/ernie-fuji@sha256:<good-digest>`
- `ERNIE_PROD_NGINX_IMAGE=ghcr.io/mcnamara84/ernie-nginx@sha256:<good-digest>`

Use all three digests from the same Production deployment commit, then manually
pull/redeploy. The overrides persist across automatic Git updates; remove all three
variables together to return to the release-managed `deploy/prod` branch.

Database migrations are not automatically reversible. Check schema and data
compatibility before rolling application images back across a migration.

## Troubleshooting

### Production Release Signal does not run

Confirm that the release was published after these workflows reached `main`
and that its tag points to a commit containing the signal workflow. Merely
creating a Git tag or saving a draft release is not sufficient.

### The promote job is skipped

Open the `validate` job summary. Confirm that the signal came from a release,
the release is GitHub's current latest stable `vMAJOR.MINOR.PATCH` release, and
all six push workflows succeeded for the tagged commit on `main`.

### No main image artifact record exists for the release source

Wait for successful publication of that exact SHA on `main`. Rerun one of its
successful deployment-blocking push workflows to trigger publication again,
even if `main` has since advanced. Then rerun promotion after testing and
verifying those recorded images. Do not move an existing tag. There is no
fallback to Stage images or mutable image tags.

### Artifact version does not match the candidate

The release tag and the immutable `artifacts/main/<source-sha>.json` record must
declare the same version. Image publication reads the version from the first
entry in `resources/data/changelog.json` at that source commit. A tag named
`v1.1.4` cannot promote a record whose version is still `1.1.3`.

Prepare the release version and notes on `main` before building its images. Wait
for the corrected commit's CI and image publication, then validate that exact
candidate through the release process. Moving a tag alone does not update the
application version or an existing artifact record. Do not edit the immutable
record or bypass version validation; retry promotion only after the release
points to a validated commit with matching images and version.

### Image inspection or the digest scan fails

Confirm that the GHCR packages still contain the digests referenced by the
matching `artifacts/main` record. Check repository access to each package and
inspect the vulnerability reports for all five runtime images.
Promotion stops if an image is missing or has an unexcepted HIGH or CRITICAL
finding, including a finding awaiting a fix.

If F-UJI fails the scan, update the affected dependencies through the normal
pull-request, candidate validation, and stable release process. Re-running the
promotion with the same vulnerable digest does not fix the finding.

### Portainer reports unauthorized or manifest unknown

For private packages, verify the existing Portainer custom registry for
`ghcr.io`, the GitHub username, a classic token with `read:packages`, package
access to all five packages, and registry selection on the Production stack.
Confirm that each promoted digest still exists.

### Portainer sees the commit but keeps the old image

Confirm that the stack follows `refs/heads/deploy/prod` and uses
`docker-compose.prod.yml`. Remove stale rollback overrides if Production should
return to automatic promotion, then manually pull/redeploy once to inspect the
registry response.

### Every request returns 403 Forbidden

If Nginx answers every path with its own 403 page, including `/health`, while
the `app` log looks normal, requests no longer arrive from the trusted Traefik
address. With `ERNIE_TRAEFIK_PEER`, this happens whenever Traefik receives a
new address on the edge network, for example after a Docker restart, a host
reboot or a recreated proxy container. `ERNIE_TRAEFIK_HOST` follows such
changes automatically.

1. Open the `webserver` log. Each refused request writes
   `nginx error edge_peer_rejected <address>`. The trusted address appears as
   `Trusted Traefik peer: <address>` at startup and after each change. With
   `ERNIE_TRAEFIK_HOST`, three lines report a problem with the name:
   - `nginx error edge_peer_unresolved <name>`: the lookup failed.
   - `nginx error edge_peer_ambiguous <name>`: more than one container
     answers for the name.
   - `nginx error edge_peer_mismatch <name>`: the only answer belongs to a
     different container, for example through a network alias.

   `nginx error edge_peer_update_failed <name>` means that Nginx has not yet
   put a changed address into effect. Until it does, the webserver refuses
   every request and retries the change with every lookup. It reports the new
   address once Nginx uses it.
2. Without host access, open a Portainer console in the `webserver` container
   and run `netstat -tn`. The foreign address of each connection to local port
   80 is the proxy's current address. If the list is empty, reload the page and
   run the command again. Then run `nslookup <address>`; it prints
   `name = <container>.<network>`.
3. Confirm that this container is Traefik. Set exactly this
   `<container>.<network>` name as `ERNIE_TRAEFIK_HOST` in the stack and
   redeploy once; restarting the existing container keeps the old
   configuration. If the name is ambiguous or mismatched, another container on
   the edge network claims it, usually through a network alias. Remove that
   claim.
4. If you keep `ERNIE_TRAEFIK_PEER` instead, set it to the address and reserve
   that address so that it cannot move again. Give Traefik a fixed
   `ipv4_address` on the edge network and choose the network's `--ip-range` so
   that Docker never assigns this address to another container. Docker accepts
   fixed addresses only on networks created with their own subnet; recreating
   an existing edge network requires a maintenance window for all stacks
   attached to it.


## IGSN CSV worker

Redeploy the full stack so the general worker releases the IGSN queue and one
`igsn-import-queue` worker takes over. Verify that only this service consumes
`IGSN_IMPORT_QUEUE` and that the dashboard shows progress on a test import.
See [import limits, monitoring and rollback](production-runtime-performance.md#igsn-csv-imports).

## Curation mail worker

The `curation-queue` service consumes the `curation` connection and queue from the
application database, independently of the general worker's `DB_QUEUE_CONNECTION`.
It inherits the pinned application image, database and mail configuration from
`queue`. Redeploy the full stack to start it; restarting only `app` is insufficient.
The worker has a 60-second timeout, three attempts and a 90-second reservation.
The isolated release candidate also requires this worker to be running.
See [curation mail queue](local-development.md#curation-mail-queue) for the atomic
audit guarantee and draining pending jobs from earlier issue-409 builds.

## ELMO cache refresh worker

The `elmo-cache-refresh` service runs from the same pinned application image as
`queue`, using the dedicated persistent `elmo` connection and
`elmo-cache-refresh` queue. The defaults are `https://dataservices.gfz.de/elmo` and
`https://dataservices.gfz.de/elmo-msl`; Stage also uses `APP_ENV=production`, so target URLs come from
the Compose configuration rather than the Laravel environment name.

Provide `ELMO_API_KEY` and `ELMO_MSL_API_KEY` through the stack environment, matching
the keys of these ELMO instances. `ELMO_BASE_URL` and `ELMO_MSL_BASE_URL` optionally
override the addresses. Deploy the matching authenticated ELMO admin endpoint
before explicitly setting `ELMO_CACHE_REFRESH_ENABLED=true`. Automatic refresh is
disabled by default, including when credentials have already been provisioned.
Keep `ELMO_MSL_CACHE_REFRESH_READY=false` until the MSL instance uses the correct
ERNIE ELMO-MSL source routes; only then set it to `true`. Both switches are required
for MSL refreshes and are rechecked for queued jobs. Turning either switch off
skips the affected dispatch/execution without blocking settings saves.

The inherited queue environment is shared with the web app and data-update
workers. After changing configuration, redeploy the app and queue services so
both dispatch and execution use current values. Keep the HTTP timeout (310s),
job/worker timeout (330s) and reservation window (390s) in increasing order, with
a container stop grace period exceeding the job timeout. The worker has three
attempts and remains separate from the general queue.

Inspect logs and Laravel failed jobs for unsuccessful refreshes. Check ELMO and
ELMO-MSL independently, including deactivations and completed vocabulary updates.
The ELMO source must use the appropriate ERNIE editor routes. See
[local-development.md](local-development.md#automatic-elmo-cache-refresh) for the
configuration variables, retry policy, upstream dependencies and recovery steps.

## Retiring legacy ingestion

The legacy import endpoints, enrichment/backfill commands, and `imports` worker queue have been removed. Before deploying, stop new import starts and finish or explicitly resolve pending, delayed and failed import/sync jobs with the previous application version. Inspect each job's actual queue; never clear unrelated work. Deploy application and workers together and verify the regular DataCite and `database-dumps` queues.

Legacy database exports under `/database` remain available for final backups. Preserve SUMARIOPMD, MetaWorks and IGSN database credentials, TLS configuration and the bundled `mysql-legacy-mysqldump` client. Remove these export dependencies in a separate change after backups are complete. Existing stored metadata, images and external content links remain intact.

## Edge settings for v1.2.0

Stage and Production route ERNIE traffic through the canonical HTTPS Traefik router. Before updating Portainer, move any health probes, monitoring and maintenance jobs using the host's port 8080 to the canonical `/health` endpoint. Check the configured origin, the redirect routers and previously issued signed links on Stage. The isolated release candidate still publishes to loopback.

Set `ERNIE_TRAEFIK_HOST` in each Portainer stack to `<container>.<network>`: the name of its Traefik container, followed by the name of the external edge network, for example `traefik.traefik`. A reverse lookup of Traefik's address from the webserver, `nslookup <address>`, prints exactly this name. Nginx trusts the current address of that container. It checks the name every five seconds and follows a new address after Traefik restarts or is recreated, without a redeployment. Docker's DNS also answers for network aliases, so Nginx trusts an address only if it is the only answer and its reverse lookup returns `ERNIE_TRAEFIK_HOST`. A network alias never passes this check. Nginx refuses every request in three cases: a lookup fails, another container claims the name, or Nginx is still applying a change. A change is in effect only when every Nginx worker that used the former configuration has exited. Such a worker gets at most ten seconds to finish its requests. Nginx accepts requests again once a later lookup succeeds and the change is in effect, so a former address never stays trusted. Alternatively, set `ERNIE_TRAEFIK_PEER` to the single, reserved IP address of the Traefik container; update it and recreate the webserver whenever that address changes. `ERNIE_TRAEFIK_HOST` takes precedence when both are set. Keep Traefik's entrypoint forwarded-header trust limited to the actual upstream load balancers. FastCGI supplies the original client IP and the canonical host and scheme to PHP. [Nginx real IP module](https://nginx.org/en/docs/http/ngx_http_realip_module.html)

Traefik v3's router settings disable raw ERNIE access logs. Verify the deployed Traefik version and all additional proxies, APM and log shippers. Drop request targets, query strings, referring URLs, mail bodies and cookie headers before storage, including on errors. [Traefik HTTP routers](https://doc.traefik.io/traefik/reference/routing-configuration/http/routing/router/)

Nginx access logs on stdout report the method (unlisted methods appear as `OTHER`), route category, status and duration. Both virtual hosts send HTTP errors at severity `error` and above to a Unix syslog socket inside the web container. The receiver writes only the severity and a fixed cause to stderr. For example, a 502 accompanied by `nginx error upstream_connect_failed` means Nginx could not connect to PHP-FPM. Other recognized causes include upstream timeouts and oversized upstream headers. Unclassified errors appear as `runtime_error`. A 403 accompanied by `nginx error edge_peer_rejected <address>` means that Nginx refused a connection from an address other than the trusted Traefik address; the line names this internal address. The web container reports the trusted address as `Trusted Traefik peer: <address>` at startup and after each change. See [Every request returns 403 Forbidden](#every-request-returns-403-forbidden). The Nginx master also writes its startup and process diagnostics to stderr. [Nginx syslog configuration](https://nginx.org/en/docs/syslog.html)

PHP-FPM access logs emit method and status. The PHP-FPM master log retains errors and alerts. Slow-request and timeout warnings contain raw targets, so use the Nginx status, duration and error cause to diagnose these requests. Use SMTP for account mail. For Stage acceptance, use synthetic markers in invitation, reset and review links and check newly written logs at each collector. Already issued links retain their original validity.

## Runtime image security checks

The same policy gates all five runtime images in Security Checks, image publication, Production promotion and deployed-image rescans. HIGH and CRITICAL findings fail the scan unless a documented non-applicability exception matches the exact image ID or digest, scan target, advisory, package and installed version. An exception in `scripts/ci/image-exceptions.json` requires a source, conditions establishing non-applicability, an owner and a valid `reviewBy` date.

The reports include the raw result, exact image identifier, database update time and per-package policy decision. For a deploy-branch rescan, compare Portainer's effective image overrides to the same five digests.
