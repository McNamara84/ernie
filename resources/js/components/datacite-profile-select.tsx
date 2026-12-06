export function DataCiteProfileSelect({ strict, onChange }: { strict: boolean; onChange: (strict: boolean) => void }) {
    return (
        <label className="inline-flex items-center gap-2 text-sm">
            DataCite profile
            <select
                className="rounded border bg-background px-2 py-1"
                value={strict ? 'v2' : 'v1'}
                onChange={(event) => onChange(event.target.value === 'v2')}
            >
                <option value="v1">Default</option>
                <option value="v2">4.7 XSD (GFZ v2)</option>
            </select>
        </label>
    );
}
