<?php

declare(strict_types=1);

use App\Support\Xml\XmlSyntaxProblem;

covers(XmlSyntaxProblem::class);

it('names the first problem with its line', function () {
    expect(XmlSyntaxProblem::describe("<a>\n<b>\n</a>"))
        ->toBe('Line 3: Opening and ending tag mismatch: b line 2 and a');
});

it('prefers the problem that stops the parser', function () {
    expect(XmlSyntaxProblem::describe("<a>\n<x:b/>\n<c>\n</a>"))
        ->toBe('Line 4: Opening and ending tag mismatch: c line 3 and a');
});

it('returns null without a syntax problem', function (string $xml) {
    expect(XmlSyntaxProblem::describe($xml))->toBeNull();
})->with(['well-formed' => ['<a/>'], 'empty' => ['']]);

it('restores the libxml error handling', function () {
    $previous = libxml_use_internal_errors(false);

    try {
        XmlSyntaxProblem::describe('<a>');

        expect(libxml_use_internal_errors(false))->toBeFalse()
            ->and(libxml_get_errors())->toBe([]);
    } finally {
        libxml_use_internal_errors($previous);
    }
});
