<?php

declare(strict_types=1);

return [
    'home_enabled' => (bool) env('PUBLIC_HOME_ENABLED', env('APP_ENV', 'production') !== 'production'),
    'find_enabled' => (bool) env('PUBLIC_FIND_ENABLED', true),
    'data_centres_enabled' => (bool) env('PUBLIC_DATA_CENTRES_ENABLED', true),
    'data_centre_description_enabled' => (bool) env('PUBLIC_DATA_CENTRE_DESCRIPTION_ENABLED', true),
];
