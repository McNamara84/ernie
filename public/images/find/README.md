# Find page previews

The public Find page serves these images locally.

| File | Source | Dimensions |
| --- | --- | --- |
| `data-portal.png` | Local Data Portal with [published DOI search results](https://dataservices.gfz.de/doi-search) | 1440 × 900 |
| `communities.png` | ERNIE Communities catalogue, `/communities` | 1440 × 900 |
| `igsn-portal.png` | Local IGSN Portal with [published IGSN search results](https://dataservices.gfz.de/igsn-search) | 1440 × 900 |
| `research-infrastructures.png` | [GFZ Find page image](https://dataservices.gfz-potsdam.de/web/fileadmin/_processed_/1/d/csm_Kachel-FInd-Website-RI_476a130b61.png) | 620 × 318 |

The three ERNIE screenshots were refreshed on 2026-12-07. The research
infrastructure image was obtained on 2026-09-28. The public footer links to
copyright information and image credits.

To refresh the ERNIE images, use Chromium against the local development stack
with the repository's `npm run test:e2e:devstack` wrapper. Capture the first
1440 × 900 CSS pixels at device scale 1 in light mode, using the English
interface. For the catalogue, use the reviewed entries supplied by the
[Playwright catalogue helper](../../../tests/playwright/helpers/communities.ts).
For the portals, supply the public result list, facets, count and map responses
from the matching GFZ search endpoint to the local UI. Wait for the fonts,
visible logos and basemap to load. For both search portals, check
the result list, community filter, map and attribution before saving the preview.
