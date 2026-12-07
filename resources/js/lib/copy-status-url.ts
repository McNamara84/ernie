import { toast } from 'sonner';

export async function copyStatusUrl(
    text: string,
    successMessage: string,
    successDescription?: string,
    errorMessage = 'Failed to copy URL to clipboard',
): Promise<boolean> {
    if (typeof navigator === 'undefined' || typeof navigator.clipboard?.writeText !== 'function') {
        toast.error(errorMessage);

        return false;
    }

    try {
        await navigator.clipboard.writeText(text);
        toast.success(successMessage, {
            description: successDescription,
            duration: 3000,
        });

        return true;
    } catch {
        toast.error(errorMessage);

        return false;
    }
}
