export interface BasemapConfig {
    provider: 'openfreemap';
    styleUrl: string;
    language: 'en';
}

export interface LandingPageMapConfig {
    basemap: BasemapConfig & { darkStyleUrl: string };
}
