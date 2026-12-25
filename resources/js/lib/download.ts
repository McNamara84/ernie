import type { ValidationError } from '@/components/ui/validation-error-modal';
import { apiErrorBody, apiFetchOk, type ApiRequestInit, isApiStatus } from '@/lib/api-client';

/**
 * Let the browser save a file that the server generates.
 *
 * @param fallbackFilename - Used when the server does not name the file
 * @returns The response headers, which may contain warnings about the file
 */
export async function downloadFile(url: string, fallbackFilename: string, init?: ApiRequestInit): Promise<Headers> {
    const response = await apiFetchOk(url, init);
    const filename = response.headers.get('content-disposition')?.match(/filename="?([^"]+)"?/)?.[1] ?? fallbackFilename;

    const objectUrl = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(objectUrl);

    return response.headers;
}

/** What the schema validation found in a rejected export, or `null` when the export failed for another reason. */
export function exportValidationErrors(error: unknown): { errors: ValidationError[]; schemaVersion?: string } | null {
    const body = apiErrorBody<{ errors: ValidationError[]; schema_version: string }>(error);

    return isApiStatus(error, 422) && Array.isArray(body?.errors) ? { errors: body.errors, schemaVersion: body.schema_version } : null;
}
