<?php

declare(strict_types=1);

use App\Services\DescriptionFormattingService;

covers(DescriptionFormattingService::class);

beforeEach(function (): void {
    $this->service = new DescriptionFormattingService;
});

it('keeps plain text descriptions unchanged', function (): void {
    $result = $this->service->formatForStorage("Plain text\nwith line breaks");

    expect($result['plainText'])->toBe("Plain text\nwith line breaks")
        ->and($result['landingPageHtml'])->toBeNull();
});

it('sanitizes allowed html and strips unsupported markup', function (): void {
    $result = $this->service->formatForStorage('<p>Hello <strong>world</strong><script>alert(1)</script> <a href="javascript:alert(1)">bad link</a> <a href="https://example.org/docs">Documentation</a></p>');

    expect($result['landingPageHtml'])->toBe('<p>Hello <strong>world</strong> bad link <a href="https://example.org/docs">Documentation</a></p>')
        ->and($result['plainText'])->toBe('Hello world bad link Documentation (https://example.org/docs)');
});

it('converts formatted lists into readable plain text for exports', function (): void {
    $result = $this->service->formatForStorage('<p>Overview</p><ul><li>First item</li><li>Second item</li></ul>');

    expect($result['landingPageHtml'])->toBe('<p>Overview</p><ul><li>First item</li><li>Second item</li></ul>')
        ->and($result['plainText'])->toBe("Overview\n\n- First item\n- Second item");
});

it('drops unsupported links from landing page html while preserving link text', function (): void {
    $result = $this->service->formatForStorage('<p><a href="ftp://example.org/file">FTP resource</a></p>');

    expect($result['landingPageHtml'])->toBe('<p>FTP resource</p>')
        ->and($result['plainText'])->toBe('FTP resource');
});

it('treats formatting-only html as empty content', function (): void {
    $result = $this->service->formatForStorage('<p><br></p>');

    expect($result['landingPageHtml'])->toBeNull()
        ->and($result['plainText'])->toBe('');
});

it('keeps literal angle-bracketed plain text untouched when no supported html tag exists', function (): void {
    $result = $this->service->formatForStorage('Use placeholder <x> in the formula and keep it literal.');

    expect($result['landingPageHtml'])->toBeNull()
        ->and($result['plainText'])->toBe('Use placeholder <x> in the formula and keep it literal.');
});

it('sanitizes unsupported html wrappers into plain text content', function (): void {
    $result = $this->service->formatForStorage('<span>Inline <mark>formatting</mark></span>');

    expect($result['landingPageHtml'])->toBe('Inline formatting')
        ->and($result['plainText'])->toBe('Inline formatting');
});

it('keeps the line breaks of text with html tags on landing pages', function (string $html, string $expected): void {
    expect($this->service->landingPageDisplayHtml($html))->toBe($expected);
})->with([
    'paragraphs with an inline tag' => [
        "First paragraph.\n\nSecond paragraph with H<sub>2</sub>O.\nLast line.",
        'First paragraph.<br><br>Second paragraph with H<sub>2</sub>O.<br>Last line.',
    ],
    'windows line breaks' => ["First\r\nSecond <em>line</em>", 'First<br>Second <em>line</em>'],
    'line break inside an inline tag' => ["<strong>First\nSecond</strong>", '<strong>First<br>Second</strong>'],
    'line break inside a paragraph tag' => ["<p>First\nSecond</p>", '<p>First<br>Second</p>'],
    'escaped angle brackets' => ["a &lt; b\nc &gt; d <em>e</em>", 'a &lt; b<br>c &gt; d <em>e</em>'],
]);

it('adds no line breaks where the html already starts a new line', function (string $html, string $expected): void {
    expect($this->service->landingPageDisplayHtml($html))->toBe($expected);
})->with([
    'between paragraphs' => ["<p>One</p>\n\n<p>Two</p>", '<p>One</p><p>Two</p>'],
    'around an indented list' => [
        "Intro\n\n<ul>\n  <li>One</li>\n  <li>Two</li>\n</ul>\n\nEnd",
        'Intro<ul><li>One</li><li>Two</li></ul>End',
    ],
    'next to a line break tag' => ["One<br>\nTwo\n<br>\nThree", 'One<br>Two<br>Three'],
    'blank line after a line break tag' => ["One<br>\n\nTwo", 'One<br><br>Two'],
]);

it('sanitizes html and keeps link targets intact for landing pages', function (): void {
    $html = "<script>alert(1)</script>First\n<a href=\"https://example.org/a\nb\" onclick=\"alert(1)\">link</a>";

    expect($this->service->landingPageDisplayHtml($html))->not->toContain('script', 'onclick')
        ->and($this->service->landingPageDisplayHtml($html))->toStartWith('First<br><a href="https://example.org/a')
        ->and(substr_count($this->service->landingPageDisplayHtml($html), '<br>'))->toBe(1);
});

it('stores line breaks of text with html tags as entered', function (): void {
    $result = $this->service->formatForStorage("First paragraph.\n\nH<sub>2</sub>O");

    expect($result['landingPageHtml'])->toBe("First paragraph.\n\nH<sub>2</sub>O")
        ->and($result['plainText'])->toBe("First paragraph.\n\nH2O");
});
