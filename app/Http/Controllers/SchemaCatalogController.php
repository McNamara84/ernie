<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use Inertia\Inertia;
use Inertia\Response;

final class SchemaCatalogController extends Controller
{
    public function __invoke(): Response
    {
        $locale = (string) config('app.locale', 'en');
        $contentPath = resource_path('data/schema-docs/catalog/'.$locale.'.json');
        if (! is_file($contentPath)) {
            $locale = 'en';
            $contentPath = resource_path('data/schema-docs/catalog/en.json');
        }
        $content = json_decode((string) file_get_contents($contentPath), true, flags: JSON_THROW_ON_ERROR);
        $igsnRevision = (string) config('igsn_core.revision');
        $dataciteRevision = (string) config('datacite.schemas.recommended_revision');
        $dataCiteDocs = '/schemas/datacite/4.7/'.$dataciteRevision.'/docs';
        $profiles = [
            ['id' => 'igsn-core', 'version' => '2.0', 'revision' => $igsnRevision, 'base' => '/schemas/igsn/2.0', 'file' => 'core.xsd', 'docs' => '/schemas/igsn/2.0/docs'],
            ['id' => 'datacite-json', 'version' => '4.7', 'revision' => $dataciteRevision, 'base' => '/schemas/datacite/4.7', 'file' => 'schema.json', 'docs' => $dataCiteDocs.'/json'],
            ['id' => 'datacite-jsonld', 'version' => '4.7', 'revision' => $dataciteRevision, 'base' => '/schemas/datacite/4.7', 'file' => $dataciteRevision === 'v1' ? 'context.jsonld' : 'schema-jsonld.json', 'docs' => $dataCiteDocs.'/jsonld'],
        ];
        $entries = array_map(fn (array $profile): array => [
            ...$content['entries'][$profile['id']],
            ...($content['revisions'][$profile['revision']][$profile['id']] ?? []),
            'id' => $profile['id'], 'version' => $profile['version'], 'revision' => $profile['revision'],
            'documentationUrl' => url($profile['docs']),
            'artifactPath' => $profile['base'].'/'.($profile['id'] === 'igsn-core' ? '' : $profile['revision'].'/').$profile['file'],
            'artifactUrl' => url($profile['base'].'/'.($profile['id'] === 'igsn-core' ? '' : $profile['revision'].'/').$profile['file']),
            'contextUrl' => $profile['id'] === 'datacite-jsonld' ? url($profile['base'].'/'.$profile['revision'].'/context.jsonld') : null,
            'packageUrl' => $profile['id'] !== 'igsn-core' && $dataciteRevision === 'v2' ? url($profile['base'].'/v2/datacite-4.7-v2.zip') : null,
            'fixedArtifactUrl' => url($profile['base'].'/'.$profile['revision'].'/'.$profile['file']),
            'manifestUrl' => url($profile['base'].'/'.$profile['revision'].'/manifest.json'),
        ], $profiles);

        return Inertia::render('schemas/catalog', [
            'catalog' => [
                'locale' => $locale, 'copy' => $content['interface'], 'entries' => $entries,
            ],
        ]);
    }
}
