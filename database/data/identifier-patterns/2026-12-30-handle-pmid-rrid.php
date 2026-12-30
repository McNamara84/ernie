<?php

declare(strict_types=1);

/*
 * Immutable follow-up to 2026-10-16-html-patterns.php. Future corrections must
 * use a new dated snapshot so historical migrations never change behavior.
 *
 * Handle: a prefix can have any number of dot-separated segments (20.500.12345),
 * and the identifier can carry the label hdl: or hdl://.
 * PMID: accepts the label PMID:, which detection already recognized.
 * RRID: a colon namespace needs the label RRID:. Without it, only the underscore
 * form (SCR_007358) is accepted, because PMID:, IGSN:, swh: and urn: match too.
 *
 * Explicit letter cases also work in HTML pattern without an implicit i flag.
 */
return [
    'Handle' => [
        [
            'type' => 'validation',
            'previous' => '^\\d+(?:\\.\\w+)?/\\S+$',
            'previous_priority' => 10,
            'pattern' => '^(?:[hH][dD][lL]:(?://)?)?[0-9]+(?:\\.[0-9A-Za-z_]+)*/\\S+(?![\\s\\S])',
            'priority' => 10,
        ],
        [
            'type' => 'detection',
            'previous' => '^hdl://\\S+',
            'previous_priority' => 25,
            'pattern' => '^[hH][dD][lL]:\\S+',
            'priority' => 25,
        ],
        [
            'type' => 'detection',
            'previous' => '^\\d+(?:\\.\\w+)?/\\S+$',
            'previous_priority' => 5,
            'pattern' => '^[0-9]+(?:\\.[0-9A-Za-z_]+)*/\\S+(?![\\s\\S])',
            'priority' => 5,
        ],
    ],
    'PMID' => [
        [
            'type' => 'validation',
            'previous' => '^\\d{1,9}$',
            'previous_priority' => 10,
            'pattern' => '^(?:[pP][mM][iI][dD]:?[ ]*)?[0-9]{1,9}(?![\\s\\S])',
            'priority' => 10,
        ],
    ],
    'RRID' => [
        [
            'type' => 'validation',
            'previous' => '^(?:RRID:)?[a-z]+[_:][a-z0-9_:\\-]+$',
            'previous_priority' => 10,
            'pattern' => '^(?:[rR][rR][iI][dD]:[A-Za-z]+[_:]?|[A-Za-z]+_)[A-Za-z0-9_:\\-]+(?![\\s\\S])',
            'priority' => 10,
        ],
    ],
];
