<?php

declare(strict_types=1);

it('loads page resources only from the application itself', function (): void {
    $html = (string) $this->get(route('login'))->assertOk()->getContent();

    // A late stylesheet or font from another host moves controls that are already on screen.
    preg_match_all('/<(?:link|script)\b[^>]*>/i', $html, $tags);
    $external = array_filter(
        $tags[0],
        fn (string $tag): bool => preg_match('/\brel="(?:canonical|alternate)"/i', $tag) !== 1
            && preg_match('/\b(?:href|src)="(?:https?:)?\/\/([^"\/:]+)/i', $tag, $host) === 1
            && $host[1] !== parse_url(config('app.url'), PHP_URL_HOST),
    );

    expect($tags[0])->not->toBeEmpty()
        ->and(array_values($external))->toBe([]);
});
