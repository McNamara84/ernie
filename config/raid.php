<?php

return [
    /*
    |--------------------------------------------------------------------------
    | RAiD DataCite Search Endpoint
    |--------------------------------------------------------------------------
    |
    | Public RAiD search currently resolves records through DataCite metadata.
    | This endpoint is used to count and download public RAiD project records.
    |
    */
    'datacite_endpoint' => env('RAID_DATACITE_ENDPOINT', 'https://api.datacite.org'),

    /*
    |--------------------------------------------------------------------------
    | RAiD Search Query
    |--------------------------------------------------------------------------
    |
    | Query used to identify RAiD records in DataCite. The default covers the
    | RAiDs of every registration agency whose repository has the DataCite
    | type "RAiD Registry" (e.g. the EOSC RAiD service by SURF) and all RAiDs
    | of the Australian Research Data Commons, which carry a raid.org.au
    | identifier. get-raid-projects and RaidStatusService both use this
    | query, so the local and remote counts in the Data Editor Settings match.
    | Keep this configurable in case RAiD changes its indexing.
    |
    */
    'search_query' => env(
        'RAID_DATACITE_QUERY',
        'client.client_type:raidRegistry OR identifiers.identifier:*raid.org.au*'
    ),

    /*
    |--------------------------------------------------------------------------
    | Page Size
    |--------------------------------------------------------------------------
    |
    | Number of DataCite records to fetch per page when downloading RAiDs.
    |
    */
    'page_size' => (int) env('RAID_DATACITE_PAGE_SIZE', 1000),
];
