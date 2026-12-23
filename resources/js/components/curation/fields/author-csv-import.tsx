import type { CsvRow } from './csv-import/csv-file';
import { type ParsedParty, PartyCsvImport, readCell } from './csv-import/party-csv-import';

export interface ParsedAuthor extends ParsedParty {
    isContact: boolean;
}

interface AuthorCsvImportProps {
    onImport: (data: ParsedAuthor[]) => void;
    onClose: () => void;
}

const EXAMPLE_CSV = `Type,First Name,Last Name,ORCID,Email,Institution Name,Affiliations,Contact Person
person,Max,Mustermann,0000-0002-1234-5678,max.mustermann@example.com,,"GFZ German Research Centre for Geosciences, University of Potsdam",yes
person,Erika,Musterfrau,,erika.musterfrau@example.org,,Free University of Berlin,no
institution,,,,,German Research Foundation,,
person,John,Doe,0000-0001-9876-5432,,,"Massachusetts Institute of Technology, Harvard University",no`;

const readContactPerson = (row: CsvRow, party: ParsedParty) => ({
    isContact: party.type === 'person' && ['yes', 'ja', 'true', '1'].includes(readCell(row, (header) => header.includes('contact')).toLowerCase()),
});

export default function AuthorCsvImport({ onImport, onClose }: AuthorCsvImportProps) {
    return <PartyCsvImport noun="Author" exampleCsv={EXAMPLE_CSV} readExtra={readContactPerson} onImport={onImport} onClose={onClose} />;
}
