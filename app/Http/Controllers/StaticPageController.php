<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Enums\ScienceTopic;
use App\Models\LandingPage;
use App\Models\LandingPageTemplate;
use App\Services\CommunityCatalogService;
use App\Services\News\HomepageNewsService;
use App\Services\Usage\CounterReadService;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Inertia\Inertia;
use Inertia\Response;
use Symfony\Component\HttpFoundation\Response as SymfonyResponse;

final class StaticPageController extends Controller
{
    public function home(HomepageNewsService $news): Response|SymfonyResponse
    {
        if (! config()->boolean('public_pages.home_enabled')) {
            return Inertia::location('https://'.config()->string('services.gfz_data_services.host').'/');
        }

        return Inertia::render('home', [
            'news' => $news->publicData(),
            'topics' => array_map(static fn (ScienceTopic $topic): array => $topic->forHomepage(), ScienceTopic::cases()),
        ]);
    }

    public function find(): Response
    {
        abort_unless(config('public_pages.find_enabled'), 404);

        return Inertia::render('find');
    }

    public function communities(CommunityCatalogService $catalog): Response
    {
        abort_unless(config('public_pages.communities_enabled'), 404);

        return Inertia::render('communities/index', ['communities' => $catalog->published()]);
    }

    public function communityDescription(CommunityCatalogService $catalog): Response
    {
        abort_unless(config('public_pages.community_description_enabled'), 404);

        return Inertia::render('communities/description', ['communities' => $catalog->published()]);
    }

    public function redirectDataCentres(Request $request): RedirectResponse
    {
        $description = $request->routeIs('data-centres.description');
        abort_unless(config()->boolean($description ? 'public_pages.community_description_enabled' : 'public_pages.communities_enabled'), 404);

        return $this->redirectWithQuery($request, route($description ? 'communities.description' : 'communities.index'));
    }

    public function redirectCommunityImage(Request $request, ?string $logo = null): RedirectResponse
    {
        $target = $logo === null ? '/images/find/communities.png' : '/images/communities/'.$logo;

        return $this->redirectWithQuery($request, $target);
    }

    public function about(): Response
    {
        return Inertia::render('about');
    }

    public function legalNotice(): Response
    {
        return Inertia::render('legal-notice');
    }

    public function usageStatistics(Request $request, CounterReadService $usage): Response
    {
        $id = filter_var($request->query('landing_page'), FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
        $landingPage = $id === false ? null : LandingPage::query()
            ->where('is_published', true)
            ->where('template', '!=', 'external')
            ->with(['resource:id,resource_type_id', 'resource.resourceType:id,slug'])
            ->find($id);

        return Inertia::render('usage-statistics', [
            'usageStatus' => $usage->status(),
            'privacyUrl' => config('usage.privacy_url'),
            'returnTarget' => $landingPage === null ? null : [
                'href' => $landingPage->getPublicPath(),
                'kind' => LandingPageTemplate::expectedTemplateTypeForResource($landingPage->resource->resourceType?->slug),
            ],
        ]);
    }

    public function changelog(): Response
    {
        return Inertia::render('changelog');
    }

    private function redirectWithQuery(Request $request, string $target): RedirectResponse
    {
        $query = $request->server->getString('QUERY_STRING');

        return new RedirectResponse($query === '' ? $target : $target.'?'.$query, 301);
    }
}
