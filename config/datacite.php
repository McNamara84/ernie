<?php

return [
    /*
    |--------------------------------------------------------------------------
    | DataCite Test Mode
    |--------------------------------------------------------------------------
    |
    | When true, the DataCite test API will be used. When false, the production
    | API will be used. This should be set to true in development/testing
    | environments and false in production.
    |
    */
    'test_mode' => env('DATACITE_TEST_MODE', true),

    // Existing DOI create/full-update paths retry transient transport and 5xx
    // failures only. URL migration jobs own their persistent retry lifecycle.
    'transport_transient_attempts' => (int) env('DATACITE_TRANSPORT_TRANSIENT_ATTEMPTS', 3),

    // Keep part of the shared quota available for editor requests. Background
    // work yields while an interactive caller is waiting for the next slot.
    'interactive_reserved_requests' => (int) env('DATACITE_INTERACTIVE_RESERVED_REQUESTS', 30),
    'interactive_max_wait_ms' => (int) env('DATACITE_INTERACTIVE_MAX_WAIT_MS', 5000),

    // Every durable DataCite workflow uses the same serial worker queue.
    'queue' => env('DATACITE_QUEUE', env('DATACITE_URL_UPDATE_QUEUE', 'datacite')),

    /*
    |--------------------------------------------------------------------------
    | Landing Page URL Domain Migration
    |--------------------------------------------------------------------------
    |
    | APP_URL is the only canonical target base after a domain move. DataCite
    | recommends conservative sustained rates for large DOI updates.
    |
    */
    'landing_page_url_update' => [
        'requests_per_window' => (int) env('DATACITE_URL_UPDATE_REQUESTS_PER_WINDOW', 300),
        'window_seconds' => (int) env('DATACITE_URL_UPDATE_WINDOW_SECONDS', 300),
        'minimum_interval_ms' => (int) env('DATACITE_URL_UPDATE_MINIMUM_INTERVAL_MS', 1000),
        'connect_timeout_seconds' => (int) env('DATACITE_URL_UPDATE_CONNECT_TIMEOUT_SECONDS', 10),
        'timeout_seconds' => (int) env('DATACITE_URL_UPDATE_TIMEOUT_SECONDS', 30),
        'reachability_connect_timeout_seconds' => (int) env('DATACITE_URL_UPDATE_REACHABILITY_CONNECT_TIMEOUT_SECONDS', 3),
        'reachability_timeout_seconds' => (int) env('DATACITE_URL_UPDATE_REACHABILITY_TIMEOUT_SECONDS', 8),
        'max_transient_attempts' => (int) env('DATACITE_URL_UPDATE_MAX_TRANSIENT_ATTEMPTS', 5),
        'support_email' => env('DATACITE_USER_AGENT_EMAIL'),
    ],

    'geofon_event_url_repair' => [
        'snapshot_directory' => env(
            'DATACITE_GEOFON_EVENT_URL_SNAPSHOT_DIRECTORY',
            'geofon-event-url-updates',
        ),
    ],

    /*
    |--------------------------------------------------------------------------
    | Exhaustive Citation Label Resolution
    |--------------------------------------------------------------------------
    |
    | Citation-label hydration exhausts the configured DOI metadata sources,
    | while unresolved labels remain optional. Requests are pooled in bounded
    | chunks and retried for transient failures; interactive lookups stay bounded.
    |
    */
    'citation_labels' => [
        'exhaustive_concurrency' => (int) env(
            'DATACITE_CITATION_EXHAUSTIVE_CONCURRENCY',
            env('DATACITE_CITATION_REQUIRED_CONCURRENCY', 4),
        ),
        'exhaustive_timeout_seconds' => (float) env(
            'DATACITE_CITATION_EXHAUSTIVE_TIMEOUT_SECONDS',
            env('DATACITE_CITATION_REQUIRED_TIMEOUT_SECONDS', 10),
        ),
        'exhaustive_attempts' => (int) env(
            'DATACITE_CITATION_EXHAUSTIVE_ATTEMPTS',
            env('DATACITE_CITATION_REQUIRED_ATTEMPTS', 3),
        ),
        'exhaustive_retry_delay_ms' => (int) env(
            'DATACITE_CITATION_EXHAUSTIVE_RETRY_DELAY_MS',
            env('DATACITE_CITATION_REQUIRED_RETRY_DELAY_MS', 500),
        ),
    ],

    /*
    |--------------------------------------------------------------------------
    | DataCite Production API Configuration
    |--------------------------------------------------------------------------
    |
    | Configuration for the production DataCite API. These credentials are used
    | when test_mode is false.
    |
    */
    'production' => [
        'endpoint' => env('DATACITE_ENDPOINT', 'https://api.datacite.org'),
        'username' => env('DATACITE_USERNAME'),
        'password' => env('DATACITE_PASSWORD'),
        'client_id' => env('DATACITE_CLIENT_ID', 'tib.gfz'),
        'prefixes' => [
            '10.5880',
            '10.1594',
            '10.14470',
        ],
        'igsn_prefix' => env('DATACITE_IGSN_PREFIX', '10.60510'),
        'igsn_client_id' => env('DATACITE_IGSN_CLIENT_ID', 'gfz.igsn'),
        'igsn_username' => env('DATACITE_IGSN_USERNAME'),
        'igsn_password' => env('DATACITE_IGSN_PASSWORD'),
    ],

    /*
    |--------------------------------------------------------------------------
    | DataCite Test API Configuration
    |--------------------------------------------------------------------------
    |
    | Configuration for the DataCite test API. These credentials are used
    | when test_mode is true. The test API allows you to safely test DOI
    | registration without affecting production data.
    |
    */
    'test' => [
        'endpoint' => env('DATACITE_TEST_ENDPOINT', 'https://api.test.datacite.org'),
        'username' => env('DATACITE_TEST_USERNAME'),
        'password' => env('DATACITE_TEST_PASSWORD'),
        'client_id' => env('DATACITE_TEST_CLIENT_ID'),
        'prefixes' => [
            '10.83279',
            '10.83186',
            '10.83114',
        ],
    ],

    'schema_upgrade' => [
        'page_size' => (int) env('DATACITE_SCHEMA_UPGRADE_PAGE_SIZE', 1000),
        'snapshot_directory' => 'datacite-schema-upgrades',
    ],

    /*
    |--------------------------------------------------------------------------
    | DataCite API Version
    |--------------------------------------------------------------------------
    |
    | The DataCite API version to use. Currently using v2.
    |
    */
    'api_version' => 'v2',

    /*
    |--------------------------------------------------------------------------
    | Publisher Information
    |--------------------------------------------------------------------------
    |
    | Default publisher information for DOI registration.
    |
    */
    'publisher' => [
        'name' => 'GFZ Helmholtz Centre for Geosciences',
        'ror_id' => 'https://ror.org/04z8jg394',
    ],

    /*
    |--------------------------------------------------------------------------
    | DataCite Linked Data
    |--------------------------------------------------------------------------
    |
    | Configuration for JSON-LD export using the DataCite Linked Data schema.
    | The context_url points to the JSON-LD context file that defines the
    | vocabulary mapping for DataCite metadata expressed as Linked Data.
    |
    */
    // Published revisions are immutable; retain old entries when adding a new one.
    'schemas' => [
        'revision' => 'v1',
        'recommended_revision' => 'v2',
        'documentation_locale' => 'en',
        'revisions' => [
            'v1' => resource_path('data/scheme/datacite/4.7/v1'),
            'v2' => resource_path('data/scheme/datacite/4.7/v2'),
        ],
    ],

    // Blank uses ERNIE's immutable context. An override must implement the same profile.
    'linked_data' => [
        'context_url' => env(
            'DATACITE_LINKED_DATA_CONTEXT_URL',
            null
        ),
    ],
];
