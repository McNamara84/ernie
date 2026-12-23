<?php

use Illuminate\Filesystem\Filesystem;

return [

    /*
    |--------------------------------------------------------------------------
    | Third Party Services
    |--------------------------------------------------------------------------
    |
    | This file is for storing the credentials for third party services such
    | as Mailgun, Postmark, AWS and more. This file provides the de facto
    | location for this type of information, allowing packages to have
    | a conventional file to locate the various service credentials.
    |
    */

    'ernie' => [
        'api_key' => env('ERNIE_API_KEY'),
    ],

    'gfz_data_services' => (new Filesystem)->json(resource_path('data/gfz-data-services.json'), JSON_THROW_ON_ERROR),

    'google_maps' => [
        'api_key' => env('GM_API_KEY', ''),
    ],

    'orcid' => [
        'api_url' => env('ORCID_API_URL', 'https://pub.orcid.org/v3.0'),
        'search_url' => env('ORCID_SEARCH_URL', 'https://pub.orcid.org/v3.0/search'),
        'rate_limit_delay_ms' => (int) env('ORCID_RATE_LIMIT_DELAY_MS', 2100),
        'discovery_timeout' => (int) env('ORCID_DISCOVERY_TIMEOUT', 3600),
    ],

    'postmark' => [
        'token' => env('POSTMARK_TOKEN'),
    ],

    'ses' => [
        'key' => env('AWS_ACCESS_KEY_ID'),
        'secret' => env('AWS_SECRET_ACCESS_KEY'),
        'region' => env('AWS_DEFAULT_REGION', 'us-east-1'),
    ],

    'resend' => [
        'key' => env('RESEND_KEY'),
    ],

    'slack' => [
        'notifications' => [
            'bot_user_oauth_token' => env('SLACK_BOT_USER_OAUTH_TOKEN'),
            'channel' => env('SLACK_BOT_USER_DEFAULT_CHANNEL'),
        ],
    ],
];
