<?php

declare(strict_types=1);

namespace App\Exceptions;

use RuntimeException;

/** Carries the public error message for a failed GEMET update check. */
final class GemetUpdateCheckException extends RuntimeException {}
