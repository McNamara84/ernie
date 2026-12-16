<?php

declare(strict_types=1);

namespace App\Support;

final class OpenFreeMap
{
    public const string LIBERTY = 'https://tiles.openfreemap.org/styles/liberty';

    private const string DARK = 'https://tiles.openfreemap.org/styles/dark';

    /** @return array{provider: 'openfreemap', styleUrl: string, language: 'en'} */
    public static function basemap(): array
    {
        return [
            'provider' => 'openfreemap',
            'styleUrl' => trim((string) config('portal_map.basemap_style_url', self::LIBERTY)),
            'language' => 'en',
        ];
    }

    /** @return array{basemap: array{provider: 'openfreemap', styleUrl: string, language: 'en', darkStyleUrl: string}} */
    public static function landingPageConfig(): array
    {
        $basemap = self::basemap();
        $style = $basemap['styleUrl'];
        $dark = trim((string) config('portal_map.landing_page_dark_style_url'));

        // Never send a self-hosted installation's dark-mode traffic to the public service.
        if ($style === '' || $dark === '') {
            $dark = $style === self::LIBERTY ? self::DARK : $style;
        }

        return ['basemap' => [...$basemap, 'darkStyleUrl' => $dark]];
    }
}
