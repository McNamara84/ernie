import { AlertCircle, CheckCircle, Send } from 'lucide-react';
import { FormEvent, useEffect, useEffectEvent, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import type { LandingPageRepositoryContact } from '@/types/landing-page';

interface ContactPerson {
    id: number;
    name: string;
    given_name: string | null;
    family_name: string | null;
    type: string;
    source: 'creator' | 'contributor';
    has_email: boolean;
}

interface ContactModalProps {
    isOpen: boolean;
    onClose: () => void;
    selectedPerson: ContactPerson | null;
    contactPersons: ContactPerson[];
    datasetTitle: string;
    repositoryContact?: LandingPageRepositoryContact | null;
    recipientPolicy?: 'selectable' | 'all-contacts-and-team';
    hasDataPublicationTeamRecipient?: boolean;
}

type FormStatus = 'idle' | 'submitting' | 'success' | 'error';

/**
 * Contact Modal for Landing Pages
 *
 * Allows users to send messages to contact persons without exposing email addresses.
 * Includes honeypot spam protection.
 *
 * The contact form URL is computed from the current page path by appending '/contact'.
 * Published, draft, and authenticated session-preview landing pages expose a
 * matching contact endpoint at that path.
 */
export function ContactModal({
    isOpen,
    onClose,
    selectedPerson,
    contactPersons,
    datasetTitle,
    repositoryContact = null,
    recipientPolicy = 'selectable',
    hasDataPublicationTeamRecipient = false,
}: ContactModalProps) {
    const [formStatus, setFormStatus] = useState<FormStatus>('idle');
    const [errorMessage, setErrorMessage] = useState<string>('');

    // Compute contact URL from current path (published, draft, and session preview pages).
    // The contact endpoint is at the current landing page path + '/contact'
    const contactUrl = typeof window !== 'undefined' ? `${window.location.pathname}/contact` : '/contact';

    // Form fields
    const [senderName, setSenderName] = useState('');
    const [senderEmail, setSenderEmail] = useState('');
    const [message, setMessage] = useState('');
    const isDataRequest = recipientPolicy === 'all-contacts-and-team';
    const initialSendToAll = repositoryContact === null && (isDataRequest || selectedPerson === null);
    const [sendToAll, setSendToAll] = useState(initialSendToAll);
    const [copyToSender, setCopyToSender] = useState(false);
    const [honeypot, setHoneypot] = useState(''); // Should remain empty

    // Keep sendToAll in sync when the modal opens or selectedPerson changes
    useEffect(() => {
        if (isOpen) {
            setSendToAll(initialSendToAll);
        }
    }, [initialSendToAll, isOpen]);

    const resetForm = () => {
        setSenderName('');
        setSenderEmail('');
        setMessage('');
        setSendToAll(initialSendToAll);
        setCopyToSender(false);
        setHoneypot('');
        setFormStatus('idle');
        setErrorMessage('');
    };

    const handleClose = () => {
        if (formStatus !== 'submitting') {
            resetForm();
            onClose();
        }
    };

    const closeAfterSuccess = useEffectEvent(handleClose);
    useEffect(() => {
        if (!isOpen || formStatus !== 'success') return;

        const timer = setTimeout(closeAfterSuccess, 3000);
        return () => clearTimeout(timer);
    }, [formStatus, isOpen]);

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();

        // Client-side validation
        if (!senderName.trim()) {
            setErrorMessage('Please enter your name.');
            return;
        }
        if (!senderEmail.trim() || !senderEmail.includes('@')) {
            setErrorMessage('Please enter a valid email address.');
            return;
        }
        if (message.trim().length < 10) {
            setErrorMessage('Please enter a message (at least 10 characters).');
            return;
        }

        setFormStatus('submitting');
        setErrorMessage('');

        const shouldSendToAll = repositoryContact === null && (isDataRequest || sendToAll || selectedPerson === null);

        try {
            const response = await fetch(contactUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-CSRF-TOKEN': document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') || '',
                },
                body: JSON.stringify({
                    sender_name: senderName.trim(),
                    sender_email: senderEmail.trim(),
                    message: message.trim(),
                    data_request: isDataRequest,
                    // Data requests always target every available contact person.
                    send_to_all: shouldSendToAll,
                    copy_to_sender: copyToSender,
                    resource_creator_id: !shouldSendToAll && selectedPerson?.source === 'creator' ? selectedPerson.id : null,
                    resource_contributor_id: !shouldSendToAll && selectedPerson?.source === 'contributor' ? selectedPerson.id : null,
                    repository_contact_type: repositoryContact?.type ?? null,
                    // Honeypot field - bots will fill this
                    website_url: honeypot,
                }),
            });

            if (response.ok) {
                setFormStatus('success');
            } else {
                const data = await response.json();
                setErrorMessage(data.message || 'Failed to send message. Please try again.');
                setFormStatus('error');
            }
        } catch {
            setErrorMessage('Network error. Please try again.');
            setFormStatus('error');
        }
    };

    const recipientLabel =
        repositoryContact?.label ??
        (isDataRequest
            ? hasDataPublicationTeamRecipient
                ? contactPersons.length > 0
                    ? `Data publication team and all contact persons (${contactPersons.length})`
                    : 'Data publication team'
                : `All contact persons (${contactPersons.length})`
            : sendToAll
              ? `All contact persons (${contactPersons.length})`
              : selectedPerson?.name || 'Selected contact');

    const dataRequestSuccessMessage = hasDataPublicationTeamRecipient
        ? contactPersons.length > 0
            ? 'The data publication team and all contact persons will receive your message and can reply directly to your email.'
            : 'The data publication team will receive your message and can reply directly to your email.'
        : 'All contact persons will receive your message and can reply directly to your email.';

    return (
        <Dialog open={isOpen} onOpenChange={(open) => !open && handleClose()}>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>Contact Request</DialogTitle>
                    <DialogDescription>
                        Send a message regarding: <span className="font-medium">{datasetTitle}</span>
                    </DialogDescription>
                </DialogHeader>

                {formStatus === 'success' ? (
                    <div className="flex flex-col items-center gap-4 py-8">
                        <CheckCircle className="h-12 w-12 text-green-500 dark:text-green-400" />
                        <p className="text-center font-medium text-green-700 dark:text-green-400">Message sent successfully!</p>
                        <p className="text-center text-sm text-gray-500 dark:text-gray-400">
                            {isDataRequest
                                ? dataRequestSuccessMessage
                                : 'The contact person(s) will receive your message and can reply directly to your email.'}
                        </p>
                    </div>
                ) : (
                    <form onSubmit={handleSubmit} className="space-y-4">
                        {/* Recipient selection - only show if multiple persons and not pre-selected for all */}
                        {!isDataRequest && repositoryContact === null && contactPersons.length > 1 && selectedPerson !== null && (
                            <div className="space-y-2">
                                <Label>Send to</Label>
                                <RadioGroup value={sendToAll ? 'all' : 'single'} onValueChange={(v: string) => setSendToAll(v === 'all')}>
                                    <div className="flex items-center space-x-2">
                                        <RadioGroupItem value="single" id="single" />
                                        <Label htmlFor="single" className="font-normal">
                                            {selectedPerson.name} only
                                        </Label>
                                    </div>
                                    <div className="flex items-center space-x-2">
                                        <RadioGroupItem value="all" id="all" />
                                        <Label htmlFor="all" className="font-normal">
                                            All contact persons ({contactPersons.length})
                                        </Label>
                                    </div>
                                </RadioGroup>
                            </div>
                        )}

                        {/* Recipient display for single selection or "all" */}
                        {(isDataRequest || repositoryContact !== null || contactPersons.length === 1 || selectedPerson === null) && (
                            <div className="rounded-lg bg-gray-50 p-3 text-sm dark:bg-gray-800">
                                <span className="text-gray-500 dark:text-gray-400">To: </span>
                                <span className="font-medium">{recipientLabel}</span>
                            </div>
                        )}

                        {/* Sender name */}
                        <div className="space-y-2">
                            <Label htmlFor="sender-name">Your name *</Label>
                            <Input
                                id="sender-name"
                                type="text"
                                value={senderName}
                                onChange={(e) => setSenderName(e.target.value)}
                                placeholder="John Doe"
                                disabled={formStatus === 'submitting'}
                                required
                            />
                        </div>

                        {/* Sender email */}
                        <div className="space-y-2">
                            <Label htmlFor="sender-email">Your email *</Label>
                            <Input
                                id="sender-email"
                                type="email"
                                value={senderEmail}
                                onChange={(e) => setSenderEmail(e.target.value)}
                                placeholder="john.doe@example.com"
                                disabled={formStatus === 'submitting'}
                                required
                            />
                        </div>

                        {/* Message */}
                        <div className="space-y-2">
                            <Label htmlFor="message">Message *</Label>
                            <Textarea
                                id="message"
                                value={message}
                                onChange={(e) => setMessage(e.target.value)}
                                placeholder="Your message..."
                                rows={5}
                                disabled={formStatus === 'submitting'}
                                required
                                minLength={10}
                            />
                            <p className="text-xs text-gray-500 dark:text-gray-400">Minimum 10 characters</p>
                        </div>

                        {/* Copy to sender checkbox */}
                        <div className="flex items-center space-x-2">
                            <Checkbox
                                id="copy-to-sender"
                                checked={copyToSender}
                                onCheckedChange={(checked) => setCopyToSender(checked === true)}
                                disabled={formStatus === 'submitting'}
                            />
                            <Label htmlFor="copy-to-sender" className="text-sm font-normal">
                                Send me a copy of this message
                            </Label>
                        </div>

                        {/* Honeypot field - hidden from humans */}
                        <div className="absolute -left-[9999px] opacity-0" aria-hidden="true">
                            <Input
                                type="text"
                                name="website_url"
                                tabIndex={-1}
                                autoComplete="off"
                                value={honeypot}
                                onChange={(e) => setHoneypot(e.target.value)}
                            />
                        </div>

                        {/* Error message */}
                        {errorMessage && (
                            <div className="flex items-center gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-400">
                                <AlertCircle className="h-4 w-4 flex-shrink-0" />
                                {errorMessage}
                            </div>
                        )}

                        <DialogFooter className="gap-3 sm:gap-3">
                            <Button type="button" variant="outline" onClick={handleClose} disabled={formStatus === 'submitting'}>
                                Cancel
                            </Button>
                            <Button
                                type="submit"
                                disabled={formStatus === 'submitting'}
                                className="gap-2 bg-gfz-primary text-gfz-primary-foreground hover:bg-gfz-primary/90"
                            >
                                {formStatus === 'submitting' ? (
                                    <>
                                        <Spinner size="sm" />
                                        Sending...
                                    </>
                                ) : (
                                    <>
                                        <Send className="h-4 w-4" />
                                        Send Message
                                    </>
                                )}
                            </Button>
                        </DialogFooter>
                    </form>
                )}
            </DialogContent>
        </Dialog>
    );
}
