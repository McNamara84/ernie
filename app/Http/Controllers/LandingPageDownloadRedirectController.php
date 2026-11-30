<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Models\LandingPage;
use App\Models\LandingPageFile;
use App\Models\LandingPageLink;
use App\Services\BotProtection\BotClassifierService;
use App\Services\LandingPageDownloadAvailabilityService;
use App\Services\Statistics\LandingPageAnalyticsService;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response as HttpResponse;

class LandingPageDownloadRedirectController extends Controller
{
    public function __construct(
        private readonly BotClassifierService $botClassifier,
        private readonly LandingPageDownloadAvailabilityService $availability,
        private readonly LandingPageAnalyticsService $analyticsService,
    ) {}

    public function primary(Request $request, LandingPage $landingPage): RedirectResponse
    {
        $this->authorizeDownload($landingPage);

        $targetUrl = $landingPage->ftp_url;

        abort_if(! is_string($targetUrl) || ! $this->availability->isUsableUrl($targetUrl), HttpResponse::HTTP_NOT_FOUND, 'Download not found');

        $this->recordDownloadClick($request, $landingPage);

        return redirect()->away($targetUrl, HttpResponse::HTTP_FOUND);
    }

    public function file(Request $request, LandingPage $landingPage, LandingPageFile $landingPageFile): RedirectResponse
    {
        $this->authorizeDownload($landingPage);
        abort_if($landingPageFile->landing_page_id !== $landingPage->id, HttpResponse::HTTP_NOT_FOUND, 'Download not found');

        $targetUrl = $landingPageFile->url;

        abort_if(! $this->availability->isUsableUrl($targetUrl), HttpResponse::HTTP_NOT_FOUND, 'Download not found');

        $this->recordDownloadClick($request, $landingPage);

        return redirect()->away($targetUrl, HttpResponse::HTTP_FOUND);
    }

    public function link(Request $request, LandingPage $landingPage, LandingPageLink $landingPageLink): RedirectResponse
    {
        $this->authorizeDownload($landingPage);
        abort_if($landingPageLink->landing_page_id !== $landingPage->id || $landingPageLink->kind !== LandingPageLink::KIND_DOWNLOAD, HttpResponse::HTTP_NOT_FOUND);
        abort_unless($this->availability->isUsableUrl($landingPageLink->url), HttpResponse::HTTP_NOT_FOUND);
        $this->recordDownloadClick($request, $landingPage);

        return redirect()->away($landingPageLink->url, HttpResponse::HTTP_FOUND);
    }

    private function authorizeDownload(LandingPage $landingPage): void
    {
        abort_if($landingPage->is_tombstone, HttpResponse::HTTP_GONE, 'This resource is no longer available.');
        abort_unless($landingPage->isPublished() && ! $this->availability->isEmbargoed($landingPage)
            && ! $this->availability->requiresActivation($landingPage), HttpResponse::HTTP_NOT_FOUND, 'Download not found');
    }

    private function recordDownloadClick(Request $request, LandingPage $landingPage): void
    {
        if ((bool) config('bot_protection.enabled', true) && $this->botClassifier->isKnownAiBot($request)) {
            return;
        }

        $this->analyticsService->recordFileDownloadClick($landingPage);
    }
}
