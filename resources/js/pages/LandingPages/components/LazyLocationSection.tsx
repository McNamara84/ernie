import { type ComponentProps, lazy, Suspense } from 'react';

import { ErrorBoundary } from '@/components/error-boundary';
import { Skeleton } from '@/components/ui/skeleton';

// Keep the map chunks out of the landing page's HTTP Link preload header.
const LocationSection = lazy(() => import('./LocationSection').then((module) => ({ default: module.LocationSection })));

export function LazyLocationSection(props: ComponentProps<typeof LocationSection>) {
    if (props.geoLocations.length === 0) return null;

    return (
        <ErrorBoundary fallback={<p role="status">The location map is currently unavailable.</p>}>
            <Suspense fallback={<Skeleton className="aspect-square w-full rounded-lg" />}>
                <LocationSection {...props} />
            </Suspense>
        </ErrorBoundary>
    );
}
