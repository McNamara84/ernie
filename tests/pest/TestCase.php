<?php

namespace Tests;

use Illuminate\Foundation\Http\Middleware\PreventRequestForgery;
use Illuminate\Foundation\Testing\RefreshDatabaseState;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;

abstract class TestCase extends BaseTestCase
{
    use CreatesApplication;

    /**
     * Set up the test environment.
     *
     * Laravel's HTTP tests don't automatically handle CSRF tokens.
     * This disables CSRF validation globally for all tests.
     */
    protected function setUp(): void
    {
        if (getenv('ERNIE_MYSQL_SCHEMA_PREPARED') === '1') {
            // Only the first test inherits the wrapper's freshly migrated schema.
            // RefreshDatabase still rebuilds it after MySQL implicitly commits DDL.
            putenv('ERNIE_MYSQL_SCHEMA_PREPARED');
            unset($_ENV['ERNIE_MYSQL_SCHEMA_PREPARED'], $_SERVER['ERNIE_MYSQL_SCHEMA_PREPARED']);
            if (getenv('ERNIE_TEST_DB_CONNECTION') === 'mysql' && getenv('ERNIE_TEST_DB_HOST') === 'db-test'
                && getenv('ERNIE_TEST_DB_DATABASE') === 'ernie_test'
                && method_exists($this, 'migrateFreshUsing') && ! array_filter($this->migrateFreshUsing())) {
                RefreshDatabaseState::$migrated = true;
            }
        }

        parent::setUp();

        $this->withoutMiddleware(PreventRequestForgery::class);
    }
}
