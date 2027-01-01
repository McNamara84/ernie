# Pre-Release Testing of ERNIE

This guide contains the smoke test after a stage deployment and the full
release regression test of an isolated `main` candidate before a Production
deployment. Stage follows `dev` and may show the next minor release. For targeted testing
of a merged pull request, use
[`post-merge-testing.md`](post-merge-testing.md) instead.

> **Important:** Before starting a test run, create a local copy of this file
> and fill in only that copy, for example
> `pre-release-testing-2026-07-17-release-1.2.0.md`. Completed test runs are not
> maintained in this repository.

## Process

For a DataCite profile release, run the focused PHP and RDF checks from the development guide followed by `npm run check:backend`, `npm run check:frontend` and the schema catalogue and documentation Playwright specs. Verify the public v2 manifest, cached GET/HEAD responses, both schemas and the context. Import the release example, edit a supported field and re-download each format with `revision=v2`. Confirm that the fixed v1 URL and the unversioned context alias still have the v1 checksum. The catalogue recommendation is controlled by `datacite.schemas.recommended_revision`. [Development commands](local-development.md) · [Profile guide](datacite-profile.md)

1. Read the general information and prepare the test run.
2. After every stage deployment, run the smoke test in section 2.
3. Before a Production deployment, prepare the exact `main` candidate using
   [Release Candidate Testing](release-candidate-testing.md), then run both the
   smoke test and the full release regression in section 3 on that stack.
4. The tester makes a recommendation; the final go/no-go decision is made by
   Product Owner Tanja ([anti@gfz.de](mailto:anti@gfz.de)).

---

## 1. General Information About Manual Testing of ERNIE

### 1.1 Purpose and Scope

Manual testing complements the automated tests. It verifies from a user's
perspective that the deployed test version is usable, that critical
workflows function, and that no visible regressions have been introduced.

This guide covers the following perspectives:

- unauthenticated users
- curator
- administrator
- public landing pages and portal

The **Group Leader** and **Beginner** roles are not part of the regular manual
regression. Their role-specific permissions and restrictions are therefore not
fully covered by manual testing.

### 1.2 Test Types

| Test type               | Purpose                                                          | When                               | Target            |
| ----------------------- | ---------------------------------------------------------------- | ---------------------------------- | ----------------- |
| Smoke test              | Confirm critical basic functions and a successful deployment     | After every stage deployment       | 10–15 minutes     |
| Release regression test | Test all visible and enabled areas with representative workflows | Before every production deployment | Approx. 3–4 hours |

### 1.3 Responsibilities and Approval

- The tester performs the agreed test, documents deviations, and makes a
  release recommendation.

- The final go/no-go decision is made by Product Owner Tanja
  ([anti@gfz.de](mailto:anti@gfz.de)).

- Developers answer functional or technical questions and analyse reported
  defects.

### 1.4 Test Environment, Accounts, and Credentials

- For `dev` and synchronized fixes, test Stage at <https://ernie.rz-vm182.gfz.de/>.
- For a Production release, test the isolated `main` candidate at the URL recorded
  by [Release Candidate Testing](release-candidate-testing.md), normally
  <http://localhost:8181/>. Record its full SHA and three image digests.
- Select one environment for a test run and record its URL before starting.
  In the checklists below, "stage" means that selected test environment. Use its
  recorded URL for every browser step. Never perform these tests on Production.
- Candidate stacks disable host metrics and live integrations by default. Record
  those checks as N/A or BLOCKED with a reason; do not enable live credentials to
  make a test pass. Stage testing cannot replace testing the `main` images.

- Dedicated administrator and curator test accounts are used.

- Never copy credentials into this file, screenshots, backlog items, or chat
  messages.

- Verify the role and environment before testing. Stop immediately if
  unexpected real production data or the wrong domain is shown.

### 1.5 Test Data and Permitted Actions

Stage may be modified for complete testing. The following rules apply:

- Use synthetic data only. Do not upload personal, confidential, or production
  research data.

- Clearly label every created resource, user, and configuration with
  `MANUAL-TEST-<date>-<initials>`, for example
  `MANUAL-TEST-20260717-AB`.

- Delete locally created stage data after the test or restore the initial
  state. Record externally created test DOIs and test IGSNs in the test log,
  even if they cannot be removed.

- User administration, email delivery, imports, exports, database dumps,
  thesaurus updates, and other actions visible on stage may be performed using
  test data.

- **Logs must not be deleted, either individually or in bulk.** Developers
  require them for troubleshooting.

### 1.6 DataCite Test Mode

Stage is expected to use `DATACITE_TEST_MODE=true`. DOI and IGSN registrations
may therefore be tested completely, but they must be clearly identifiable as
test registrations.

Before every registration:

- [ ] The dialog displays a DataCite test mode notice.

- [ ] The DOI or IGSN and title use the current `MANUAL-TEST` identifier.

- [ ] If the test mode notice is missing or production registration is suspected:
      do not confirm, take a screenshot, and block the test.

### 1.7 Browser and Device Coverage

| Scope              | Browser and viewport                                                     |
| ------------------ | ------------------------------------------------------------------------ |
| Every smoke test   | Current Chrome, desktop                                                  |
| Release regression | Full run in current Chrome; short Firefox cross-check; mobile smoke test |

Disable browser extensions, translation features, and ad blockers where
possible. For browser-specific issues, also test in a private window without
extensions.

### 1.8 Status and Evidence

Mark a checkbox only after the step has been performed and the described
result has occurred.

For deviations, add the following directly below the affected step:

```text
Status: FAIL | BLOCKED | N/A
Backlog Item:
Actual result:
Evidence:
```

Status definitions:

- **PASS:** Executed; the expected result was achieved.
- **FAIL:** Executed; the expected result was not achieved.
- **BLOCKED:** Cannot be executed because a prerequisite is missing or another
  defect blocks the workflow.
- **N/A:** Intentionally not applicable to this deployment; a reason is
  required.

### 1.9 Reporting Defects

Create one separate backlog item for each problem according to the internal
cheat sheet **“Creating Backlog Items”**. The title should briefly identify the
affected module and observed problem.

Document at least:

1. Environment, deployment/version, date, and time
2. Role used and test data identifier
3. Browser, browser version, and operating system
4. Unambiguous steps to reproduce
5. Expected and actual result
6. Frequency: always, often, intermittent, or once
7. Screenshot or short video without credentials or confidential data
8. Visible error message; only reference logs or coordinate with developers,
   and never delete them

### 1.10 Severity and Stop Criteria

| Severity | Meaning                                                                                       | Response                                            |
| -------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Blocker  | Login, a page, or a critical workflow is unusable; data loss or production impact is possible | Stop the run and notify development immediately     |
| Critical | A core function is incorrect, or registration or saving fails                                 | Stop the affected area; do not recommend release    |
| Major    | A function is defective, but a reasonable workaround exists                                   | Create a backlog item and document the release risk |
| Minor    | Visual, copy, or usability issue without data risk                                            | Create a backlog item and continue testing          |

Stop immediately if:

- the wrong domain or suspected production environment is shown; DataCite test
  mode is missing before registration; real or confidential data is accessed
  unintentionally; data outside the tester's own `MANUAL-TEST` data is lost; or
  repeated server errors make further results unreliable.

---

## 2. Smoke Test (Approx. 10–15 Minutes, After Every Deployment)

### 2.1 Test Run Header

| Field                    | Entry          |
| ------------------------ | -------------- |
| Reason                   |                |
| PR, full commit SHA, version |             |
| Image digests / verification report |        |
| Deployment completed at  |                |
| Test date and start time |                |
| Tester                   |                |
| Browser and version      |                |
| Operating system         |                |
| Test data identifier     | `MANUAL-TEST-` |

### 2.2 Preparation

- [ ] The selected test URL, deployment SHA, and intended version have been confirmed by
      development.

- [ ] A current Chrome desktop window is open; old ERNIE tabs are closed.

- [ ] The curator test account and synthetic test data are available.

- [ ] Record `PUBLIC_HOME_ENABLED`, `PUBLIC_FIND_ENABLED`,
      `PUBLIC_COMMUNITIES_ENABLED`, and `PUBLIC_COMMUNITY_DESCRIPTION_ENABLED`
      for this deployment. Stage enables all four pages by default. Production
      defaults only `PUBLIC_HOME_ENABLED` to `false`. Enable the relevant
      switch before testing an ERNIE page's content, and redeploy after changes.

### 2.3 Public Availability

- [ ] With `PUBLIC_HOME_ENABLED=true`, `/` returns the ERNIE homepage, including the welcome text,
      ELMO news, Submit Metadata link, DOI search, 25 science-topic hexagons,
      and all three service/guide/external-link groups. Check desktop and mobile.

- [ ] A topic opens `/doi-search?topic=...`; its label is visible in the filters,
      can be removed, and remains selected during search and map interactions.
      Scientific Drilling filters the SDDB community. Keyboard focus reveals
      topic labels, and touch devices show them without requiring a first tap.

- [ ] With `PUBLIC_HOME_ENABLED=false`, GET and HEAD on `/` return HTTP 302
      with exactly `Location: https://gfz-data-services.gfz.de/`, also for
      `/?utm_source=portal`. The destination returns HTTP 200. From `/doi-search`,
      **Home** opens that exact address in the same tab on desktop and mobile.
      With `true`, the menu opens the local ERNIE homepage. Check `/web/` and ELMO
      reach their respective applications.

- [ ] On Production, GET requests for `/portal`, `/portal/` and all their
      subpaths return HTTP 301 with exactly
      `Location: https://dataservices.gfz.de/doi-search`. `/igsn-new`,
      `/igsn-new/` and all their subpaths similarly redirect to
      `https://dataservices.gfz.de/igsn-search`. Old query parameters and
      subpaths are discarded, including `/portal/index.php?q=granite` and
      `/igsn-new/portal/results?page=2`. The targets return HTTP 200 without a
      redirect loop. Similar paths such as `/portals` and `/igsn-newer` are not
      captured. Use GET with `curl -D - -o /dev/null` rather than HEAD (`curl -I`).

- [ ] The recorded test URL opens without certificate, gateway, server,
      or blank-page errors.

- [ ] The login page renders completely; logo, email, password, and `Log in` are
      visible.

- [ ] `/doi-search` and `/igsn-search` open publicly, show results or a
      plausible empty state, and respond to a search.

### 2.4 Login and Navigation

- [ ] Logging in with the curator test account leads to the `Dashboard`; no
      unexpected error appears.

- [ ] Dashboard metrics and recent resources render without a persistent loading
      state.

- [ ] The navigation opens `Data Editor`, `Resources List`, `IGSNs List`,
      `IGSN Portal`, `Documentation`, and `Changelog`; `IGSNs List` appears
      immediately before `IGSN Portal`.

- [ ] `IGSN Editor` remains visibly disabled while that function has not been
      released.

### 2.5 Critical Curator Workflow

- [ ] A valid synthetic XML file is accepted on the dashboard and a successful
      upload is confirmed.

- [ ] `Open in editor` opens the `Data Editor`; at least DOI/identifier, title,
      publication year, resource type, and creator are populated plausibly.

- [ ] The current `MANUAL-TEST` identifier was added to the title and `Save to
database` saves without a server or validation error.

- [ ] The saved resource appears in `Resources` and can be found using search or
      filters.

- [ ] The resource can be reopened in the editor, a small change can be saved, and
      the updated resource can then be found in `Resources`.

- [ ] The landing page configuration for the test resource opens and a preview
      shows at least title, identifier, creator, and licence.

### 2.6 Completion

- [ ] Logout returns to the login page; a protected page cannot be accessed
      afterwards without logging in again.

- [ ] The resource and landing page configuration created during the smoke test
      have been deleted or clearly recorded for the subsequent regression.

| Completion field | Entry                 |
| ---------------- | --------------------- |
| End time         |                       |
| Result           | PASS / FAIL / BLOCKED |
| Backlog items    |                       |
| Notes            |                       |

**Approval rule:** A smoke test succeeds only if the complete critical workflow
passes. For `FAIL` or `BLOCKED`, do not make any further approval recommendation
until the cause has been assessed.

---

## 3. Release Regression Test (Before Production Deployment)

Start the release regression test only after a successful smoke test. Test all
modules that are visible and enabled on stage. Mark unavailable or intentionally
disabled functions as `N/A` and provide a reason.

### 3.1 Test Run Header and Entry Criteria

| Field                  | Entry                   |
| ---------------------- | ----------------------- |
| Release/version        |                         |
| Candidate SHA and image digests |                  |
| Candidate URL and verification report |            |
| Commit or tag          |                         |
| Included pull requests |                         |
| Deployment time        |                         |
| Test date              |                         |
| Tester                 |                         |
| Chrome version         |                         |
| Firefox version        |                         |
| Operating system       |                         |
| Test data identifier   | `MANUAL-TEST-`          |
| Previous smoke test    | PASS / Link or filename |

- [ ] Development has confirmed that the complete release candidate is deployed
      to the selected test environment.

- [ ] Known limitations, changed features, and acceptance criteria have been
      provided.

- [ ] The administrator and curator test accounts work; Group Leader and Beginner
      are recorded as not manually covered.

- [ ] The test data identifier is unique and has been entered in the test run
      header.

### 3.2 Public Pages

- [ ] The home/login page, `About`, and `Legal Notice` open directly by URL
      without errors.

- [ ] Header and footer links lead to the expected destinations; external links
      open safely without losing the ERNIE state.

- [ ] A known public landing page opens directly and does not request
      authentication.

### 3.3 Authentication, Session, and Access Control

Run with both test roles where applicable.

- [ ] Guests cannot read `/changelog` or `/api/changelog`. The public footer
      shows the version as text without a Changelog link.
- [ ] A signed-in user can open Changelog from the active left sidebar and the
      footer, with or without a verified email address. Test all internal roles,
      including an account created through the invitation or `add-user` flow.
      `/api/changelog` loads successfully with the same session. The newest
      release is expanded alone by default; other releases can be opened and
      closed using mouse or keyboard.
- [ ] The right-side version list shows large labeled buttons and the Major,
      Minor, and Patch color legend. Mobile users can open the version menu.
      Direct `#v...` links select the requested release.
- [ ] Changelog entries with related GitHub issues or pull requests show every
      expected reference; each link opens the correct GitHub page safely in a
      new tab.


- [ ] An incorrect password displays an understandable error and does not log the
      user in.

- [ ] Valid login leads to the dashboard and persists across navigation and page
      reloads.

- [ ] Direct access to a protected URL without a session leads to the login page.

- [ ] The curator does not see administrator navigation and is denied access when
      opening administrator URLs directly.

- [ ] Logout ends the session; using the browser Back button does not expose
      protected content that can still be used.

### 3.4 Dashboard and Uploads

Run as curator.

- [ ] The dashboard shows plausible metrics, drafts, and recently edited resources
      without contradictory counts.

- [ ] A valid DataCite XML file uploads successfully and is transferred correctly
      to the editor.

- [ ] An invalid XML file produces an understandable error; the page remains
      usable and no resource is saved.

- [ ] A valid DataCite JSON file is imported; core fields match the file contents.

- [ ] A valid IGSN CSV file starts the intended IGSN workflow and reports success
      or row-specific errors clearly.

- [ ] During a multi-batch IGSN import, pause after a batch, reload the dashboard
      and resume. Check that the final count matches the input and each IGSN
      appears once. Compare editor response times and CPU usage with the
      [Stage performance checks](production-runtime-performance.md#igsn-csv-imports).

- [ ] Drag-and-drop and file selection behave consistently; invalid file types are
      rejected.

Suitable synthetic source files are available under
[`tests/pest/dataset-examples`](../tests/pest/dataset-examples) and
[`tests/playwright/fixtures`](../tests/playwright/fixtures). Always make
identifiers and titles unique before saving.

### 3.5 Data Editor – Basic Behaviour

Run as curator using a new test resource.

- [ ] The empty editor loads completely; accordions, status indicators, and
      buttons respond without visible JavaScript errors.

- [ ] The global application footer stays hidden while an existing Resource is
      loading and in the ready Data Editor. The editor action bar remains fully
      usable, while `Changelog` remains available from the sidebar.

- [ ] In a Resource with several contributors, the action bar covers no field or
      button. Pressing Tab through the form keeps every focused field above it.

- [ ] Required fields are clearly identified; saving is prevented while required
      data is incomplete and the messages lead to the affected fields.

- [ ] A draft with incomplete data can be saved and reopened later when the UI
      offers that action.

- [ ] `Save Draft` keeps the current resource in the editor. A newly saved
      draft gets an `/editor?resourceId=...` URL that reopens the same draft
      after a page reload; saving it again updates that resource. Navigating
      to the Resources List and using Back reloads the saved metadata before
      the editor becomes usable again.

- [ ] An unpublished record shows exactly `Save Draft`, `Validate`, `Publish DOI and landing page`,
      and `Preview LP`; a published record shows exactly `Update DataCite metadata` and
      `Show LP`. While a resource is in Review, `Save Draft` is called `Save Changes`.

- [ ] A resource in Review stays in Review after `Save Changes`, `Validate` and
      `Preview LP`. Turning off `Resource in review` in landing page setup sets it
      to Draft, also with a DOI, and `Validate` keeps that Draft.

- [ ] `Validate` saves complete required data locally, keeps the editor open, and
      does not send a DataCite request.

- [ ] Cancelling the `Register` or `Update Metadata` confirmation performs no
      action-specific save and no DataCite write.

- [ ] Confirmed registration without a landing page saves once, opens landing-page
      setup, and sends the DataCite request only after setup succeeds. Cancelling
      setup leaves the validated local save and sends nothing to DataCite.

- [ ] A new test DOI registration shows the DOI and the published Resource + IGSN
      total, redirects after five seconds, and suppresses confetti when reduced
      motion is enabled. A metadata update does not show this celebration.

- [ ] Double-clicking or confirming again while saving does not create a
      duplicate.

- [ ] Reloading or navigating back with unsaved changes warns appropriately or
      behaves according to the documented application behaviour.

### 3.6 Data Editor – Metadata Sections

Edit at least the following sections in a representative resource, save, and
verify them after reopening:

- [ ] Resource information: DOI/identifier, publication year, resource type,
      language, version, and main title.

- [ ] Titles: main title and one additional title type; order and language are
      preserved.

- [ ] Licences: select at least one SPDX licence; link and label are plausible.

- [ ] Creators: add, edit, remove, and reorder a person using drag-and-drop.

- [ ] Create an institutional creator and select a ROR affiliation.

- [ ] Enter an ORCID in valid format; invalid format is rejected. Where available,
      test ORCID search or auto-fill.

- [ ] Mark a creator as contact person and save contact details.

- [ ] Contributors: add at least two different roles, change the order, and remove
      one entry.

- [ ] Open the CSV import dialog for creators or contributors; the example file
      can be downloaded and a valid file imported.

- [ ] Descriptions: save an abstract and one additional description type;
      character count and validation respond plausibly.

- [ ] Add free keywords, test duplicate handling, and remove one keyword.

- [ ] Search controlled vocabularies and select and remove at least one visible
      term path.

- [ ] Search and select an MSL laboratory, instrument, or other enabled domain
      vocabulary; loading and error states are understandable.

- [ ] Enter spatial coverage using a point; valid latitude and longitude are
      accepted.

- [ ] Enter spatial coverage using a bounding box or polygon; invalid coordinates
      and incorrect min/max order are rejected.

- [ ] Enter temporal coverage and at least one date with a date type; single value
      and range render correctly.

- [ ] Choose `Add Related Work`; confirm that the complete card, including Citation
      Label, appears immediately and remains populated after collapsing and reopening
      the section. Confirm that a second empty card cannot be added and that an empty
      card is omitted after saving and reloading.

- [ ] With the editor at 988 × 676 CSS pixels, enter two different Handles with
      two-line Citation Labels. Scroll to the top of the first card. Both cards
      and their controls should be fully visible. A longer label scrolls in its
      field and can be enlarged vertically.

- [ ] Enter related work using a DOI and URL, then leave the Identifier field. Confirm
      type detection, the link icon beside the identifier, and best-effort Citation Label resolution
      (URL labels require an exact cached URL). Confirm that a manually entered label
      is not overwritten and that no `Did you mean ... instead?` relation prompt is
      shown.

- [ ] Save a funding reference with funder, identifier, award number, and title;
      lookup suggestions are plausible.

- [ ] After reopening, values, order, special characters, and line breaks match
      the saved inputs.

### 3.7 Resource Management

- [ ] `Resources` loads the table or list, counts, and status indicators without a
      persistent spinner.

- [ ] With the browser language set to German, dates appear as `2026-12-25`, times as
      `10:54`, and numbers as `5,669` in `/resources`, `/tracking`, `/users`, and the
      Data Editor Settings. Date fields drawn by the browser itself are an exception.

- [ ] Search finds the current `MANUAL-TEST` resource by title and identifier; a
      search with no match shows a meaningful empty state.

- [ ] Filters can be applied individually and in combination and can be reset
      completely.

- [ ] Sorting, pagination, or loading more works and does not unexpectedly lose
      active filters.

- [ ] Single and multiple selection show appropriate bulk actions; selection state
      and count agree.

- [ ] DataCite XML, DataCite JSON, and JSON-LD for a test resource export
      successfully; files are not empty and contain the expected identifier and
      title.

- [ ] Opening in the editor uses the selected resource and does not produce a
      browser-blocked-tab message.

- [ ] A non-registered resource created only for this test can be deleted after
      confirmation; cancelling preserves it.

### 3.8 Landing Page Configuration and Preview

- [ ] The landing page dialog for a test resource opens and shows appropriate
      template, domain, and download options.

- [ ] A valid download URL or enabled alternative is saved; an invalid URL
      produces an understandable message.

- [ ] `Create Preview` or `Update` saves the configuration without a duplicate and
      provides a preview.

- [ ] `Preview` opens a new page or tab and correctly shows title, DOI/identifier,
      creators, abstract, licence, and download area.

- [ ] ISO/TR 19115-4 JSON (Preview) downloads beside XML on eligible resource
  landing pages after redeployment without separate activation, validates against
  the pinned schema, and is absent for IGSNs and Physical Objects. Check preview
  dialogs, mobile layout and dark mode.
- [ ] DataCite XML, JSON, and JSON-LD actions, plus ISO XML and JSON for eligible
      resources, show the same registration notice in both session-based and
      tokenized review previews without navigating away; the corresponding actions
      on a published page still download their metadata.

- [ ] Available optional metadata such as contributors, keywords, funding,
      spatial map, temporal coverage, and related work render correctly.

- [ ] ORCID, ROR, licence, DOI, and download links point to plausible destinations
      and open as intended.

- [ ] Enabling `No data available for automatic download` replaces the download
      area in preview and on the public landing page with the exact request
      heading from issue #1280 while saved download URLs remain hidden.

- [ ] The data request form validates required fields and sends to every designated
      contact person with exactly one copy to the configured data publication
      team; without contact persons, it sends directly to that team.

- [ ] Disabling the option restores the previously saved download actions.

- [ ] Rendering works in light and dark mode; long titles, many creators, and
      missing optional sections do not break the layout.

### 3.9 DOI Registration in Test Mode

- [ ] A resource without the required landing page cannot be registered
      accidentally and displays a helpful reason.

- [ ] The registration dialog clearly shows DataCite test mode, identifier, target
      status, and affected resource.

- [ ] Cancelling closes the dialog without changing status or data.

- [ ] Registration of a complete `MANUAL-TEST` resource succeeds; status and list
      update without a manual hard reload.

- [ ] Metadata for a DOI already registered in the test system can be updated
      after a change.

- [ ] Errors from the external service are displayed clearly and do not produce a
      false success status.

- [ ] A preassigned DOI with an unpublished page cannot be updated by editor,
      assistant, URL maintenance or resource batch actions, even when remotely
      registered or findable. Local changes survive the blocked synchronization.
- [ ] Explicit publication preserves the DOI, releases the page before DataCite,
      and resolves `/datasets/{id}` publicly before and after assignment.
- [ ] Missing/draft remote records block ordinary updates; registered records
      remain registered. `force` only overrides transient ORCID warnings.
- [ ] A lost creation response leaves a durable pending warning after reload.
      Retry verifies the earlier attempt and never sends another create. The page
      remains public, while embargoed downloads remain blocked.
- [ ] A changed queued repository or approved IGSN metadata prevents publication.
      Pending outcomes are absent from successful-registration counters.

### 3.10 Portal and Public Discovery

- [ ] Disable each public-page switch independently and redeploy. Its route
      redirects to the corresponding [TYPO3 target](production-container-deployment.md#public-page-routing-and-feature-switches)
      both on direct visits and when following an ERNIE navigation link, for
      guests and signed-in users. The other three routes keep their configured
      behavior and both search portals remain available. Restore the intended
      switch values before continuing the content checks.

- [ ] `Find → Communities` opens `https://gfz-data-services.gfz.de/find/data-centres`
      on desktop and mobile. The homepage and Find overview link to the local
      `/communities` catalogue. Every tile opens
      `/doi-search` with exactly its community selected; GEOFON Events and
      GEOFON Networks remain separate. Compare the catalogue with the portal's
      published DOI community facet.

- [ ] `/communities/description` starts with collapsed descriptions. Keyboard
      users can open several panels independently. An individual Direct link
      opens and focuses its heading after reload and browser Back/Forward. Check
      logos, visible labels, focus indicators, and text at narrow widths, enlarged
      font sizes, and in both light and dark themes.

- [ ] The portal opens without login and shows result count, result list, and map
      or an understandable empty state.

- [ ] Free-text search returns matching results and can be cleared.

- [ ] Visible filters for community, resource type, keyword, thesaurus, time,
      and geography work individually and in combination.

- [ ] In both DOI and IGSN portals, enter a range under `Publication Year`, then
      only one of the two years. The list, result count, map, and the counts of
      the IGSN filters show only records from these years. A reversed range
      shows a message below the fields and does not search.

- [ ] In both portals, choose every order under `Sort by`. The list opens on its
      first page in the chosen order, and the map does not load again. After a
      search for a title, a sample name, or a DOI, the best match comes first
      with `Relevance`. `Relevance` is not offered without a search text.

- [ ] Copy the link of a sorted list with a range of publication years into a
      private window: it shows the same records in the same order. `Clear all
      filters` removes the years and keeps the order.

- [ ] In both DOI and IGSN portals, opening `Community` once displays the
      alphabetically ordered checkbox list and resource counts directly. Verify
      its inline search, multiple selection, and removable selection chips on a
      desktop and a narrow mobile viewport without a nested popover or inner
      scroll area.

- [ ] The URL and browser navigation preserve or reconstruct filter state
      appropriately.

- [ ] List and map interactions refer to the same resource; clusters and markers
      respond plausibly.

- [ ] If results have no position or cover the whole globe, a note on the map
      names their number, for example `17 of 19 results have no position or cover
      the whole globe`. The note follows the filters, does not change when you only
      move the map with `Filter by map area` off, and does not cover the legend or
      the map attribution on a narrow mobile viewport.

- [ ] A single Resource with a bounding box, polygon, or line has a normal marker
      at every zoom level, never a circle with the number 1. Its popup opens the
      intended record, and the outline appears in addition when you zoom in.

- [ ] Repeatedly clicking the same cluster increases the map zoom on every click
      until the maximum is reached; large boxes or polygons must not send the map
      back to a country or world view. Verify this with the Spitzbergen cluster
      from issue 1263, or an equivalent cluster of overlapping geometries.

- [ ] While `Updating map...` is visible, markers from the previous response do
      not react to clicks. At maximum zoom, colocated records open as a spread
      and an accessible list; lists with more than 50 records are paginated and
      every visible landing-page link opens the intended record.

- [ ] `/doi-search` continues to color markers, shapes, clusters, and the legend
      by Resource Type.

- [ ] `/igsn-search` colors markers, shapes, clusters, and the legend by the
      top-level Material category; mixed cluster segments add up to the displayed
      location count.

- [ ] IGSN map details show exact Material and Sample Type values instead of a
      redundant Physical Object badge. Not applicable, missing, and unrecognized
      Material values remain visibly and textually distinct.

- [ ] A search result opens the correct public landing page.

#### 3.10.1 Legacy resource creator and MSL regression

- [ ] Check the following migrated records using their stored metadata; no
      legacy backfill command or access to the old databases is required.

- [ ] Resource `10.5880/gfz.1.4.2021.008` shows and exports `Philipp S. Sommer`,
      while `10.5880/gfz.1.4.2021.005` continues to show and export `Philipp
      Sommer`; both retain the same ORCID identity.

- [ ] Resource `10.5880/fidgeo.2024.038` displays and can be found by all six
      legacy MSL terms: `lava flow`, `volcano`, `magmatic process`, `tectonic
      uplift`, `tectonic setting > intraplate tectonic setting`, and `volcanic
      features`.

- [ ] The legacy `EPOS WP16 ...` scheme names remain traceable in stored and
      exported metadata, no synthetic current-MSL URI is emitted, and a missing
      legacy source URI remains empty.


### 3.11 IGSN List, Portal, and Registration

- [ ] `IGSNs List` loads count, status, table, and filters without errors.

- [ ] Search, filters, sorting, selection, and reset work as they do for data
      resources.

- [ ] A valid parent and child CSV can be imported in the intended order;
      hierarchy relationships render plausibly.

- [ ] Invalid or incomplete CSV rows report the row and cause without damaging
      existing valid data.

- [ ] Legacy import actions are absent from Resources and IGSNs, including for
      Admins and Group Leaders. Regular CSV/XML/JSON uploads still work.

- [ ] JSON and JSON-LD exports of a test IGSN contain the expected identifier and
      core data.

- [ ] The IGSN registration dialog shows test mode and registration updates the
      visible status.

- [ ] `Rows per page` offers 1000. On a disposable test result set, the table-header
      checkbox selects every row on the current page, the displayed count is exact,
      and changing page, filter, sort, or page size clears the page-scoped selection.

- [ ] As an administrator, bulk deletion rejects a mixed or invalid disposable
      selection without deleting any valid member. Confirm a successful bulk delete
      only for synthetic IGSNs created for this test; never delete existing stage or
      production samples.

- [ ] In DataCite Test mode, `Register Selected` returns promptly and opens persistent
      progress with registered, updated, failed, cancelled, and remaining counters.
      Close the dialog, reload `/igsns`, and reopen the same run with `View registration
  progress`; the queue continues independently of the browser.

- [ ] Request cancellation between items and verify remaining items become cancelled.
      For one controlled test failure, resolve its cause and use `Retry failed`; already
      successful items must not be sent again.

- [ ] `IGSN Editor` remains disabled unless it has explicitly been enabled for the
      release.

#### 3.11.1 Stored IGSN metadata

- [ ] On a representative migrated ICDP landing page, verify Related Work, unbroken Funding Agency,
      all Operators, Geological Age, Rock Type, Classification Comments, Request,
      Requested by, release/sampling/collection dates, Methods, Drilling ranges,
      launch/navigation metadata, repositories, image, and sampling location.

- [ ] Confirm that the DataCite JSON export contains the root publication as `Cites`,
      the funding reference, approved dates, Project Leader, and alternate identifiers;
      Total Length is not exported as `sizes` and supplemental `IsCitedBy` is absent.

### 3.12 Personal Settings

Test with curator and administrator.

- [ ] The profile page shows the correct test name, email, and role.

- [ ] A harmless profile change can be saved and then restored to its original
      value.

- [ ] The password page validates an incorrect current password and mismatched new
      passwords. Change the actual test password only after coordination and then
      update it securely.

- [ ] Appearance supports light, dark, and system modes; the selection persists
      after reload.

- [ ] The font-size toggle works with mouse and keyboard, enlarges the display, and
      persists.

### 3.13 Administrator Navigation and Workspace

Run as administrator.

- [ ] Switching between the Curation and Administration workspaces shows the
      appropriate navigation groups.

- [ ] The administrator sees `Users`, `Editor Settings`, `Landing Pages`,
      `Assistance`, `Assessment`, `Database`, `Statistics`, and `Logs` where those
      modules are enabled on stage; no `Legacy` section is present.

- [ ] Switching between administration and curation pages does not unexpectedly
      lose the session or workspace state.

### 3.14 User Management

Modify only purpose-created `MANUAL-TEST` users.

- [ ] The user list loads; search and visible filters work.

- [ ] A temporary test user with a test address can be created; validation
      prevents invalid or duplicate data.

- [ ] The welcome or password email reaches the intended test address and contains
      a working link that is not documented publicly.

- [ ] The role of a temporary user can be changed within the permitted range;
      visible badge and permissions update.

- [ ] The temporary user can be deactivated and reactivated; login behaviour
      matches the status.

- [ ] Password reset and guided-tour assignment show confirmation and affect only
      the selected test user.

- [ ] Temporary users and sent test invitations are recorded for cleanup and are
      removed where the UI permits.

### 3.15 Editor Settings and External Vocabularies

- [ ] Editor Settings loads all visible cards and current values.

- [ ] All Editor Settings cards start collapsed on a new visit and full reload.
      Multiple cards, including all three Contributor Roles cards, stay open
      independently. Every card heading offers the appropriate actions to expand
      or collapse all cards. These actions preserve unsaved values, and saving
      preserves the open cards. Keyboard focus returns to the same card heading
      after a bulk action.

- [ ] A clearly labelled temporary setting, domain, or community can be created,
      selected in the editor, and then removed.

- [ ] Contributor roles and licence/resource-type mappings can be viewed, and a
      reversible test change persists after reload.

- [ ] Status checks for visible thesauri and PID services return an understandable
      result.

- [ ] An agreed test update shows progress, success, or failure and updates the
      version or timestamp plausibly.

- [ ] All reversible configuration changes have been restored to their original
      values.

### 3.16 Landing Page Templates

- [ ] The landing page template list loads previews, status, and actions.

- [ ] A `MANUAL-TEST` template can be created or cloned, edited, and saved.

- [ ] The built-in copy templates are named `Templates Resources` and
      `Templates IGSN` throughout template management and landing-page setup.

- [ ] `GFZ German Research Centre for Geosciences` and at least one other
      community can each be selected for both a custom Resource template and a
      custom IGSN template; the two assignment slots remain independent.

- [ ] One custom template can serve multiple communities, while another custom
      template of the same type can remain assigned to none.

- [ ] Removing a community from a custom Resource or IGSN template immediately
      restores `Templates Resources` or `Templates IGSN`, respectively, without
      changing the other template type's assignment.

- [ ] Logo upload accepts a valid image and clearly rejects an invalid file type.

- [ ] A GFZ Physical Object without an explicit template override inherits the
      custom IGSN template and displays its uploaded header logo.

- [ ] The test template can be selected in the landing page dialog and changes the
      preview as expected.

- [ ] In a cloned Resource template, Files and Location can each be moved to the
      opposite column and remain there after saving and reopening the editor.

- [ ] The Resource template editor offers no IGSN-only modules. Description,
      people, funding, keyword, and metadata-download modules remain grouped in
      the existing shared metadata card when assigned to either column.

- [ ] A Resource template column can be emptied by moving all of its modules to
      the other column; preview and an already published landing page both adopt
      the saved layout after refresh.

- [ ] The built-in `Templates IGSN` layout shows General, Sample Family,
      Repositories, Map, Related Work, Download Metadata, Dates, and Cite This
      Resource on the left; Version Notice, Contributors, Authors, Location,
      Acquisition, and Funding References on the right; all remaining cards are
      listed under `Hidden cards`.

- [ ] In a cloned IGSN template, cards can be reordered and moved among both
      columns and `Hidden cards` by drag and drop. Hide and both Show actions also
      work by keyboard, persist after saving and reopening, and Version Notice can
      move left or right but cannot be hidden.

- [ ] In a cloned IGSN template, turning off `Show N/A for missing values` under
      `Metadata fields` removes fields without a value, and cards without any
      value, from the preview and from an already published landing page. Turning
      it on again restores N/A. `Templates IGSN` does not offer the switch.

- [ ] A custom IGSN template that existed before the migration retains its
      visible cards and relative order. Map follows its former combined Location
      position, Version Notice is first on the right, and a formerly disabled
      Drilling card is hidden.

- [ ] IGSN Location and Map render as separate cards when each is placed once on
      the left and once on the right. A single marker starts no closer than Leaflet
      zoom 2 but can be zoomed manually; neither narrow cards nor long metadata
      cause horizontal page overflow on desktop or mobile.

- [ ] Sample Family and the hierarchy of the IGSN list show the cores of a borehole
      by depth, and samples without a depth by name (2 before 10).

- [ ] Sample Family uses normal body text, initially expands only the ancestors
      of the current sample, and lets every parent be collapsed and expanded by
      mouse and keyboard. Its resize handle respects the first-row minimum and
      content maximum, creates no blank area, and moves the following card in the
      normal document flow.

- [ ] The IGSN Hero and every available citation style display and copy the full
      canonical `https://doi.org/<DOI>` value, while General and Sample Family
      continue to show the short IGSN handle.

- [ ] Cancelling preserves the template; confirmed deletion removes only the
      `MANUAL-TEST` template.

- [ ] The temporary GFZ Resource and IGSN assignments are restored to their
      matching copy templates before deleting the `MANUAL-TEST` templates.

### 3.17 Assistance and Assessment

If a module is not configured or intentionally disabled, record `N/A` and a
reason.

- [ ] `Assistance` loads pending tasks and counts consistently.

- [ ] Entering a bare DOI or the equivalent `https://doi.org/...` URL filters
      both Assistance views to exact, case-insensitive matches only; applying the
      filter resets result pagination and clearing it restores the full lists.

- [ ] The Assistance Community dropdown contains only communities affected by
      pending suggestions. Combining DOI and Community uses AND semantics, and
      the displayed task counts and pagination match the filtered suggestions.

- [ ] An ORCID or ROR suggestion that would also update the filtered resource via
      a shared person or institution remains visible and is clearly marked as an
      indirect match.

- [ ] A synthetic suggestion can be opened, reviewed, accepted, or rejected; the
      resource and counts update appropriately.

- [ ] External suggestion services display loading, success, empty, and error
      states clearly.

- [ ] The Stage or Production Portainer stack contains a healthy `fuji` service
      and the configured number of running `assessment-queue` workers without
      requiring a Compose profile.

- [ ] `Assessment` loads the summary and resources without a persistent loading
      state.

- [ ] Entering a bare DOI or the equivalent `https://doi.org/...` URL filters
      both Resource and IGSN results exactly; the visible summaries and empty
      states reflect the filter and clearing it restores the unfiltered results.

- [ ] The Assessment Community dropdown contains only communities with completed
      assessments. Combining DOI and Community uses AND semantics without
      changing the scope of `Check` or `Check all` jobs.

- [ ] Draft and Review Resources are excluded from the attention ranking by
      default. Enabling their dedicated switch restores them without changing
      either assessment summary or the IGSN ranking.

- [ ] A Resource with a Curator action links to its Data Editor record.
      `Check Assistant` appears only for Admins and Group Leaders when that
      Resource also has pending suggestions and opens Assistance with the exact
      DOI filter. Curators retain the Data Editor action without receiving a
      forbidden Assistance link; neither action is offered for IGSNs.

- [ ] Both Assessment tables show the letter for the largest raw F-UJI gap (`F`,
      `A`, `I`, or `R`) for usable results; color, accessible name, and tooltip
      consistently communicate the potential increase in the overall FAIR score.

- [ ] Hover and keyboard focus reveal English, positively worded guidance with no
      more than three genuinely score-causal actions in the correct leverage order;
      administrator actions are clearly identified.

- [ ] Resource and IGSN guidance uses distinct wording. A physical sample is never
      asked to add downloads, file sizes, or file formats; inapplicable digital
      F-UJI checks are explained neutrally.

- [ ] After a metadata change newer than the stored assessment, the tooltip first
      asks for reassessment. Complete and unavailable results show the same neutral
      dash but provide distinct accessible explanations.

- [ ] A single test resource and the intended batch run can be assessed. A batch
      run leaves `preparing`, reports a non-zero total for a non-empty scope, and
      increments its processed count; page reloads retain the same run and its
      progress.

- [ ] If the F-UJI service is unavailable, an understandable message appears
      instead of an endless loading indicator or blank page.

#### 3.17.1 Contact Persons

- [ ] As curator and administrator, open **Tools → Contact Persons**. For the
      administrator, the entry remains available in both workspaces.
- [ ] Search by name, email, and ORCID. A matching person keeps all their contact
      variants together, including when changing the page size or page.
- [ ] Copy an email and verify the clipboard contents and success feedback.
      Missing email addresses have no copy action.
- [ ] Follow both resource and IGSN links where available. The visible contact
      filter identifies the selected name and email; results and counts agree
      with that variant. Sorting and paging retain the selection.
- [ ] Remove the contact filter while another filter is active. The other filter
      remains; browser Back restores the previous contact selection.
- [ ] Check the contact table on a narrow screen and operate search, copy, and
      resource links with the keyboard.

### 3.18 Statistics

- [ ] `Statistics` loads all visible metrics, charts, and tables; values, legends,
      and tooltips are plausible.

- [ ] Empty or small datasets do not produce broken charts.

### 3.19 Logs – Read Only

- [ ] `Logs` loads the list, timestamps, levels, and messages without errors.

- [ ] CPU and Memory utilization show plausible percentages for the entire
      Stage VM, not only the application container.

- [ ] `Last 24 hours` and `Last 7 days` switch both charts, use a 0–100 percent
      scale, and retain genuine gaps instead of drawing zero values.

- [ ] The latest sample is no older than three minutes while the scheduler is
      healthy; stopping collection produces a clear stale state without hiding
      the previous history.

- [ ] A newly enabled or restarted collector explains the initial CPU baseline
      instead of displaying a false zero value.

- [ ] Public traffic defaults to `Last 12 weeks`; the 4-, 12-, and 52-week
      controls reload the heatmap without reloading the log table.

- [ ] The traffic heatmap exposes seven weekdays and 24 hourly cells, labels
      the timezone as `Europe/Berlin`, and provides combined, Landing Page, and
      Portal values without implying that the two surface values can be added.

- [ ] Before all 168 weekday/hour slots have data, the panel reports
      `Collecting` and does not show premature quietest/busiest recommendations.

- [ ] A fully observed hour with no visits appears as a valid zero, while an
      hour with a missed availability observation appears as missing and is
      listed in excluded coverage.

- [ ] Signed-in requests and representative browser, search-crawler, social-
      preview, and AI-crawler user agents produce the expected inclusion or
      exclusion without exposing visitor identifiers.

- [ ] Search, filters, sorting, and detail view work where provided.

- [ ] A harmless error intentionally triggered during the test can be correlated
      by time without exposing confidential credentials in the UI.

- [ ] **No delete action has been performed.**

### 3.20 Database Dumps

- [ ] `Database` opens and shows existing dumps, target systems, status, and
      timestamps plausibly.

- [ ] A stage test dump can be started; progress changes cleanly to success or
      displays an understandable error.

- [ ] A successful test dump can be downloaded; the file is not empty and is not
      copied to a public or shared directory.

- [ ] Downloaded dumps are securely removed from the test machine after
      verification.

### 3.21 Documentation and Guided Tours

- [ ] `Documentation` shows the `Getting Started`, `Datasets`, and `Physical
Samples` tabs; content switches without page errors.

- [ ] Section navigation jumps to the correct section and marks the visible
      section.

- [ ] Code examples and internal links are fully readable and lead to the expected
      destination.

- [ ] A guided tour assigned to a temporary user starts, can be operated, closed,
      and completed.

### 3.22 Firefox, Mobile, and Accessibility Cross-Check

In current Firefox:

- [ ] Login, dashboard, resource list, editing an existing resource, saving a
      change, landing page preview, and logout work.

- [ ] Portal search and a public landing page work.

In Chrome using a mobile viewport:

- [ ] Login, main navigation, dashboard, and logout remain fully usable; content
      does not overlap horizontally.

- [ ] Portal search, opening filters, result list, and public landing page are
      usable.

- [ ] Documentation tabs and mobile changelog navigation work.

Basic accessibility in Chrome:

- [ ] Login, navigation, dialogs, and critical form fields can be used with Tab,
      Enter, Space, and Escape.

- [ ] Focus is visible and moves appropriately when a dialog opens or closes.

- [ ] At 200% browser zoom, critical content and actions remain accessible.

- [ ] Error messages are not communicated by colour alone.

### 3.23 Cross-Cutting Checks

- [ ] No unexpected blank pages, `500`/`502`/`504` errors, or persistent loading
      indicators appear during the test run.

- [ ] Success and error messages match the action performed and do not disappear
      before they can be read.

- [ ] Double-clicking, cancelling, and using browser Back do not create duplicates
      or unnoticed data loss.

- [ ] Special characters, umlauts, long titles, and line breaks render correctly
      in the editor, lists, exports, and landing pages.

- [ ] Typical pages respond within a reasonable time; unusual delays are recorded
      with time and action.

### 3.24 Cleanup and Completion

- [ ] All resources, drafts, IGSNs, landing page configurations, and templates
      created during the test are deleted or recorded with a reason for later
      cleanup.

- [ ] Temporary users, role changes, settings, and test files have been cleaned up
      or restored.

- [ ] Externally registered test DOIs and test IGSNs are fully documented.

- [ ] Downloaded database dumps have been securely removed.

- [ ] Logs have not been deleted.

#### Summary

| Area                   | Result                      | Backlog items / Notes |
| ---------------------- | --------------------------- | --------------------- |
| Smoke test             | PASS / FAIL / BLOCKED       |                       |
| Public pages and auth  | PASS / FAIL / BLOCKED / N/A |                       |
| Curator core workflows | PASS / FAIL / BLOCKED / N/A |                       |
| DOI and landing pages  | PASS / FAIL / BLOCKED / N/A |                       |
| IGSN                   | PASS / FAIL / BLOCKED / N/A |                       |
| Administrator areas    | PASS / FAIL / BLOCKED / N/A |                       |
| Firefox and mobile     | PASS / FAIL / BLOCKED / N/A |                       |
| Cleanup                | PASS / FAIL / BLOCKED       |                       |

| Completion field                 | Entry                                         |
| -------------------------------- | --------------------------------------------- |
| End time                         |                                               |
| Number of PASS                   |                                               |
| Number of FAIL                   |                                               |
| Number of BLOCKED                |                                               |
| Number of N/A                    |                                               |
| Open blocker or critical defects |                                               |
| Other open defects               |                                               |
| Residual risks                   | Group Leader and Beginner not tested manually |
| Tester recommendation            | GO / GO WITH KNOWN RISKS / NO-GO              |
| Rationale                        |                                               |
| Sent to Product Owner on         |                                               |

**Recommendation rule:** Use `GO` only after a successful smoke test, with no
open blocker or critical defects, and after successful cleanup. Deviations and
`N/A` results must have a clear rationale. The final decision rests with Tanja
([anti@gfz.de](mailto:anti@gfz.de)).

---

## 4. DataCite Landing-Page Domain Migration Runbook

This is a controlled production operation after the public domain cutover, not
part of a routine stage regression. Coordinate its timing with the Product
Owner and the operators responsible for DNS, TLS, reverse proxy, DataCite
credentials, cache, and queue workers.

### 4.1 Preconditions

- [ ] DNS, TLS, and the reverse proxy serve public landing pages at the new
      production URL.
- [ ] `APP_URL` contains that new canonical HTTPS base URL; configuration caches
      were rebuilt, and all web and queue processes were restarted.
- [ ] The old host redirects permanently and remains available during the
      migration and downstream cache propagation period.
- [ ] Production uses a persistent queue connection and a shared cache store;
      a worker consumes the `datacite` queue.
- [ ] Production DataCite credentials and `DATACITE_TEST_MODE=false` were
      confirmed without copying secrets into the test log.
- [ ] Several new landing-page URLs were checked from outside the GFZ network,
      including one DOI and one IGSN path.
- [ ] The same workflow was completed successfully against DataCite Test with
      synthetic identifiers before enabling production credentials.

Stop if the dialog reports a wrong `APP_URL`, wrong DataCite environment,
unreachable target pages, authentication failure, or an unexpected candidate
count.

### 4.2 Resources

- [ ] Sign in as an administrator, open `/resources`, and select
      `Update DataCite landing-page URLs`.
- [ ] Confirm the `DataCite Production` badge, production endpoint, target base,
      eligible total, and all ten current/new URL samples.
- [ ] Confirm that no sampled external landing page is present and that every
      after-URL uses the new `APP_URL` with the existing DOI path and slug.
- [ ] Start the run once, keep the queue worker under observation, and wait for
      a terminal status. Browser navigation or closing the dialog is safe.
- [ ] Record totals for updated, already current, skipped, and failed items.
- [ ] Review every skipped/failed item. Resume only after a pause cause is fixed;
      use `Retry failed` only for understood transient failures.

### 4.3 IGSNs

- [ ] Start the IGSN workflow only after the resource run has reached a terminal
      state; ERNIE permits only one global run.
- [ ] Confirm that the candidate count covers only locally `registered` IGSNs
      with published ERNIE landing pages.
- [ ] Repeat the preview, confirmation, monitoring, and issue review used for
      resources, and record all final counters.

### 4.4 Verification and Close-Out

- [ ] Resolve representative updated DOI and IGSN identifiers via `doi.org` and
      verify their final landing pages under the new `APP_URL`.
- [ ] Verify representative records with `already_current`, remote-missing, and
      failed outcomes; no external local landing page was processed.
- [ ] Account for DataCite and resolver propagation time before declaring a
      discrepancy.
- [ ] Preserve the persistent run/item audit records and operational logs; do
      not delete them after completion.
- [ ] Keep the old-host redirect until the agreed cache and reference migration
      period ends.

---

## 5. GEOFON Event Landing-Page URL Repair Runbook

This is a one-time controlled production repair for external landing pages of
the `GEOFON Seismic Events` community. It is independent of the APP_URL domain
migration above and must not include GEOFON Seismic Networks or another
community.

### 5.1 Audit and Pilot

- [ ] Confirm `DATACITE_TEST_MODE=false`, the `tib.gfz` Repository client, and
      valid production credentials without recording secrets.
- [ ] Run `resources:repair-geofon-event-landing-page-urls` without `--apply`
      and preserve its CSV report.
- [ ] Confirm that every candidate belongs to `GEOFON Seismic Events`, uses a
      supported GEOFON event DOI, and has the same event ID in its DOI, local
      URL, DataCite URL, and proposed target.
- [ ] Stop for every wrong-community, unknown-URL, ID-mismatch, unreachable,
      remote-missing, authentication, or API result.
- [ ] Confirm every target uses exactly
      `https://geofon.gfz.de/eqinfo/event.php?id=<event-id>` and is reachable.
- [ ] Apply one representative DOI with `--apply --force-production --doi=...`
      and preserve its private source snapshot and CSV report.
- [ ] Verify the local external landing page, the DataCite API record, and the
      public `doi.org` resolution before continuing.

### 5.2 Complete Repair and Close-Out

- [ ] Run the complete apply with `--apply --force-production` and a new CSV
      report. Use `--limit` and `--after-id` only when a bounded rollout is
      operationally necessary.
- [ ] Confirm that DataCite updates contain only the `url` attribute and retain
      the existing DOI state and metadata.
- [ ] Review every partial or failed record. Retry only understood failures by
      repeating its `--doi`; never manually broaden the accepted host or path.
- [ ] Run the complete dry run again and confirm all eligible records are
      `already_current`, with no manual reviews or errors.
- [ ] Resolve every repaired DOI publicly and verify that no retired
      `db/eqpage.php` intermediate page remains.
- [ ] Archive the dry-run, apply, and verification reports together with the
      private pre-update snapshots under the agreed retention policy.
