import type { DataCiteUploadResult } from '@/components/unified-dropzone';
import { ApiError, apiErrorMessage, apiRequest } from '@/lib/api-client';
import { relatedIdentifierReport } from '@/lib/related-identifier-import-report';
import { editor as editorRoute } from '@/routes';
import { uploadJson as uploadJsonRoute, uploadXml as uploadXmlRoute } from '@/routes/dashboard';
import type { JsonUploadSuccessResponse, XmlUploadSuccessResponse } from '@/types/upload';

async function uploadSessionFile(file: File, route: { url: () => string }, sessionQueryKey: string): Promise<DataCiteUploadResult> {
    const formData = new FormData();
    formData.append('file', file);
    const filename = file.name;

    try {
        const data = await apiRequest<XmlUploadSuccessResponse | JsonUploadSuccessResponse>(route.url(), { method: 'POST', body: formData });
        const merged = data.deduplicatedGeoLocations ?? 0;
        const mergeMessage = merged > 0 ? `${merged} identical location ${merged === 1 ? 'entry was' : 'entries were'} merged.` : null;
        const resourceId = data.resourceId !== undefined && data.resourceId !== null ? String(data.resourceId).trim() : '';
        const report = 'relatedIdentifiersWithoutType' in data ? relatedIdentifierReport(data) : null;
        const sessionKey = data.sessionKey ? String(data.sessionKey).trim() : '';
        const notices = {
            ...(mergeMessage ? { message: mergeMessage } : {}),
            ...(report ? { relatedIdentifierReport: report } : {}),
            ...(data.shortenedTitles?.length ? { shortenedTitles: data.shortenedTitles } : {}),
            ...(data.missingMainTitle ? { missingMainTitle: true } : {}),
        };

        if (resourceId !== '') {
            return {
                success: true,
                uploadKind: 'datacite',
                filename,
                resourceId,
                sessionKey: sessionKey || null,
                editorUrl: editorRoute({ query: { resourceId } }).url,
                ...notices,
            };
        }

        if (sessionKey !== '') {
            return {
                success: true,
                uploadKind: 'datacite',
                filename,
                resourceId: null,
                sessionKey,
                editorUrl: editorRoute({ query: { [sessionQueryKey]: sessionKey } }).url,
                ...notices,
            };
        }

        throw new Error('Upload completed but no editor target was returned for ' + filename + '.');
    } catch (error) {
        console.error(`${sessionQueryKey} upload failed`, error);
        if (error instanceof Error && !(error instanceof ApiError)) {
            throw error;
        }
        throw new Error(apiErrorMessage(error, `Failed to upload ${filename}`), { cause: error });
    }
}

export const handleXmlFiles = async (files: File[]): Promise<DataCiteUploadResult | undefined> => {
    if (!files.length) return undefined;
    return uploadSessionFile(files[0], uploadXmlRoute, 'xmlSession');
};

export const handleJsonFiles = async (files: File[]): Promise<DataCiteUploadResult | undefined> => {
    if (!files.length) return undefined;
    return uploadSessionFile(files[0], uploadJsonRoute, 'jsonSession');
};
