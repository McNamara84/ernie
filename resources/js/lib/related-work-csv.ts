import Papa from 'papaparse';

// Quote the entire unquoted last field before passing ordinary CSV syntax to PapaParse.
// Delimiters and quotes inside a free-text label then survive byte for byte.
function protectLabelFields(csv: string, delimiter: string, labelColumn: number): string {
    const quotedField = /"(?:[^"]|"")*"/y;
    const recordEnd = /[ \t]*(?:\r|\n|$)/y;
    const rawLabel = /[^\r\n]*/y;
    const parts: string[] = [];
    let copied = 0;
    let column = 0;
    let start = 0;
    let offset = 0;
    while (offset < csv.length) {
        if (offset === start && csv[offset] === '"') {
            quotedField.lastIndex = offset;
            if (!quotedField.test(csv)) break; // PapaParse reports unterminated quoted fields.
            recordEnd.lastIndex = quotedField.lastIndex;
            // A quoted title followed by punctuation is part of the unquoted citation.
            if (column !== labelColumn || recordEnd.test(csv)) offset = quotedField.lastIndex;
        }
        if (offset === start && column === labelColumn) {
            rawLabel.lastIndex = offset;
            const label = rawLabel.exec(csv)![0];
            parts.push(csv.slice(copied, offset), '"', label.replaceAll('"', '""'), '"');
            offset += label.length;
            copied = offset;
        }
        if (csv[offset] === delimiter) {
            column++;
            start = offset + 1;
        } else if (csv[offset] === '\r' || csv[offset] === '\n') {
            if (csv[offset] === '\r' && csv[offset + 1] === '\n') offset++;
            column = 0;
            start = offset + 1;
        }
        offset++;
    }
    parts.push(csv.slice(copied));
    return parts.join('');
}

export function readRelatedWorkCsv(input: string) {
    const text = input.replace(/^\uFEFF/, '').replace(/^(?:[ \t]*\r?\n)+/, '');
    const headerLine = text.split(/[\r\n]/, 1)[0];
    const readHeader = (delimiter: string) =>
        (Papa.parse<string[]>(headerLine, { delimiter }).data[0] ?? []).map((value) => value.trim().toLowerCase());
    const semicolonHeader = readHeader(';');
    const delimiter = semicolonHeader.includes('relation_type') || semicolonHeader.includes('identifier') ? ';' : ',';
    const header = readHeader(delimiter);
    const labelIndex = header.indexOf('label');
    if (labelIndex >= 0 && labelIndex !== header.length - 1) throw new Error('The label column must be the last column.');
    const csv = labelIndex >= 0 ? protectLabelFields(text, delimiter, labelIndex) : text;
    return Papa.parse<string[]>(csv, { delimiter, skipEmptyLines: 'greedy' });
}
