import { useId } from 'react';

import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export function DataCiteProfileSelect({ strict, onChange }: { strict: boolean; onChange: (strict: boolean) => void }) {
    const triggerId = useId();
    const labelId = `${triggerId}-label`;

    return (
        <div className="inline-flex items-center gap-2">
            <Label id={labelId} htmlFor={triggerId} className="whitespace-nowrap">
                DataCite profile
            </Label>
            <Select value={strict ? 'v2' : 'v1'} onValueChange={(value) => onChange(value === 'v2')}>
                <SelectTrigger id={triggerId} size="sm" className="w-40">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent aria-labelledby={labelId}>
                    <SelectItem value="v1">Default</SelectItem>
                    <SelectItem value="v2">4.7 (XSD profile)</SelectItem>
                </SelectContent>
            </Select>
        </div>
    );
}
