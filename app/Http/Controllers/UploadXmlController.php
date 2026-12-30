<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Enums\UploadErrorCode;
use App\Exceptions\DuplicateUploadedResourceDoiException;
use App\Http\Requests\UploadXmlRequest;
use App\Services\DataCite\DataCiteProfileResourceService;
use App\Services\ResourceStorageService;
use App\Services\SizeFormat\ContentMetadataImportEvidenceService;
use App\Services\UploadLogService;
use App\Services\Uploads\UploadedResourceDraftService;
use App\Services\Xml\DataCiteXmlImportParser;
use App\Support\DataCite\Profile\DataCiteProfile;
use App\Support\DataCite\Profile\ProfileCodec;
use App\Support\GeoLocations\GeoLocationWriteReport;
use App\Support\UploadError;
use App\Support\Xml\XmlElementHelpers;
use App\Support\Xml\XmlSyntaxProblem;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Saloon\XmlWrangler\Exceptions\XmlReaderException;
use Saloon\XmlWrangler\XmlReader;
use VeeWee\Xml\Exception\RuntimeException as XmlRuntimeException;

class UploadXmlController extends Controller
{
    public function __construct(
        private readonly UploadLogService $uploadLogService,
        private readonly DataCiteXmlImportParser $importParser,
        private readonly UploadedResourceDraftService $uploadedResourceDraftService,
        private readonly ResourceStorageService $resourceStorageService,
    ) {}

    public function __invoke(UploadXmlRequest $request): JsonResponse
    {
        $validated = $request->validated();
        $filename = $validated['file']->getClientOriginalName();

        $contents = $validated['file']->get();

        if ($contents === false) {
            $error = UploadError::fromCode(UploadErrorCode::FILE_UNREADABLE);
            $this->uploadLogService->logFailure('xml', $filename, $error);

            return $this->errorResponse(
                UploadErrorCode::FILE_UNREADABLE,
                $filename,
            );
        }

        return $this->importContents($request, $filename, $contents, 'xml', $request->input('revision') === 'v2');
    }

    public function importContents(Request $request, string $filename, string $contents, string $format, bool $profile): JsonResponse
    {
        if ($profile) {
            try {
                $contents = app(DataCiteProfile::class)->convert($contents, $format, 'xml');
            } catch (\InvalidArgumentException $exception) {
                return $this->errorResponse($format === 'xml' ? UploadErrorCode::XML_PARSE_ERROR : UploadErrorCode::JSON_SCHEMA_VALIDATION_ERROR, $filename, $exception->getMessage());
            } catch (\RuntimeException $exception) {
                return $this->errorResponse(UploadErrorCode::UNEXPECTED_ERROR, $filename, $exception->getMessage(), 503);
            }
            if ($request->routeIs('editor.*.preview')) {
                return response()->json(['success' => false, 'profileDraft' => true, 'message' => 'Import this XSD-validated document as a separate draft to preserve its complete XML metadata.'], 409);
            }
        }
        try {
            $reader = XmlReader::fromString($contents);
            $result = $this->importParser->parse($reader, $filename, $contents);
        } catch (XmlReaderException|XmlRuntimeException $e) {
            // The exception message contains a server path, so it only goes to the log.
            $problem = XmlSyntaxProblem::describe($contents);
            $message = UploadErrorCode::XML_PARSE_ERROR->message().($problem === null ? '' : ' '.$problem);
            $error = UploadError::withMessage(UploadErrorCode::XML_PARSE_ERROR, $message);
            $this->uploadLogService->logFailure('xml', $filename, $error, [
                'exception' => $e->getMessage(),
            ]);

            return $this->errorResponse(
                UploadErrorCode::XML_PARSE_ERROR,
                $filename,
                $message,
            );
        } catch (\Throwable $e) {
            $error = UploadError::withMessage(
                UploadErrorCode::UNEXPECTED_ERROR,
                'An unexpected error occurred while parsing the XML file.'
            );
            $this->uploadLogService->logFailure('xml', $filename, $error, [
                'exception' => $e->getMessage(),
                'trace' => $e->getTraceAsString(),
            ]);

            return $this->errorResponse(
                UploadErrorCode::UNEXPECTED_ERROR,
                $filename,
                'An unexpected error occurred while parsing the XML file.'
            );
        }

        if (! $this->importParser->hasDataCiteResource($contents)) {
            $message = 'The file contains no DataCite metadata. The element "resource" is missing.';
            $this->uploadLogService->logFailure('xml', $filename, UploadError::withMessage(UploadErrorCode::INVALID_XML_STRUCTURE, $message));

            return $this->errorResponse(UploadErrorCode::INVALID_XML_STRUCTURE, $filename, $message);
        }

        $sessionPayload = $result->toSessionPayload();
        if ($profile) {
            $year = XmlElementHelpers::firstStringFromQuery($reader->xpathValue('/*/*[local-name()="publicationYear"]'));
            $sessionPayload['year'] = (string) ProfileCodec::publicationYear((string) $year);
            $sessionPayload['doi'] = XmlElementHelpers::firstStringFromQuery($reader->xpathValue('/*/*[local-name()="identifier" and @identifierType="DOI"]'));
        }

        if ($request->routeIs('editor.*.preview')) {
            $sessionPayload = app(ContentMetadataImportEvidenceService::class)->issue($sessionPayload, $request->user()?->id);

            return response()->json([
                'success' => true,
                'metadata' => $sessionPayload,
                ...$result->relatedIdentifierReport(),
            ]);
        }

        try {
            $geoReport = new GeoLocationWriteReport;
            $resource = DB::transaction(function () use ($sessionPayload, $filename, $request, $geoReport, $contents, $profile) {
                $resource = $this->uploadedResourceDraftService->storeFromPayload($sessionPayload, $filename, $request->user()?->id, $geoReport);
                $this->resourceStorageService->ensureSystemDate($resource, 'Accepted');
                if ($profile) {
                    app(DataCiteProfileResourceService::class)->remember($resource, $contents);
                }

                return $resource;
            });
        } catch (DuplicateUploadedResourceDoiException $e) {
            $error = UploadError::withMessage(
                UploadErrorCode::DUPLICATE_DOI,
                'The uploaded DOI already exists on resource #'.$e->resourceId.'.'
            );
            $this->uploadLogService->logFailure('xml', $filename, $error, [
                'doi' => $e->doi,
                'resource_id' => $e->resourceId,
            ]);

            return $this->duplicateDoiResponse($filename, $e->doi, $e->resourceId);
        } catch (ValidationException $e) {
            $error = UploadError::withMessage(
                UploadErrorCode::STORAGE_ERROR,
                'The uploaded metadata could not be saved as a draft.'
            );
            $this->uploadLogService->logFailure('xml', $filename, $error, [
                'errors' => $e->errors(),
            ]);

            return $this->errorResponse(
                UploadErrorCode::STORAGE_ERROR,
                $filename,
                'The uploaded metadata could not be saved as a draft.',
            );
        } catch (\Throwable $e) {
            $error = UploadError::withMessage(
                UploadErrorCode::STORAGE_ERROR,
                'The uploaded metadata could not be saved as a draft.'
            );
            $this->uploadLogService->logFailure('xml', $filename, $error, [
                'exception' => $e->getMessage(),
                'trace' => $e->getTraceAsString(),
            ]);

            return $this->errorResponse(
                UploadErrorCode::STORAGE_ERROR,
                $filename,
                'The uploaded metadata could not be saved as a draft.',
                500,
            );
        }

        // Keep a short-lived session fallback for older editor links and tests.
        $sessionKey = 'xml_upload_'.Str::random(32);
        session()->put($sessionKey, $sessionPayload);

        return response()->json([
            'success' => true,
            'resourceId' => $resource->id,
            'deduplicatedGeoLocations' => $geoReport->removedCount,
            'shortenedTitles' => $this->uploadedResourceDraftService->shortenedTitles($sessionPayload),
            'missingMainTitle' => $this->uploadedResourceDraftService->missingMainTitle($sessionPayload),
            ...$result->relatedIdentifierReport(),
            'sessionKey' => $sessionKey,
        ]);
    }

    private function duplicateDoiResponse(string $filename, string $doi, int $resourceId): JsonResponse
    {
        $message = 'The uploaded DOI already exists on resource #'.$resourceId.'.';

        return response()->json([
            'success' => false,
            'message' => $message,
            'filename' => $filename,
            'error' => [
                'category' => UploadErrorCode::DUPLICATE_DOI->category(),
                'code' => UploadErrorCode::DUPLICATE_DOI->value,
                'message' => $message,
                'field' => 'doi',
                'row' => null,
                'identifier' => $doi,
                'resourceId' => $resourceId,
            ],
        ], 409);
    }

    /**
     * Create a structured error JSON response.
     */
    private function errorResponse(
        UploadErrorCode $code,
        string $filename,
        ?string $customMessage = null,
        int $status = 422
    ): JsonResponse {
        $message = $customMessage ?? $code->message();

        return response()->json([
            'success' => false,
            'message' => $message,
            'filename' => $filename,
            'error' => [
                'category' => $code->category(),
                'code' => $code->value,
                'message' => $message,
                'field' => null,
                'row' => null,
                'identifier' => null,
            ],
        ], $status);
    }
}
