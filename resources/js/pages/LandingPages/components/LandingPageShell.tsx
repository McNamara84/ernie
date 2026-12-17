import type { ReactNode } from 'react';

import { ResourceFeedbackButton } from '@/components/user-feedback-dialog';
import { gfzDataServicesUrls } from '@/data/gfz-data-services';

import { BackToTopButton } from './BackToTopButton';
import { DarkModeImage } from './DarkModeImage';
import { LandingPageToaster } from './LandingPageToaster';

interface LandingPageShellProps {
    isPreview: boolean;
    feedbackResourceId?: number;
    isDark: boolean;
    mainAriaLabel: string;
    defaultLogo: { src: string; alt: string };
    customLogoUrl?: string | null;
    hero: ReactNode;
    notice?: ReactNode;
    leftColumnSections: ReactNode[];
    rightColumnSections: ReactNode[];
}

export function LandingPageShell({
    isPreview,
    feedbackResourceId,
    isDark,
    mainAriaLabel,
    defaultLogo,
    customLogoUrl,
    hero,
    notice,
    leftColumnSections,
    rightColumnSections,
}: LandingPageShellProps) {
    const headerLogoClassName = 'h-full w-full object-contain';
    const defaultHeaderLogoClassName = `${headerLogoClassName} dark:grayscale dark:invert dark:mix-blend-screen`;

    return (
        <>
            <div data-landing-page className="min-h-screen bg-gfz-primary dark:bg-gray-950">
                <a
                    href="#main-content"
                    className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-gfz-primary focus:shadow-lg"
                >
                    Skip to main content
                </a>

                {isPreview && (
                    <div className="flex flex-wrap items-center justify-center gap-2 bg-yellow-400 px-4 py-2 text-center text-sm font-medium text-gray-900">
                        <span role="status">Preview Mode</span>
                        <ResourceFeedbackButton resourceId={feedbackResourceId} />
                    </div>
                )}

                <div className="mx-auto max-w-7xl rounded-xl bg-white dark:bg-gray-900">
                    <header aria-label="GFZ Data Services" className="px-4 pt-2">
                        <div className="mb-1 flex items-center justify-end gap-3">
                            <a
                                href="/legal-notice"
                                className="text-xs text-gray-600 hover:text-gray-900 hover:underline dark:text-gray-400 dark:hover:text-gray-200"
                            >
                                Legal Notice
                            </a>
                            <span className="text-xs text-gray-300 dark:text-gray-600" aria-hidden="true">
                                |
                            </span>
                            <a
                                href={gfzDataServicesUrls.dataProtection}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-xs text-gray-600 hover:text-gray-900 hover:underline dark:text-gray-400 dark:hover:text-gray-200"
                            >
                                Data Protection
                            </a>
                        </div>
                        <div data-testid="landing-page-header-media" className="aspect-[9/1] w-full">
                            {customLogoUrl ? (
                                <img src={customLogoUrl} alt="GFZ Data Services" className={headerLogoClassName} />
                            ) : (
                                <img src={defaultLogo.src} alt={defaultLogo.alt} className={defaultHeaderLogoClassName} />
                            )}
                        </div>
                    </header>

                    <main id="main-content" aria-label={mainAriaLabel} tabIndex={-1}>
                        {hero}

                        {notice ? <div className="mx-4 mb-6 min-w-0 sm:mx-8">{notice}</div> : null}

                        <div className="mx-4 mb-6 grid min-w-0 grid-cols-1 gap-6 sm:mx-8 lg:grid-cols-3">
                            <div data-testid="landing-page-right-column" className="order-1 min-w-0 space-y-6 lg:order-2 lg:col-span-2">
                                {rightColumnSections}
                            </div>

                            <div data-testid="landing-page-left-column" className="order-2 min-w-0 space-y-6 lg:order-1 lg:col-span-1">
                                {leftColumnSections}
                            </div>
                        </div>
                    </main>

                    <footer aria-label="Institutional links" className="border-t border-gray-300 px-4 py-6 dark:border-gray-700">
                        <div className="flex items-center justify-between">
                            <a href="https://www.gfz.de" target="_blank" rel="noopener noreferrer">
                                <DarkModeImage lightSrc="/images/gfz-logo-en.gif" darkSrc="/images/gfz-logo_en.svg" alt="GFZ" className="h-12" />
                            </a>
                            <a href="https://www.helmholtz.de" target="_blank" rel="noopener noreferrer">
                                <DarkModeImage
                                    lightSrc="/images/helmholtz-logo-blue.png"
                                    darkSrc="/images/helmholtz-logo-white.svg"
                                    alt="Helmholtz"
                                    className="h-8"
                                />
                            </a>
                        </div>
                    </footer>
                </div>

                <BackToTopButton />
                <LandingPageToaster position="bottom-right" richColors theme={isDark ? 'dark' : 'light'} />
            </div>
        </>
    );
}
