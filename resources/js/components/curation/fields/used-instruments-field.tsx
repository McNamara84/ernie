import { AlertCircle, ExternalLink, Fingerprint, Info, X } from 'lucide-react';
import { useMemo } from 'react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { Label } from '@/components/ui/label';
import { usePid4instInstruments } from '@/hooks/use-pid4inst-instruments';
import { cn } from '@/lib/utils';
import type { InstrumentSelection } from '@/types';

/** Whether instruments can be selected, as the PID settings say. */
export type Pid4instAvailability = 'checking' | 'available' | 'unavailable';

/**
 * Compare bare identifiers and known resolver URLs, ignoring case only for DOIs.
 * This key never replaces the selected identifier.
 */
function instrumentKey(pid: string, type: string): string {
    let value = pid.trim();
    try {
        const url = new URL(value);
        const host = type === 'Handle' ? 'hdl.handle.net' : type === 'DOI' ? 'doi.org' : null;
        if (url.hostname === host && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.port) {
            value = url.pathname.replace(/^\//, '');
        }
    } catch {
        // Bare identifiers keep their exact value.
    }
    return type + ':' + (type === 'DOI' ? value.toLowerCase() : value);
}

interface UsedInstrumentsFieldProps {
    selectedInstruments: InstrumentSelection[];
    onChange: (instruments: InstrumentSelection[]) => void;
    /** While `checking`, the field looks as it does while the instrument list loads. */
    availability?: Pid4instAvailability;
    isResolving?: boolean;
    resolutionError?: string | null;
    resolveAgain?: () => void;
}

/**
 * Used Instruments Field Component
 *
 * Provides a searchable interface for selecting research instruments
 * from the combined B2INST and DataCite PIDINST vocabulary. Instruments are identified by
 * persistent identifiers (PIDs) and will be exported as DataCite
 * relatedIdentifiers with relationType="IsCollectedBy".
 *
 * Features:
 * - Searchable combobox with instrument names
 * - Card-based display of selected instruments with PID badges
 * - Links to instrument landing pages
 * - Error handling and retry functionality
 * - Accessibility compliant (WCAG 2.1 AA)
 */
export default function UsedInstrumentsField({
    selectedInstruments,
    onChange,
    availability = 'available',
    isResolving = false,
    resolutionError,
    resolveAgain,
}: UsedInstrumentsFieldProps) {
    const selectionEnabled = availability === 'available';
    const { instruments, isLoading, error: listError, refetch } = usePid4instInstruments({ enabled: selectionEnabled });
    // While PID4INST is checked or disabled, the list is not requested, and an
    // error that an earlier editor left in the query cache is not shown.
    const error = selectionEnabled ? listError : null;
    const isListPending = availability === 'checking' || (selectionEnabled && isLoading);

    // Convert instruments to ComboboxOption format, excluding already selected
    const comboboxOptions: ComboboxOption[] = useMemo(() => {
        if (!instruments) return [];

        const selectedPids = new Set(selectedInstruments.map((inst) => instrumentKey(inst.pid, inst.pidType)));
        return instruments
            .filter((inst) => !selectedPids.has(instrumentKey(inst.pid, inst.pidType)))
            .map((inst) => ({
                value: inst.pidType + ':' + inst.pid,
                label: inst.name,
                data: {
                    pid: inst.pid,
                    pidType: inst.pidType,
                    description: inst.description,
                    owners: inst.owners,
                    instrument: inst,
                },
            }));
    }, [instruments, selectedInstruments]);

    const handleSelectInstrument = (value: string | undefined) => {
        if (!value) return;

        const instrument = instruments?.find((inst) => inst.pidType + ':' + inst.pid === value);
        if (instrument) {
            onChange([
                ...selectedInstruments,
                {
                    pid: instrument.pid,
                    pidType: instrument.pidType,
                    name: instrument.name,
                },
            ]);
        }
    };

    const handleRemoveInstrument = (pid: string, pidType: string) => {
        onChange(selectedInstruments.filter((inst) => inst.pid !== pid || inst.pidType !== pidType));
    };

    /**
     * Build the landing page URL for an instrument PID.
     * For Handle PIDs, resolve via hdl.handle.net.
     */
    const getInstrumentUrl = (pid: string, pidType: string): string => {
        // If pid is already a full URL, return it directly
        if (pid.startsWith('http://') || pid.startsWith('https://')) {
            return pid;
        }

        if (pidType === 'Handle' || pidType === 'handle') {
            return `https://hdl.handle.net/${pid}`;
        }
        if (pidType === 'DOI' || pidType === 'doi') {
            return `https://doi.org/${pid}`;
        }
        // For unknown types, attempt Handle resolution
        return `https://hdl.handle.net/${pid}`;
    };

    return (
        <div className="space-y-4">
            {/* Info Banner */}
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 dark:border-blue-800 dark:bg-blue-950/50">
                <div className="flex items-start gap-2">
                    <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                    <p className="text-sm text-blue-900 dark:text-blue-300">
                        Select the research instruments used to collect this dataset. Instruments are sourced from the{' '}
                        <a
                            href="https://b2inst.gwdg.de"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-medium underline hover:text-blue-700 dark:hover:text-blue-200"
                        >
                            B2INST registry
                        </a>
                        {' and '}
                        <a href="https://commons.datacite.org" target="_blank" rel="noopener noreferrer" className="font-medium underline">
                            DataCite
                        </a>
                        . Each instrument will be linked via its persistent identifier, including Handles and DOIs (PIDINST).
                    </p>
                </div>
            </div>

            {/* Error State */}
            {error && (
                <Alert variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertTitle>Unable to load instrument data</AlertTitle>
                    <AlertDescription className="flex items-center gap-2">
                        <span>{error}</span>
                        <Button variant="outline" size="sm" onClick={refetch} className="ml-2 h-7 px-2">
                            Retry
                        </Button>
                    </AlertDescription>
                </Alert>
            )}

            {/* Instrument Selection */}
            <div className="space-y-3">
                <Label htmlFor="instrument-search" className="text-base font-semibold">
                    Add Instrument
                </Label>

                <Combobox
                    id="instrument-search"
                    options={comboboxOptions}
                    onChange={handleSelectInstrument}
                    placeholder="Search for an instrument (e.g., magnetometer, spectrometer...)"
                    searchPlaceholder="Type to search..."
                    emptyMessage="No instruments found"
                    disabled={!selectionEnabled || isListPending || !!error}
                    clearable={false}
                    renderOption={(option) => (
                        <div className="flex flex-col gap-0.5">
                            <span className="font-medium">{option.label}</span>
                            {(option.data?.owners as string[])?.length > 0 && (
                                <div className="flex items-center gap-1 text-xs text-muted-foreground">
                                    <span>{(option.data?.owners as string[]).join(', ')}</span>
                                </div>
                            )}
                        </div>
                    )}
                />
            </div>

            {availability === 'unavailable' && (
                <p className="text-sm text-muted-foreground">Instrument selection is disabled. Existing instruments are retained.</p>
            )}
            {resolutionError && (
                <Alert variant="destructive">
                    <AlertDescription>{resolutionError}</AlertDescription>
                </Alert>
            )}
            {selectedInstruments.length > 0 && resolveAgain && (
                <Button type="button" variant="outline" onClick={resolveAgain} disabled={isResolving}>
                    {isResolving ? 'Resolving names…' : 'Resolve names again'}
                </Button>
            )}
            {/* Selected Instruments */}
            {selectedInstruments.length > 0 && (
                <div className="space-y-4">
                    <div className="flex items-center justify-between">
                        <Label className="text-base font-semibold">Selected Instruments ({selectedInstruments.length})</Label>
                    </div>

                    <div className="grid gap-4 md:grid-cols-2">
                        {selectedInstruments.map((inst) => (
                            <Card key={inst.pidType + ':' + inst.pid} className="p-4">
                                <div className="space-y-3">
                                    {/* Instrument Name with Remove Button */}
                                    <div className="flex items-start justify-between gap-2">
                                        <h4 className="text-base leading-tight font-semibold">{inst.name}</h4>
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            onClick={() => handleRemoveInstrument(inst.pid, inst.pidType)}
                                            className="h-8 w-8 shrink-0 p-0"
                                            aria-label={`Remove ${inst.name}`}
                                        >
                                            <X className="h-4 w-4" />
                                        </Button>
                                    </div>

                                    {inst.resolution?.status === 'identifier_conflict' && (
                                        <div className="text-sm text-amber-800 dark:text-amber-200" role="status">
                                            <p>B2INST lists different identifiers for this instrument. The imported PID has been retained.</p>
                                            <ul className="mt-1 list-inside list-disc break-all">
                                                {inst.resolution.identifiers?.map((identifier, index) => (
                                                    <li key={index}>
                                                        {identifier.type}: {identifier.value} ({identifier.source})
                                                    </li>
                                                ))}
                                            </ul>
                                        </div>
                                    )}
                                    {inst.resolution?.status === 'not_found' && (
                                        <p className="text-sm text-muted-foreground">
                                            Instrument name not found in the local registry. Ask an administrator to update the registry, then resolve
                                            names again.
                                        </p>
                                    )}
                                    {inst.resolution?.status === 'ambiguous' && (
                                        <p className="text-sm text-muted-foreground">
                                            Multiple registry records match this identifier. Please verify the instrument.
                                        </p>
                                    )}
                                    {inst.resolution?.status === 'unavailable' && (
                                        <p className="text-sm text-muted-foreground">
                                            The local instrument registry is unavailable or disabled. The instrument has been retained.
                                        </p>
                                    )}
                                    {/* PID Badge */}
                                    <div className="flex flex-wrap items-center gap-2">
                                        <a
                                            href={getInstrumentUrl(inst.pid, inst.pidType)}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex"
                                        >
                                            <Badge
                                                variant="outline"
                                                className="cursor-pointer text-xs transition-colors hover:bg-accent hover:text-accent-foreground"
                                            >
                                                <Fingerprint className="mr-1 h-3 w-3" />
                                                {inst.pidType}: {inst.pid}
                                                <ExternalLink className="ml-1 h-3 w-3" />
                                            </Badge>
                                        </a>
                                    </div>
                                </div>
                            </Card>
                        ))}
                    </div>
                </div>
            )}

            {/* Empty State. While the list loads, both messages share one grid cell,
                so the box keeps its final height and the sections below do not move. */}
            {availability !== 'unavailable' && !error && selectedInstruments.length === 0 && (
                <div className="grid rounded-lg border border-dashed p-8 text-center">
                    <p className={cn('col-start-1 row-start-1 text-sm text-muted-foreground', isListPending && 'invisible')}>
                        No instruments selected yet. Use the search above to add instruments used for data collection.
                    </p>
                    {isListPending && (
                        <p role="status" className="col-start-1 row-start-1 self-center text-sm text-muted-foreground">
                            Loading instruments…
                        </p>
                    )}
                </div>
            )}
        </div>
    );
}
