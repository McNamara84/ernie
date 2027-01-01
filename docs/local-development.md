# Local Development

## Rebuild the DataCite 4.7 v2 profile

Use Python 3.9+ and the project PHP container. The generator reads the local XSD and all its includes. Rebuild the structural schemas, examples and manifest in order.

```sh
python scripts/build_datacite_profile.py --manifest
docker compose --env-file .env.docker -f docker-compose.dev.yml exec -T app php -d memory_limit=2G scripts/build-datacite-profile-examples.php
python scripts/build_datacite_profile.py --manifest
python scripts/build_datacite_profile.py --manifest --check
npm run test:php -- tests/pest/Unit/Services/DataCiteProfileTest.php tests/pest/Feature/DataCiteProfileWorkflowTest.php
node --test tests/node/datacite-profile-v2.test.mjs
```

For an independent XSD processor use JDK 17+ with `java scripts/CheckDataCiteXsd.java resources/data/scheme/datacite-4.7/metadata.xsd tests/pest/Fixtures/DataCiteProfile/typed-entity.xml`. For an upstream refresh, compare the pinned release XML and both test API responses before replacing fixtures. [Profile guide and field mapping](datacite-profile.md)

## Overview

ERNIE uses a Docker-first local workflow. See [Branching and Releases](branching-and-releases.md)
for `main` bugfixes, `dev` features, automatic synchronization, and publishing.
To test immutable Production candidates while Stage follows `dev`, use
[Release Candidate Testing](release-candidate-testing.md).

For PIDINST instrument refreshes, dry runs, identity checks and recovery, see
[B2INST v3 Integration](b2inst-integration.md).

For environment-specific COUNTER activation, aggregation, retention and recovery,
see [COUNTER Usage Statistics](counter-usage.md). New usage collection stays
inactive until explicitly activated; migrations alone preserve legacy counting.

- Fast Mode is the default path for day-to-day development.
- Optional profiles are available for assessment-specific and parity-specific work.
- Canonical validation entry points remain `npm run check:backend`, `npm run check:frontend`, and `npm run check:parity`.

Host-side frontend commands require local `node_modules` in the repository checkout. Run `npm ci` after cloning and whenever `package-lock.json` changes. Use `npm install` only when intentionally adding or updating dependencies so npm can update the lockfile.

Frontend validation includes jsdom tests and Chromium component tests. After
`npm ci`, run `npm run test:browser:install` once to install the browser version
required by the lockfile. `npm run check:frontend` runs both projects; focused
browser runs, failure traces and optional incremental feedback are documented
in [Frontend Validation](testing.md#frontend-validation).

| Mode               | Purpose                                                                                                                                                   | Command                         |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| Fast Mode          | Start the core development stack only                                                                                                                     | `npm run docker:dev:up`         |
| Assessment profile | Start F-UJI and the dedicated persistent assessment workers; also set `FUJI_ENABLED=true` in `.env.docker`                                         | `npm run docker:dev:assessment` |
| Parity profile     | Start the parity stack including F-UJI and the dedicated persistent assessment workers; also set `FUJI_ENABLED=true` in `.env.docker`                | `npm run docker:dev:parity`     |

Fast Mode is the default because it keeps the profile-gated F-UJI service out of the normal local startup path. These profiles apply only to `docker-compose.dev.yml`; the Portainer-oriented Stage and Production Compose files include the assessment services by default.

## Windows Recommendation

### Preferred: WSL2 checkout

WSL2 is the recommended Windows setup because Docker bind mounts and host-side Node tooling are significantly faster inside the WSL filesystem.

1. Install Docker Desktop with WSL2 integration enabled.
2. Clone the repository inside your WSL home directory, for example `~/src/ernie`.
3. Open the project through VS Code Remote - WSL.
4. Run Docker Compose and host-side Node commands from the WSL shell.
5. Use your Windows browser for `https://ernie.localhost:3333` if preferred.

The repository recommends Microsoft's TypeScript 7 extension for VS Code and enables its native language server with the workspace-local TypeScript 7 package. Accept the workspace extension recommendation after opening the checkout. Run `npm ci` first so the configured SDK path is available.

### Supported fallback: Windows checkout on NTFS

If the repository stays under `D:\` or another NTFS path:

- expect slower bind-mount performance than WSL2
- keep `VITE_USE_POLLING=true` enabled
- use the `public/hot` troubleshooting step below if HMR becomes unreliable

## Quick Start

1. Generate certificates.

    Windows PowerShell:

    ```powershell
    .\docker\generate-certs.ps1
    ```

    WSL, Git Bash, or another POSIX shell:

    ```bash
    ./docker/generate-certs.sh
    ```

2. Create the Docker environment file.

    Windows PowerShell:

    ```powershell
    Copy-Item .env.docker.example .env.docker
    ```

    WSL, Git Bash, or another POSIX shell:

    ```bash
    cp .env.docker.example .env.docker
    ```

3. Install host-side Node dependencies for frontend validation.

    Use Node **26.15.1** from `.node-version` and npm **12.2.3** from
    `package.json`. After switching Node, install the pinned npm version:

    ```bash
    npm install --global npm@12.2.3
    npm ci
    ```

    This installs the local `node_modules` required by Oxlint, Oxfmt, TypeScript, Vitest, OpenAPI linting, and Playwright.

4. Install the repository's Git pre-commit hook for this checkout.

    ```bash
    npm run hooks:install
    ```

    The hook checks staged whitespace, PHP style with Pint, frontend lint and formatting, and OpenAPI changes when applicable. PHP checks start the Docker backend. It rejects partially staged files that need checking because the tools read the worktree. Full tests remain in the validation commands and CI.

    On Windows, the hook uses `npm.cmd` so commits from GitHub Desktop do not depend on Bash or WSL. If an older hook reports `WSL ... execvpe(/bin/bash) failed`, update `.githooks/pre-commit` to the current version.

    For a checkout inside WSL that is opened from Windows (`\\wsl.localhost\<distribution>\...`, for example in GitHub Desktop), the hook runs itself in that WSL distribution instead, because `npm.cmd` cannot start in such a path. It then uses the Node, npm and Docker of the distribution. Git for Windows must trust the checkout once:

    ```powershell
    git config --global --add safe.directory '%(prefix)///wsl.localhost/<distribution>/home/<user>/src/ernie'
    ```

    Also run this once in the checkout. Without it, Git for Windows and Git in WSL store different file details in the index, so each of them reads all files again after the other one was used, which can take about a minute:

    ```bash
    git config core.checkStat minimal
    ```

    Flatpak Git clients run the hook on the host through `flatpak-spawn --host`, where Docker, Node, and npm are installed. Git's repository and index environment is forwarded so the checks also respect an alternate staging index. The GitHub Desktop Flatpak already permits host execution; no additional Flatpak override is needed.

    On Linux and macOS, the hook also checks `$VOLTA_HOME/bin` (or `~/.volta/bin`) when Node or npm is missing from the Git client's `PATH`, so a desktop Git client can use an existing Volta installation without loading shell startup files. The `volta` pins in `package.json` select Node **26.15.1** and npm **12.2.3** automatically for this checkout. Keep those pins aligned with `.node-version` and `packageManager` when updating the toolchain. Other installations must make both Node and npm available on the Git client's `PATH`. Use the Node version pinned in `.node-version` and restart the Git client after changing your Node installation or `PATH`.

5. Start Fast Mode.

    ```bash
    npm run docker:dev:up
    ```

6. Trust `docker\traefik\certs\localhost.crt` on Windows if your browser warns about the local TLS certificate.

7. Open the application.

    - Main URL: `https://ernie.localhost:3333`
    - Localhost fallback after switching `ERNIE_DEV_HOST` and `ERNIE_DEV_SESSION_DOMAIN`: `https://localhost:3333`

    The Traefik dashboard uses port 8080 by default. If another local application
    such as ELMO uses that port, set `TRAEFIK_DASHBOARD_PORT=8084` in `.env.docker`
    before starting the stack.

    If `ernie.localhost` does not resolve, add `127.0.0.1 ernie.localhost` to your hosts file.

8. Create the first administrator account.

    ```bash
    npm run artisan -- add-user "Admin Name" admin@example.com SecurePassword
    ```

The Docker entrypoints install missing Composer dependencies and container-local npm dependencies, run migrations, and seed baseline data when the database is empty. Host-side frontend commands still require the local `npm ci` step above.

For day-to-day Laravel commands, use the npm wrappers. They run inside the app container, and generated files are written into the bind-mounted repository, so they still appear in your host checkout:

```bash
npm run artisan -- make:controller TestController
```

### Instrument names after metadata imports

XML and JSON imports and existing resources opened in the Data Editor resolve
instrument names from ERNIE's local PID4INST registry. Imported PIDs and existing
curated names are preserved. Different identifiers supplied by the same B2INST
record are shown as a conflict; they are not automatically corrected.

After installing the instrument-name fix, an Admin or Group Leader should use
**Settings / PID Settings / PID4INST / Update Now** once to refresh the registry
and record the explicit identifier information used for conflict detection.
The update is available even when the remote and local instrument counts match:
equal counts do not prove that names or identifiers are unchanged.

If B2INST has no provider PID for an instrument and its Handle is explicitly
reported as unregistered, the refresh excludes that instrument and updates the
remaining selection. Settings shows the exclusion count and record details,
including after reloading the page. Existing dataset links and curated names are
preserved. Network errors, uncertain identity checks and incomplete downloads
retain the previous registry. A later successful refresh can restore an instrument
once its Handle has been registered.

Empty entries in the optional `MeasuredVariable` list are treated as missing
measurements and do not exclude the instrument. Invalid field types still protect
the previous registry. Full refreshes can take several minutes when many records
require external Handle identity checks; a hard error in an existing record now
stops further instrument processing as soon as it is detected.

**Resolve names again** in the editor rereads the local registry without
discarding unsaved form changes or contacting B2INST. If an instrument remains
unknown, ask an Admin or Group Leader to update the registry in Settings and then
retry. Opening an existing resource does not write names to the database; save
the resource normally to retain any newly resolved names.

### Historical and projected dataset dates

The Data Editor's Dates section accepts years 0001 through 9999, including
year-only and year-month values. Collected, Valid and Other allow future single
dates and both endpoints of a period, so historical observations and climate
projections can be saved together. Created, Copyrighted, Submitted and Withdrawn
retain their restriction to past and present dates.

The calendar offers a direct Year input and a month dropdown. Navigating to a
year does not change the metadata until a day is selected. Years below 0100 keep
their actual year, and saving or reopening retains the supplied precision.

Available continues to use the existing embargo workflow. Validated embargoed
records require one complete Available day; drafts retain their existing relaxed
completeness rules. Future Collected, Valid and Other dates do not enable an embargo.

### Download URL suggestion default

Until an order has been saved in **Settings / Download URL suggestions**, the
installation offers `https://datapub.gfz.de/download` first, even with no existing
downloads. This also applies to upgrades without a stored order; no extra seeder
or manual setup is required.

Other installations can set `LANDING_PAGE_DEFAULT_DOWNLOAD_URL_PREFIX` in their
environment (`.env.docker` for local Docker) to another HTTP(S) prefix. An empty
value disables this default. The development, stage and production Compose files
pass this variable through and preserve explicit empty values. Apply environment
changes by recreating the affected containers; refresh Laravel's config cache if
the deployment caches configuration.

A saved order always takes precedence, including an explicitly empty list. Later
configuration changes or deployments do not overwrite it. Domains observed in
existing download URLs still follow the configured suggestions.

## Profiles And Services

Default Fast Mode services:

- Traefik
- app
- webserver
- vite
- db
- redis
- queue
- igsn-import-queue
- scheduler

The scheduler waits for the application and database to become healthy, refreshes the persisted license usage ranking once at startup, and then runs Laravel's configured schedule continuously. The ranking is refreshed weekly after that initial backfill, so opening the Data Editor never needs to aggregate all stored resource-license associations.

Optional profiles:

- `assessment` starts F-UJI plus the dedicated `assessment-queue` workers; set `FUJI_ENABLED=true` in `.env.docker` when the app should use it
- `parity` starts the same assessment services together with the parity profile; set `FUJI_ENABLED=true` in `.env.docker` when the app should use it

These are development profiles only. Stage and Production deploy F-UJI and the assessment workers as regular services so Portainer creates the complete runtime stack without profile activation.

Common startup commands:

```bash
npm run docker:dev:up
npm run docker:dev:assessment
npm run docker:dev:parity
```

### IGSN CSV imports

The dashboard submits the private CSV to a single database worker. After pulling
the change, update both workers together so the general worker stops consuming
the import queue.

```bash
docker compose --env-file .env.docker -f docker-compose.dev.yml up -d queue igsn-import-queue
```

Keep `IGSN_IMPORT_QUEUE` (default `igsn-imports`) distinct from other queues.
The app and worker share the private storage volume. The worker validates
up to 200 rows per job and resumes from a byte offset. Once the whole file
passes validation it writes up to 20 rows per transaction.

The owner can pause a run on the dashboard. The current transaction finishes
first. Return to the same account and browser to resume from the saved position.
The browser stores the receipt locally. Each pause expires after seven days.
The Dashboard shows the deadline in local time. At expiry the status endpoint
reports `csv_import_expired`. A late resume or the daily cleanup marks the run
as failed and removes its private file and pending rows. Committed samples stay
available. The rate and remaining time use progress observed while the tab is
visible and reset after a pause.

See [worker limits and performance checks](production-runtime-performance.md#igsn-csv-imports).

### Curation mail queue

The standard stack includes `curation-queue` for review invitations, review-link
migration emails, mentions and assignment notifications. It runs
`php artisan queue:work curation --queue=curation --sleep=1 --tries=3 --timeout=60`.
The `curation` connection always uses the application's database and its `jobs`
table, even when `DB_QUEUE_CONNECTION`, `DB_QUEUE_TABLE` or `DB_QUEUE` sends the
general worker elsewhere. Queue insertion and the curation audit receipt share
one transaction; rolling it back removes both. Keep `after_commit=false` on this
connection so a queue insertion failure also rolls back the receipt.

The worker's 60-second timeout is shorter than the 90-second reservation, and
Compose allows 75 seconds for graceful shutdown. New messages use the dedicated
`curation` queue so the general worker does not reserve them with its longer
timeout. Stage, Production and the isolated release candidate include this worker
using the same application image and mail settings as the general worker.

After pulling the change, start the consumer with:

```bash
docker compose --env-file .env.docker -f docker-compose.dev.yml up -d curation-queue
```

Earlier issue-409 builds queued these messages on the application database's
`default` queue. Existing jobs retain that routing: let the general worker finish
them if it uses that database. With a separate general queue database, drain the
old application `default` queue using the `curation` connection before completing
the rollout. Do not delete pending jobs or their audit receipts.

### Assistant discovery queue

The standard stack includes `assistance-queue`, separate from the general queue
and optional assessment workers. All generic and legacy discovery jobs use the
persistent `assistance` connection. Its queue name defaults to `assistance` and
can be changed with `ASSISTANCE_QUEUE`; the app and worker must use the same value.
`ASSISTANCE_JOB_TIMEOUT` defaults to 3600 seconds, and the reservation window is
always at least 60 seconds longer. `ASSISTANCE_WORKER_CPUS` defaults to 0.5 CPU.
The general database queue reservation defaults to 7260 seconds in Compose to
cover its existing longest worker timeout.

After pulling this change, recreate the stack to start the new consumer. Existing
discovery jobs on `default` are not moved and must finish on the general worker.
Do not clear queued work to change routing. See the
[production runtime notes](production-runtime-performance.md#editor-requests-during-background-checks)
for interactive API budgets and provider cooldown behavior.

Run the separate-process MySQL 9.7 regression checks with:

```bash
npm run test:php:mysql-sensitive -- --slice editor-background
```

These checks pause background work inside its HTTP call and save the same resource
through an authenticated editor request on an independent database connection.

### Funding award URI enrichment

The optional Award URI assistant uses Crossref Grants and the public CORDIS SPARQL
endpoint. Set `FUNDING_AWARD_URI_ENABLED=true` in `.env.docker`, configure a monitored
`CROSSREF_MAILTO`, and recreate the application and Assistance worker. Keep the
existing Redis cache available for shared provider locks and cooldowns. ROR-based
inputs also require the existing ROR/FundRef index to be current.

Discovery proposes values only for empty award URI fields. Review is manual and
retains source evidence and reviewer identity permanently. Partial checks expose
source errors and can be resumed with Check. See the
[award URI operating guide](funding-award-uri-enrichment.md) for source limitations,
cache and timeout defaults, deployment/rollback steps and focused test commands.

### Persistent FAIR assessment queue

On `/assessment`, **Check Resources** and **Check all** start or resume the same resource assessment and exclude records of type Physical Object. Manual IGSN checks are paused until an IGSN-specific FAIR metric is available. Existing IGSN runs can still be inspected or cancelled. The database stores run progress and the list of records, so reopening the page reconnects to an active run.

The assessment profile starts one `assessment-queue` worker by default. Its shared Redis limiter permits at most 80 F-UJI requests per rolling 60-second window and spaces request starts by at least 750 ms. This avoids overlapping CPU-intensive F-UJI evaluations on single-CPU hosts. Increase `FUJI_ASSESSMENT_CONCURRENCY` only after measuring F-UJI latency and resource use.

The relevant settings are documented in `.env.docker.example`. Keep these relationships intact when changing them:

- `FUJI_ASSESSMENT_ITEM_TIMEOUT` must remain higher than `FUJI_TIMEOUT`.
- `FUJI_ASSESSMENT_LEASE_SECONDS` and `FUJI_ASSESSMENT_QUEUE_RETRY_AFTER` must remain higher than the item timeout.
- `FUJI_ASSESSMENT_QUEUE_CONNECTION` must use a persistent driver; `sync` and `null` are rejected.
- Every web and assessment-worker process must use the same Redis cache so request limiting and start locks are shared.

The default HTTP timeout is 300 seconds. A cURL 28 response timeout that consumes this full window becomes a service error after one attempt instead of blocking the worker for three identical attempts. Short DNS/connect failures and retryable HTTP responses remain bounded by `FUJI_ASSESSMENT_MAX_ATTEMPTS`. The same limit applies when F-UJI reports an assessment as `incomplete` because a page was rate-limited or timed out. The last attempt then stores its score. The run UI reports service errors separately and can retry only those items after a run completes.

The local assessment profile and the release workflow build the Ubuntu 26.04 runtime in `Dockerfile.fuji`. It runs the pinned F-UJI 4.1.1 application with CPython 3.13 and the Chromium revision required by Playwright. Stage and Production use the published image digest.

Assessment requests send `use_headless: true` by default. F-UJI can then render reachable landing pages that appear to rely on JavaScript. For an HTTP-only comparison, set `FUJI_USE_HEADLESS=false` in the stack environment and recreate the app and queue workers. Each run records its rendering mode. After an upgrade or configuration change, an active run with a different mode pauses at dispatch. Resuming a resource run adopts the current settings for the remaining items.

The image reads `FUJI_USERNAME` and `FUJI_PASSWORD` at startup. When rolling back
to an image built before this startup change, restore its matching Compose file
so it supplies the credentials.

The build takes F-UJI and its Python packages from the official
`ghcr.io/pangaea-data-publisher/fuji` image, pinned by digest, and runs them on
Ubuntu. The official image cannot run directly yet. Its Debian packages have HIGH and
CRITICAL findings without a fix, which the release scan blocks. It also accepts a
public default login and downloads its file signatures at startup. Repeat the scan
with each F-UJI release to see whether this still applies.

`pip check` fails the build if a Python package is missing or incompatible. If the
scan reports one of them before upstream publishes a new image, update that package
in the `fuji-input` stage. The runtime includes the distribution metadata and console
scripts of all packages. When updating CPython, update the version and upstream
checksum together in `Dockerfile.fuji`.

F-UJI 4.1.1 identifies data files with S-UJI instead of Apache Tika, so the image
no longer contains Java. S-UJI needs the DROID signatures of the UK National
Archives and Tika's MIME type list. The build adds fixed versions with their
checksums, and `S_UJI_NO_DOWNLOAD` keeps the running container from fetching others.
CI checks file identification without network access, both F-UJI modes, CA trust,
metadata extraction and Chromium.

When updating F-UJI, also change the version in
`AssessmentController::assessmentState()`. It marks scores of other versions as
outdated until the next assessment run replaces them.

F-UJI 4.1.1 restricts pandas, Levenshtein, lxml, S-UJI,
Uvicorn and python-dateutil to specific release lines. Newer releases require an upstream
compatibility update. The image build keeps these constraints and fails if the
installed Python packages become inconsistent.
The image also installs `libatomic1`, which Playwright's bundled Node runtime
needs before it can install Chromium.

For a one-worker local load comparison, run:

```bash
docker compose --env-file .env.docker -f docker-compose.dev.yml --profile assessment up --build --scale assessment-queue=1
```

## Command Reference

### Contact person index

Admins, Group Leaders and Curators reach **Contact Persons** under **Tools** in
either sidebar workspace. The overview and exact contact filters read the
derived `resource_contact_points` table. Deploy the migration and build the index
in the deployment maintenance window before reopening the application:

```bash
npm run artisan -- migrate --force
npm run artisan -- contact-persons:rebuild
```

The rebuild is idempotent, processes resources in batches and replaces only the
derived contact index. It does not edit person identities or metadata. Run it
again after a bulk data repair that bypasses model events. Resource edits and
contact-role changes refresh the index automatically. Changes to shared person
names or ORCIDs propagate through the existing listing dependency queue; ensure
those workers finish before judging the new grouping. Restart workers with the
new application code during deployment. Rollback removes only the derived table;
restore the previous application code before rolling back its migration.

Focused validation uses `npm run test:php -- tests/pest/Feature/ContactPersons`,
`npm run test:php:mysql-sensitive -- --slice contact-persons` and
`npm run test:e2e:devstack -- workflows/contact-persons.spec.ts`. On Windows use
`npm.cmd` if PowerShell consumes arguments after `--`. The browser fixtures are
included in `PlaywrightTestSeeder` through `ContactPersonsPlaywrightSeeder`.

### Development commands

| Task                                             | Recommended place              | Command                                             |
| ------------------------------------------------ | ------------------------------ | --------------------------------------------------- |
| Start the core stack                             | Host shell                     | `npm run docker:dev:up`                             |
| Install host-side frontend dependencies          | Host shell                     | `npm ci`                                            |
| Start the backend services needed for PHP checks | Host shell                     | `npm run docker:dev:backend:d`                      |
| Stop the stack                                   | Host shell                     | `npm run docker:dev:down`                           |
| Reset Docker volumes                             | Host shell                     | `npm run docker:dev:reset`                          |
| Laravel Artisan                                  | npm wrapper into app container | `npm run artisan -- <command>`                      |
| Example controller generator                     | npm wrapper into app container | `npm run artisan -- make:controller TestController` |
| Refresh the license usage ranking                | npm wrapper into app container | `npm run artisan -- rights:update-usage-count`      |
| Composer                                         | npm wrapper into app container | `npm run composer:app -- <command>`                 |
| Pest (2 GB, optimized complete suite)            | Host shell via npm wrapper     | `npm run test:php`                                  |
| Pest deprecation details                         | Host shell via npm wrapper     | `npm run test:php:deprecations`                     |
| Offline DataCite / Schema.org JSON-LD semantics    | Host shell via npm wrapper     | `npm run test:jsonld`                               |
| MySQL-sensitive Pest slice                       | Host shell via npm wrapper     | `npm run test:php:mysql-sensitive`                  |
| PHPStan                                          | Host shell via npm wrapper     | `npm run phpstan:check`                             |
| Vitest                                           | Host shell                     | `npm run test:run`                                  |
| Vitest performance diagnosis                     | Host shell                     | `npm run test:doctor`                               |
| Oxlint check                                     | Host shell                     | `npm run lint:check`                                |
| Oxlint auto-fix                                  | Host shell                     | `npm run lint`                                      |
| Unused frontend files and packages               | Host shell                     | `npm run knip:check`                                |
| Oxfmt check                                      | Host shell                     | `npm run format:check`                              |
| Oxfmt write                                      | Host shell                     | `npm run format`                                    |
| TypeScript                                       | Host shell                     | `npm run types`                                     |
| TypeScript application watcher                   | Host shell                     | `npm run types:watch`                               |
| TypeScript test watcher                          | Host shell                     | `npm run types:watch:test`                          |
| Playwright against the dev stack                 | Host shell                     | `npm run test:e2e:devstack`                         |
| Canonical backend validation                     | Host shell                     | `npm run check:backend`                             |
| Canonical frontend validation                    | Host shell                     | `npm run check:frontend`                            |
| Canonical parity validation                      | Host shell                     | `npm run check:parity`                              |

Pint, the complete Pest suite and PHPStan refresh a Linux-native workspace in
the application container before validation. This avoids repeated Windows/macOS
bind-mount reads. PHPStan also inherits the 2 GB PHP configuration when its
analyzer restarts or launches workers. Run these wrappers sequentially because
they share that workspace.

### Database ER diagrams

Download the full Mermaid and PlantUML SVGs from **Artifacts** in the
[ER diagrams workflow](https://github.com/McNamara84/ernie/actions/workflows/er-diagrams.yml).
Choose the run for the branch and commit you want to inspect. A push that changes
either diagram or its rendering tools builds both SVGs. Each renderer checks
the table names and relationships against its Markdown source before uploading.
Stable GitHub releases also include both SVGs as assets built from the tagged commit.

To reproduce a build locally, run either command from the repository root with
Python 3 and Docker.

```sh
python scripts/ci/render-er-diagram.py mermaid .tmp/er-diagrams
python scripts/ci/render-er-diagram.py plantuml .tmp/er-diagrams
```

## Homepage news

Admins and Group Leaders open **Administration → Configuration → Manage News**
at `/manage-news`. Create contributions with a separate title and Markdown text;
the preview uses the same renderer as the public homepage. Formatting includes
headings, emphasis, lists, links and external HTTPS images. HTML and unsafe URL
schemes are removed. Images are not uploaded or fetched by the ERNIE server.

Saving a new contribution creates a draft. **Set as active** selects the regular
announcement, replacing the previous selection. The active regular contribution
cannot be archived until another one is selected. **Schedule** explicitly
publishes a temporary contribution for its saved start and end. All management
times use Europe/Berlin; UTC is used for persistence and comparisons. The start is
inclusive and the end exclusive. Adjacent intervals are allowed; overlapping
planned intervals are rejected. Nonexistent spring-transition times are rejected;
ambiguous autumn times require choosing +02:00 or +01:00 explicitly.

Temporary announcements are selected when the homepage is requested and return
to the then active regular news after their end. No scheduler or queue worker is
needed. Open tabs update on the next visit or reload. **Cancel schedule** stops
the override. **Archive** retains content and cancels its schedule; **Restore**
returns it to a draft. Expired contributions stay stored. Concurrent changes are
rejected rather than overwriting a newer version; copy edits before reloading the
latest version if they need to be reapplied.

Run the two `2026_11_18_*news*` migrations before using the feature. They create
the tables and copy the original ELMO announcement into the active regular
selection, including on fresh databases. No optional seeding step is needed and
repeated deployments do not reset content. News are never initialized by public
requests. The singleton selection also serializes publication changes, including
the first temporary schedule. Its lock behavior is tested on the pinned MySQL
9.7 server with `npm run test:php:mysql-sensitive -- --slice news`; focused
business tests run with `npm run test:php -- tests/pest/Feature/News`, frontend
tests with `npm run test:run -- tests/vitest/pages/manage-news`, and browser tests
with `npm run test:e2e:devstack -- workflows/manage-news.spec.ts --workers=1`.
The publishing browser workflow requires one worker because all browser projects
share the same homepage selection; it restores that selection and archives its
test contributions afterward. Parallel runs skip these global mutation cases.
For validation with built assets and the Linux workspace, use:

```powershell
$env:ERNIE_PLAYWRIGHT_ASSETS = 'build'
$env:ERNIE_PLAYWRIGHT_BACKEND = 'native'
npm.cmd run test:e2e:devstack -- workflows/manage-news.spec.ts --workers=1
```

## Resource formats and sizes

The Data Editor has an optional **Format & Size** section. Formats and sizes are
independent resource metadata lists, using the same `formats` and `sizes` records
as the Format and Size Suggestion Assistant. They can be saved before a landing
page or download URL exists. Each format uses a searchable IANA MIME-type list;
each digital size uses a decimal input and a separate decimal or binary unit.
Decimal commas and points are accepted, with up to 16 integer digits and four
decimal places. Values are transported as strings to preserve precision.

The format picker shows familiar names such as **CSV**, **JSON** and **Excel (XLSX)**,
with the MIME type underneath for disambiguation. Both names and MIME types are
searchable; persistence still uses the MIME type. Options are ordered by the
number of ERNIE Resources using that format, then alphabetically by display name
and MIME type. Each resource contributes at most once per normalized format,
including legacy aliases such as `CSV` and MIME values with parameters. IGSN
Physical Objects are excluded, matching the Resources workspace. Counts are
cached for one minute and supplied when an editor is loaded. Unused formats
remain available in the same complete IANA catalog.

Existing non-IANA formats remain visible and can be preserved or deliberately
replaced. Assistant size meanings such as **Uncompressed Primary Data Size** are
retained when their numeric value changes. Physical and unstructured size
metadata remains visible and is preserved. XML, JSON and JSON-LD uploads carry
these values into the editor. Import evidence is stored server-side, belongs to
the uploading user, and expires after 24 hours. Each row can be consumed once,
only while creating a resource. Consumption shares the resource transaction, so
a failed save can be retried. Existing resources preserve their stored legacy
rows by ID; upload tokens cannot authorize new exceptions on other resources.
This permits imported free-text metadata without allowing arbitrary new format
entries in the regular field. Deployments must run the migration that creates
`content_metadata_import_rows` before accepting uploads.

Landing-page setup edits URLs, button labels and layout. It no longer edits
formats or sizes. Existing download assignments retain their record IDs across
editor changes, label changes and link reordering. Resource sizes, including
uncompressed archive contents, are not automatically assigned as download file
sizes. A stale editor snapshot cannot overwrite newer assistant or editor
metadata; reload the resource and review the changes if a conflict is reported.

The complete local MIME catalog is `resources/data/iana-media-types.json`.
Its source is the official [IANA Media Types registry](https://www.iana.org/assignments/media-types/).
The initial snapshot was retrieved on 2026-11-16 from the registry dated
2026-11-10. The JSON records the source URL, registry date and source SHA-256.
Editing does not require an external registry request. To update the catalog:

```sh
npm run artisan -- mime-types:update
# Alternatively, process a previously downloaded complete IANA XML snapshot:
npm run artisan -- mime-types:update --source=/var/www/html/path/to/media-types.xml
```

In Windows PowerShell, use `npm.cmd` for commands with forwarded options.
The updater validates the registry and atomically replaces the catalog only
after a successful complete parse. Review and commit the resulting JSON.
No database migration is required for the editor fields.

## Environment Files

JSON-LD exports use `APP_URL` as their canonical public origin. The versioned context
is served anonymously at `/schemas/datacite/4.7/v1/context.jsonld`; the previous
`/metadata/contexts/datacite-4.7-v1.jsonld` URL remains available. The DataCite JSON
Schema is published at `/schemas/datacite/4.7/schema.json` and its fixed `v1/` URL,
following the existing `/schemas/igsn/2.0/core.xsd` pattern. The public
[IGSN Core guide](https://dataservices.gfz.de/schemas/igsn/2.0/docs) explains the XML
fields; its [implementation notes](igsn-2.0-core-export.md) record the sources and
export mapping. See [the public schema README](../resources/data/scheme/datacite/4.7/v1/README.md)
for DataCite URLs and external validation.
Leave
`DATACITE_LINKED_DATA_CONTEXT_URL` unset unless an independently verified compatible
mirror is required. Docker forwards this optional override from `.env.docker` to
the app and workers; recreate them after changing it. See
[the JSON-LD profile and release checks](jsonld-profile.md).
`npm run check:backend` includes the offline semantic check; its Node step needs the
host dependencies installed with `npm ci`.

- `.env.docker` is the Docker-oriented local environment file.
- `.env` is the Laravel application environment used inside the containers.

### Portal basemap

The DOI and IGSN portals, landing pages and their previews use OpenFreeMap without an account or API key. Geographic names appear in English where available. Otherwise the map displays the local name. The portals use the base style in both themes. Landing pages follow the system color scheme.

```dotenv
PORTAL_MAP_BASEMAP_STYLE_URL=https://tiles.openfreemap.org/styles/liberty
LANDING_PAGE_MAP_DARK_STYLE_URL=
```

With the default Liberty URL, a blank dark URL selects `https://tiles.openfreemap.org/styles/dark`. With a custom base URL, a blank dark URL reuses that same style. To self-host both styles, set both URLs to compatible OpenFreeMap styles. All maps display the OpenFreeMap, OpenMapTiles and OpenStreetMap attribution. The public service has no SLA.

Setting the base URL explicitly to an empty string disables background requests in both themes, including when a dark URL is configured. This is useful for browser tests. If the style, tiles or WebGL are unavailable, the map displays “The map background is temporarily unavailable.” ERNIE markers, shapes and descriptions remain interactive.

- The development entrypoint copies `.env.docker` to `.env` when `.env` does not already exist.
- The npm Docker wrappers always pass `--env-file .env.docker` so Compose and Laravel use the same source of truth.
- Docker-managed `node_modules` live in the named Docker volume, not in your host checkout.
- Complete Pest runs copy the current checkout into the Docker-managed
  `ernie-pest-workspace` volume before execution. This avoids repeated
  Windows/macOS bind-mount reads while leaving the development source mount and
  focused test workflow unchanged. Read-only `--list-tests` discovery uses a
  freshly synchronized native workspace as well.

### MySQL version and existing local data

The local database service is pinned to MySQL 9.7, and its healthcheck verifies
the `9.7.x` server series. MySQL-sensitive tests use the same pinned image in
the disposable `db-test` service. Do not
downgrade the service to MySQL 8 when an existing data directory fails to start.

The Compose volume is named `ernie-db-data-mysql-9-7` so an older
`ernie-db-data` volume cannot accidentally be mounted into MySQL 9.7. This is
necessary because MySQL 9.7 rejects a direct in-place upgrade from a data
directory created by a non-LTS MySQL 8.0 release. Compose creates and seeds the
new 9.7 volume on first startup; the old volume is retained and can be migrated
separately with a logical dump and restore if its local data is still needed.

`Dockerfile` and `Dockerfile.dev` also contain a MySQL 8.4 build stage. That
stage contributes only the separately named `mysql-legacy-mysqldump` client
needed to export the external MySQL 5.6 IGSN database. It never runs as ERNIE's
database server.

### Log retention and downloads

Docker entrypoints run their Artisan commands, queue workers and scheduler as
`www-data`. Root is retained only for container setup and the PHP-FPM master;
FPM pool workers also use `www-data`. The shared runtime helper uses `setpriv`
in the Debian development image and the Wolfi release image.

When dependencies are missing, Composer also runs as `www-data`, including its
plugins and the `post-autoload-dump` package discovery. Setup makes only the
`vendor` dependency directory writable for installation; Composer keeps its
configuration and cache under `storage/framework/.config/composer`.

All development PHP services read their application key from the shared `.env`.
The entrypoint unsets an exported empty `APP_KEY` before Laravel boots, so it
cannot hide the file's value. First-time environment copying and key generation
run under a file lock; simultaneous app/worker starts generate one key, and
restarts reuse it. Artisan generates the key with `--show`, and root stores it
without changing existing ownership or permissions. The web user receives no
additional write access, and the key is not printed in container logs.
Initialization and key generation reject a symbolic link at `.env`. Writes use
no-follow file opens, including initial creation and template copying, so a
link inserted after validation cannot redirect the write to another file.
Git and Docker exclude `.env-key.*` temporary files, including any leftovers
after an abrupt container stop, so they cannot enter normal commits or builds.
Stage and Production instead require a shared key supplied by the deployment.

The entrypoints recursively repair only `storage/framework`, `storage/logs`
and `bootstrap/cache`. They initialize `storage`, `storage/app` and the private
and public disk roots without traversing uploaded files. Existing upload
ownership and permissions are preserved across restarts; repairing imported
data is a separate, one-time administrative task.
Startup rejects symbolic links at the managed runtime directories and their
parents before changing files. Recursive permission repair does not follow
links nested inside the runtime directories.
Storage-link setup also rejects a symbolic link at `public/` before creating or
replacing anything in that directory.

The setgid bit on `storage/logs` makes new logs inherit group `www-data`, and the
`single` and `daily` channels create files with mode `0664`. This also lets web
workers append to a daily file first created by an accidental root CLI invocation.
It does not replace running administrative Artisan commands as the application user.
`npm run artisan -- <command>` selects `www-data`, sets a writable PsySH
configuration path under `storage/framework/.config`, and uses a 2 GB PHP
memory limit. The Docker command for the same behavior is:

```bash
docker compose --env-file .env.docker -f docker-compose.dev.yml exec -T --user www-data -e XDG_CONFIG_HOME=/var/www/html/storage/framework/.config app php -d memory_limit=2G artisan list
```

In a Portainer app-container console, select user `www-data`, or switch from a
root console with `su -s /bin/sh www-data` before running Artisan. For Tinker,
set `export XDG_CONFIG_HOME=/var/www/html/storage/framework/.config` in that shell.
Rebuild and
recreate the PHP containers to apply entrypoint changes. Restarting an old image
does not install this fix. The PHP images still start as root for setup; do not
override the whole service with `user: www-data`.

The **Application Logs** card at `/logs` also records successful user actions on
resources, IGSNs and their landing pages at `INFO` level. English entries identify
the user and dataset, name changed fields, and offer dataset and DOI links when
available. This includes metadata and landing-page edits, tombstones, imports,
registrations, metadata exports and review-link emails queued for delivery.
Batch actions have individual successful-record entries and a correlated summary.
An IGSN CSV import is the exception: it writes only the summary, with the file
name and the number of created, failed and unprocessed samples, because one entry
per sample would bury all others. Each sample keeps its file name and creator in
the database. A failed import adds an entry with the reason, and a sample that
could not be saved keeps its own error entry. The technical entries of an import
are in `storage/logs/igsn-imports-YYYY-MM-DD.log`.
Unchanged saves and failed actions do not create success entries; existing
technical warnings and errors remain available.

The viewer reads both single and daily application logs, newest first, and shows
their timestamps in UTC. It uses one shared 50 MB window across log files and
shows a notice when older history falls outside that window. Downloads can include retained history outside it.
Activities follow the same administrator access, deletion and rotation rules as
other application logs; there is no separate permanent audit database and no
retroactive reconstruction of earlier activity. Queue processing retains the
initiating user's identity; file logging remains best effort after database commit.
Run migrations before deploying the activity writer; background runs store a
nullable actor snapshot. Resource links open the editor; IGSN links search for
the recorded identifier. Deleted datasets retain their recorded identity and DOI.

Stage/Production images now default to `LOG_LEVEL=info`; development keeps
`debug`. Existing Portainer installations with an explicit `LOG_LEVEL=error`
override must set it to `info` to record activities, recreate the affected app and
worker services, and refresh Laravel's configuration cache using their normal
deployment procedure. A threshold above `info` suppresses activity entries.

The administration log viewer can download the application log for the last
24 hours, 7 days, or 30 days. It reads both `storage/logs/laravel.log` and
Laravel's daily files named `laravel-YYYY-MM-DD.log`. A download can only
contain history that is still present on disk. Deployments using the `daily`
log channel must therefore keep `LOG_DAILY_DAYS` at 31 or more for complete
30-day downloads. The production template selects that channel with
`LOG_STACK=daily`; the development templates continue to use `single`. The
repository environment templates and Laravel's default use 31 days, while an
environment-specific override takes precedence.

### Host VM resource monitoring

The administrator-only `/logs` page includes CPU and memory history for the
entire host VM. Production and Stage enable the collector in their Compose
files. Only the `scheduler` container receives read-only bind mounts for the
host's `/proc/stat` and `/proc/meminfo`; the web application reads normalized
samples from MySQL and has no host filesystem access.

The scheduler records one sample per minute. The page displays five-minute
averages for the last 24 hours or 30-minute averages for the last 7 days. Raw
samples are retained for 30 days by default and pruned daily. The first sample
after enabling monitoring or rebooting the VM establishes a CPU baseline, so a
CPU percentage appears after the next consecutive sample. Missing intervals
remain visible as gaps instead of being filled with zeroes.

Local collection defaults to `SYSTEM_METRICS_ENABLED=false`. Docker Desktop
would report the resource usage of its internal Linux VM rather than the
physical Windows or macOS computer, so `/logs` shows an intentional disabled
state locally. Parser and collector tests use deterministic fixtures and never
depend on the development host's `/proc`.

Useful Stage or Production checks are:

```bash
docker compose -f docker-compose.stage.yml exec scheduler test -r /host/proc/stat
docker compose -f docker-compose.stage.yml exec scheduler test -r /host/proc/meminfo
docker compose -f docker-compose.stage.yml exec --user www-data scheduler php artisan system-metrics:collect
```

No Docker socket, privileged container, host PID namespace, or writable host
mount is required. Override `SYSTEM_METRICS_RETENTION_DAYS` only with a positive
number. Disabling collection preserves existing history until normal retention
removes it.

### Anonymous public traffic history

The administrator-only `/logs` page also shows the typical number of unique
signed-out visitors by weekday and hour for published landing pages and the DOI
and IGSN portals. The application deduplicates visitors for the current UTC
hour in the shared cache using a bucket-specific HMAC of IP address and user
agent. This HMAC identifier exists only in short-lived cache key names and
expires shortly after its UTC hour. Only hourly counters are persisted; no IP
address, user agent, cookie, session identifier, or visitor hash is stored in
MySQL or application logs. Authenticated users, empty user agents, and
recognizable crawlers are excluded. Extend the built-in
heuristic list with a comma-separated
`BOT_PROTECTION_ADDITIONAL_CRAWLER_USER_AGENTS` value when required.

`PUBLIC_TRAFFIC_ENABLED` defaults to `false` locally. Stage and Production
enable it in Compose. Their scheduler runs
`public-traffic:observe-availability` every minute against the configured
public `/health` URL and verifies the shared cache before marking the minute as
observed. Only completed hours with all 60 minutes observed contribute to the
heatmap. This keeps a healthy zero-visitor hour distinct from an application or
analytics outage. Aggregates are retained for 400 days by default and pruned
daily.

For a controlled local check, enable the feature and point the probe at a
trusted reachable health URL before running:

```bash
npm run artisan -- public-traffic:observe-availability
npm run artisan -- public-traffic:prune
```

The UI groups UTC buckets in `Europe/Berlin`, including daylight-saving time,
and offers rolling 4-, 12-, and 52-week views. Recommendations remain in the
collecting state until every weekday/hour cell has at least one complete
observation.

### DataCite mode and repository credentials

Keep `DATACITE_TEST_MODE=true` for local development and Stage. Ordinary DOI registration and metadata-update checks use the configured test repository. On `/igsns`, single and batch registrations generate local JSON previews.

Production uses separate Repository accounts for ordinary GFZ DOIs and IGSNs. Configure `DATACITE_USERNAME`, `DATACITE_PASSWORD`, and `DATACITE_CLIENT_ID` for the ordinary repository, and `DATACITE_IGSN_USERNAME`, `DATACITE_IGSN_PASSWORD`, and `DATACITE_IGSN_CLIENT_ID` for the IGSN repository. ERNIE selects the IGSN credentials for the configured IGSN prefix. Test API audits additionally require `DATACITE_TEST_CLIENT_ID`.

### GEOFON seismic-event landing-page repair

Use the authenticated, dry-run-first repair command for existing `GEOFON Seismic Events` Resources whose external landing page still uses the retired `db/eqpage.php` route. It checks the local and DataCite URLs independently, requires the event ID in both URLs to match the DOI suffix, and accepts only the known GEOFON event DOI namespaces and hosts. It also reports a matching retired local URL assigned to any other community as manual review and never updates that Resource.

Start with a complete audit:

```bash
npm run artisan -- resources:repair-geofon-event-landing-page-urls \
    --report=storage/app/geofon-event-url-audit.csv
```

The dry run performs authenticated DataCite GETs and bounded reachability checks against the canonical `https://geofon.gfz.de/eqinfo/event.php?id=...` target, but it sends no PUT and changes no local row. Review every wrong-community, unknown URL, event-ID mismatch, unreachable target, and API error before applying anything.

Apply and verify one representative DOI first:

```bash
npm run artisan -- resources:repair-geofon-event-landing-page-urls \
    --apply --force-production \
    --doi=10.1594/gfz.geofon.gfz2011axdw \
    --report=storage/app/geofon-event-url-pilot.csv
```

For each required DataCite update, ERNIE saves the complete source record below `storage/app/private/geofon-event-url-updates/`, sends only the new `url`, and confirms it with another authenticated GET. The local domain and path are updated transactionally only after DataCite is confirmed; an independently stale local URL is still repairable when DataCite is already current. Authentication failures stop subsequent records, while per-record validation, reachability, verification, and concurrency failures remain visible in the CSV without overwriting local data.

After the pilot resolves directly to the canonical GEOFON page, run the complete apply and then repeat the dry run:

```bash
npm run artisan -- resources:repair-geofon-event-landing-page-urls \
    --apply --force-production \
    --report=storage/app/geofon-event-url-applied.csv

npm run artisan -- resources:repair-geofon-event-landing-page-urls \
    --report=storage/app/geofon-event-url-verification.csv
```

The final dry run must report every eligible Resource as `already_current`. Use repeatable `--doi` filters for targeted retries, `--after-id=<resource-id>` to resume after the last processed Resource, and `--limit=<count>` for bounded batches. Production writes always require both `--apply` and `--force-production`; test mode never reaches the production API.

### DataCite Kernel 4 upgrade for imported resources

Every metadata update for an existing DOI now asks DataCite to store the record with Kernel 4. In the Data Editor, any non-empty DOI therefore produces the **Update Metadata** action regardless of the local draft, curation, review, or published status. This is an update of the existing DOI, not another registration.

Use the authenticated, dry-run-first upgrade command to normalize already imported repository records. It lists every state visible to the configured Repository account, intersects the result with local ERNIE resources by normalized DOI, and excludes IGSNs and unconfigured prefixes. No database migration is involved.

Start with an audit and inspect all `manual_review`, `not_imported`, and `error` rows:

```bash
npm run artisan -- resources:upgrade-datacite-schema \
    --report=storage/app/datacite-schema-upgrade-dry-run.csv
```

The dry run never sends a PUT. Kernel 3, Kernel 2.x, and records without a schema version are automatically eligible only when `types.resourceTypeGeneral` is valid for Kernel 4 and no legacy `contributorType: Funder` remains. Unknown schema versions and incompatible metadata stay unchanged for manual review.

Apply one representative DOI from each legacy group first:

```bash
npm run artisan -- resources:upgrade-datacite-schema \
    --apply --force-production \
    --doi=10.5880/example \
    --report=storage/app/datacite-schema-upgrade-pilot.csv
```

`--force-production` is mandatory only when `--apply` targets the production API. It is an explicit safety acknowledgement; the command remains non-interactive and still performs every per-record preflight. Confirm that the pilot retained its DOI state, landing-page URL, and resource type before running the complete upgrade:

```bash
npm run artisan -- resources:upgrade-datacite-schema \
    --apply --force-production \
    --report=storage/app/datacite-schema-upgrade-applied.csv
```

Apply runs send only `doi`, `schemaVersion`, and the existing `types` object. Before each PUT, the complete DataCite source record is saved below `storage/app/private/datacite-schema-upgrades/`; this location is not publicly served. API or verification failures are isolated in the CSV, except that HTTP 401 or 403 stops subsequent writes. Resume a bounded run with `--after-id=<resource-id>` and `--limit=<count>`, or retry individual records with repeatable `--doi` options.

After applying, repeat the dry run. Successfully upgraded records appear as `already_current` and do not cause another write, making the process idempotent. Archive the apply report and private snapshots according to the operating retention policy.

### Completed legacy migration

The Resources and IGSNs legacy import actions, background jobs, and legacy metadata backfill commands have been retired. Editing, file uploads, citation-label hydration, registration, and public search use ERNIE and the current external metadata providers without accessing the old SUMARIOPMD, MetaWorks, Solr, or IGSN DIF sources. Existing migrated metadata and provenance remain stored.

Citation-label hydration preserves supplied labels and resolves missing DOI and DOI-URL citations through the current metadata providers. Arbitrary URLs without a supplied citation remain without an automatic label. The old MetaWorks citation cache is no longer queried.

The admin-only `/database` exports still support SUMARIOPMD, MetaWorks and IGSN for final backups. Keep their `DB_SUMARIOPMD_*`, `DB_METAWORKS_*`, `DB_IGSN_*`, TLS configuration and `DATABASE_DUMP_IGSN_BINARY` until these exports are retired. The separate MySQL 8.4 dump-client build stage remains necessary for the legacy IGSN export; the development and test server remains MySQL 9.7.

Before deploying this removal, prevent new imports and drain or explicitly resolve existing import and import-sync jobs using the old application version. Include delayed and failed jobs, and inspect their actual queues before changing workers. Do not clear unrelated queues. Deploy the application and worker configuration together, rebuild route/configuration caches and Wayfinder assets, and verify the remaining DataCite and database-dump workers. No legacy import jobs may be retried against the new code.

### Exact subject duplicate cleanup

Metadata imports classify each DataCite subject only once. Resources imported before that fix can be audited with a dry-run-first command. By default it considers controlled subjects only and treats rows as duplicates only when value, language, scheme, scheme URI, value URI, classification code, and breadcrumb path are all exactly equal. The smallest Subject ID survives.

Audit GEMET and MSL first and retain the CSV for review:

```bash
npm run artisan -- subjects:deduplicate \
    --scheme="GEMET - GEneral Multilingual Environmental Thesaurus" \
    --scheme="EPOS MSL vocabulary" \
    --report=storage/app/subject-duplicates-dry-run.csv
```

After taking the normal database backup and reviewing the report, apply the same bounded selection:

```bash
npm run artisan -- subjects:deduplicate --apply \
    --scheme="GEMET - GEneral Multilingual Environmental Thesaurus" \
    --scheme="EPOS MSL vocabulary" \
    --after-resource-id=0 --limit=500 --chunk=100 \
    --report=storage/app/subject-duplicates-applied.csv
```

The repeatable `--doi` option narrows an audit further. Use `--include-free` only when exact free-keyword duplicates should also be considered. Apply runs are transactional per resource and idempotent; they remove stale Subject assistance rows and invalidate affected keyword and landing-page caches. A nonzero exit code indicates processing errors.

### Equivalent keyword variants (issue #1531)

Imports, editor saves and landing pages also recognize variants confirmed by the
same local vocabulary concept. This includes historical paths and missing URIs
when the local vocabulary uniquely identifies the term. Language differences,
conflicting metadata, ambiguous matches and free versus controlled keywords remain
separate. GCMD category labels such as **In Situ/Laboratory Instruments** are
preserved as terms, rather than stripped as vocabulary headings. Unresolved GCMD
imports retain the editor's legacy marker for review.

The default `subjects:deduplicate` mode remains exact. Use `--mode=equivalent` for
a reviewed repair of existing variants. It performs no remote vocabulary requests
and requires a new JSON report filename. Prepare the local vocabulary caches
first. Start with the two affected DOI and inspect the report's `subjects`,
`analysis.groups`, proposed `row`, `diagnostics` and vocabulary evidence:

```powershell
npm run artisan -- subjects:deduplicate --mode=equivalent --doi=10.5880/gfz.4.8.2023.004 --doi=10.5880/gfz.4.6.2020.005 --report=storage/app/issue-1531-review.json
```

After the normal database backup and report review, apply that exact selection:

```powershell
npm run artisan -- subjects:deduplicate --mode=equivalent --apply --from-report=storage/app/issue-1531-review.json --report=storage/app/issue-1531-apply.jsonl
```

Apply accepts no new DOI/scheme/resume/limit filters. It locks each resource,
rechecks subjects and vocabulary fingerprints, and rejects changed proposals.
This also applies when the last duplicate group has disappeared or the report
has already been applied successfully. Use a new audit for another apply run;
use `--refresh-caches` below when only cache recovery is needed.
Do not edit a resource snapshot in the report; altered content is rejected.
Create a fresh filtered audit when a different repair selection is needed.
The JSONL journal records original subjects and affected assistance records before
mutation, then the result after the transaction. Existing files are never
overwritten. A journal `before` entry alone does not prove commit: check the
database before recovery. Retain the backup, reviewed report and journal; restore
only after comparing any newer edits. Pending embargo registrations are excluded
from apply until reconciled.

Cache errors are reported separately after a committed repair. Retry invalidation
without changing subjects using a new journal file:

```powershell
npm run artisan -- subjects:deduplicate --mode=equivalent --refresh-caches --from-report=storage/app/issue-1531-review.json --report=storage/app/issue-1531-cache-retry.jsonl
```

Repeat the dry run with a new report filename after repair. For larger audits use
bounded `--limit`, `--chunk` and `--after-resource-id` batches; the last scanned ID
is reported for continuation. `--scheme` in equivalent mode includes known scheme
aliases. Free keywords still require `--include-free` and only exact duplicates
are removed. Unresolved groups remain in the report and need curator review.

Landing pages combine only confirmed groups during rendering and do not write
metadata. Local XML/JSON exports reflect the stored records, so verify them after
the actual repair. The command does not update external DataCite records: publish
the reviewed corrections through the existing explicit metadata synchronization
workflow and verify that separately. Use the deployment's normal Artisan entry
point on Stage/Production; the npm examples above address the local Docker stack.

### Testing Data Editor registration safely

Keep `DATACITE_TEST_MODE=true` and use test Repository credentials when exercising the Data Editor's `Register` or `Update Metadata` actions locally. `Validate`, `Save Draft`, autosave, `Preview LP`, and `Show LP` are local-only actions and must not produce a DataCite request. The two DataCite write actions run complete client validation, show an explicit confirmation before their action-specific save, and automatically continue through landing-page setup when a page is missing.

After a new test DOI is registered, the success dialog displays the number of locally published Resources plus published IGSNs. This is deliberately smaller than or equal to the combined sidebar badges: a record counts only when it has a non-empty DOI and a published landing page. Draft, curation, and review records are excluded. The dialog redirects to `/resources` after five seconds; operating-system reduced-motion settings suppress confetti without changing the result or countdown.

### Testing queued IGSN batch registration safely

On `/igsns`, `DATACITE_TEST_MODE=true` prepares the DataCite request locally. Beginners also use this mode when the global setting is off. Set up a landing page, select the row's registration action or check up to 1000 samples and choose **Register Selected**. Local previews work without DataCite credentials and can use a draft landing page.

The preview shows the color-coded JSON that ERNIE prepares for each sample. Choose an IGSN and use **Copy JSON** to copy it. Closing a finished preview saves the simulation result. The sample keeps its workflow status. A draft landing page stays private. In production, a sample with only a simulated registration offers **Register at DataCite**.

When a selected IGSN needs additional parent registrations, the confirmation dialog lists the required ancestors. Confirm to process them before their children, or cancel to keep the selection and return to the list. The 1,000-sample limit applies to the manual selection. An unavailable prerequisite stops the selection before the run starts. ERNIE accepts a verified external parent from the DataCite IGSN Catalog or the legacy Handle registry. [DataCite IGSN Catalog](https://support.datacite.org/docs/how-can-i-set-up-an-api-query-to-retrieve-igsn-ids) · [Handle REST API](https://www.handle.net/proxy_servlet.html)

A single preview with all prerequisites fulfilled is prepared immediately. A batch or a single action with added parents uses the persistent `DATACITE_QUEUE` worker (default `datacite`). Closing a running batch lets preparation continue. Select **View registration progress** to return to the results. Errors identify individual samples. If a sample changes before confirmation, start a fresh preview for that sample.

New CSV imports have an empty publication year. During the first production registration, ERNIE sends the current year to the configured IGSN repository and stores it when DataCite confirms the Findable state. An older CSV sample keeps its imported year until a real attempt starts. If registration fails, its year is empty. If a response is lost, reconciliation can still confirm the year of the original request.

The production queue supports cancellation, retries and reconciliation. **Register Selected** skips already registered samples and reports their count. ERNIE checks the responsible repository when a historical registration is uncertain. Use **Update Metadata at DataCite** on a registered sample to send corrections with its confirmed publication year.

### Verify IGSN publications after deployment

After applying the migrations, start the **one-time production inventory check** from the application directory. Set `DATACITE_TEST_MODE=false`, configure the production IGSN repository credentials and set `APP_URL` to the canonical public application URL.

```sh
php artisan igsn:verify-publication --apply --report=storage/logs/igsn-publication.csv
```

The command snapshots the sample IDs, prints a run UUID, checks production DataCite and follows each findable DOI to its configured published landing page. It reads the remote services and applies results locally. Run it in a persistent terminal. To sample the first 25 records without applying results, use `php artisan igsn:verify-publication --dry-run --limit=25`. Start a fresh run without a limit to cover the full inventory.

After an interruption or an **Open** count above zero, wait for the reported retries to become due and run the same command with `--resume=<run-uuid>` and `--apply`. Resuming also checks samples whose DOI or published landing page has changed since their previous result. The CSV contains a result for each sample. A temporary outage preserves the last definitive result for the same DOI and target. New production registrations and changes to a sample's published target enqueue individual checks on the existing persistent `DATACITE_QUEUE` worker (default `datacite`). The historical inventory check starts manually.

### Migrated IGSN metadata and images

Existing IGSN classifications, descriptions, geological and drilling metadata, sample families, and repository contacts remain available in local records and landing pages. Legacy-source enrichment and repair commands have been removed after the completed migration.

Already stored sample images continue to use `IGSN_IMAGE_DISK`. Keep that disk persistent, backed up and publicly linked. Existing external image and download URLs remain stored; removal of the metadata import does not migrate external files or change their hosting.

IGSN landing-page templates partition every module exactly once across a left column, a right column, and `Hidden cards`. Modules can be reordered or moved among all three zones; visible cards also provide a Hide action, and hidden cards can be restored directly to either column. `version_notice` may move between the visible columns but can never be hidden. The built-in `Templates IGSN` copy template uses General, Sample Family, Repositories, Map, Related Work, Download Metadata, Dates, and Citation on the left; Version Notice, Contributors, Authors, Location, Acquisition, and Funding References on the right; and hides the remaining optional modules. IGSN Location details and the Leaflet Map are independent cards, while Resource templates retain their combined Location / Map card.

The migration `2026_09_14_000001_restructure_igsn_landing_page_templates.php` preserves the visible positions of existing custom IGSN cards, inserts Map directly after their former combined Location card, converts a disabled legacy Drilling setting into a hidden module, and removes the superseded `show_igsn_drilling` column. The later migration `2026_12_12_000001_add_card_titles_and_igsn_field_layout_to_landing_page_templates.php` adds nullable JSON overrides for titles on clones and field placement on IGSN clones. `2026_12_31_000001_add_show_missing_values_to_landing_page_templates.php` adds the switch that lets an IGSN clone leave out metadata fields without a value; it defaults to showing N/A. Deploy both before serving the new editor.

The IGSN list and Sample Family card share `igsn_listing_hierarchy`. Both list samples with the same parent by depth, then by name in natural order; samples without a depth come last. `IgsnSampleFamilyService` defines this order. In the list it applies until a column is chosen for sorting. Apply migrations through `2026_12_16_000001_version_igsn_hierarchy_families.php` before serving the updated pages. The migration aligns binary key comparisons across both derived tables on MySQL and rebuilds the hierarchy for existing samples. A direct parent ID takes precedence. Otherwise, ERNIE combines unambiguous local `IsPartOf` and inverse `HasPart` references from `igsn_hierarchy_references` and falls back to the legacy `parent_igsn_handle` when neither supplies a parent. Conflicting declarations stay unresolved. The Artisan command `igsns:rebuild-listing-hierarchy` rebuilds both derived tables without changing source records or registrations.

ERNIE stores the CSV field `is_private` for future use. Both values have the same effect on registration, metadata exports and landing pages. Sample Family links only to published pages. General and public metadata exports still require a published local parent with an established identifier. A registration preview can include the planned DOI of an approved draft parent. Generate a new preview to see changes to the registration JSON in a previously simulated workflow.

Each index refresh updates the cache generation on affected family roots in the same transaction as the relationships. This lets a CSV batch invalidate earlier renders without scanning all siblings. IGSN landing pages check pending changes before reading the render cache and include the captured generation in its key. The key also contains one random version per family. Changing a sample's registration status, landing page or metadata renews this version, so all pages of the family are rendered again at a cost that does not grow with the number of samples. If recovery fails, ERNIE reports the error, renders from the last committed index without caching that response and retries on a later request. The card stays hidden for a single local sample and follows the selected template's placement and title.

All communities now use the same initial field list in `resources/data/igsn-landing-page-fields.json`. Check ICDP templates before rollout. Previously hidden drilling values become visible when Acquisition is visible. An empty Drilling card stays off the page even if it is in a visible column. To keep drilling data separate, show Drilling on a clone and move the relevant fields there. Add new field IDs to the shared catalog and the typed value builder together. Existing custom layouts append new fields to their default cards.

Cloned Resource landing-page templates use the same two-column interaction, but expose only Resource modules. Every module can be reordered or moved between columns and must occur exactly once across the complete layout. Description, people, funding, keyword, and metadata-download modules retain the existing shared metadata card in each occupied column; moving them does not create separate cards. The built-in `Templates Resources` copy template remains immutable and keeps the canonical layout used for new clones.

### DataCite landing-page domain migration

The admin-only actions on `/resources` and `/igsns` use a persistent queue and the shared application cache. The Docker worker consumes the dedicated `datacite` queue. Queue connections whose configured driver is `sync` or `null` are rejected regardless of the connection name, because the run must survive request timeouts, browser navigation, deployments, and worker restarts.

Keep the safe rate defaults from `.env.example`: at most 300 authenticated requests per rolling five-minute window, at least one second between requests, concurrency one, a 10-second connection timeout, and a 30-second request timeout. Target landing-page reachability checks have separate configurable connection and total timeouts of three and eight seconds. All DataCite writes in ERNIE share this limiter. Redis or another cache shared by every web and queue process is therefore required; an in-process array cache is not safe outside automated tests.

After a domain move, the configured HTTPS `APP_URL` is the sole source for every new landing-page URL. There is deliberately no separate old-host or expected-new-host setting. `DATACITE_USER_AGENT_EMAIL` should identify the operational contact DataCite can reach.

For a local dry run, use DataCite test credentials and `DATACITE_TEST_MODE=true`, configure `APP_URL` to the HTTPS base URL being tested, and make sure the generated target URLs are actually reachable from the app/queue containers. Never place production credentials in a local environment.

## Troubleshooting

### `419 Page Expired`

- A plain URL switch to `https://localhost:3333` is not enough while `ERNIE_DEV_SESSION_DOMAIN=ernie.localhost`.
- For a localhost fallback, set `ERNIE_DEV_HOST=localhost` and `ERNIE_DEV_SESSION_DOMAIN=localhost` in `.env.docker`, keep `localhost:3333` in `ERNIE_DEV_STATEFUL_DOMAINS`, then restart the stack.

### `public/hot` is missing on Windows

Docker Desktop can fail to sync the file back to the host even when it exists in the container.

```powershell
docker compose --env-file .env.docker -f docker-compose.dev.yml exec vite sh -c 'echo "https://ernie.localhost:3333" > /var/www/html/public/hot'
```

### GEMET vocabulary contains wrong concept IDs

The GEMET REST API builds the URIs returned by `getRelatedConcepts` from the
namespace of the requested entity. The concepts of a group therefore arrive as
`gemet/group/<code>`. `GemetApiService` converts them to `gemet/concept/<code>`.

Files downloaded before this correction contain group IDs for all concepts. The
number of entries is the same, so **Editor Settings / Thesauri** checks the IDs
separately and shows **Wrong concept IDs**, even while GEMET is unavailable.
**Check for Updates** then offers an update. Updating the vocabulary does not
change keywords that are already stored in Resources.

### ICS Chronostratigraphy contains entries that are not time units

The ARDC API also returns boundaries, stratotype points and entries such as
"The Present". Only time units have a `notation`, their code in the chart, so
`ChronostratVocabularyParser` keeps only entries with a notation.

Files downloaded before this filter contain more entries than the source has time
units. **Editor Settings / Thesauri** therefore shows **Not only time units**, and
**Check for Updates** offers an update although the source has fewer entries.
Updating the vocabulary does not change keywords that are already stored in
Resources.

### GEMET update checks time out

The GEMET check in **Editor Settings / Thesauri** uses at most four concurrent
group requests and retries temporary connection or HTTP failures once. Provider
`Retry-After` delays and all requests share a 90-second budget. Each attempt has
a maximum 10-second connection timeout and 30-second total timeout, reduced to
the remaining budget. A complete count is cached for one hour; failed or partial
checks are not cached and can be retried without clearing the application cache.

Persistent failures return HTTP 503 with an understandable message. Look for
`GEMET update check failed.` in the Laravel logs for the phase, group URI,
attempt count, elapsed time and original exception. If a single GEMET request
also fails from the affected app container, inspect DNS, outbound connectivity
and TLS negotiation in that environment. A successful check from the host alone
does not establish container connectivity. The actual vocabulary download and
update jobs retain their existing request policy.

The following opt-in probes run through the app container with the real cURL
transport and production clock. They are outside the default PHPUnit suites:

```bash
npm run test:php -- tests/pest/Runtime/GemetUpdateCheckRuntimeTest.php
npm run test:php -- tests/pest/Runtime/GemetLiveCheckTest.php
```

The controlled probe starts a temporary Node HTTP server on loopback and changes
only the request destination. It measures concurrent connections, out-of-order
responses, a real 30-second cURL timeout, `Retry-After`, and the shared 90-second
deadline across successive pools. Allow about two minutes for the real waits.
It also checks failure without a cache entry, recovery, and a warm cache hit.
The server is stopped after each scenario.

The live probe makes read-only requests to the public EEA service. It compares
against an isolated copy of the local vocabulary and uses the test database and
cache; it does not update vocabulary files or start update jobs. It writes status,
counts, cold/warm durations, and per-request cURL timings to
`storage/logs/issue-1476-gemet-live.json`. On failure, inspect the probe output
and the container's connectivity. These probes are
deliberately opt-in because they have real delays and the live result depends on
the provider and the network of the app container where it runs.

### F-UJI is not reachable

That is expected unless the matching profile was started:

- `npm run docker:dev:assessment`
- `npm run docker:dev:parity`

With either profile and the default `FUJI_ENABLED=false`, F-UJI serves only its health check at `GET /fuji/api/v1/ui/`. To run assessments, set `FUJI_ENABLED=true` in `.env.docker`, configure a non-blank username and password, and rerun the profile command so Compose picks up the changes.

### The first startup is slow

The initial boot may still need to:

- build images
- install Composer dependencies
- install npm dependencies
- run migrations
- seed baseline data
- calculate the initial license usage ranking

Subsequent startups are usually much faster because Docker volumes keep `vendor`, `node_modules`, and the MySQL data directory.

### The License dropdown is entirely alphabetical

The Data Editor orders active licenses by the persisted `rights.usage_count` value and uses the license name as the tie-breaker. If every counter is `0`, the whole list therefore appears alphabetical.

Check that the `scheduler` service is running and inspect its startup output. For an immediate diagnostic refresh, run:

```bash
npm run artisan -- rights:update-usage-count
```

Restarting the scheduler also performs this refresh before `schedule:work` starts. A failed startup refresh leaves the previous complete counter snapshot in place and causes the scheduler container to restart instead of silently serving a partially updated ranking.

## Public Page Feature Switches

Each of the four public pages has an independent switch in `.env.docker`.

| Environment variable | Route |
| --- | --- |
| `PUBLIC_HOME_ENABLED` | `/` |
| `PUBLIC_FIND_ENABLED` | `/find` |
| `PUBLIC_COMMUNITIES_ENABLED` | `/communities` |
| `PUBLIC_COMMUNITY_DESCRIPTION_ENABLED` | `/communities/description` |

Local development and Stage default all four switches to `true`. Set
`PUBLIC_HOME_ENABLED=false` to preview the production default. Direct visits to
`/` then return HTTP 302 to `https://gfz-data-services.gfz.de/`, and **Home** in
the public menu links directly there. With `true`, both open the ERNIE homepage.
The Find and community switches return HTTP 404 for their own page when disabled.
Run `npm run docker:dev:backend:d` after changing `.env.docker` to recreate the app
container. The switches apply to guests and signed-in users.

For route configuration and Portainer instructions, see [public page routing
and feature switches](production-container-deployment.md#public-page-routing-and-feature-switches).

## Maintaining the Public Communities Catalogue

The public `/communities` and `/communities/description` pages use
`CommunityCatalogService` to join the local DOI portal's published community
facets with `resources/data/communities.json`. The catalogue lists communities with published
DOI resources. The IGSN portal offers its own community filter. New names
automatically receive a neutral text tile and description. There are no runtime
requests to the production portal or TYPO3.

To update the editorial content:

1. Compare the Communities facet at <https://dataservices.gfz.de/doi-search> with
   `tests/fixtures/communities-production.json`. Update the dated snapshot when
   the production selection changes; do not copy resource counts.
2. Keep `communityName` as the original portal name used to attach reviewed
   editorial content. The catalogue resolves that historical name to the current
   Community ID, and links use the current name as their DOI filter value. Use
   `displayName` and `shortName` for curated public labels. Preserve existing
   `slug` values so shared description links continue to work.
   Reserve the `community-` and `datacenter-` prefixes for generated entries and their bookmarked aliases.
3. Write English plain-text description paragraphs and HTTPS links using official
   project or institution sources. Record `sources`, `reviewedAt`, and `logoSource`
   for review. These provenance fields are not sent to the browser. Use a null
   logo and a `logoNote` if no suitable official asset is available.
4. Store original logo assets in `public/images/communities/`, preserving their
   proportions, and record their real pixel dimensions. Refresh the Find preview
   at `public/images/find/communities.png` when the page appearance changes.
5. Run the focused checks below, then the normal frontend/backend validation.

```bash
npm run test:php -- tests/pest/Feature/CommunitiesTest.php
npm run test:run -- tests/vitest/pages/__tests__/communities.test.tsx
npm run test:e2e:devstack -- critical/communities.spec.ts accessibility/communities-a11y.spec.ts
```

Browser layout and accessibility tests inject the repository catalogue into the
real page response, so all reviewed entries are exercised even on a small local
database. Separate browser tests use the live local catalogue and DOI portal;
backend integration tests cover publication visibility, exact filters, and facet
cache invalidation.

A later administration interface can replace the repository content source
behind the service. Keep its public `Community` contract, stable name resolution,
stable slugs, and publication-based selection unchanged.

## MySQL-Sensitive Pest Slice

The default local Pest loop remains SQLite-backed.

Use the dedicated MySQL-backed slice only when driver-sensitive verification is required:

```bash
npm run test:php:mysql-sensitive
```

This command:

- starts the backend and optional `test` profile once
- verifies MySQL 9.7 before resetting a schema; `db-test` uses the exact image pinned for `db`
- uses `ernie_test` on the disposable `db-test` server, backed by a bounded 2 GiB tmpfs without a host port
- runs the manifest in `tests/mysql-sensitive-slices.json` with 28 serial reset boundaries, including COUNTER aggregation/activation concurrency, editor/background concurrency, shared-Redis DOI retry checks and identifier-pattern collation conflicts
- copies the checkout into the Linux-native Pest workspace for the complete run; focused aliases keep using the checkout

The development server and its versioned data volume are preserved. Focused
aliases, `db:dev:test:prepare`, `db:dev:test:reset`, and the raw MySQL test wrapper
all address the disposable test server. `--slice <name>` selects a manifest block;
`--filter` and other Pest arguments can follow it. MySQL slices remain serial
because they share the isolated test schema. To stop the optional server and
release its tmpfs:

```bash
docker compose --env-file .env.docker -f docker-compose.dev.yml --profile test stop db-test
```

Stopping it discards test data; the next wrapper call starts and initializes it
again. For broader testing and optional timing reports, see [testing.md](testing.md).

### Contact persons in XML and JSON file imports

The dashboard upload and editor file-import preview preserve authorship from the
source creators. A standalone `ContactPerson` remains in Contributors. When a
contact unambiguously matches an author, the editor uses that author's contact
checkbox and retains any additional contributor roles. Saving expands the
checkbox back into the ContactPerson contributor representation used by DataCite.
An incomplete name without an ORCID cannot establish that association: an author
and a standalone contact both named only `Doe` remain separate after saving and
reopening the editor. Explicitly checking the author's contact checkbox still
preserves the separate contact and its contact details. Organizational
contributors are aggregated by their normalized institution name; a shared
affiliation ROR identifies the affiliated organization and does not merge them.

XML imports read email addresses and websites from ELMO's embedded ISO
`pointOfContact` entries for both author contacts and standalone contributors.
Conflicting ORCIDs prevent name-based merges, and ambiguous ISO contact details
remain empty for curation. JSON without contact details imports as a draft without
inventing email addresses. The normal complete-save validation still applies.

This corrects new uploads (issue #1496); it does not rewrite existing records.
Compare an affected record with its original file and correct its authors and
contributors in the editor. Dashboard re-upload is not an update mechanism and
rejects duplicate DOIs. Use the existing metadata synchronization workflow for
corrections to registered resources.

### Digital resource access metadata

Resource landing pages and the DataCite JSON/XML exports resolve access from the curated `access_level` first. When it is empty, an internal digital-resource landing page with an active usable primary Download URL or imported file URL implies Open access. An internal page without automatic downloads exposes Metadata only access, including pages whose saved download links are still hidden. External landing pages and resources without a landing page remain unresolved unless a curator provides a reliable access level. This inference does not apply to Physical Objects or resources with IGSN metadata.

The effective level appears in Schema.org `conditionsOfAccess`, Dublin Core `DC.accessRights`, and DataCite `rightsList` with the COAR Access Rights URI. Digital Metadata only access omits `isAccessibleForFree`: emitting `false` would let F-UJI infer Restricted access even though the absence of a download does not establish that restriction. Download availability and the resource license remain separate metadata. The inference is computed from current configuration without persisting it during public requests, so adding or removing downloads updates the output immediately.

`npm run artisan -- metadata:backfill-access-content` audits missing stored access levels without writes; `--apply` persists unambiguous candidates and reports unresolved resources for review. Existing curated levels are preserved. Earlier versions initialized digital resources to Open even without internal download evidence; those stored values cannot be distinguished from curated Open values and need review when the actual access is unknown.

### Data embargo workflow (issue #1493)

A future day-precision DataCite `Available` date automatically selects `Embargoed access` in the editor, backend storage and imports. DOI and IGSN registration persist this normalization before checking eligibility, including the fake service used by E2E tests. Exactly one valid `YYYY-MM-DD` date is required for final embargo validation. Existing Embargoed access remains in force after the date until an explicit **Release data** action. `APP_TIMEZONE` determines the day boundary, including the dashboard and notifications.

Internal metadata landing pages and DOI/IGSN registrations may be published before Available. Public metadata, metadata downloads and OAI-PMH harvesting remain available. ERNIE redacts primary data destinations from public page payloads and machine-readable distributions, and blocks its download redirects until data release. External landing-page templates are not supported for active data embargoes. Stored download configuration is preserved. Independently hosted data still needs access control on its own server.

**Release data** is available in the editor and the due-embargo dashboard. It changes the data access level to Open without publishing drafts, creating identifiers, removing the historical Available date, or overriding other download restrictions. Repeating the action after release is allowed only for Open access; a pending access update for Restricted or Metadata only access continues through its synchronization job and does not qualify as a data release. Production release respects the existing production permissions. A non-empty DOI keeps access synchronization pending even when its landing page is a draft or missing. The access-only update verifies an existing registered/findable record through the authenticated API, changes only rights, and sends no create/publish event or landing-page URL. A missing or remote draft record is not registered automatically; failed verification or synchronization remains pending and can be retried with the same editor action. No local landing page is created or published by this action.

The editor drains an in-flight autosave and pauses further saves during release. Editor persistence and remote PUTs share the DOI lock; rate-limit waits release that lock and recheck the write revision. Release and editor saves verify the current DOI under the resource row lock, retrying lock selection if registration or DOI editing changed it. An effective or stored access-level change on a published DOI resource marks access synchronization pending and queues `SyncDataEmbargoAccessJob`, including a renewed future Available date after a fully synchronized release. An edit superseding an already pending release also queues that job. It synchronizes the latest access rights without creating or publishing a DOI; unchanged access, drafts and tombstones do not start a new access update. Keep the queue worker running; failed corrective jobs retain the pending flag and can be inspected/retried through the normal failed-job workflow.

The scheduler runs `embargo:notify-due` every minute. The queue sends one individual HTML/text email per resource and Available day to `LANDING_PAGE_CONTACT_CC_EMAIL` through `DataPublicationTeamRecipientService`. Configure the scheduler, queue worker and a valid team address. A unique database key identifies each notice. The scheduler atomically reserves a `pending` notice as `queued` before dispatching after commit; that reservation does not expire while a queue is delayed, so repeated or concurrent scans do not add duplicate jobs. A broker failure resets the reservation to `pending`. Missing or invalid recipients leave notices pending without queueing new jobs; workers also recheck the recipient, embargo and date, returning obsolete or misconfigured queued notices to pending. Existing jobs for legacy `pending` notices remain supported.

The worker atomically claims delivery as `sending` before SMTP and records `sent` on success. An uncertain SMTP outcome is recorded as `uncertain` (or `sending` if a worker stopped); inspect the mail transport before explicitly resetting a verified-undelivered row to `pending`. Never blindly retry a possibly accepted message. If a `queued` reservation has no queued, running or failed job after a process interruption, verify that absence before resetting it to `pending`; use the normal failed-job retry workflow when a failed job exists. No preview tokens or primary data URLs are included.

`npm run artisan -- embargo:audit` reports ambiguous/missing dates, external pages, missing pages, inconsistent access and pending registration attempts without writes. `npm run artisan -- embargo:audit --apply` normalizes future access levels; it never creates/publishes landing pages or writes to DataCite. The additive migration normalizes existing future dates and rebuilds listing projections without publishing drafts. Review external embargo pages and convert them deliberately before rollout.

A new uncertain DataCite create retains the existing registration marker and additionally records the submitted access level. Retries reconcile by the stable `/datasets/{id}` target (or known IGSN), Findable state and submitted access right. Null access markers identify pre-fix attempts that submitted Open metadata. Neither reconciliation nor successful registration releases primary data. Keep unresolved markers and inspect the correct DataCite environment/prefix before any operator reset; do not send a second POST while the outcome remains uncertain.

### Subject hierarchy correction (issue #1050)

The Subject Hierarchy Correction assistant reads version 1 caches under `storage/app/private/subject-hierarchies/`. Each cache preserves all source parent relations and is bound by SHA-256 to the corresponding editor vocabulary JSON. Existing editor caches alone are insufficient. Update the enabled vocabularies through Editor Settings or their existing artisan commands (`get-gcmd-science-keywords`, `get-gcmd-platforms`, `get-gcmd-instruments`, `get-msl-keywords`, `get-gemet-thesaurus`, `get-chronostrat-timescale`, `get-analytical-methods`, `get-euroscivoc`, `get-cgi-simple-lithology`). For Docker development use `npm run artisan -- <command>`.

GEMET updates additionally download the official EEA SKOS concept relation export. Navigation groups are recorded as non-indexable hints and do not supply concept hierarchy edges. Invalid graphs, missing parents and exports without any concept relation fail the update before publication. The export omits concepts without relations, so these become top concepts. Relations between two GEMET concepts that list each other as broader are ignored, because their direction is unknown. Discovery and acceptance never fetch vocabulary data remotely; unavailable or mismatched caches are reported in the check result and cannot be used for corrections.

Rebuild the assistant manifest and route caches using the deployment's normal cache procedure after adding the module. Vocabulary updates do not change resource subjects. Admins and Group Leaders must confirm the terms that describe each resource. Retaining the broader concept when every terminal descendant is chosen is an ERNIE curation rule; it is not a general thesaurus requirement. A reasoned decline supports broader scopes that should remain unchanged. Registered resources use the existing DataCite synchronization and retry flow after a confirmed correction.

Publishers and hierarchy readers share a persistent per-vocabulary filesystem lock, so concurrent updates cannot interleave the two cache files and discovery or acceptance cannot read a partially replaced pair. Both existing files are backed up before either replacement. A failed write or rename restores the previous files under the same lock; files that did not previously exist are removed. Backups are restored by rename without rewriting their contents. If filesystem errors also prevent rollback, the failure reports this and retains the `.bak` files beside the original caches for recovery.

### Tombstone landing pages

Curators, Group Leaders and Admins can activate, edit and restore resource tombstones in **Setup Landing Page**. Activation verifies a registered or findable DOI through the authenticated DataCite Member API and requires a reason, a public explanation and confirmation. The default resource template retains bibliographic metadata and contact information while disabling data downloads and requests. Internal listings show **Dead**; public portal discovery excludes these resources. The workflow follows [DataCite's tombstone guidance](https://support.datacite.org/docs/tombstone-pages).

Run migrations before using this feature. Keep the `queue` worker (including the configured DataCite queue) and `scheduler` services running: each lifecycle change stores a durable `resource_tombstone_transitions` record before queue dispatch. The scheduler recovers due work every minute, including jobs interrupted for more than six minutes. Transient failures retry up to five times with increasing delays; the setup modal shows progress and permits an explicit retry after failure. A failed DataCite write leaves the local tombstone publicly accessible. Only the desired DOI URL and the Registered/Findable transition are sent by these jobs; they use the DataCite environment recorded at activation.

Restoration requires confirmation and restores the saved landing page configuration and previous DOI state/URL. If no landing page existed, choose explicitly whether to publish the restored default page. After synchronization completes, normal metadata updates can intentionally publish a restored DOI again. Revisions prevent stale modal saves and queued changes from replacing newer lifecycle decisions. Audit records retain the actor, public explanation and configuration snapshot. Metadata corrections remain possible while a tombstone is active. Retrying synchronization preserves unsaved reason and explanation drafts. Jobs are unique per transition through the database cache; recovery releases abandoned worker locks and failed queue pushes release their owned locks.

Seed `PlaywrightTestSeeder` before the browser slice, as in CI. It automatically calls `TombstonePlaywrightSeeder`; the tombstone fixture represents a completed synchronization and sends no DataCite requests.

Focused regression checks:

```bash
npm run test:php -- tests/pest/Feature/LandingPages/ResourceTombstoneTest.php tests/pest/Feature/Database/ResourceTombstoneSchemaTest.php
npm run test:php:mysql-sensitive:tombstones
npm run test:run -- tests/vitest/components/landing-pages/modals/__tests__/TombstoneLandingPageControls.test.tsx tests/vitest/pages/LandingPages/__tests__/default_gfz.test.tsx
npm run test:e2e:devstack -- critical/tombstone-pages.spec.ts --project=chromium
```

### Editor date type usage ordering

The Data Editor's **Dates** dropdown orders ERNIE-enabled date types by their repository-wide usage, descending, with alphabetical ties. Each saved entry in `dates` counts once, including multiple entries of the same type on one resource and date ranges. All resource types, communities, imports and publication states contribute except `PhysicalObject`, identified by the stable `physical-object` slug. Resources without an assigned type also contribute.

Only the usage counts are cached for seven days under `editor:date_type_usage:v1`. The next request after expiry refreshes the counts; changes to enabled types and display names take effect on the next editor load. The Dates section continues to exclude system-managed dates and Coverage. New date rows select the first editable option in this order, while saved or imported date selections are preserved.

Redis resource-cache invalidation does not clear this usage snapshot. To refresh it manually before expiry, use the existing vocabulary cache reset, which also clears the other vocabulary caches:

```bash
npm run artisan -- cache:clear-app vocabularies
```

The complete `cache:clear-app all` reset also clears the snapshot. Cache stores without tags use the existing fallback; their global resource-cache flushes can clear the snapshot earlier than seven days.


### Automatic ELMO cache refresh

When explicitly enabled, saving Editor Settings queues a refresh for each affected
external editor whose upstream implementation is ready. Changes
to ELMO and ELMO-MSL activations and license exclusions remain independent.
Shared names, contributor categories and identifier patterns refresh the editors
whose API data changes. Unchanged values, request ordering, timestamps and
ERNIE-only settings do not trigger a refresh. Successful thesaurus/PID downloads
and genuine thesaurus version changes also request a refresh for active editors.

Local development and Stage both target:

- ELMO: `https://env.rz-vm182.gfz.de/elmo`
- ELMO-MSL: `https://env.rz-vm182.gfz.de/elmo-msl`

Set `ELMO_API_KEY` and `ELMO_MSL_API_KEY` in `.env.docker` to the corresponding
Stage ELMO admin keys. These authenticate outgoing `POST /api/v2/admin/cache/refresh`
requests through `X-API-KEY`; `ERNIE_API_KEY` authenticates ELMO requests to ERNIE.
`ELMO_BASE_URL` and `ELMO_MSL_BASE_URL` override the deployment's default URLs.
The `/elmo` or `/elmo-msl` path must be retained in the base URL.

Automatic refresh is **disabled by default** in configuration, environment examples
and every Compose stack. After deploying and validating the matching regular ELMO
admin endpoint, set `ELMO_CACHE_REFRESH_ENABLED=true` explicitly. Provisioning keys
alone does not enable refreshes.

ELMO-MSL additionally requires `ELMO_MSL_CACHE_REFRESH_READY=true`, default `false`.
Set it only after the MSL instance refreshes from the correct ERNIE ELMO-MSL source
routes. The reviewed ELMO PR still hard-codes regular ELMO routes, so leave this
flag disabled for that version. Readiness is checked after commit and again before
HTTP execution, including for jobs queued before a rollout or flag change. MSL
settings remain saved while its refresh is gated.

Start or recreate the workers after configuring the environment:

```bash
docker compose --env-file .env.docker -f docker-compose.dev.yml up -d queue elmo-cache-refresh
```

The web application must receive the same configuration; recreate `app` if its
environment changed. Incomplete target configuration is logged and skips only that
target. `ELMO_CACHE_REFRESH_ENABLED=false` disables automatic dispatch and skips
already queued jobs. Automated tests force this switch off and enable simulated
integration explicitly in their own tests.

`elmo-cache-refresh` uses the persistent `elmo` database queue connection and the
`elmo-cache-refresh` queue. Each job calls one target and makes at most three
attempts, with 30/120-second retry delays. Network failures, HTTP 408/429 and 5xx
responses are retried; valid `Retry-After` values on HTTP 429 are capped at 300
seconds. Other HTTP errors and invalid success responses fail immediately.
Success requires all 16 vocabulary result keys from the reviewed ELMO contract,
with strictly `true` values: resourceTypes, titleTypes, descriptionTypes, languages,
contributorPersonRoles, contributorInstitutionRoles, relationTypes, identifierTypes,
pid4instInstruments, mslLabs, gcmdScienceKeywords, gcmdPlatforms, gcmdInstruments,
chronostratTimescale, gemet and thesauriAvailability. A partial all-true map is a
contract error. Additional successful result keys are accepted; review this list
when the upstream contract changes.
Redirects are rejected and TLS verification remains enabled.

Default limits are 10 seconds to connect, 310 seconds for the HTTP request,
330 seconds for the job and 390 seconds for the queue reservation. Configure them
with `ELMO_CACHE_REFRESH_CONNECT_TIMEOUT`, `ELMO_CACHE_REFRESH_TIMEOUT`,
`ELMO_CACHE_REFRESH_JOB_TIMEOUT` and `ELMO_CACHE_REFRESH_RETRY_AFTER`. Keep
`connect_timeout <= HTTP timeout < job timeout < retry_after`; invalid settings
skip dispatch. Increase the worker's 360-second container stop grace period if
increasing its job timeout. The general worker does not consume this queue.

Saved settings and completed local data updates remain successful when ELMO or
queue insertion fails. Logs identify the editor, trigger and correlation ID.
Failed jobs can be inspected and retried with the existing Artisan wrapper:

```bash
npm run artisan -- queue:failed
npm run artisan -- queue:retry <failed-job-uuid>
```

If insertion into the queue itself failed, no failed job exists. After resolving
the queue error, invoke the authenticated ELMO admin refresh manually. The
post-commit dispatch does not provide an outbox guarantee across process crashes.

A refresh triggered locally makes Stage ELMO read from its configured ERNIE
source; it does not upload local database contents. Thesaurus version changes
remove the old local file, so a subsequent successful vocabulary download is
needed to make the new data available and requests another refresh.

The matching ELMO endpoint is introduced by
[ELMO PR #1270](https://github.com/McNamara84/elmo/pull/1270). Its reviewed version
still needs complete cache coverage, the correct MSL source routes and handling
for empty/disabled vocabularies. Check the actual ELMO UI and vocabulary data as
well as `GET /api/v2/admin/cache/status` after deployment; a successful request
alone does not establish support for every ERNIE setting.

Focused regression checks:

```bash
npm run test:php -- tests/pest/Feature/ElmoCacheRefresh --parallel
npm run test:php -- tests/pest/Unit/Deployment/ElmoCacheRefreshDeploymentTest.php
npm run test:php:mysql-sensitive:editor-settings
npm run check:backend
```

## Curation tracking

Until all curation tables and projection columns exist, curation overview, export,
panel, history and write requests return HTTP 503. Dashboard and user-list counts
remain zero. Review invitations and review-link migration emails continue through
the configured default mail queue, without curation receipts or operation-ID
deduplication. Schema readiness is rechecked on subsequent requests, so normal
curation tracking resumes once the migration is complete.

After deploying the additive curation migration, finish or pause running imports
before initializing existing unpublished resources:

```bash
docker compose --env-file .env.docker -f docker-compose.dev.yml exec app php artisan curation:initialize
docker compose --env-file .env.docker -f docker-compose.dev.yml exec app php artisan curation:initialize --apply
```

The first command is a dry run. Repeated runs preserve existing curation work.
Published resources, IGSNs and tombstones are excluded; eligible older drafts
start unassigned. Published records require the editor's explicit **Start curation**
action. Newly saved drafts and finished unpublished imports start automatically.
Beginner users can read every curation section but cannot write or be newly assigned.

Review dispatch receipts are recorded only for resources whose curation has
already started. Untracked resources continue using the configured default mail
queue without receipts or operation-ID deduplication, even after the migration.
Initializing curation later does not retroactively count those earlier emails
as observed review evidence or complete the automatic review-link checklist item.

Keep the scheduler and dedicated `curation-queue` worker running. Assignment and mention
notifications use the `curation` database connection's `curation` queue so the job
and its receipt commit atomically. The scheduler retries pending notifications
every minute. Existing DOI verification uses the configured DataCite queue.
Review events mean queued, not delivered. Internal notes and locations are not
included in public metadata exports; the authenticated curation CSV is intentional.

`CURATION_WAITING_OVERDUE_DAYS` defaults to 14 (overdue on calendar day 15).
The start date is day 1: a wait started at any time on October 1 becomes overdue
at 00:00 on October 15 in the application timezone. The same boundary applies to
the panel, overview filters, CSV export and dashboard counts, including DST changes.
Deadlines become overdue the following day for unpublished records. Application
timezone boundaries apply. Completion requires publication, all applicable manual
items, no waiting and no help request. Missing historical review evidence does
not prevent completion. Embargos remain open and tombstones retain read-only history.

Focused checks use the pinned Node version and MySQL 9.7:

```bash
npm run test:php -- tests/pest/Feature/Curation
npm run test:run -- tests/vitest/components/curation-workflow
npm run test:php:mysql-sensitive -- --slice curation
npm run test:e2e:devstack -- workflows/curation-performance.spec.ts workflows/curation-tracking.spec.ts --workers=1
```

The browser performance measurement requires a single worker so concurrent test
fixtures and editor actions do not distort the one-second target. Its separate
`curation-performance.spec.ts` file uses a common 1280 x 720 viewport at pixel
ratio 1 in every browser and disables video and trace recording to avoid
measuring capture overhead; timing attachments and failure screenshots remain
available. Functional curation scenarios retain normal recording settings and
also run with the normal parallel browser configuration.
Set `ERNIE_PLAYWRIGHT_ASSETS=build` for performance acceptance with production
assets; the wrapper restores the usual Vite development setup afterwards.
On Docker Desktop, also set `ERNIE_PLAYWRIGHT_BACKEND=native` to serve the same
PHP sources from the prepared Linux workspace, as the backend test wrapper does.
This excludes Windows bind-mount file latency from the application benchmark.
The native backend requires built assets and uses separate local storage; use it
for database-backed scenarios such as curation. The default `bind` backend keeps
the development filesystem for scenarios with file fixtures. Run native browser
checks separately from PHP test/style wrappers because they share the Linux
workspace. For example:

```powershell
$env:ERNIE_PLAYWRIGHT_ASSETS = 'build'
$env:ERNIE_PLAYWRIGHT_BACKEND = 'native'
npm run test:e2e:devstack -- workflows/curation-performance.spec.ts workflows/curation-tracking.spec.ts --workers=1
Remove-Item Env:ERNIE_PLAYWRIGHT_ASSETS, Env:ERNIE_PLAYWRIGHT_BACKEND
```

Each sort path is warmed once before measuring from the actual change event
through Inertia completion and browser painting. The attached JSON records
response time, native PHP request time, navigation completion, browser frames, time until the page is
usable, and Playwright control time separately. The rendered row IDs must match
the response order. Sorting and filtering preserve the mounted overview and
expanded details without replaying the page transition.

## Isolated backend check

`npm run check:backend:isolated` runs `npm run check:backend` in a private
Compose project. Use it to check a worktree, or any checkout whose code or
dependencies differ from the running development stack:

```bash
npm run check:backend:isolated
```

The wrapper copies tracked and non-ignored source files into a temporary
directory, builds the application image from `Dockerfile.dev` and installs the
locked Composer packages. MySQL and Redis use the images pinned in
`docker-compose.dev.yml`. The project publishes no ports and does not touch
existing containers, environment files, dependencies or data volumes. JSON-LD
validation needs the host `node_modules` (`npm ci`).

Name another npm script to run only that one:

```bash
npm run check:backend:isolated -- test:php -- tests/pest/Unit/Support/UrlNormalizerTest.php
npm run check:backend:isolated -- test:php:mysql-sensitive
```

Containers, volumes, the image and the temporary directory are removed at the
end, also after a failure. After an interrupted run, remove them with:

```bash
npm run check:backend:isolated -- --cleanup
```

### Dependency update evidence

#### 29 December 2026

F-UJI is updated to [4.1.1](https://github.com/pangaea-data-publisher/fuji/releases/tag/v4.1.1).
Scores for controlled vocabularies (FsF-I2-01M) can differ from 4.1.0 for unchanged
metadata. Existing scores are marked as outdated until the next assessment run.

Upstream publishes an image again, so `Dockerfile.fuji` takes F-UJI and its Python
packages from it. The source build and `docker/fuji/requirements.txt` are removed.
The runtime remains the Ubuntu image. On 29 December, Trivy 0.77.0 reported 111 HIGH
and CRITICAL findings in the official Debian image, 106 of them without a fix.

#### 27 December 2026

F-UJI is updated to [4.1.0](https://github.com/pangaea-data-publisher/fuji/releases/tag/v4.1.0).
Upstream's image build for this release failed, so `Dockerfile.fuji` builds it from
the commit of the release tag. S-UJI 1.1.0 replaces the Tika client, the Tika
server and OpenJDK 21. RapidFuzz 4 is still excluded.

Carbon 3.17.0 fixes two advisories about slow parsing of long date and duration
strings ([GHSA-5cvh-686p-h46c](https://github.com/CarbonPHP/carbon/security/advisories/GHSA-5cvh-686p-h46c),
[GHSA-3hfg-7jjg-93f8](https://github.com/CarbonPHP/carbon/security/advisories/GHSA-3hfg-7jjg-93f8)).
Run `npm run composer:app -- install` afterwards.

#### 23 December 2026

ERNIE now runs on PHP [8.6.1](https://www.php.net/releases/8_6_1.php).
[phpredis 6.4.0](https://github.com/phpredis/phpredis/releases/tag/6.4.0) is the
first stable release that compiles against PHP 8.6. Composer requires at least
PHP 8.6.1 and resolves against PHP/ext-xsl 8.6.1; all workflows use PHP 8.6.
Rebuild the development services with `npm run docker:dev:up:d` before
installing the Composer lockfile, because PHP 8.5 containers reject it. Also
refresh the [separate Docker dependency volumes](testing.md).

- The official `php:8.6.1-fpm-trixie` image is thread-safe (ZTS). The production
  image uses Wolfi's non-thread-safe (NTS) PHP packages.
- Production installs Wolfi's `php-8.6-redis` package. It is phpredis 6.3.0 with
  PHP 8.6 patches until Wolfi publishes 6.4.0; the next image build then uses it.
- Xdebug 3.5.3 rejects PHP 8.6. The development image therefore uses
  3.6.0alpha1, the only release with PHP 8.6 support. Replace it with the first
  stable 3.6 release. Xdebug stays off by default and is not part of the
  production image.

The update also includes Laravel 13.49.0, php-stdnum 0.5.0, Axios 1.23.0, seven
further npm packages, isbnlib2 3.11.27 and refreshed MySQL 9.7.4, MySQL 8.4.13
and Wolfi image digests. The MySQL server keeps the existing 9.7 volume. All
GitHub Actions were already on their latest releases.

PCOV 1.0.12 does not compile against PHP 8.6 either. CI is not affected, because
`shivammathur/setup-php` installs a prebuilt PHP 8.6 package that includes a
working PCOV.

The advisory `PHP 8.6 Compatibility` workflow and `npm run test:php:8.6` are
removed, because the regular workflows now cover PHP 8.6. The isolated stack
behind them remains available as `npm run check:backend:isolated`.

Pest 5.5.0 still excludes PHPUnit versions above 13.4.7, so ParaTest stays on
7.29.0. RapidFuzz 4 is excluded by F-UJI 4.0.1.

#### 22 December 2026

The Traefik service now runs the official 3.8.3 image. Until this update the
Dockerfile still copied a self-compiled 3.8.2 binary over the 3.8.3 image, so the
[3.8.3 security fixes](https://github.com/traefik/traefik/releases/tag/v3.8.3)
were not active. The official binary includes `golang.org/x/net` 0.65.0, which
makes the self-compiled build unnecessary.

The PHP 8.5.14, Composer 2.11.4, Go 1.27.5 and Wolfi images keep their versions
with refreshed digests. The update also includes Pest 5.5.0, CommonMark 2.11.1,
Vite 8.4.5, MapLibre GL 6.23.1, six F-UJI Python packages and
`actions/create-github-app-token` 3.5.0. Run `npm ci`, rebuild the development
services with `npm run docker:dev:up:d` and refresh the
[separate Docker dependency volumes](testing.md).

Pest 5.5.0 still excludes PHPUnit versions above 13.4.7, so ParaTest stays on
7.29.0. RapidFuzz 4 is excluded by F-UJI 4.0.1, and phpredis has no stable
release that supports PHP 8.6.

#### 18 December 2026

PHP [8.5.14](https://www.php.net/releases/8_5_14.php) is the 17 December security
release. Both Dockerfiles pin the same verified image digest for Linux amd64 and
arm64. Composer requires at least PHP 8.5.14 and resolves against PHP/ext-xsl
8.5.14. Rebuild the application and worker images with `npm run docker:dev:up:d`
before installing the updated Composer lockfile and running the backend checks.

Node updates to 26.15.1; run `npm ci` with Node 26.15.1 and npm 12.2.3. The
update also includes TypeScript 7.1.2, Playwright 1.66.1 with the matching
browser-server image digest, Traefik 3.8.3, `shivammathur/setup-php` 2.41.0 and
four compatible F-UJI Python updates. The Composer image and the Python base of
the DCAT-AP validator keep their tags with refreshed digests. MySQL stays on 9.7.4 and
uses the existing 9.7 volume.

Paratest 7.30 and later require PHPUnit 13.4.8 or later, which Pest 5.4.0
excludes. RapidFuzz 4 is excluded by the Levenshtein release pinned by F-UJI.
PHP 8.6 remains limited to the compatibility probe until phpredis supports it.
[dependency-update-audit.json](dependency-update-audit.json) records the full
inventory, constraints and validation results.

#### 16 December 2026

The current lockfiles include Laravel 13.48.0, the
[Symfony 8.2.2 security fixes](https://github.com/symfony/symfony/releases/tag/v8.2.2),
Vite 8.4.4 and Framer Motion 15.0.3. Run `npm ci` with Node 26.15.0 and
npm 12.2.3. Rebuild the development services with `npm run docker:dev:up:d`
to pick up the new images. For an existing checkout, also refresh the
[separate Docker dependency volumes](testing.md). The MySQL server remains
on 9.7.4 and uses the existing 9.7 volume.

The development and frontend build stages apply the tar 7.5.24 fix for
CVE-2026-140242 to npm 12.2.3's bundled tar 7.5.22. The check in
`docker/patch-npm-tar.sh` skips other bundled versions. Remove the patch
when npm includes the fix. Other tar advisories require v8, which breaks
`npm ci` with this npm release. The PHP and Nginx release stages omit npm.

Trivy 0.77.0 reported no HIGH or CRITICAL findings in the five release
images. The separate Debian development image still had 211 findings at
these severities with no distribution fix and 21 in npm's bundled tar.
The same advisory can affect multiple Debian packages. Recheck both the
base image and the bundled dependencies when updating PHP or npm.

Pest 5.4.0 excludes PHPUnit versions above 13.4.7. ParaTest 7.31.0 requires
PHPUnit 13.5.1 or later, so Composer selects ParaTest 7.29.0. Recheck these
constraints when upgrading Pest.

#### November 2026

The version inventory, upstream constraints, validation results and image findings
for the 19 November 2026 update are recorded in
[dependency-update-audit.json](dependency-update-audit.json). Composer and npm
audits for that update reported no known package vulnerabilities. The inventory
records version changes and upstream requirements that prevent selected upgrades.

PHP [8.5.13](https://www.php.net/releases/8_5_13.php) is the 19 November security
release. Both Dockerfiles pin the same verified image digest for Linux amd64 and
arm64. Composer requires at least PHP 8.5.13 and resolves against PHP/ext-xsl
8.5.13. Rebuild the application and worker images before installing the updated
Composer lockfile and running the backend checks.

The update includes Laravel 13.43.0, npm 12.2.3, Vitest 5.1.1, Jest DOM 8,
Oxfmt 0.79.0, Nginx 1.31.9 and four compatible F-UJI Python updates. Jest DOM 8
supports the project's Vitest 5 runtime. Node 26.13.1, Composer 2.11.2 and the
paired Playwright 1.65.1 packages/browser image remain current. All 13 GitHub
Actions were checked against stable release tags and verified commit hashes;
`actions/create-github-app-token` updates to 3.4.0.

Application, Nginx and F-UJI images pass the existing gate for fixable
HIGH/CRITICAL findings. The audit lists findings without available fixes
separately. The current official MySQL 9.7.4 image still contains 63
HIGH/CRITICAL findings with component fixes, but no newer official MySQL 9.7
image is available. These remain unresolved. MySQL stays on the required 9.7
server line. Existing security overrides, the local deepmerge fix and CI
security gates are preserved.

The 18 November 2026 development dependency refresh is recorded separately in
[dev-dependency-update-audit.json](dev-dependency-update-audit.json). All 36 direct
npm development dependencies and all 14 direct Composer development dependencies
were checked against their latest stable releases. Vitest and its browser and
coverage packages move together to 5.1.1. React Query also moves to 5.108.0 to
satisfy the updated React Query Devtools peer requirement. Both host and Docker
npm installations were refreshed with `npm ci`.

Composer's updated package audit reports no known advisories. npm reports six
HIGH entries caused by one existing Picomatch advisory,
[GHSA-fc5q-39xc-vjpf](https://github.com/advisories/GHSA-fc5q-39xc-vjpf). As of
18 November, the latest Picomatch release is still affected and no patched
release is available. The suggested major downgrades of Vite, Vitest and the
Laravel Vite plugin conflict with the current dependency requirements. The
finding remains open; security gates and overrides retain their existing policy.

### DOI publication and metadata update safety

Configure `DATACITE_TEST_CLIENT_ID`, `DATACITE_CLIENT_ID`, and
`DATACITE_IGSN_CLIENT_ID` alongside the matching credentials. Authenticated DOI
responses must confirm identity, repository ownership and registered/findable
state before ordinary metadata, URL or schema updates. Unpublished landing pages
block those writes. Local saves remain intact. No registration is inferred from a
stored DOI or from a public API lookup.

The authenticated web endpoints (session and CSRF protection; existing
`register-doi` gate) are:

| Endpoint | Contract |
| --- | --- |
| `GET /resources/{id}/datacite-status` | Read-only state, effective mode, permitted actions and latest publication summary. Requested when opening a DOI action, never by editor autoload. |
| `POST /resources/{id}/publish-doi` | Requires `confirm_publication=true`, plus `prefix` when no DOI exists. Validates saved metadata, publishes the landing page, checks its public target, then publishes the preserved DOI or creates a new one. |
| `POST /resources/{id}/update-datacite-metadata` | Updates only a verified registration with a published local landing page; preserves remote state. |
| `POST /resources/{id}/register-doi` | Compatibility adapter for the safe update path only; never first-publishes, even with a prefix or `force=true`. |
| `POST /resources/batch-register` | Metadata updates only, with per-resource failures and HTTP 207 on partial failure. The separate explicit IGSN batch registration workflow remains available. |

`force` overrides transient ORCID warnings only. It cannot bypass publication,
registration, ownership or environment checks. HTTP 200 confirms completion;
HTTP 202 reports an uncertain publication with `success=false` and a persisted
publication summary. Business prerequisites return 422; verification or transport
failures remain errors, not proof of registration.

Apply the additive migration and restart queue workers with the new code. Existing
records are not backfilled or published. Queue runs created before the context
snapshot was introduced pause and must be cancelled and recreated after review.
Queued IGSN first publications also compare their approved metadata and target;
changed records require a newly confirmed run. Restore the original context to
reconcile existing uncertain publications instead of starting in another repository.

`resource_doi_publications` stores the approved payload, target, environment,
actor, status and errors without credentials. A unique active-resource key prevents
overlapping publication attempts. Internal publications use `/datasets/{id}`;
its temporary redirect before DOI assignment avoids caching a draft path.
After a lost response, repeat the publication action to verify the saved attempt.
A zero-result or ambiguous lookup remains pending and never triggers a second
DOI-generating POST. Keep the ledger for manual reconciliation; do not delete its
pending entry to force another create. The released page stays public.

For offline browser fixtures, seed remote state explicitly with
`FakeDataCiteRegistrationService::setRegistrationState`; its default is missing,
independent of local DOI values. The fake is restricted to test mode without API
credentials. Real HTTP boundary and reconciliation tests use authenticated-response
fixtures. Run `npm run test:php:mysql-sensitive -- --slice doi-publication` for
MySQL migration, active-attempt uniqueness and independent-worker checks.
