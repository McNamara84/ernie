import { X } from 'lucide-react';
import { type SubmitEvent, useEffect, useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatYearInput, parseYearInput } from '@/lib/year-range-input';
import type { PublicationYearRange } from '@/types/portal';

const LAST_YEAR = 9999;

interface PortalPublicationYearFilterProps {
    years: PublicationYearRange | null;
    onChange: (years: PublicationYearRange | null) => void;
}

/** An empty field is an open side of the range, any other text must be a year. */
function parseYear(value: string): number | null | undefined {
    return value.trim() === '' ? null : parseYearInput(value, { max: LAST_YEAR });
}

export function PortalPublicationYearFilter({ years, onChange }: PortalPublicationYearFilterProps) {
    const id = useId();
    const errorId = `${id}-error`;
    const activeFrom = years?.from ?? null;
    const activeTo = years?.to ?? null;
    const [from, setFrom] = useState(formatYearInput(activeFrom ?? undefined));
    const [to, setTo] = useState(formatYearInput(activeTo ?? undefined));
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        setFrom(formatYearInput(activeFrom ?? undefined));
        setTo(formatYearInput(activeTo ?? undefined));
        setError(null);
    }, [activeFrom, activeTo]);

    const handleSubmit = (event: SubmitEvent) => {
        event.preventDefault();
        const yearFrom = parseYear(from);
        const yearTo = parseYear(to);

        if (yearFrom === undefined || yearTo === undefined) {
            setError('Enter each year as a number, for example 2020.');
            return;
        }

        if (yearFrom !== null && yearTo !== null && yearFrom > yearTo) {
            setError('From must not be later than To.');
            return;
        }

        setError(null);
        if (yearFrom === activeFrom && yearTo === activeTo) return;
        onChange(yearFrom === null && yearTo === null ? null : { from: yearFrom, to: yearTo });
    };

    const field = (name: 'from' | 'to', label: string, value: string, setValue: (value: string) => void) => (
        <div className="min-w-0 flex-1 space-y-1">
            <Label htmlFor={`${id}-${name}`} className="text-xs text-muted-foreground">
                {label}
            </Label>
            <Input
                id={`${id}-${name}`}
                inputMode="numeric"
                autoComplete="off"
                value={value}
                onChange={(event) => setValue(event.target.value)}
                aria-invalid={error !== null}
                aria-describedby={error ? errorId : undefined}
                className="h-8 text-xs"
            />
        </div>
    );

    return (
        <form onSubmit={handleSubmit} noValidate className="space-y-3">
            <p className="text-xs text-muted-foreground">Enter a range, or only one of the two years.</p>
            <div className="flex gap-2">
                {field('from', 'From', from, setFrom)}
                {field('to', 'To', to, setTo)}
            </div>
            {error && (
                <p id={errorId} role="alert" className="text-xs text-destructive dark:text-red-400">
                    {error}
                </p>
            )}
            <div className="flex gap-2">
                <Button type="submit" size="sm" variant="outline" className="h-7 flex-1 text-xs">
                    Apply
                </Button>
                {years && (
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 text-xs"
                        onClick={() => onChange(null)}
                        aria-label="Clear publication years"
                    >
                        <X className="mr-1 h-3 w-3" />
                        Clear
                    </Button>
                )}
            </div>
        </form>
    );
}
