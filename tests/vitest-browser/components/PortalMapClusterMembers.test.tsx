import 'leaflet/dist/leaflet.css';

import type { Map as LeafletMap } from 'leaflet';
import { createRef } from 'react';
import { MapContainer } from 'react-leaflet';

import { ClusterMembersLayer } from '@/components/portal/PortalMapClusterMembers';
import type { PortalMapResourceFeature } from '@/types/portal';

import { expect, page, render, test } from '../helpers/test';

test('spreads colocated portal records and opens their individual popups on Leaflet', async () => {
    const map = createRef<LeafletMap>();
    const members: PortalMapResourceFeature[] = [1, 2].map((id) => ({
        kind: 'resource',
        id: String(id),
        position: { lat: 52, lng: 13 },
        bounds: { north: 52, south: 52, east: 13, west: 13 },
        geometry: { type: 'point', latitude: 52, longitude: 13 },
        resource: { id, identifier: `10.5880/${id}`, title: `Dataset ${id}`, creators: [], landingPageUrl: null, resourceType: null },
    }));
    await render(
        <MapContainer ref={map} center={[52, 13]} zoom={18} maxZoom={18} style={{ width: 400, height: 300 }}>
            <ClusterMembersLayer members={members} total={2} />
        </MapContainer>,
    );

    const markers = () => [...document.querySelectorAll<HTMLElement>('.portal-circle-marker')];
    await expect.poll(() => new Set(markers().map((marker) => marker.getBoundingClientRect().x)).size).toBe(2);
    await page.elementLocator(markers()[0]).click();
    await expect.element(page.getByText(/^Dataset [12]$/)).toBeVisible();
    const zoomEnded = new Promise<void>((resolve) => map.current!.once('zoomend', () => resolve()));
    await page.getByRole('button', { name: 'Zoom out' }).click();
    await zoomEnded;
    expect(map.current?.getZoom()).toBe(17);
    await expect.poll(() => markers().length).toBe(0);
});
