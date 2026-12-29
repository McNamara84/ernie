import { validateTextLength } from '@/utils/validation-rules';

/** Longest title that the editor can save. StoreResourceRequest and StoreDraftResourceRequest use the same limit. */
export const TITLE_MAX_LENGTH = 255;

/** Null when the title is short enough to be saved. */
export function titleLengthError(title: string): string | null {
    return validateTextLength(title, { max: TITLE_MAX_LENGTH, fieldName: 'Title' }).error ?? null;
}
