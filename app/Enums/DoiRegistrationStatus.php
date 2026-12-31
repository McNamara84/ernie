<?php

declare(strict_types=1);

namespace App\Enums;

enum DoiRegistrationStatus: string
{
    case REGISTERED = 'registered';
    case NOT_REGISTERED = 'not_registered';
    /** doi.org could not be asked, so ERNIE must not claim that the DOI is free. */
    case UNKNOWN = 'unknown';
}
