import axios, { isAxiosError } from 'axios';
import { type FormEvent, useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export function CollectorReviewDialog({
    sampleId,
    collector,
    onSaved,
}: {
    sampleId: number;
    collector: { name: string; orcid: string | null };
    onSaved: () => void;
}) {
    const id = useId();
    const [open, setOpen] = useState(false);
    const [type, setType] = useState('');
    const [name, setName] = useState(collector.name);
    const [givenName, setGivenName] = useState('');
    const [familyName, setFamilyName] = useState('');
    const [orcid, setOrcid] = useState(collector.orcid ?? '');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    async function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        setSaving(true);
        setError('');
        try {
            await axios.patch('/igsns/' + sampleId + '/collector', {
                type,
                name,
                given_name: type === 'Personal' ? givenName : null,
                family_name: type === 'Personal' ? familyName : null,
                orcid: type === 'Personal' ? orcid : null,
            });
            setOpen(false);
            onSaved();
        } catch (failure) {
            setError(
                isAxiosError<{ message?: string }>(failure)
                    ? (failure.response?.data.message ?? 'The collector could not be saved.')
                    : 'The collector could not be saved.',
            );
        } finally {
            setSaving(false);
        }
    }

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
                <Button variant="link" size="sm" className="h-auto px-0 py-0">
                    Review collector
                </Button>
            </DialogTrigger>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Review collector</DialogTitle>
                    <DialogDescription>Confirm the collector type to enable the IGSN Core export.</DialogDescription>
                </DialogHeader>
                <form className="space-y-4" onSubmit={(event) => void save(event)}>
                    <div className="space-y-1">
                        <Label htmlFor={id + '-type'}>Collector type</Label>
                        <Select value={type} onValueChange={setType}>
                            <SelectTrigger id={id + '-type'}>
                                <SelectValue placeholder="Choose a type" />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="Personal">Person</SelectItem>
                                <SelectItem value="Organizational">Organization</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor={id + '-name'}>Collector name</Label>
                        <Input
                            id={id + '-name'}
                            value={name}
                            onChange={(event) => setName(event.target.value)}
                            required
                            maxLength={type === 'Organizational' ? 255 : 1000}
                        />
                    </div>
                    {type === 'Personal' && (
                        <>
                            <div className="grid gap-3 sm:grid-cols-2">
                                <div className="space-y-1">
                                    <Label htmlFor={id + '-given'}>Given name</Label>
                                    <Input
                                        id={id + '-given'}
                                        value={givenName}
                                        onChange={(event) => setGivenName(event.target.value)}
                                        maxLength={255}
                                    />
                                </div>
                                <div className="space-y-1">
                                    <Label htmlFor={id + '-family'}>Family name</Label>
                                    <Input
                                        id={id + '-family'}
                                        value={familyName}
                                        onChange={(event) => setFamilyName(event.target.value)}
                                        maxLength={255}
                                    />
                                </div>
                            </div>
                            <div className="space-y-1">
                                <Label htmlFor={id + '-orcid'}>ORCID</Label>
                                <Input id={id + '-orcid'} value={orcid} onChange={(event) => setOrcid(event.target.value)} maxLength={255} />
                            </div>
                        </>
                    )}
                    {error && (
                        <p role="alert" className="text-sm text-destructive">
                            {error}
                        </p>
                    )}
                    <DialogFooter>
                        <Button type="submit" disabled={!type || !name.trim() || saving}>
                            {saving ? 'Saving…' : 'Save collector'}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
