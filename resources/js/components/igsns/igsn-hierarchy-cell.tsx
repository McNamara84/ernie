import { ChevronDown, ChevronRight } from 'lucide-react';

import { Button, buttonVariants } from '@/components/ui/button';
import type { IgsnSampleRow } from '@/hooks/use-igsn-hierarchy';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

const INDENT = 24;
const MAX_INDENT_LEVELS = 5;
// Table cell padding plus half the width of the disclosure slot.
const GUIDE_START = 8 + 14;

export function IgsnBranchIndent({ depth }: { depth: number }) {
    return <span aria-hidden="true" className="shrink-0" style={{ width: Math.min(depth, MAX_INDENT_LEVELS) * INDENT }} />;
}

interface IgsnHierarchyCellProps {
    row: IgsnSampleRow;
    filtered: boolean;
    disabled: boolean;
    onToggle: () => void;
}

export function IgsnHierarchyCell({ row, filtered, disabled, onToggle }: IgsnHierarchyCellProps) {
    const { sample, continuation, last, open, parent } = row;
    const level = Math.min(continuation.length, MAX_INDENT_LEVELS);
    const hierarchy = sample.hierarchy;
    const childCount = hierarchy?.child_count ?? 0;
    const hasChildren = childCount > 0;
    const label = sample.igsn || sample.title;
    const branchStyle = 'relative z-[1] size-7 border-input bg-background';

    return (
        <div className="flex items-center gap-1" style={{ paddingLeft: level * INDENT }}>
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 text-muted-foreground/60">
                {continuation
                    .slice(1, level)
                    .map((continues, i) =>
                        continues ? <span key={i} className="absolute inset-y-0 w-px bg-current" style={{ left: GUIDE_START + i * INDENT }} /> : null,
                    )}
                {level > 0 && (
                    <>
                        <span
                            className={cn('absolute top-0 w-px bg-current', last ? 'h-1/2' : 'h-full')}
                            style={{ left: GUIDE_START + (level - 1) * INDENT }}
                        />
                        <span
                            className="absolute top-1/2 h-px bg-current"
                            style={{
                                left: GUIDE_START + (level - 1) * INDENT,
                                width: hasChildren ? 11 : INDENT * 1.5,
                            }}
                        />
                    </>
                )}
                {open && <span className="absolute top-1/2 bottom-0 w-px bg-current" style={{ left: GUIDE_START + level * INDENT }} />}
            </div>
            {hasChildren ? (
                filtered ? (
                    <span aria-hidden="true" className={cn(buttonVariants({ variant: 'outline', size: 'icon' }), branchStyle)}>
                        <ChevronDown className="size-[15px]" />
                    </span>
                ) : (
                    <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className={branchStyle}
                        aria-expanded={open}
                        aria-label={`${open ? 'Collapse' : 'Expand'} children of ${label}`}
                        disabled={disabled}
                        onClick={onToggle}
                    >
                        {open ? <ChevronDown className="size-[15px]" /> : <ChevronRight className="size-[15px]" />}
                    </Button>
                )
            ) : (
                <span aria-hidden="true" className="size-7 shrink-0" />
            )}
            <div className="relative leading-tight">
                <div className="font-mono">{sample.igsn || '-'}</div>
                {parent && <span className="sr-only">Child of {parent.igsn || parent.title}</span>}
                {hierarchy?.context ? (
                    <div className="text-xs text-muted-foreground">Context</div>
                ) : (
                    <>
                        {filtered && <span className="sr-only">Matching sample</span>}
                        {!filtered && hasChildren && (
                            <div className="text-xs text-muted-foreground">
                                {formatNumber(childCount)} {childCount === 1 ? 'child' : 'children'}
                            </div>
                        )}
                    </>
                )}
                {hierarchy?.parent_unavailable && <div className="text-xs text-muted-foreground">Parent unavailable</div>}
            </div>
        </div>
    );
}
