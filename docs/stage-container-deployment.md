# Stage deployment from prebuilt container images

GitHub Actions builds the application, Nginx, F-UJI, MySQL and Redis images,
publishes them to GitHub Container Registry (GHCR), and creates a machine-managed
`deploy/stage` commit whose Compose file pins all five images by immutable digest.

Production promotion remains separate from this workflow. It promotes a
published latest stable release from the immutable `artifacts/main` records,
after separate release-candidate testing and approval. See
[production-container-deployment.md](production-container-deployment.md).

Stage uses the same [Laravel process users and log permissions](production-container-deployment.md#laravel-process-users-and-log-permissions)
as Production. Deploy the updated image to app, every queue service and scheduler.
Run administrative Artisan commands as `www-data`; the entrypoint retains root
only for setup and the FPM master.

Set the existing Stage `APP_KEY` in the Portainer stack environment for app,
every queue service and scheduler. Deployment rejects a missing or empty key;
containers do not generate independent fallback keys. See the Production guide
above for initial key creation and preserving the key across deployments.

## Deployment flow

1. Features are reviewed and merged into `dev`. Stable-line fixes enter `main`
   and are synchronized automatically into `dev` through a reviewed PR.
2. The Security, Pest, MySQL, Vitest, lint/PHPStan, and Playwright workflows validate
   the merged commit. The security gate builds and scans all five runtime images.
   HIGH and CRITICAL findings block validation, including those awaiting a fix.
   Runtime checks cover reuse of a MySQL data volume, database dumps and restores,
   Redis startup, the proxy boundary, Chromium and offline file identification in F-UJI.
3. `Publish Validated Images` verifies that all six workflows succeeded for the
   exact current `dev` commit, then builds and pushes the images under
   traceable `sha-<full-commit-sha>` tags.
4. The publication job scans the exact digests for all five images with the
   strict deployment policy and runs the database and Redis checks on the published
   images. These checks must pass before it can change `deploy/stage`.
5. The workflow records the five digests in `artifacts/dev/<source-sha>.json`
   (file `<source-sha>.json` on branch `artifacts/dev`) and creates a deployment
   commit derived from that source commit.
   Its Stage Compose file pins each image as `ghcr.io/...@sha256:<digest>`.
6. If the source commit is still the head of `dev`, the workflow advances
   `deploy/stage` to the digest-pinned deployment commit.
7. Portainer's existing outbound Git polling detects the new
   `deploy/stage` commit and recreates the Stage services from the GHCR
   images.

No developer works on or merges into `deploy/stage`. It is a deployment
pointer maintained by GitHub Actions. Its commits retain the validated source
commit as a parent and form a linear deployment history. A compare-and-swap
push prevents an older workflow from overwriting a newer deployment commit.

The published images are:

- `ghcr.io/mcnamara84/ernie-app:sha-<full-commit-sha>`
- `ghcr.io/mcnamara84/ernie-nginx:sha-<full-commit-sha>`
- `ghcr.io/mcnamara84/ernie-fuji:sha-<full-commit-sha>` (F-UJI 4.1.1 with Chromium)
- `ghcr.io/mcnamara84/ernie-db:sha-<full-commit-sha>` (MySQL 9.7 with runtime security updates)
- `ghcr.io/mcnamara84/ernie-redis:sha-<full-commit-sha>` (Redis with Alpine package updates)

The generated deployment Compose file does not use mutable `stage` tags. It
references the exact digest produced by each image build. Therefore a manual
pull or later stack recreation cannot combine a deployment commit with images
from another commit.

The Compose files on `main` and `dev` contains the deliberately unpublished
`deployment-template` marker. It is input for the publishing workflow, not a
direct Portainer deployment target. The workflow requires and replaces every
marker before advancing `deploy/stage`.

The `app`, `queue`, `igsn-import-queue`, `curation-queue`, `assistance-queue`, `elmo-cache-refresh`, `assessment-queue`, and `scheduler` services share
the same application image. `webserver` uses the Nginx image.

## One-time rollout

For an existing `deploy/stage` installation, keep the Portainer reference and
volumes unchanged. Complete the [branch setup](branching-and-releases.md#3-one-time-preparation),
create `dev`, and wait for its first successful publication. Until then Stage
keeps its previous deployment. The steps below also cover the first migration
from direct `main` polling to prebuilt images.

### 1. Check connectivity

RZ-VM182 needs outbound HTTPS access to:

- the Git repository used by Portainer;
- `ghcr.io`;
- the GHCR authentication endpoint when private packages are used.

No inbound connection from GitHub to RZ-VM182 is required.

### 2. Pause the current Stage auto-update

Before merging this change, temporarily disable Git polling/auto-fetch for the
existing Stage stack. Do not delete the stack or its volumes.

### 3. Merge through the normal pull-request process

Merge the implementation into `main`, complete the GitHub setup, and create
`dev` as documented in [Branching and Releases](branching-and-releases.md). Wait
for the following on the `dev` commit:

1. `Security Checks`, `Pest PHP Unit Tests`, `MySQL Compatibility Tests`, `Vitest TS integration Tests`,
   `Linter Tests`, and `Playwright UI Tests` to succeed;
2. `Publish Validated Images` to publish the validated commit.

The second workflow records the validated images on `artifacts/dev` and creates
or advances `deploy/stage`. Publication from `main` records `artifacts/main`
without updating Stage. It intentionally has no `workflow_dispatch` trigger:
manual dispatch can target another branch and would execute that branch's
workflow definition with the publish job's write-scoped token.

The validation job has read-only access. Only after every deployment-blocking
workflow succeeded for the same commit does the publish job request
`contents: write` and `packages: write` for the built-in `GITHUB_TOKEN`; no
registry password is required in GitHub. If the branch push or package push
receives HTTP 403, verify the repository or organization policy under
**Settings > Actions > General > Workflow permissions**. It must permit the
requested write scopes.

Before the publish job creates or advances `deploy/stage`, it scans the exact
application, Nginx, and F-UJI digest references it just pushed. This closes the gap
between the earlier validation build and the artifacts that Portainer will
actually deploy, including when package repositories changed between the two
builds.

### 4. Choose GHCR visibility

After their first publication, open the settings for the GHCR packages on GitHub.

- `ernie-app`
- `ernie-nginx`
- `ernie-fuji`
- `ernie-db`
- `ernie-redis`

Use the same visibility for all five packages.

For private packages, add `ghcr.io` as a custom registry in Portainer. Use
the GitHub username and a classic personal access token with at least
`read:packages`. Grant the package access to the repository if GitHub does
not link it automatically. Select that registry for the Stage stack.

Never put the GHCR token into the Compose file or into a container environment
variable.

### 5. Change the existing Portainer Stage stack

Edit the Git settings of the existing stack:

- repository: unchanged;
- repository reference: `refs/heads/deploy/stage`;
- Compose path: `docker-compose.stage.yml`;
- existing stack environment variables: retain them unchanged;
- registry: select the GHCR registry when the packages are private;
- automatic update mechanism: keep the currently available polling/auto-fetch
  mechanism;
- re-pull images: enable it when the installed Portainer version exposes the
  option.

The Compose file also sets `pull_policy: always`. Because its generated image
references include immutable digests, every actual stack update requests the
exact validated manifests.

Save and redeploy the stack, then re-enable automatic polling if changing the
Git reference did not already enable it.

Stage enables the ERNIE homepage, Find overview and both community pages by
default. To preview the production homepage behavior, set `PUBLIC_HOME_ENABLED=false`
in the Portainer stack environment and redeploy. Direct visits to `/` then return
HTTP 302 to `https://gfz-data-services.gfz.de/`, and **Home** in the public menu
opens that site directly. Set the switch to `true` and redeploy to preview the
ERNIE homepage again. The three Find and community switches each return HTTP
404 for their own page when disabled. [Public page routing and feature switches](production-container-deployment.md#public-page-routing-and-feature-switches)

The DOI and IGSN portals and landing pages use the public OpenFreeMap service without an API key. The default style is Liberty. Landing pages and previews switch to Dark with the system color scheme. To use a compatible self-hosted OpenFreeMap instance, set these URLs in the Stage stack environment and redeploy.

```dotenv
PORTAL_MAP_BASEMAP_STYLE_URL=https://maps.example.org/styles/liberty
LANDING_PAGE_MAP_DARK_STYLE_URL=https://maps.example.org/styles/dark
```

With a custom base URL, leaving the dark URL blank reuses the custom style in both themes. An explicitly empty base URL disables both backgrounds. The public OpenFreeMap service has no SLA.

### COUNTER usage collection

Set a dedicated `COUNTER_SESSION_SECRET` (at least 32 random characters) in the
Stage stack environment and redeploy all PHP services before enabling collection.
Use a different secret from Production and `APP_KEY`. Migrations prepare the
tables without enabling tracking. Run `php artisan counter:activate` in the app
container only after checking the complete Stage flow, then inspect
`php artisan counter:tracking status` and the scheduler's daily aggregation.
Activation permanently freezes the legacy counters. Follow the
[activation and recovery guide](counter-usage.md) for pauses, backup exclusions,
retention and recovery; an old image must not restart legacy writes.

### 6. Verify the first deployment

Portainer must show these image references:

- `app`, `queue`, `igsn-import-queue`, `curation-queue`, `assistance-queue`, `elmo-cache-refresh`, `assessment-queue`, and `scheduler`:
  `ghcr.io/mcnamara84/ernie-app@sha256:<digest>`;
- `webserver`: `ghcr.io/mcnamara84/ernie-nginx@sha256:<digest>`;
- `fuji`: `ghcr.io/mcnamara84/ernie-fuji@sha256:<digest>`;
- `db`: `ghcr.io/mcnamara84/ernie-db@sha256:<digest>`;
- `redis`: `ghcr.io/mcnamara84/ernie-redis@sha256:<digest>`.

There must be no local ERNIE Docker build in the Portainer deployment log.
Verify that:

- `app`, MySQL, Redis, and F-UJI become healthy;
- all queue and scheduler containers remain running;
- the public health endpoint succeeds;
- the expected migration ran once in the `app` container;
- CPU and RAM remain stable during the update.

## Normal operation

For the 1.3.0 search portal rollout, check the existing Portainer override for
list visits and deploy the matching app and Nginx images. [Portal rate-limit settings](production-container-deployment.md#search-portal-rate-limits)

If `Scan exact published image digests` fails, inspect the findings for each
image before retrying. A repeat run against the same pinned dependencies will
not remove a finding. The failed runs on 26 and 28 September 2026 both reported
`msgpack 1.1.2` and `setuptools 70.3.0` bundled inside F-UJI's pip installer,
while the app and Nginx scans passed. `Dockerfile.fuji` now removes pip and its
ensurepip bootstrap after installing and checking runtime dependencies. The
Security Checks workflow also builds, tests, and scans F-UJI before publication,
so a failing F-UJI image blocks the earlier validation gate as well.

After the one-time rollout:

1. create a feature branch from `dev` (a stable-line fix starts from `main`);
2. open and review the PR against its originating branch;
3. merge into `dev`, or wait for the automated `main`-to-`dev` synchronization PR;
4. wait for all CI validation on `dev` and `Publish Validated Images`;
5. Portainer observes `deploy/stage` and deploys the images.

If another commit reaches `dev` while images are building, the final head
guard normally skips the older deployment and the newer validated workflow
replaces it. Even if `dev` changes at the final update boundary, every
deployment commit remains internally consistent because it pins all image
digests; a later pull can never silently substitute images from another
commit.

## Manual retry

Open any one of the six successful deployment-blocking workflow runs for the
current `dev` commit and choose **Re-run all jobs**. Its successful completion
triggers the default-branch `Publish Validated Images` workflow again. Do not add a
manual trigger to the privileged publishing workflow or dispatch it against a
feature branch. The retry still verifies successful Security, Pest, MySQL, Vitest,
lint/PHPStan, and Playwright push workflows for that exact commit. Existing
artifact records are reused and rescanned; a retry never replaces their digests.
To publish a selected older `main` candidate, rerun a successful push check for
that exact SHA on `main`; the publisher accepts ancestors of the current `main`.

## Rollback

Every deployment commit records immutable image digests. To restore a previous
deployment, read all digest references from the corresponding `deploy/stage` commit
and set these three Stage stack variables in Portainer:

- `ERNIE_STAGE_APP_IMAGE=ghcr.io/mcnamara84/ernie-app@sha256:<good-digest>`
- `ERNIE_STAGE_FUJI_IMAGE=ghcr.io/mcnamara84/ernie-fuji@sha256:<good-digest>`
- `ERNIE_STAGE_NGINX_IMAGE=ghcr.io/mcnamara84/ernie-nginx@sha256:<good-digest>`

Use all three digests from the same deployment commit and manually pull/redeploy
the stack. Remove the overrides to return to the automatically maintained,
digest-pinned deployment branch.

Database migrations are not automatically reversible. Check migration
compatibility before rolling the application image back across a schema
change.

## Troubleshooting

### Docker reports an existing endpoint during a Stage redeploy

Once the updated manifest reaches `deploy/stage`, select **Pull and redeploy**
on the existing `ernie-test` stack in Portainer. Compose creates the bridge
`ernie-test_backend-v2` for communication between services. The stack name lets
Compose reuse `ernie-test_dockerized-laravel-data` for MySQL and
`ernie-test_storage-data` for application files. The webserver also joins the
external `traefik` network.

In **Containers**, check that `dockerized-laravel-db` and `dockerized-laravel-app`
are healthy and that the curation and assessment workers are running. Open
**Networks → ernie-test_backend-v2** to confirm the workers have IP addresses,
then open a known Stage record. The Docker administrator can inspect any
remaining endpoints on the retired `ernie-test_backend` bridge separately.

### The GHCR push fails with permission denied

Check the workflow write permissions and organization package policy. The
workflow uses the repository's built-in `GITHUB_TOKEN`.

### Portainer reports manifest unknown or unauthorized

Confirm that the five pinned digests exist in the packages listed above.
For private packages, verify the Portainer GHCR username, the
token's `read:packages` scope, access to each package, and that the registry is
selected for the stack.

### The deploy branch does not move

Inspect the six deployment-blocking validation workflows and `Publish Validated
Images`. Any missing, running, or failed validation for the exact commit
prevents publication. A superseded run intentionally skips promotion when a
newer `dev` commit exists.

### Portainer sees the commit but keeps the old image

Confirm that the stack uses the `deploy/stage` reference and the committed
Stage Compose file. Check that `pull_policy: always` is present and use
Portainer's manual pull/redeploy once to inspect the registry error directly.

## Credential cleanup

`.env.production` and `stack.env` are tracked in a public repository. Their
current credential fields are intentionally empty or use non-secret sentinels
such as `null`. `stack.env` is excluded from the Docker build context. Before
building, both image workflows reject credential-like values in
`.env.production` but otherwise keep this sanitized Production template
unchanged. The resulting image therefore retains Production-safe defaults such
as `LOG_STACK=daily` and `LOG_LEVEL=info`; Portainer overrides only the values
explicitly supplied by the stack environment or Compose service definition.

Previously committed values remain in Git history. Rotate any application key,
API key, cookie key, database password, Solr password, DataCite password,
F-UJI password, or mail password from those files that was ever live, then
update the corresponding Portainer stack variables. Known dummy and test
values do not require rotation. History rewriting is not a substitute for
credential rotation.

Plan the Laravel `APP_KEY` rotation separately. Changing it without a
transition can invalidate encrypted cookies and make application-encrypted
values unreadable. Audit encrypted data first and use Laravel's previous-key
support during the transition.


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
See [curation mail queue](local-development.md#curation-mail-queue) for the atomic
audit guarantee and draining pending jobs from earlier issue-409 builds.

## ELMO cache refresh worker

The `elmo-cache-refresh` service runs from the same pinned application image as
`queue`, using the dedicated persistent `elmo` connection and
`elmo-cache-refresh` queue. The defaults are `https://env.rz-vm182.gfz.de/elmo` and
`https://env.rz-vm182.gfz.de/elmo-msl`; Stage also uses `APP_ENV=production`, so target URLs come from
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
