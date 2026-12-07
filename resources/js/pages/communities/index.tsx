import { Head, Link } from '@inertiajs/react';

import { CommunitiesEmpty } from '@/components/communities/CommunitiesEmpty';
import { CommunityGrid } from '@/components/communities/CommunityGrid';
import HomeLayout from '@/layouts/home-layout';
import type { CommunitiesPageProps } from '@/types/communities';

export default function Communities({ communities }: CommunitiesPageProps) {
    return (
        <HomeLayout page="communities">
            <Head title="Communities">
                <meta
                    name="description"
                    content="Explore the projects, networks and services publishing research data with GFZ Data Services. Select a community to find its publications."
                />
                <link rel="canonical" href="https://dataservices.gfz.de/communities" />
            </Head>
            <div className="border-b bg-muted/40 px-5 py-9 [overflow-wrap:anywhere] sm:px-8 sm:py-12">
                <div className="mx-auto max-w-6xl space-y-5">
                    <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Communities</h1>
                    <p className="max-w-4xl text-base leading-8 text-muted-foreground">
                        A community brings together the research data and scientific software published by a project, network, service or institution.
                    </p>
                    <p className="max-w-4xl text-base leading-8 text-muted-foreground">
                        Select a community to explore its publications in the Data Portal. You can then refine your search by keywords, resource type,
                        location or time period.
                    </p>
                    <Link href="/communities/description" className="inline-flex min-h-11 items-center font-medium underline underline-offset-4">
                        Read more about our communities
                    </Link>
                </div>
            </div>
            <div className="mx-auto max-w-6xl px-5 py-9 sm:px-8 sm:py-12">
                {communities.length > 0 ? <CommunityGrid communities={communities} /> : <CommunitiesEmpty />}
            </div>
        </HomeLayout>
    );
}
