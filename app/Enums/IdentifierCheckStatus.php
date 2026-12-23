<?php

declare(strict_types=1);

namespace App\Enums;

/**
 * Outcome of an offline check-digit validation of a standard identifier.
 *
 * - VALID: the identifier core was extracted and its check digit is correct.
 * - INVALID: the core was extracted but its check digit, length or characters are wrong.
 * - UNCHECKED: the type is not supported or the input form cannot be reduced to a core.
 *   An unchecked value is never treated as an error.
 */
enum IdentifierCheckStatus: string
{
    case VALID = 'valid';
    case INVALID = 'invalid';
    case UNCHECKED = 'unchecked';
}
