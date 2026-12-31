<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Exceptions\JsonValidationException;
use App\Http\Requests\Resource\ExportResourceRequest;
use App\Models\Resource;
use App\Services\DataCite\DataCiteProfileResourceService;
use App\Services\DataCiteJsonExporter;
use App\Services\DataCiteLinkedDataExporter;
use App\Services\DataCiteXmlExporter;
use App\Services\DataCiteXmlValidator;
use App\Services\Iso19115\Iso19115ResourceProfileService;
use App\Services\Iso19115\Iso19115XmlExporter;
use App\Services\Iso19115\Iso19115XmlValidator;
use App\Services\JsonSchemaValidator;
use Illuminate\Support\Facades\Log;
use Symfony\Component\HttpFoundation\Response as SymfonyResponse;

class ResourceExportController extends Controller
{
    /**
     * Export a resource as DataCite JSON.
     */
    public function exportDataCiteJson(
        ExportResourceRequest $request,
        Resource $resource,
        JsonSchemaValidator $validator,
    ): SymfonyResponse {
        if ($request->query('revision') === 'v2') {
            return app(DataCiteProfileResourceService::class)->download($resource, 'json');
        }
        $exporter = new DataCiteJsonExporter;
        $dataCiteJson = $exporter->export($resource);

        // Validate attributes against DataCite 4.7 schema (export wraps them in data.attributes).
        try {
            $validator->validate($dataCiteJson['data']['attributes']);
        } catch (JsonValidationException $e) {
            return response()->json([
                'message' => 'JSON export validation failed against DataCite Schema.',
                'errors' => $e->getErrors(),
                'schema_version' => $e->getSchemaVersion(),
            ], 422);
        }

        $timestamp = now()->format('YmdHis');
        $filename = "resource-{$resource->id}-{$timestamp}-datacite.json";

        return response()->json($dataCiteJson, 200, [
            'Content-Type' => 'application/json',
            'Content-Disposition' => "attachment; filename=\"{$filename}\"",
        ], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    }

    /**
     * Export a resource as DataCite XML.
     */
    public function exportDataCiteXml(ExportResourceRequest $request, Resource $resource): SymfonyResponse
    {
        if ($request->query('revision') === 'v2') {
            return app(DataCiteProfileResourceService::class)->download($resource, 'xml');
        }
        try {
            $exporter = new DataCiteXmlExporter;
            $xml = $exporter->export($resource);

            $validator = new DataCiteXmlValidator;
            $isValid = $validator->validate($xml);

            $timestamp = now()->format('YmdHis');
            $filename = "resource-{$resource->id}-{$timestamp}-datacite.xml";

            $headers = [
                'Content-Type' => 'application/xml',
                'Content-Disposition' => "attachment; filename=\"{$filename}\"",
            ];

            if (! $isValid && $validator->hasWarnings()) {
                $warningMessage = $validator->getFormattedWarningMessage();
                if ($warningMessage) {
                    $headers['X-Validation-Warning'] = base64_encode($warningMessage);
                }
            }

            return response($xml, 200, $headers);
        } catch (\Exception $e) {
            Log::error('DataCite XML export failed', [
                'resource_id' => $resource->id,
                'exception' => $e->getMessage(),
                'trace' => $e->getTraceAsString(),
            ]);

            $message = config('app.debug')
                ? $e->getMessage()
                : 'An error occurred while generating the XML export. Please contact support if the problem persists.';

            return response()->json([
                'error' => 'Failed to export DataCite XML',
                'message' => $message,
            ], 500);
        }
    }

    /**
     * Export a resource as DataCite Linked Data JSON-LD.
     */
    public function exportJsonLd(ExportResourceRequest $request, Resource $resource): SymfonyResponse
    {
        if ($request->query('revision') === 'v2') {
            return app(DataCiteProfileResourceService::class)->download($resource, 'jsonld');
        }
        $exporter = new DataCiteLinkedDataExporter;
        $jsonLd = $exporter->export($resource);

        $timestamp = now()->format('YmdHis');
        $filename = "resource-{$resource->id}-{$timestamp}-datacite-ld.jsonld";

        return response()->json($jsonLd, 200, [
            'Content-Type' => 'application/ld+json',
            'Content-Disposition' => "attachment; filename=\"{$filename}\"",
        ], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    }

    /**
     * Export a resource as ISO 19115-3:2023 XML.
     */
    public function exportIso19115(
        ExportResourceRequest $request,
        Resource $resource,
        Iso19115ResourceProfileService $profile,
        Iso19115XmlExporter $exporter,
        Iso19115XmlValidator $validator,
    ): SymfonyResponse {
        if (! $profile->supports($resource)) {
            return response()->json([
                'message' => 'ISO 19115-3 is not available for this resource type.',
            ], 422);
        }

        // The DOI is the mandatory metadata identifier of the ISO record.
        if (blank($resource->doi)) {
            return response()->json([
                'message' => 'ISO export needs a DOI. Add a DOI to this Resource, then export it again.',
            ], 422);
        }

        try {
            $xml = $exporter->export($resource);
            $validation = $validator->validate($xml);

            if (! $validation->isValid()) {
                Log::error('ISO 19115-3 XML export failed validation', [
                    'resource_id' => $resource->id,
                    'errors' => $validation->errors,
                ]);

                return response()->json([
                    'message' => 'ISO 19115-3 XML export validation failed.',
                    'errors' => $validation->errors,
                ], 422);
            }

            $timestamp = now()->format('YmdHis');
            $filename = "resource-{$resource->id}-{$timestamp}-iso-19115-3.xml";
            $headers = [
                'Content-Type' => (string) config('iso19115.media_type'),
                'Content-Disposition' => "attachment; filename=\"{$filename}\"",
            ];
            if ($validation->warnings !== []) {
                $headers['X-ISO19115-Validation-Warnings'] = base64_encode(implode("\n", $validation->warnings));
            }

            return response($xml, 200, $headers);
        } catch (\Throwable $exception) {
            Log::error('ISO 19115-3 XML export failed', [
                'resource_id' => $resource->id,
                'exception' => $exception->getMessage(),
            ]);

            return response()->json([
                'message' => 'Failed to export ISO 19115-3 XML.',
            ], 500);
        }
    }
}
