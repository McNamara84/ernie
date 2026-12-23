<?php

declare(strict_types=1);

$defaultAiUserAgents = implode(',', [
    'Amazonbot',
    'anthropic-ai',
    'Applebot-Extended',
    'Bytespider',
    'CCBot',
    'ChatGPT-User',
    'ClaudeBot',
    'Claude-User',
    'cohere-ai',
    'Diffbot',
    'FacebookBot',
    'Google-Extended',
    'GPTBot',
    'ImagesiftBot',
    'Meta-ExternalAgent',
    'omgili',
    'PerplexityBot',
    'YouBot',
]);

$defaultCrawlerUserAgents = [
    'AhrefsBot',
    'Applebot/',
    'archive.org_bot',
    'Baiduspider',
    'Barkrowler',
    'bingbot',
    'BingPreview',
    'BLEXBot',
    'Chrome-Lighthouse',
    'curl/',
    'DataForSeoBot',
    'Datadog/Synthetics',
    'Discordbot',
    'DotBot',
    'DuckDuckBot',
    'ELB-HealthChecker',
    'ERNIE IGSN publication verifier/',
    'Exabot',
    'facebookexternalhit',
    'Google-InspectionTool',
    'GoogleOther',
    'Googlebot',
    'Go-http-client',
    'HeadlessChrome',
    'ia_archiver',
    'kube-probe',
    'LinkedInBot',
    'MJ12bot',
    'PetalBot',
    'Pingdom',
    'Prometheus',
    'python-requests',
    'SemrushBot',
    'SeznamBot',
    'Site24x7',
    'Slackbot',
    'Sogou',
    'StatusCake',
    'Twitterbot',
    'UptimeRobot',
    'WhatsApp',
    'wget/',
    'YandexBot',
];

$additionalCrawlerUserAgents = array_values(array_filter(array_map(
    static fn (string $userAgent): string => trim($userAgent),
    explode(',', (string) env('BOT_PROTECTION_ADDITIONAL_CRAWLER_USER_AGENTS', '')),
)));

return [
    'enabled' => (bool) env('BOT_PROTECTION_ENABLED', env('APP_ENV') !== 'testing'),

    'ai_user_agents' => array_values(array_filter(array_map(
        static fn (string $userAgent): string => trim($userAgent),
        explode(',', (string) env('BOT_PROTECTION_AI_USER_AGENTS', $defaultAiUserAgents)),
    ))),

    'crawler_user_agents' => array_values(array_unique([
        ...$defaultCrawlerUserAgents,
        ...$additionalCrawlerUserAgents,
    ])),

    'limits' => [
        'ai_bot_public_per_minute' => (int) env('BOT_PROTECTION_AI_BOT_PUBLIC_PER_MINUTE', 6),
        'public_landing_per_minute' => (int) env('BOT_PROTECTION_PUBLIC_LANDING_PER_MINUTE', 60),
        'public_landing_jsonld_per_minute' => (int) env('BOT_PROTECTION_PUBLIC_LANDING_JSONLD_PER_MINUTE', 30),
        'public_sitemap_per_minute' => (int) env('BOT_PROTECTION_PUBLIC_SITEMAP_PER_MINUTE', 30),
        'public_portal_per_minute' => (int) env('BOT_PROTECTION_PUBLIC_PORTAL_PER_MINUTE', 90),
        'public_portal_aux_per_minute' => (int) env('BOT_PROTECTION_PUBLIC_PORTAL_AUX_PER_MINUTE', 20),
        'public_portal_map_per_minute' => (int) env('BOT_PROTECTION_PUBLIC_PORTAL_MAP_PER_MINUTE', 120),
        'public_portal_suggestions_per_minute' => (int) env('BOT_PROTECTION_PUBLIC_PORTAL_SUGGESTIONS_PER_MINUTE', 60),
    ],

    'landing_cache_ttl' => (int) env('BOT_PROTECTION_LANDING_CACHE_TTL', 600),

    'portal_cache_ttl' => max(0, (int) env('BOT_PROTECTION_PORTAL_CACHE_TTL', 120)),

    'portal_cache_fresh_ttl' => max(0, (int) env('BOT_PROTECTION_PORTAL_CACHE_FRESH_TTL', 60)),

    'portal_cache_lock_seconds' => max(1, (int) env('BOT_PROTECTION_PORTAL_CACHE_LOCK_SECONDS', 15)),

    'portal_cache_lock_wait_seconds' => max(1, (int) env('BOT_PROTECTION_PORTAL_CACHE_LOCK_WAIT_SECONDS', 10)),

    'view_count_debounce_seconds' => (int) env('BOT_PROTECTION_VIEW_COUNT_DEBOUNCE_SECONDS', 3600),
];
