<?php

declare(strict_types=1);

namespace App\Services\Subjects;

use App\Models\Resource;
use App\Models\Subject;
use App\Services\SubjectHierarchy\SubjectHierarchyCacheService;
use App\Support\GemetVocabularyParser;
use App\Support\SubjectBreadcrumbPath;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use RuntimeException;
use Throwable;

/**
 * Repairs GEMET concepts that were stored with an ID from the group/ namespace.
 *
 * The number in these IDs was always correct. The repair therefore needs only the
 * local vocabulary file and also works while the GEMET service is unavailable.
 */
final readonly class GemetConceptIdRepairService
{
    private const string FILE = 'gemet-thesaurus.json';

    private const string GROUP_URI = 'http://www.eionet.europa.eu/gemet/group/';

    private const string CONCEPT_URI = 'http://www.eionet.europa.eu/gemet/concept/';

    public function __construct(
        private GemetVocabularyParser $parser,
        private SubjectHierarchyCacheService $vocabularyFiles,
        private SubjectEquivalentCleanupService $subjectCleanup,
    ) {}

    /**
     * @return array{
     *     file_invalid: bool,
     *     scanned: int,
     *     changed: int,
     *     skipped: int,
     *     errors: int,
     *     records: list<array{
     *         subject_id: int,
     *         resource_id: int,
     *         doi: string,
     *         keyword: string,
     *         old_uri: string,
     *         new_uri: string,
     *         status: string,
     *         message: string
     *     }>
     * }
     */
    public function run(bool $apply = false): array
    {
        $vocabulary = $this->decode((string) Storage::get(self::FILE))['data'];
        [$groups, $concepts] = $this->labels($this->parser->correctConceptIds($vocabulary));
        if ($concepts === []) {
            throw new RuntimeException('The local GEMET vocabulary is missing or contains no concepts.');
        }

        $result = [
            'file_invalid' => $this->parser->hasInvalidConceptIds($vocabulary),
            'scanned' => 0,
            'changed' => 0,
            'skipped' => 0,
            'errors' => 0,
            'records' => [],
        ];
        if ($apply && $result['file_invalid']) {
            $this->vocabularyFiles->rewriteSource(self::FILE, $this->correctFile(...));
        }

        $changedResources = [];
        $subjects = Subject::query()
            ->with('resource:id,doi,embargo_registration_started_at')
            ->where('value_uri', 'like', self::GROUP_URI.'%');

        foreach ($subjects->lazyById(250) as $subject) {
            $result['scanned']++;
            $record = [
                'subject_id' => $subject->id,
                'resource_id' => $subject->resource_id,
                'doi' => (string) $subject->resource->doi,
                'keyword' => $subject->value,
                'old_uri' => (string) $subject->value_uri,
                'new_uri' => '',
                'status' => 'skipped',
                'message' => '',
            ];
            $newUri = str_replace(self::GROUP_URI, self::CONCEPT_URI, $record['old_uri']);

            try {
                $record['message'] = $this->skipReason($subject, $newUri, $groups, $concepts);
                if ($record['message'] === '' && $apply && ! $this->update($subject, $newUri)) {
                    $record['message'] = 'The keyword or its Resource changed during the repair.';
                }
                if ($record['message'] === '') {
                    $record = [...$record, 'new_uri' => $newUri, 'status' => $apply ? 'updated' : 'would_update'];
                    $result['changed']++;
                    $changedResources[$subject->resource_id] = $record['doi'];
                } else {
                    $result['skipped']++;
                }
            } catch (Throwable $exception) {
                report($exception);
                $result['errors']++;
                $record = [...$record, 'status' => 'error', 'message' => $exception->getMessage()];
            }
            $result['records'][] = $record;
        }

        foreach ($apply ? $changedResources : [] as $resourceId => $doi) {
            try {
                $this->subjectCleanup->refreshCaches($resourceId);
            } catch (Throwable $exception) {
                report($exception);
                $result['errors']++;
                $result['records'][] = [
                    'subject_id' => 0,
                    'resource_id' => $resourceId,
                    'doi' => $doi,
                    'keyword' => '',
                    'old_uri' => '',
                    'new_uri' => '',
                    'status' => 'cache_error',
                    'message' => $exception->getMessage(),
                ];
            }
        }

        return $result;
    }

    /**
     * Groups are valid keywords with a group/ ID, so only a number that the
     * vocabulary lists as a concept with the same label is corrected.
     *
     * @param  array<string, string>  $groups
     * @param  array<string, string>  $concepts
     */
    private function skipReason(Subject $subject, string $newUri, array $groups, array $concepts): string
    {
        if (isset($groups[(string) $subject->value_uri])) {
            return 'The ID belongs to a GEMET group.';
        }
        if (! isset($concepts[$newUri])) {
            return 'The local vocabulary does not contain this concept.';
        }
        $normalize = static fn (string $label): string => mb_strtolower((string) SubjectBreadcrumbPath::leaf($label));
        if ($normalize($subject->value) !== $normalize($concepts[$newUri])) {
            return 'The keyword differs from the concept "'.$concepts[$newUri].'".';
        }

        return $subject->resource->embargo_registration_started_at !== null
            ? 'An embargo registration is pending.'
            : '';
    }

    /** Save through the model, so that its observers update OAI-PMH, DCAT-AP and the portal. */
    private function update(Subject $subject, string $newUri): bool
    {
        return DB::transaction(function () use ($subject, $newUri): bool {
            $resource = Resource::query()->whereKey($subject->resource_id)
                ->whereNull('embargo_registration_started_at')->lockForUpdate()->first();
            $current = Subject::query()->whereKey($subject->id)->where('resource_id', $subject->resource_id)
                ->where('value', $subject->value)->where('value_uri', $subject->value_uri)->lockForUpdate()->first();

            return $resource !== null && $current !== null && $current->update(['value_uri' => $newUri]);
        });
    }

    /**
     * @param  array<int, array<string, mixed>>  $vocabulary
     * @return array{array<string, string>, array<string, string>} Labels of the groups and of the concepts by ID
     */
    private function labels(array $vocabulary): array
    {
        $groups = $concepts = [];
        foreach ($vocabulary as $superGroup) {
            foreach ($superGroup['children'] ?? [] as $group) {
                $groups[(string) ($group['id'] ?? '')] = (string) ($group['text'] ?? '');
                foreach ($group['children'] ?? [] as $concept) {
                    $concepts[(string) ($concept['id'] ?? '')] = (string) ($concept['text'] ?? '');
                }
            }
        }

        return [$groups, $concepts];
    }

    private function correctFile(string $json): string
    {
        $file = $this->decode($json);
        $file['data'] = $this->parser->correctConceptIds($file['data']);
        if ($this->parser->hasInvalidConceptIds($file['data'])) {
            throw new RuntimeException('The local GEMET vocabulary contains concept IDs that cannot be corrected.');
        }

        return json_encode($file, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    }

    /** @return array{data: array<int, array<string, mixed>>, ...} */
    private function decode(string $json): array
    {
        $file = json_decode($json, true);
        $file = is_array($file) ? $file : [];
        $file['data'] = is_array($file['data'] ?? null) ? $file['data'] : [];

        /** @var array{data: array<int, array<string, mixed>>, ...} $file */
        return $file;
    }
}
