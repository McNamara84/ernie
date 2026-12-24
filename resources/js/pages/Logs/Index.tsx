import { Head, router } from '@inertiajs/react';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import AppLayout from '@/layouts/app-layout';
import ApplicationLogsPanel, { type ApplicationLogsPanelProps } from '@/pages/Logs/components/application-logs-panel';
import BackgroundJobsPanel from '@/pages/Logs/components/background-jobs-panel';
import PublicTrafficPanel from '@/pages/Logs/components/public-traffic-panel';
import SystemMetricsPanel from '@/pages/Logs/components/system-metrics-panel';
import { type BreadcrumbItem } from '@/types';

type LogsTab = 'logs' | 'jobs' | 'system';

interface LogsIndexProps extends Omit<ApplicationLogsPanelProps, 'logs' | 'pagination'> {
    tab: LogsTab;
    active_background_jobs: number;
    /** Null on the other tabs, which do not wait for the log files. */
    logs: ApplicationLogsPanelProps['logs'] | null;
    pagination: ApplicationLogsPanelProps['pagination'] | null;
}

const breadcrumbs: BreadcrumbItem[] = [{ title: 'Logs', href: '/logs' }];

export default function Index({ tab, active_background_jobs, logs, pagination, ...logsProps }: LogsIndexProps) {
    // Shows the selected tab at once while the server still prepares its URL.
    const [requestedTab, setRequestedTab] = useState<LogsTab | null>(null);
    const [listedActiveJobs, setListedActiveJobs] = useState<number | null>(null);
    const [systemRefreshKey, setSystemRefreshKey] = useState(0);
    const { level, search, per_page } = logsProps.filters;
    const shownTab = requestedTab ?? tab;
    // The open list is newer than the number sent with the page.
    const activeJobs = shownTab === 'jobs' ? (listedActiveJobs ?? active_background_jobs) : active_background_jobs;

    const selectTab = (value: string) => {
        const nextTab = value as LogsTab;
        setRequestedTab(nextTab);
        router.get(
            '/logs',
            {
                ...(nextTab === 'logs' ? {} : { tab: nextTab }),
                // Returning to the log entries keeps their filters.
                ...(level ? { level } : {}),
                ...(search ? { search } : {}),
                per_page,
            },
            {
                preserveState: true,
                preserveScroll: true,
                // A visit replaced by the next tab ends as well, but must not reset that tab.
                onFinish: () => setRequestedTab((current) => (current === nextTab ? null : current)),
            },
        );
    };

    return (
        <AppLayout breadcrumbs={breadcrumbs}>
            <Head title="Logs" />

            <Tabs value={shownTab} onValueChange={selectTab} className="h-full min-w-0 flex-1 gap-4 p-4">
                <TabsList aria-label="Logs sections">
                    <TabsTrigger value="logs">Logs</TabsTrigger>
                    <TabsTrigger value="jobs">
                        Background jobs{' '}
                        {activeJobs > 0 && (
                            <Badge variant="secondary" className="px-1.5 tabular-nums">
                                {activeJobs} <span className="sr-only">active</span>
                            </Badge>
                        )}
                    </TabsTrigger>
                    <TabsTrigger value="system">System</TabsTrigger>
                </TabsList>

                <TabsContent value="logs" className="min-w-0">
                    {logs && pagination ? (
                        <ApplicationLogsPanel {...logsProps} logs={logs} pagination={pagination} />
                    ) : (
                        <div role="status" aria-label="Loading log entries" className="space-y-4">
                            <Skeleton className="h-16 w-full" />
                            <Skeleton className="h-96 w-full" />
                        </div>
                    )}
                </TabsContent>

                <TabsContent value="jobs" className="min-w-0">
                    <BackgroundJobsPanel onActiveCountChange={setListedActiveJobs} />
                </TabsContent>

                <TabsContent value="system" className="min-w-0 space-y-4">
                    <div className="flex justify-end">
                        <Button type="button" variant="outline" size="sm" onClick={() => setSystemRefreshKey((value) => value + 1)}>
                            <RefreshCw aria-hidden="true" className="mr-2 size-4" />
                            Refresh
                        </Button>
                    </div>
                    <PublicTrafficPanel refreshKey={systemRefreshKey} />
                    <SystemMetricsPanel refreshKey={systemRefreshKey} />
                </TabsContent>
            </Tabs>
        </AppLayout>
    );
}
