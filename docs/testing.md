# Local Testing

## Overview

ERNIE uses a split local validation workflow.

- PHP, Composer, Artisan, Pest, and PHPStan are container-first.
- Vitest, Oxlint, Oxfmt, TypeScript, and Playwright run from the host shell.
- Host-side frontend checks require local `node_modules` in the repository checkout.
- The default PHP path stays fast by using SQLite in memory.
- MySQL-specific verification stays targeted and explicit.

Canonical entry points:

- `npm run check:backend`
- `npm run check:frontend`
- `npm run check:parity`

Run `npm ci` after cloning and whenever `package-lock.json` changes. Use `npm install` only when intentionally adding or updating dependencies so npm can update the lockfile. The Docker entrypoints install npm packages only inside Docker-managed volumes and do not satisfy host-side frontend commands.

The Vite container also has its own dependency volume. A clean host install does
not update it. The dev-stack Playwright wrapper verifies the container's Node
version and dependencies before changing the app configuration. If it reports
invalid packages, restore that volume while Vite is stopped, then restart it:

```bash
docker compose --env-file .env.docker -f docker-compose.dev.yml stop vite
docker compose --env-file .env.docker -f docker-compose.dev.yml exec -T app npm ci
docker compose --env-file .env.docker -f docker-compose.dev.yml start vite
```

Wait for Vite's ready message before browser tests. This preserves the database
and development volumes; the first request may compile fresh frontend modules.
Vite excludes downloaded toolchains, scanner caches, vendor files, runtime
storage and generated test reports from its polling watcher. This reduces
bind-mount work and avoids reloads triggered by test output. For complete browser
runs, use the documented `ERNIE_PLAYWRIGHT_ASSETS=build` mode below.

Two npm overrides remain. Swagger Client uses the locally patched Deepmerge
package. Remarkable uses Argparse 2.0.1, which preserves its CLI API and removes
the vulnerable sprintf-js dependency. Swagger also uses the workspace adapter
for the native AbortController. [Argparse advisory](https://github.com/advisories/GHSA-hp3w-g68c-fv3c)

The lockfile resolves Seroval through the Query Devtools' Solid.js dependency,
Shell Quote through Concurrently, and Minimatch through ApiDOM and ESLint.
Runtime and tooling tests exercise the consumers' actual dependencies, including
query data round trips, shell argument quoting, cross-realm sensitive headers,
long email whitespace, bounded pattern expansion and Swagger's file allowlist.
See
[GHSA-mrwp-f3q8-3g9p](https://github.com/advisories/GHSA-mrwp-f3q8-3g9p),
[GHSA-4528-x5fx-h6hg](https://github.com/advisories/GHSA-4528-x5fx-h6hg) and
[GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249).

## Recommended Commands

| Check                      | Where to run it            | Command                                     | Notes                                                          |
| -------------------------- | -------------------------- | ------------------------------------------- | -------------------------------------------------------------- |
| Git pre-commit checks      | Host shell                 | `npm run precommit:check`                   | Checks staged files after `npm run hooks:install`              |
| Pest complete suite        | Host shell via npm wrapper | `npm run test:php`                          | Linux-native workspace; serial/Arch split; parallel remainder  |
| Pest TIA                   | Host shell via npm wrapper | `npm run test:php:tia`                      | Local-only affected-test loop; records a baseline on first use |
| Pest deprecation details   | Host shell via npm wrapper | `npm run test:php:deprecations`             | Use this instead of forwarding `--display-*` flags through npm |
| Pest Agent probe           | Host shell via npm wrapper | `npm run test:php:agent -- '<PHP snippet>'` | One-off verification; not a replacement for a regression test  |
| Laravel Pint               | Host shell via npm wrapper | `npm run pint:check`                        | Matches the CI PHP style check                                 |
| PHPStan                    | Host shell via npm wrapper | `npm run phpstan:check`                     | Required before finishing PHP changes                          |
| Pest type coverage         | Host shell via npm wrapper | `npm run test:php:type-coverage`            | Enforces the measured 92% minimum; expensive on a cold cache   |
| MySQL-sensitive Pest slice | Host shell via npm wrapper | `npm run test:php:mysql-sensitive`          | Uses isolated `ernie_test` schema                              |
| MySQL-sensitive OAI-PMH | Host shell via npm wrapper | `npm run test:php:mysql-sensitive:oai-pmh` | Snapshot migration, indexed page ranges, date ranges, and EPOS-MSL/ICGEM matching and harvesting on MySQL 9.7 |
| Vitest one-shot            | Host shell                 | `npm run test:run`                          | Preferred for focused frontend validation                      |
| Vitest coverage            | Host shell                 | `npm run test:coverage`                     | Use only when coverage detail is needed                        |
| Vitest performance doctor  | Host shell                 | `npm run test:doctor`                       | Runs the suite repeatedly; use for measured tuning only        |
| Oxlint check               | Host shell                 | `npm run lint:check`                        | Non-mutating validation                                        |
| Oxlint auto-fix            | Host shell                 | `npm run lint`                              | Applies safe Oxlint fixes                                      |
| Unused frontend code       | Host shell                 | `npm run knip:check`                        | Reports files and packages that only tests, or nothing, import |
| Oxfmt check                | Host shell                 | `npm run format:check`                      | Checks frontend formatting without mutations                   |
| Oxfmt write                | Host shell                 | `npm run format`                            | Formats frontend sources                                       |
| TypeScript                 | Host shell                 | `npm run types`                             | Runs app and test TS checks                                    |
| Playwright dev stack       | Host shell                 | `npm run test:e2e:devstack`                 | Requires the Docker dev stack                                  |
| Playwright stage           | Host shell                 | `npm run test:e2e:stage`                    | Use only for stage-specific bug reproduction                   |
| Backend umbrella check     | Host shell                 | `npm run check:backend`                     | Pint, Pest, and PHPStan                                        |
| Frontend umbrella check    | Host shell                 | `npm run check:frontend`                    | Oxlint, Knip, Oxfmt, OpenAPI, TypeScript, tooling tests, Vitest |
| Parity umbrella check      | Host shell                 | `npm run check:parity`                      | Parity profile plus MySQL slice plus Playwright                |

## PHP Test Database Strategy

The default PHP suite is intentionally optimized for speed.

- `tests/pest/CreatesApplication.php` forces `APP_ENV=testing`.
- The same bootstrap defaults `DB_CONNECTION=sqlite` and `DB_DATABASE=:memory:`.
- Setting `ERNIE_TEST_DB_CONNECTION` switches the dedicated MySQL-sensitive slice to its isolated Docker test schema instead.

GitHub Actions also runs the complete MySQL-sensitive slice through
`npm run test:php:mysql-sensitive` in the `MySQL Compatibility Tests` workflow.
It builds `Dockerfile.dev` and uses the same digest-pinned MySQL 9.7 service from
`docker-compose.dev.yml` as local development. Each test slice resets only the
isolated `ernie_test` schema on the optional `db-test` service. Its disposable data directory uses tmpfs to avoid disk
flush latency during repeated schema migrations. The general Pest and Playwright
CI suites retain SQLite for fast feedback.

Whenever a test opts into MySQL, the repository wrapper starts the pinned
MySQL 9.7 service and waits for a healthcheck that also verifies the `9.7.x`
server series. The separate MySQL 8.4 `mysqldump` build stage is only a legacy
export client and is not a test database.

Use the SQLite path for the routine local loop.

Use a MySQL-backed slice only when one of the following is true:

- a migration behaves differently across drivers
- a query depends on MySQL-specific behavior
- a failing production or stage bug cannot be reproduced against SQLite

The npm wrapper runs the current explicit schema-mutating MySQL-sensitive file slice against a dedicated MySQL schema named `ernie_test`.

The wrapper recreates the schema before each group defined in
`tests/mysql-sensitive-slices.json`. A complete run applies the migrations once
and uses the test server's MySQL 9.7 client to save the resulting schema and
migration-created rows. Each subsequent group restores this snapshot after its
reset. Laravel still refreshes the database within a group after an implicit
DDL commit. Focused runs apply the migrations directly. Run one MySQL wrapper
at a time because all groups share `ernie_test`.
Parallel Pest worker options are rejected, but separate wrapper processes do
not acquire a shared lock.

## Backend Validation

Recommended commands:

```bash
npm run test:php
npm run test:php:tia
npm run test:php:deprecations -- tests/pest/Unit/Enums/UserRoleTest.php
npm run phpstan:check
npm run test:php:mysql-sensitive
npm run test:php:mysql-sensitive:editor-settings
npm run test:php:mysql-sensitive:relation-correction
```

### Optimized complete Pest suite

`npm run test:php` is the only supported entry point for the routine complete
PHP suite. The wrapper always applies a 2 GB PHP memory limit, including to
ParaTest workers, and reports the duration of every phase plus the total.

Pest 5.4.0 pins PHPUnit to 13.4.7. ParaTest 7.29.0 is the latest compatible
release. ParaTest 7.30.0 requires PHPUnit 13.4.8 or later and 7.31.0 requires
13.5.1 or later. Resolve these three packages together through
`npm run composer:app` when upgrading Pest.

On Docker Desktop, the checked-out source is a Windows/macOS bind mount. Pest
and Laravel load hundreds of PHP files in every worker, so running directly
from `/var/www/html` makes filesystem I/O dominate the suite. Before a complete
run, the wrapper copies the current checkout once to the Linux-native
`ernie-pest-workspace` Docker volume. It then follows the CI-safe split:

1. tests marked `serial`
2. the `Arch` testsuite without coverage
3. all remaining Unit and Feature tests in parallel without coverage

The workspace omits `public/build` and `public/hot`: these suites disable Vite,
and manifest-specific tests create their own complete fixtures. The Pest CI
jobs therefore install only PHP dependencies and do not build frontend assets.
Browser tests continue to use their existing asset setup.

The default worker count is half of the available CPUs, rounded down, with a
minimum of one and a maximum of eight. Use a measured override only when the
local Docker resource allocation differs substantially:

```bash
ERNIE_PEST_PROCESSES=4 npm run test:php
```

Set `ERNIE_PEST_PROFILE=1` to add Pest's slowest-test report to every complete
suite phase. Focused paths and filters still run directly against the checkout,
so generated snapshots and other intentional source changes are not trapped in
the disposable test workspace:

```bash
npm run test:php -- tests/pest/Unit/Support/UrlNormalizerTest.php
```

Read-only `--list-tests` discovery also synchronizes a fresh native workspace.
This includes dataset expansion and shard selection without repeatedly loading
the full suite through the host bind mount. TIA and coverage commands continue
to use the checkout.

After a failure, rerun the failing path first. Run the complete suite again only
after the focused failure passes; the 2 GB wrapper settings must not be replaced
with the container's former 512 MB limit.

The non-mutating `pint:check` also prepares and checks the Linux-native workspace
to avoid scanning the Windows bind mount. Intentional formatting changes must
still run against the checkout, for example through `composer:app exec`.

The local PHP wrappers verify the Docker `vendor` volume against `composer.lock`,
including development packages and locked revisions. A stale volume stops the
check before testing or resetting a schema. Restore it with
`npm run composer:app -- install`; updating host-side `vendor` does not update
Docker's separate volume.

Pure PHP tests listed in `tests/pest/pure-unit-tests.json` use PHPUnit without
booting Laravel or migrating a database. Their paths and assertions stay intact;
other Unit tests still receive the Laravel integration setup by default. Arch
tests boot Laravel for path helpers but do not migrate a database. New entries
in the pure manifest must work without facades, the container, or database access.

### Measuring test performance

`ERNIE_TEST_TIMINGS_FILE` writes an optional JSON report for Pest, Vitest, MySQL,
and the dev-stack Playwright wrapper. It records startup, test phases, failures,
available host resources, Node version, commit, and whether the checkout is dirty.
Run suites sequentially when comparing performance. A failed or interrupted run
is not a valid performance result.

```powershell
$env:ERNIE_TEST_TIMINGS_FILE = 'storage/logs/pest-timings.json'
$env:ERNIE_PEST_REPORT_DIR = 'storage/logs/pest-junit'
npm run test:php
Remove-Item Env:ERNIE_PEST_REPORT_DIR, Env:ERNIE_TEST_TIMINGS_FILE
```

Set `ERNIE_PEST_NATIVE_WORKSPACE=1` for a focused run that needs the same Linux filesystem as the complete suite. For an explicit local coverage audit, use the normal Pest options and an absolute Clover path under `/var/www/html/storage/logs/` to retain the report on the host. Each native run synchronizes a fresh copy. The complete CI reports establish the project coverage floor.

The wrapper exports the JUnit report for each phase that produced one, including a failed phase. Run `npm run test:inventory` for the configured Pest, Vitest, Playwright and Node entry points. The report lists optional and diagnostic files outside the default suites. Use runner reports to count executed scenarios, datasets and skips.

Name cases in English after the observable result and the condition that produces it. Include a distinct label for each dataset. The CI report merge checks expanded Vitest titles for ticket references and duplicate names within a file. Keep issue references in comments. Pest uses PascalCase subject names ending in `Test.php`. Vitest uses the tested module's spelling and a `.test.ts` or `.test.tsx` suffix. Playwright names the workflow in kebab-case with a `.spec.ts` suffix. Node tooling uses `<tool-or-contract>.test.mjs`.

When several expectations use the same resource, upload, or page visit, assert them on that result. Keep a separate case for different input, permissions, persistence boundaries or failure conditions. Use named Playwright steps for distinct observations on the same page.

`npm run test:php:shard-timings` runs the complete backend suite and exports Pest's
native `tests/.pest/shards.json`. Review and commit updated timings when test
workloads change. Pest uses this data to balance the existing CI shards; newly
discovered classes remain included automatically. Normal local runs use the same
worker count and complete discovery.

Playwright runs three shards per browser with two workers each. The editor and import workflows occupy more time per case than the early accessibility and smoke tests. CI sets `PWTEST_SHARD_WEIGHTS` to `52:29:19` for Playwright's built-in `--shard` selection. When this workload changes, compare the durations in the three HTML reports and use `--list --shard=N/3` for each browser to verify the proposed split against its full `--list` output.

CI caches the Ubuntu packages that each browser needs. `scripts/ci/install-playwright-deps.sh` downloads missing packages first, with a time limit per attempt, and switches to the next Ubuntu mirror after a failed or slow attempt. A slow mirror therefore costs a few minutes instead of most of the job limit.

The reference commit and exact covered/instrumented line counts for the project, PHP and frontend are in `tests/coverage-baseline.json`. The final Vitest job waits for the successful Pest workflow and checks each ratio in the complete Codecov report for the same revision. Pest sends its three verified Clover files in one upload, and Vitest sends the merged LCOV from its three shards in another. Additional runs on the same commit can increase the recorded session count. The PHP and frontend files must account for the entire project. Run the same check on a saved report with

```bash
npm run test:coverage:verify -- --report <complete-codecov-api-json> --commit <tested-sha>
```

The report must belong to that SHA, contain fresh backend and frontend uploads,
and have completed successfully. The [coverage baseline](../tests/coverage-baseline.json)
links to the reference Pest and Vitest runs.

### Pest 5 development tools

Run Test Impact Analysis (TIA) once for the full suite to record its dependency
graph. During development, pass the path of the test or directory you are editing.

```bash
npm run test:php:tia
npm run test:php:tia -- tests/pest/Unit/Enums/UserRoleTest.php
```

Pest runs affected tests and previously failing tests within that selection and
reuses the recorded results for the rest. With a missing or incompatible graph,
it runs the whole selection. A focused run leaves the full-suite baseline in
place. The next full TIA run rebuilds an incompatible graph automatically. Use
`npm run test:php:tia -- --fresh` to force a new recording. The wrapper enables
Xdebug for TIA. The regular PHP suite and CI still execute every configured test.

The Agent plugin runs disposable verification snippets with the real Laravel/Pest setup. Keep the outer quotes single so the shell does not expand PHP variables:

```bash
npm run test:php:agent -- 'expect(\App\Models\User::query()->count())->toBeInt();'
```

Turn a useful probe into a permanent test whenever it protects behavior that can regress.

PHPStan checks the enum tests at level 8 using Pest's extension. It also checks
references to datasets and test dependencies and reports duplicate test titles
inside a `describe` block. The test paths are configured in `phpstan.neon`.

```bash
npm run phpstan:check
```

Use a focused mutation run to find behavior that line coverage can miss. Pass the
test file and its source file to limit the cost. Pest changes expressions in
that source and reports which changes the tests detect.

```bash
npm run test:php -- tests/pest/Unit/Support/BooleanNormalizerTest.php --mutate --path=app/Support/BooleanNormalizer.php
```

Type coverage remains an explicit, slower quality check. The Pest 5 baseline covers all 743 configured PHP source files at 92.93%, so the reproducible command enforces a conservative 92% floor. Pest Rector was evaluated in dry-run mode, but its broad style set would rewrite 341 existing test files and was therefore not retained as a dependency.

Why backend validation stays Docker-backed:

- PHP version and extensions remain aligned with the local app container.
- Laravel configuration matches the local Docker runtime.
- Windows developers do not need a separate local PHP installation.
- Complete runs avoid Docker Desktop bind-mount overhead through a Linux-native
  synchronized test workspace.
- Deprecation detail mode has a dedicated npm script because some npm versions treat forwarded `--display-*` flags as npm config and emit warning noise.

## Frontend Validation

Use the exact Node version in `.node-version` and the npm version in
`package.json`. Frontend validation runs on the host. Install the locked
dependencies and the matching Chromium binary once:

```bash
npm ci
npm run test:browser:install
```

Recommended commands:

```bash
npm run lint:check
npm run format:check
npm run types
npm run test:run
npm run check:frontend
```

`vitest.config.ts` runs two projects: `jsdom` for logic, hooks, SSR and component
contracts, and `browser` for interactions that need real layout, pointer events,
focus, Tagify or DnD sensors. Their configurations are separate from application
build plugins. The projects run in successive groups so the local worker budget
is not multiplied by starting two pools together. `test:run`, `test:coverage`
and `check:frontend` include both projects; missing browser binaries are errors.

jsdom supplies `matchMedia`, the pointer capture methods and the
`:user-invalid` selector. Set media preferences in individual tests that need
a specific value. For native form validation, activate the submit button before
checking which controls match `:user-invalid`.

```bash
npm run test:run -- --project jsdom tests/vitest/path/to/file.test.tsx
npm run test:browser
npm run test:browser -- tests/vitest-browser/components/select.test.tsx
npm run test:browser:watch
```

In Windows PowerShell, use `npm.cmd` when forwarding options, for example
`npm.cmd run test:run -- --project browser`. This preserves the `--` separator
instead of allowing the PowerShell npm shim to consume it.

Browser Mode uses `vitest-browser-react`, `vitest/browser` locators and awaited
`expect.element` assertions. Import the browser test fixture from
`tests/vitest-browser/helpers/test` for a fresh user-event instance and its
cleanup. Its renderer provides isolated QueryClient and Tooltip contexts.
Use `installCsrfFixture` for jsdom suites that model an authenticated page;
it supplies and cleans up Laravel's CSRF meta element. Missing-token regressions
remove that input explicitly and assert the diagnostic.
Application fetch/XHR requests use explicit Playwright responses; unhandled
requests fail the test during teardown. This keeps module mocks working without
requiring experimental import maps or a Service Worker. Default response data
is shared with the jsdom MSW handlers.

The migration keeps property, SSR, invalid-input and error-path assertions in
jsdom where a real browser adds no useful evidence. Select, Dialog, Tooltip and
calendar interaction cases have moved to Browser Mode. Native tests also cover
popover/dropdown keyboard handling, async and form comboboxes, ORCID selection,
all four sortable list families, template-layout ordering, Tagify editing, and actual table resizing.
Full-page Laravel workflows and map-service integration remain in Playwright.
Use `npm run test:inventory -- --json` to inspect both Vitest file sets and avoid
silently dropping tests when moving them.

For components whose mount starts asynchronous work, use `settleRender` from
`tests/vitest/helpers/settled-render` with the existing render function and await
the result. Loading-state tests should hold a response with
`Promise.withResolvers` and resolve it inside awaited `act`; they must not rely
on a mocked response accidentally finishing after an assertion. Keep explicit
mock resets between phases of a test. The project already clears call history
before each test. Short-lived spies can use `using` for reliable restoration.

The default reporter keeps diagnostics from passing tests visible. Expected
errors should be captured and asserted within their own test, rather than
suppressed globally. Set `ERNIE_VITEST_REPORT_DIR` to a local directory when a
complete JSON result and blob report are needed for a review; normal runs do
not write these extra reports.

### Optional local Vitest feedback

```bash
npm run test:failed
npm run test:affected
npm run test:trace -- tests/vitest/path/to/file.test.ts
```

`test:failed` uses Vitest 5.1's persistent `--last-failed` selection.
`test:affected` opts into experimental dependency recording and
`--since-last-run`. Its first run is complete. Configuration, dependency or
runtime changes force a complete recording run; a focused run cannot certify
the complete suite. Ordinary `test:run` runs do not certify this recording
baseline. Both the initial and later affected runs keep dependency recording
enabled. Imported data and generated routes are tracked, but inputs
read indirectly from the filesystem still require an explicit complete run.
The incremental shortcut is rejected in CI and never replaces the final
`check:frontend` validation.

`test:trace` opts into the Node trace timeline for async polling failures.
Browser failure traces are stable and enabled for normal runs. Failure
screenshots and Playwright traces are retained under `.vitest/attachments` and
`.vitest/browser` and uploaded by CI on failure. `userEvent.pointer` and
`browser.importMapMocks` remain outside mandatory validation while experimental.

CI runs both projects in the existing three shards. Report merging verifies
the complete configured file inventory, rejects duplicate or omitted files,
and then produces the aggregate coverage report. The existing project coverage
baseline remains binding; source exclusions have not been broadened.
Vitest 5.1's `coverage.ignoreNode` omits only Oxc's generated `_jsxFileName`
string declaration and Vite's generated CJS import bindings, matching Vitest's built-in handling of SSR import bindings. These transforms otherwise add
statements at import source locations. Application logic remains measured.

Test watchers ignore backend dependencies and generated output (`vendor`,
`storage`, `.tmp`, `.vitest`, and report directories), matching the application
watcher. This also avoids scanning preserved local dependency backups.

### Frontend performance and runtime setup

TypeScript 7 uses four parallel type checkers for the application and test projects. This fixed value was the fastest configuration in local measurements across two to twelve checkers while avoiding the substantially higher memory use of larger worker counts.

For continuous application feedback during development, run the native TypeScript 7 watcher alongside the Docker development stack. Use the separate test watcher when editing Vitest types or helpers:

```bash
npm run types:watch
npm run types:watch:test
```

Vitest can repeat a focused test file to expose flaky behavior without multiplying the complete suite:

```bash
npm run test:run -- tests/vitest/path/to/file.test.tsx --repeats=5
```

Vitest 5 reports performance hints when its timing data indicates a likely
configuration improvement. For a measured comparison of pools, isolation,
DOM environments, worker counts, and the filesystem module cache, run:

```bash
npm run test:doctor
```

Doctor executes the complete suite several times. Use it for deliberate
performance work, not as part of the normal validation loop. Adopt a suggested
setting only after its result is reproducible and the complete suite remains
green with shuffled file order and normal project isolation requirements.

The Vitest 5 migration measurement on the standard Node 26.8.1 workstation
confirmed the existing defaults: the isolated thread-pool baseline took
320.57 seconds, while four workers took 533.83 seconds (+67%). The VM pools
failed because the MSW setup needs a global `WritableStream`, and the
non-isolated run exceeded four times the baseline while exposing shared-state
failures. Keep the local eight-worker thread pool and per-file isolation.

For slow startup or import-heavy tests, print the import-duration breakdown before changing optimizer settings:

```bash
npm run test:run -- tests/vitest/path/to/file.test.tsx --experimental.importDurations.print
```

The persistent filesystem module cache is stable in Vitest 5 but remains opt-in because Wayfinder and other plugin inputs must be invalidated correctly. It can be compared on focused repeated runs and cleared explicitly:

```bash
npm run test:run -- tests/vitest/path/to/file.test.tsx --fsModuleCache
npm run test:run -- --clearCache
```

The cache is intentionally not enabled by default. The full Vitest 5 Doctor run
measured 319.29 seconds with a warm cache versus 320.57 seconds without it,
which is not a meaningful improvement. The suite is dominated by DOM
interactions rather than module transformation.

Vitest 5 reserves `toMatchTextContent` for Browser Mode. In the host-side jsdom
suite, use `toHaveTextContent` for string assertions and Vitest's regular
`toMatch` against `element.textContent` when a regular expression is needed.

The DataCite editor tests live in `datacite-form.<subject>.test.tsx`. Put cases in the corresponding subject suite, such as draft persistence, dates or validation. Shared mocks and setup live in `datacite-form.fixtures.tsx`. Each suite registers its own tests directly so it can also run on its own.

Local Vitest runs use the faster thread pool and default to half of the
available CPUs, rounded down, with a minimum of one and a maximum of eight. On
the standard 16-CPU workstation, using all 16 workers oversubscribes the
CPU-heavy jsdom DataCite form suites and causes otherwise healthy tests to miss
their timeouts. Override the calculated limit only for a measured reason with
`ERNIE_VITEST_WORKERS=<n>`; CI keeps its own shard and worker allocation.

If your host cannot start Laravel Artisan locally, start the Docker backend stack before Vitest:

```bash
npm run docker:dev:backend:d
npm run test:run
```

The Vitest wrapper checks whether the host can run `php -d memory_limit=2G artisan ernie:wayfinder-generate --with-form` before starting Vitest. The check writes to a temporary directory, so it does not touch the committed Wayfinder output. It also has a timeout, so a hanging host Artisan process falls back to Docker instead of blocking Vitest startup.

The host's Composer packages must match `composer.lock` before that probe.
Missing or stale host packages select the Docker fallback immediately; it
verifies its own Composer packages before generation. When the host probe
succeeds, actual generation uses that same checked PHP binary
and 2 GB limit. Both generator paths therefore use the validation memory floor.

On Windows, the probe resolves PowerShell's active `php` command and executes
the PHP binary selected by Laravel Herd's `php.bat` shim directly. This
preserves Herd's version selection even when an older Herd Lite `php.exe` also
appears later in `PATH`, and ensures a timed-out probe cannot leave a child PHP
process writing into the temporary directory.

If that host check fails, the wrapper prints the failing command, the exit reason, and any captured output before falling back to the app container for Wayfinder route generation. Keep the Docker backend stack running for that fallback path:

```bash
npm run docker:dev:backend:d
```

`WAYFINDER_COMMAND` is the supported escape hatch for custom setups, for example:

```bash
WAYFINDER_COMMAND="php -d memory_limit=2G artisan ernie:wayfinder-generate" npm run test:run
```

The Vitest wrapper prepares Wayfinder before either project starts. It generates
into a temporary workspace directory and copies only changed output, preserving
modification times for incremental tests. A manifest fingerprints PHP route,
controller, configuration and Composer inputs and verifies every generated file
before reusing the output. Deleted routes are removed only when their previous
generated contents are intact. Application build hooks are absent from both
test projects and the report-merging configuration.

Swagger Client still requests the deprecated `node-abort-controller` package.
The private `packages/native-abort-controller` adapter supplies its named
exports from the native APIs provided by the required Node and browser
runtimes. It is a private npm workspace named `node-abort-controller`; the root
dependency selects its compatibility version rather than a relative
file path in a transitive package. Regression tests reject dangling nested links,
verify workspace resolution and test native fetch cancellation. Remove the
workspace and root dependency when upstream removes that dependency.

Why frontend validation stays on the host:

- Host-side Node feedback is faster than spawning short-lived container commands.
- `npm run test` remains available for watch mode, but it is not the default validation command.
- `npm run lint` remains the auto-fix command, while `npm run lint:check` is the safe validation path.

CI formatter jobs are non-mutating and check the complete frontend and PHP codebases. Use `npm run format` and `npm run lint` for frontend auto-fixes; run Pint without `--test` when intentionally applying PHP formatting changes.

## Browser Validation

### Public portal pagination and rate limits

The Firefox acceptance test needs a dedicated loopback stack with the deployment
Nginx configuration, built frontend assets, a persistent Laravel rate-limit cache,
and the MySQL 9.7 image pinned in `docker-compose.dev.yml`. Use the default limits
and an empty, migrated database named `portal_rate_limit_test`. In the test app
container, with the checkout and Composer development dependencies available, run
`php -d memory_limit=2G tests/playwright/fixtures/portal-rate-limit.php` from the
project root. This creates 240 published records in each portal with predictable
page order. The search term `Basalt` matches 120 records in each.

Set `PLAYWRIGHT_BASE_URL` to the loopback origin of that stack. Allow one minute
after any previous portal visit from the same IP, then run from the host:

```powershell
$env:ERNIE_PORTAL_RATE_LIMIT_ACCEPTANCE = '1'
npm.cmd run test:e2e:docker '--' workflows/portal-rate-limiting.spec.ts --project=firefox --workers=1
Remove-Item Env:ERNIE_PORTAL_RATE_LIMIT_ACCEPTANCE
```

The test verifies the active Laravel limit on the first response, browses all
twelve pages in each direction and checks every subsequent page turn at one click
per second for a minute. It then verifies the filtered count and result titles.
For the recovery scenario, configure the isolated app with
`BOT_PROTECTION_PUBLIC_PORTAL_PER_MINUTE=2` and rerun the same command with
`ERNIE_PORTAL_RATE_LIMIT_ACCEPTANCE=retry` and a fresh minute window. Firefox
waits out a real Laravel 429 and repeats the failed filtered page visit.
The regular portal browser suite exercises retry with and without a wait header.

### Landing page geometry clicks

The geolocation browser suite clicks actual SVG strokes as well as testing
keyboard activation and focus restoration. Thin dashed lines need a hit-tested
integer screen position with a one-pixel margin: Firefox uses integer mouse event
coordinates, so a fractional hit near a stroke cap can become a background
click. The helper checks the same pixel it clicks and avoids overlapping
waypoints. Keep these checks active for public pages and previews in all browsers.

### COUNTER CSV exports

The usage statistics browser suite submits the real export form with both blank
and bounded month ranges. It verifies the access-method and date parameters,
the attachment filename, and the CSV columns. All three browsers verify the
completed file download, copied with `saveAs` so local and remote browser
connections work alike. Playwright 1.65.1 also delivers the CSV as a download in
Linux WebKit, so the previous response-body workaround is no longer needed.
The export test submits the real form without mocking the response.

Pest Browser 5.3 starts the Playwright server with a closed input pipe.
Playwright 1.66 exits when that pipe closes. The development Composer patch
keeps it open until Pest stops the server. A fresh `composer install` applies
the patch. For an existing Docker vendor volume, run
`npm run composer:app -- install` and then `npm run composer:app -- patches-repatch`
when the patch changes. Remove the patch when the plugin handles the input pipe itself.

### Linux WebKit rendering regression

`playwright` and `@playwright/test` both accept **^1.66.1**. The previous
1.63.0 compatibility pin avoided Playwright 1.64.0 and 1.64.1. Their bundled
WebKit r2370 can stop producing animation frames on
two-CPU Linux runners when a page uses `backdrop-filter`. This makes ordinary
dropdown clicks and focus restoration time out, including the statistics filter
scenario in WebKit shard 3. The corrected WebKit is included in the 1.65
release line; see [Playwright #43426](https://github.com/microsoft/playwright/issues/43426).

Each browser runs three CI shards with two workers per shard. Playwright retries
reported page or target crashes and unexpected worker exits up to twice in CI.
Assertion failures and action timeouts fail on the first attempt.

With Playwright 1.65.1 on a two-CPU Linux browser server, all 30 repeated usage-statistics
scenarios passed with both one and two WebKit workers. Two workers completed
the batch in 124 seconds, compared with 137 seconds for one. Individual filter
tests took up to 18.7 seconds with two workers and 11.0 seconds with one.

The GPU-less Linux runners also set `WEBKIT_SKIA_ENABLE_CPU_RENDERING=1`
for direct Skia CPU rasterization. This avoids the software OpenGL path for
WebKit's page rendering; Chromium and Firefox ignore the WebKit-specific setting.
In three repeated curation benchmark runs with Playwright 1.65.1 on the same
two-CPU Linux browser server, the slowest measured sort fell from 772 ms to
352 ms with this setting.
With Playwright 1.65.1 and one worker, the same 30 usage-statistics scenarios
took 137 seconds with CPU rasterization and 349 seconds with the default renderer.
All 30 passed in both configurations.
Set it on the **browser server**, rather than the Playwright client, when
reproducing CI with a remote Linux browser (for Docker, add
`--env WEBKIT_SKIA_ENABLE_CPU_RENDERING=1` to `docker run`).

Keep the resolved test runner, Playwright and Playwright Core versions aligned
in `package-lock.json`. Before a future browser upgrade, repeat
`workflows/counter-usage.spec.ts` with `--repeat-each=3` and the matching Linux
browser server constrained to two CPUs, then verify the complete CI shards.
Preserve the real backdrop styling, actionability checks and existing
timeouts/retries when checking the replacement version.

### Clicks on moving controls

Playwright checks the hit target only for the first pointer event of a click.
If the control moves before `mouseup`, the browser sends the click to an
element that contains both pointer positions. The control's handler does not
run, but Playwright reports the click as successful, so the test fails at a
later assertion. These races failed only in WebKit shards, the slowest browser
on the CPU-rendered CI runners, and passed on rerun. Retries would hide them.
Let the movement finish before the next action instead:

- Wait for asynchronously loaded content before clicking next to it. The DOI
  publication dialog recentres when its DataCite status arrives.
- Prefer a steady layout in the app to a wait in the test. A loading state
  should take the size of the content that replaces it. In the editor, the
  controlled vocabularies show their tabs and a keyword panel of the final
  height while they load, and the license loading notice sits beside the
  license entry type. The desktop sidebar wrapper sets `overflow-anchor: none`.
  Without it, browsers chose the full-height wrapper as the scroll anchor and
  did not scroll to compensate when content above the visible area grew.
  `tests/vitest-browser/components/editor-loading-layout.test.tsx` checks both
  in Chromium, Firefox and WebKit.
- After closing a Radix dropdown menu, select or popover, wait with
  `expectFocusReturnedTo()` from `tests/playwright/helpers/test-helpers.ts`
  until focus is back on its trigger. Radix returns focus in a timer after the
  closing animation. The dropdown menu scrolls its trigger into view, which can
  move the page during the next click. The select takes focus from the next
  text field; `fill()` focuses the field and inserts the text in a separate
  step, so the text is lost when focus moves in between.
- Do not load page resources from other hosts. The interface font came from a
  CDN: every `load` event waited for it, and a late font rewrapped text and
  moved the controls below it by up to 600 pixels. `vite.config.ts` now builds
  the font with the app, `@fonts` preloads it, and `font-display: optional`
  never swaps a font on a page that is already on screen.
- Give an image its `width` and `height` if controls follow it in the same row.
  Otherwise, it takes no space until it has loaded and then moves them. The late
  DataCite logo moved the metadata buttons of a landing page by 53 pixels.
- Wait for animations that move a control, not only for its visibility. On
  Leaflet maps, `expectMapSettled()` in `landing-page-geolocation.spec.ts` waits
  until zooming and popup panning have finished. Where a page honours reduced
  motion, `page.emulateMedia({ reducedMotion: 'reduce' })` removes the animation.
  The `LandingPage` page object does this because landing page cards slide into
  place when a click scrolls them into view.
- After a rejected save, the editor scrolls smoothly to the first error and
  focuses it. Wait for that focus and use the keyboard for the next step.
- Choose an option of a long Radix select with
  `DataCiteFormPage.selectOption(trigger, option, 'keyboard')`. Scrolling the
  list to the option adds and removes its scroll buttons, which moves the option.
- Before releasing a dragged item, wait for the insertion mark at the target.
  dnd-kit drops at the last position that it has rendered.
- Give images in shared page chrome their intrinsic `width` and `height`. On
  phones, the GFZ logo in the portal header wraps below the wordmark. Without a
  reserved size, its late load moved the mobile menu button down.

To look for such races, repeat a spec under load and hold each click longer, for
example with `click({ delay: 250 })`. A control that moves meanwhile fails
reliably instead of once in many runs.

WebKit has a related effect on pages opened with a `#fragment`. It repeats the
fragment navigation when a stylesheet arrives after the first render. That
scrolls the page again and clears the focus if the fragment's element cannot
take it. Open such pages with `waitUntil: 'load'` before keyboard navigation.

### Firefox DCAT accessibility scans

The pinned Linux Firefox can crash during an Axe scan of the responsive DataCite
logo in the metadata-download panel. The DCAT browser spec therefore audits the
complete DCAT label-and-download group in Firefox. Chromium and WebKit retain
the whole metadata-panel scan. Every browser separately verifies the DataCite
logo's accessible name, visibility, successful loading and positive intrinsic
width. Both viewport widths and both color schemes remain covered, using the
default Axe rule set for each scan target. With Playwright 1.65.1, restoring the
full panel crashed the Linux Firefox renderer in dark mode on all three CI
attempts. On the local two-CPU Linux browser server, four of the 25 repeated
scenarios crashed on the full-panel scan, twice in each color scheme. All 25
passed with the DCAT group as the Firefox scan target, including video and tracing.
[Firefox shard on the dependency update](https://github.com/McNamara84/ernie/actions/runs/46228224794/job/141237960647)

Keep this scope difference explicit: the Firefox audit does not cover the other
metadata-download groups. Do not broaden it again without verifying the pinned
Linux browser, including video and repeated execution:

```bash
npm run test:e2e:devstack -- critical/landing-page-dcat-ap.spec.ts --project=firefox --workers=2 --repeat-each=5 --trace=on
```

Use production assets and the Linux browser-server setup described below when
reproducing this CI failure from Windows.

### Curation rendering budget

`workflows/curation-performance.spec.ts` checks the first 50 of 300 curations
against a one-second budget after warming all three sort paths. Every browser
uses the same reference viewport of **1280 x 720 CSS pixels at pixel ratio 1**.
The default Desktop Safari profile uses pixel ratio 2, which quadruples the
pixel workload and makes the same timing budget incomparable with the other
desktop projects on a software-rendered CI runner. Functional tests keep their
normal device profiles, including Safari's pixel ratio 2. The benchmark measures
from the real selection event through Inertia completion and two animation
frames, then compares the rendered row IDs with the actual response.
Use `--workers=1` for isolated timing comparisons. The CI shards run with two workers.

This benchmark disables video and trace recording at file scope to keep capture
overhead outside the measurement. `retain-on-failure` still records passing tests before
discarding their videos. Failure screenshots and the `curation-load-times.json`
attachment remain available. The functional scenarios in
`workflows/curation-tracking.spec.ts` retain the normal recording settings and
share the same fixture helper with the benchmark.

### Local browser verification

The validation UX suite reuses a completed UI login per worker in memory.
Every scenario still gets an isolated browser context; login/session tests keep
their own UI flow. It waits for validation badges, accordion state, dropdown
focus restoration, and completed backend responses rather than fixed pauses.
Before copying the worker's authenticated state, it explicitly completes a real
CSRF-cookie request through the context's shared cookie jar. XML workflows use
the same preparation after their own UI login. Ordinary UI login only requires
the successful dashboard redirect: the application's optional automatic CSRF
refresh can abort after five seconds. A separate regression scenario verifies
login and explicit preparation with those automatic requests deliberately aborted.
The previous CI WebKit skip for this file has been removed after two successful
complete local runs in each browser (144 executions, no retries or skips).

IGSN workflows import complete CSV payloads with a unique sample identifier per
test, including its occurrence in the title. Parallel deletion and export must
operate on separate resources. The duplicate scenario uploads the same own
payload twice and requires the first import to succeed. UI deletion waits for
its HTTP redirect and the refreshed list; exports also verify their own IGSN
in the returned metadata and filename.

The modal preview switch test completes the real download URL suggestion
response before writing the next session preview. Each transition also requires
a completed HTTP 201 preview response. Its original request/download/removal
assertions remain in place. This checks the functional transitions after the
preceding input request finishes; concurrent session updates remain a separate
application concern documented in the refactoring plan.

The contact and preview specs give each test a separate client identity in
`2001:db8:ee00::/48`. The normal per-IP contact limits stay enabled, including
within a test; messages from previous or concurrent tests do not consume that
test's allowance. CI's loopback PHP test server accepts the client IP from its local Playwright runner.
For the local Traefik path, the wrapper derives a temporary Nginx configuration
from the development configuration. It passes marked client identities in the reserved
range as the FastCGI remote address. Ordinary requests use the client address resolved by Nginx.
It restores both app and webserver configurations and removes its generated
routing file after successful restoration. An existing routing file prevents a
second wrapper from changing services; if restoration fails, the mounted file
remains available for recovery. No contact records are deleted for isolation.

Use the Docker dev stack behind Traefik:

```bash
npm run docker:dev:up:d
npm run test:e2e:devstack
```

This path exercises the local routing setup at `https://ernie.localhost:3333`.
The wrapper temporarily applies `docker-compose.playwright-test.yml` to the app
so contact submissions use synchronous log mail, a fixed example.test team
recipient, and DataCite's existing fake service. Inertia DevTools request
recording is disabled for this temporary browser backend. A backend preflight verifies
these settings before starting browsers. The optional legacy citation cache points
to the FPM container's unused loopback database endpoint, so its fallback is
immediate even when an internal database hostname cannot resolve locally. The wrapper restores the normal
app and webserver Compose configurations even if preparation or browser tests fail. Nginx reloads
after both app container changes to refresh its FPM upstream. Before starting
tests, the public `/login` route must return HTTP 200 HTML. A separate readiness
phase waits up to 60 seconds for temporary gateway or connection failures;
application errors fail immediately. Browser retries and test timeouts remain
unchanged. `.env` remains untouched. `--list` only discovers tests and does not restart services. Seed the
documented Playwright fixtures before running browser scenarios. Optional JSON
timings include backend preparation and restoration separately.

HTTPS readiness verifies certificates. For local origins, it adds the generated
`docker/traefik/certs/localhost.crt` to Node's default trusted certificates,
verifies the Traefik endpoint as `localhost`, and preserves the configured HTTP
host for routing. Generate the development certificate as described in
`docs/local-development.md`; invalid or expired certificates fail immediately.

Fresh native workspaces omit generated `storage/inertia-devtools` recordings
alongside logs and framework caches. Development recordings stay in place;
they are runtime diagnostics rather than test or build inputs.
The browser app uses a bounded Linux-native compiled-view cache to avoid
concurrent Blade compilation on the Docker Desktop bind mount.

For complete runs, `ERNIE_PLAYWRIGHT_ASSETS=build` builds the current checkout in
the Linux-native workspace and serves those assets instead of Vite modules.
This avoids waiting for Vite CSS/module compilation during browser navigation.
The build is fresh each time, uses the verified Docker dependencies and a 2 GB
Wayfinder process, and adds its own preparation time to the timing report.
On Docker Desktop, set `ERNIE_PLAYWRIGHT_BACKEND=native` with this build mode to serve PHP from the same Linux workspace. The test container initializes Laravel there and reuses the verified Node dependencies. The wrapper restores the development backend after the run.
The wrapper restores the original `public/hot` bytes even on failure; the Vite
service keeps running. The default remains `vite` for normal local feedback.

The catalogue and landing-page HTML fixtures establish a native connection before
intercepting HTML in Chromium and WebKit, including remote Linux browsers.
Otherwise the first real TLS
exchange can occur on the stylesheet request and fail with
`ERR_TOO_MANY_RETRIES` or `SSL connect error`, leaving the intercepted page
unstyled. This setup does not relax the stylesheet or accessibility assertions.

```powershell
$env:ERNIE_PLAYWRIGHT_ASSETS = 'build'
npm run test:e2e:devstack
Remove-Item Env:ERNIE_PLAYWRIGHT_ASSETS
```

Local runs keep failure screenshots and make videos opt-in with
`ERNIE_PLAYWRIGHT_VIDEO=1`; recording passing scenarios before discarding their
videos adds runtime cost. CI keeps its existing recording settings. Use
`--trace=on` when a detailed local failure trace is needed.

For browser-runtime failures or missing host libraries, a Linux Playwright server
can run the browsers while the test runner stays on the host with the pinned Node version.
The server must match the Playwright version installed by `npm ci`. When that
version changes, inspect the corresponding MCR tag with
`docker buildx imagetools inspect` and update the digest used below.
This PowerShell example uses the existing package installation read-only and forwards loopback requests,
including `ernie.localhost`, to the host:

```powershell
$playwrightModules = Join-Path $PWD 'node_modules'
$playwrightVersion = node -p "require('./package-lock.json').packages['node_modules/playwright'].version"
$playwrightDigest = 'sha256:07fc423d482c7c7f6d901f2f0ed3b1c8d091210f10d413a4ea03d8d3a24ec8d7'
$playwrightImage = "mcr.microsoft.com/playwright:v${playwrightVersion}-resolute@${playwrightDigest}"
docker run --rm --init -i -d --name ernie-browser-tests --workdir /home/pwuser --user pwuser --env WEBKIT_SKIA_ENABLE_CPU_RENDERING=1 --shm-size=1g -p 127.0.0.1:39333:3000 -v "${playwrightModules}:/work/node_modules:ro" $playwrightImage node /work/node_modules/playwright/cli.js run-server --port 3000 --host 0.0.0.0
$env:PW_TEST_CONNECT_WS_ENDPOINT = 'ws://127.0.0.1:39333/'
$env:PW_TEST_CONNECT_EXPOSE_NETWORK = '<loopback>'
$env:ERNIE_PLAYWRIGHT_ASSETS = 'build'
try {
    npm.cmd run test:e2e:devstack
} finally {
    Remove-Item Env:PW_TEST_CONNECT_WS_ENDPOINT, Env:PW_TEST_CONNECT_EXPOSE_NETWORK, Env:ERNIE_PLAYWRIGHT_ASSETS
    docker stop ernie-browser-tests
}
```

Wait for the server's listening message before running tests. See Playwright's
[remote browser documentation](https://playwright.dev/docs/docker#remote-connection).
To connect only WebKit, use `ERNIE_WEBKIT_WS_ENDPOINT` instead of the two
`PW_TEST_CONNECT_*` variables; Chromium and Firefox then remain host browsers.

### Stage bug reproduction

Use stage only when the problem is known to be stage-specific or was explicitly reported there:

```bash
npm run test:e2e:stage
```

## Coverage Guidance

- Run local coverage only when targeted feedback is needed.
- Keep day-to-day backend runs on `--no-coverage`.
- Let CI remain the primary source of complete coverage reporting.
- CI runs the Vitest coverage suite on three machines with `--shard=1/3`, `--shard=2/3`, and `--shard=3/3`. Each machine uploads its Vitest 5 blob report from `.vitest/blob`; the final `vitest` job merges all test and V8 coverage results before uploading the single complete `coverage/lcov.info` to Codecov.
- Keep the blob upload and merge job together when changing the workflow. Uploading either shard's partial LCOV report would make the Codecov result incomplete.
- CI runs the serial and architecture Pest slices alongside two disjoint shards of the remaining test suite. Serial and parallel tests collect the configured line coverage with PCOV into separate Clover reports; the final `Pest PHP Tests` job uploads all three reports together. PCOV remains rooted at the repository so `routes/`, `config/`, and `database/` can contribute coverage, while `vendor/` and `tests/` are excluded before instrumentation. Each parallel shard gives the coverage-merging parent process 4 GB of memory while its ParaTest workers retain the configured 1 GB limit. Architecture tests remain coverage-free because their structural assertions do not produce meaningful runtime coverage.

## Suggested Validation Sets

Backend change:

```bash
npm run check:backend
```

Frontend change:

```bash
npm run check:frontend
```

Cross-stack or browser-facing change:

```bash
npm run check:backend
npm run check:frontend
npm run check:parity
```
