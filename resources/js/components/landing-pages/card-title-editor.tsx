import { Check, Pencil, RotateCcw } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { IGSN_SECTION_LABELS, SECTION_LABELS } from '@/pages/LandingPages/lib/section-catalog';
import type { CardTitleKey, CardTitles, IgsnSection, ResourceSection } from '@/types/landing-page';

const extraLabels = { key_publication: 'Key Publication', dataset_description: 'Dataset Description', data_request: 'Data Request' };
const commonDefaults = { contact: 'Contact Information', keywords: 'Keywords', metadata_download: 'Download Metadata' };
const resourceDefaults = { ...commonDefaults, files: 'Files', creators: 'Creators', funders: 'Funders', location: 'Location' };
const igsnDefaults = { ...commonDefaults, igsn_methods: 'Methods' };

function titleLabel(id: CardTitleKey, igsn: boolean): string {
    if (id in extraLabels) return extraLabels[id as keyof typeof extraLabels];
    return igsn ? IGSN_SECTION_LABELS[id as IgsnSection] : SECTION_LABELS[id as ResourceSection];
}

export interface TitleDraft {
    titles: CardTitles;
    active: CardTitleKey | null;
    previous?: string;
}

export function normalizedTitles(titles: CardTitles): CardTitles {
    return Object.fromEntries(
        Object.entries(titles)
            .map(([id, title]) => [id, title.trim()])
            .filter(([, title]) => title !== ''),
    );
}

interface Props {
    id: CardTitleKey;
    igsn: boolean;
    draft: TitleDraft;
    onChange: (draft: TitleDraft) => void;
}

export function CardTitleEditor({ id, igsn, draft, onChange }: Props) {
    const label = titleLabel(id, igsn);
    const defaults: Partial<CardTitles> = igsn ? igsnDefaults : resourceDefaults;
    const standard = defaults[id] ?? label;
    const dynamic = id === 'data_request' || id === 'model_description';
    const current = draft.titles[id];
    const editing = draft.active === id;
    const error = [...(current ?? '').trim()].length > 120;
    const finish = (value?: string) => {
        const titles = { ...draft.titles };
        if (value?.trim()) titles[id] = value.trim();
        else delete titles[id];
        onChange({ titles, active: null });
    };
    if (editing)
        return (
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1">
                    <Input
                        autoFocus
                        aria-label={`Title for ${label}`}
                        className="h-8 min-w-0 flex-1 px-2 text-sm"
                        placeholder={standard}
                        value={current ?? (dynamic ? '' : standard)}
                        aria-invalid={error}
                        onFocus={(event) => event.target.select()}
                        onChange={(event) => {
                            const value = event.target.value;
                            onChange({ ...draft, titles: { ...draft.titles, [id]: value } });
                        }}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                                event.preventDefault();
                                if (!error) finish(current);
                            }
                        }}
                    />
                    <Button type="button" className="size-7" variant="ghost" size="icon" aria-label={`Reset ${label} title`} onClick={() => finish()}>
                        <RotateCcw />
                    </Button>
                    <Button
                        type="button"
                        className="size-7"
                        size="icon"
                        disabled={error}
                        aria-label={`Apply ${label} title`}
                        onClick={() => finish(current)}
                    >
                        <Check />
                    </Button>
                </div>
                <span className="text-xs wrap-anywhere text-muted-foreground">Default · {dynamic ? 'Depends on the resource' : standard}</span>
                {error && (
                    <span role="alert" className="block text-xs text-destructive">
                        Maximum 120 characters.
                    </span>
                )}
            </div>
        );
    return (
        <>
            <span className="min-w-0 flex-1 wrap-anywhere">
                {current?.trim() || label}
                {current?.trim() && <span className="block text-xs text-muted-foreground">{label}</span>}
            </span>
            <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7 shrink-0"
                aria-label={`Edit ${label} title`}
                onClick={() => onChange({ titles: normalizedTitles(draft.titles), active: id, previous: current })}
            >
                <Pencil />
            </Button>
        </>
    );
}
