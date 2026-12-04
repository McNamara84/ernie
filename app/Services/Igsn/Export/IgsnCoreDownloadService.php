<?php

declare(strict_types=1);

namespace App\Services\Igsn\Export;

use App\Models\Resource;
use Illuminate\Support\Facades\Log;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

final class IgsnCoreDownloadService
{
    public function __construct(
        private readonly IgsnCoreSourceBuilder $sources,
        private readonly IgsnCoreXmlExporter $exporter,
        private readonly IgsnCoreXmlValidator $validator,
    ) {}

    public function publicResource(Resource $resource): Resource
    {
        $snapshot = clone $resource;
        $snapshot->doi = $resource->assignedIgsnDoi();

        return $snapshot;
    }

    /** @return list<string> */
    public function publicFields(Resource $resource): array
    {
        try {
            $this->sources->build($this->publicResource($resource));

            return [];
        } catch (IgsnCoreMetadataException $exception) {
            return $exception->fields;
        } catch (Throwable $exception) {
            Log::error('IGSN Core availability check failed', ['resource_id' => $resource->id, 'exception_type' => $exception::class]);

            return ['export'];
        }
    }

    public function download(Resource $resource, string $filename): Response
    {
        try {
            $result = $this->exporter->export($resource);
            $validation = $this->validator->validate($result->xml);
        } catch (IgsnCoreMetadataException $exception) {
            return response()->json([
                'code' => 'igsn_core_metadata_incomplete',
                'message' => 'This sample cannot be exported as IGSN Core yet. Required metadata is missing or unsupported.',
                'fields' => $exception->fields,
            ], Response::HTTP_UNPROCESSABLE_ENTITY);
        } catch (Throwable $exception) {
            Log::error('IGSN Core export failed', ['resource_id' => $resource->id, 'exception_type' => $exception::class]);

            return $this->failure();
        }
        if (! $validation->isValid()) {
            Log::error('IGSN Core XML failed local validation', ['resource_id' => $resource->id, 'error_count' => count($validation->errors), 'revision' => config('igsn_core.revision')]);

            return $this->failure();
        }
        if ($result->omissions !== []) {
            Log::notice('IGSN Core export omitted unsupported optional metadata', ['resource_id' => $resource->id, 'codes' => $result->omissions]);
        }

        $safe = preg_replace('/[^a-zA-Z0-9._-]/', '-', $filename) ?: 'igsn-core-2.0.xml';

        return response($result->xml, Response::HTTP_OK, [
            'Content-Type' => 'application/xml; charset=UTF-8',
            'Content-Disposition' => 'attachment; filename="'.$safe.'"',
        ]);
    }

    private function failure(): Response
    {
        return response()->json([
            'code' => 'igsn_core_export_failed',
            'message' => 'A valid IGSN Core metadata file could not be generated. Please try again later.',
        ], Response::HTTP_INTERNAL_SERVER_ERROR);
    }
}
