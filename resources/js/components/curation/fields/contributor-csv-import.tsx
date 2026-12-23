import type { CsvRow } from './csv-import/csv-file';
import { type ParsedParty, PartyCsvImport, readCell } from './csv-import/party-csv-import';

export interface ParsedContributor extends ParsedParty {
    contributorRole?: string;
}

interface ContributorCsvImportProps {
    onImport: (data: ParsedContributor[]) => void;
    onClose: () => void;
}

const EXAMPLE_CSV = `Type,First Name,Last Name,ORCID,Email,Institution Name,Affiliations,Contributor Role
person,Anna,Schmidt,0000-0003-1111-2222,anna.schmidt@example.de,,Technical University of Munich,DataCollector
person,Peter,Meyer,,,,Heidelberg University,Editor
institution,,,,,Max Planck Society,,Sponsor
person,Sarah,Johnson,0000-0002-3333-4444,sarah.j@example.com,,ETH Zurich,DataCurator`;

const readContributorRole = (row: CsvRow) => ({
    contributorRole: readCell(row, (header) => header.includes('role') || header.includes('contributor')),
});

export default function ContributorCsvImport({ onImport, onClose }: ContributorCsvImportProps) {
    return (
        <PartyCsvImport
            noun="Contributor"
            exampleCsv={EXAMPLE_CSV}
            readExtra={readContributorRole}
            previewDetail={(contributor) => contributor.contributorRole}
            onImport={onImport}
            onClose={onClose}
        />
    );
}
