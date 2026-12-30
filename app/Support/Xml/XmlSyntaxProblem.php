<?php

declare(strict_types=1);

namespace App\Support\Xml;

use DOMDocument;

/**
 * Describes why an XML document is not well-formed.
 *
 * Messages of the XML reader library contain the working directory of the server,
 * so they must not be shown to users. This reads line and message from libxml instead.
 */
final class XmlSyntaxProblem
{
    /**
     * The first problem that stops the parser, or null if the document is well-formed.
     * Later problems are usually only consequences of the first one.
     */
    public static function describe(string $xml): ?string
    {
        if ($xml === '') {
            return null;
        }

        $previous = libxml_use_internal_errors(true);
        libxml_clear_errors();

        try {
            (new DOMDocument)->loadXML($xml, LIBXML_NONET);
            $problem = null;

            foreach (libxml_get_errors() as $error) {
                if ($error->level === LIBXML_ERR_FATAL) {
                    $problem = $error;
                    break;
                }
                if ($error->level === LIBXML_ERR_ERROR) {
                    $problem ??= $error;
                }
            }

            return $problem === null ? null : 'Line '.$problem->line.': '.trim($problem->message);
        } finally {
            libxml_clear_errors();
            libxml_use_internal_errors($previous);
        }
    }
}
