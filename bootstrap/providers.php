<?php

use App\Providers\AppServiceProvider;
use App\Providers\AssistantServiceProvider;
use App\Providers\BackgroundJobServiceProvider;
use App\Providers\TestingServiceProvider;

return [
    AppServiceProvider::class,
    AssistantServiceProvider::class,
    BackgroundJobServiceProvider::class,
    TestingServiceProvider::class,
];
