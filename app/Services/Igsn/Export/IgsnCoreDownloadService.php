<?php

declare(strict_types=1);

namespace App\Services\Igsn\Export;

use App\Exceptions\IgsnCoreSchemaException;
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

            return [$exception instanceof IgsnCoreSchemaException ? 'schema_unavailable' : 'export'];
        }
    }

    public function download(Resource $resource, string $filename, ?string $previewParent = null): Response
    {
        try {
            $result = $this->exporter->export($resource, $previewParent);
        } catch (IgsnCoreMetadataException $exception) {
            return response()->json([
                'code' => 'igsn_core_metadata_incomplete',
                'message' => 'This sample cannot be exported as IGSN Core yet. Required metadata is missing or unsupported.',
                'fields' => $exception->fields,
            ], Response::HTTP_UNPROCESSABLE_ENTITY);
        } catch (IgsnCoreSchemaException $exception) {
            return $this->schemaFailure($resource, $exception);
        } catch (Throwable $exception) {
            Log::error('IGSN Core export failed', ['resource_id' => $resource->id, 'exception_type' => $exception::class]);

            return $this->failure('xml_generation', 'The server could not generate IGSN Core XML from the sample metadata.');
        }

        try {
            $validation = $this->validator->validate($result->xml);
        } catch (Throwable $exception) {
            return $this->schemaFailure($resource, $exception);
        }
        if (! $validation->isValid()) {
            Log::error('IGSN Core XML failed local validation', ['resource_id' => $resource->id, 'error_count' => count($validation->errors), 'revision' => config('igsn_core.revision')]);

            return $this->failure('schema_mismatch', 'The generated XML failed IGSN Core 2.0 schema validation.');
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

    private function schemaFailure(Resource $resource, Throwable $exception): Response
    {
        Log::error('IGSN Core schema unavailable', ['resource_id' => $resource->id, 'exception_type' => $exception::class]);

        return $this->failure('schema_unavailable', 'The IGSN Core 2.0 schema is unavailable for this export.');
    }

    private function failure(string $reason, string $message): Response
    {
        return response()->json([
            'code' => 'igsn_core_export_failed',
            'reason' => $reason,
            'message' => $message,
        ], Response::HTTP_INTERNAL_SERVER_ERROR);
    }
}
