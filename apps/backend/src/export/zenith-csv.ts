export interface CsvSection {
  title: string;
  header: string[];
  rows: string[][];
}

export function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function parseZenithCsv(input: string): CsvSection[] {
  const source = input.replace(/^\uFEFF/, '');
  const sections: CsvSection[] = [];
  const titles = new Set<string>();
  let section: CsvSection | undefined;
  let record: string[] = [];
  let field = '';
  let quoted = false;
  let quoteClosed = false;

  function beginSection(title: string) {
    if (!title.trim()) throw new Error('Há uma base sem título.');
    if (titles.has(title)) throw new Error('Há bases com o mesmo título no CSV.');
    titles.add(title);
    section = { title, header: [], rows: [] };
    sections.push(section);
  }

  function endRecord() {
    record.push(field);
    if (record[0] === '##' && record.length === 2) {
      beginSection(record[1]);
    } else if (record.length !== 1 || record[0].trim()) {
      if (!section) throw new Error('Esperava uma seção de base do Zenith.');
      if (!section.header.length) {
        if (record[0] !== 'id' || record[1] !== 'order') {
          throw new Error('Uma base está sem os cabeçalhos id e order.');
        }
        section.header = record;
      } else {
        if (record.length !== section.header.length) {
          throw new Error('Uma linha tem um número de colunas diferente do cabeçalho.');
        }
        section.rows.push(record);
      }
    }
    record = [];
    field = '';
    quoteClosed = false;
  }

  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    const next = source[index + 1];
    if (char === '#' && !quoted && !quoteClosed && !record.length && !field &&
        (index === 0 || /[\r\n]/.test(source[index - 1]))) {
      const isLegacySection = source.startsWith('## ', index);
      if (isLegacySection || source.startsWith('# ', index)) {
        const length = source.slice(index).search(/[\r\n]/);
        const end = length < 0 ? source.length : index + length;
        if (isLegacySection) beginSection(source.slice(index + 3, end).trim());
        index = end - 1;
        continue;
      }
    }
    if (quoted) {
      if (char === '"' && next === '"') {
        field += '"';
        index++;
      } else if (char === '"') {
        quoted = false;
        quoteClosed = true;
      } else {
        field += char;
      }
    } else if (char === ',') {
      record.push(field);
      field = '';
      quoteClosed = false;
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && next === '\n') index++;
      endRecord();
    } else if (char === '"' && !field && !quoteClosed) {
      quoted = true;
    } else if (char === '"' || quoteClosed) {
      throw new Error('Há aspas inválidas em um campo do CSV.');
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error('Há um campo com aspas sem fechar.');
  if (record.length || field || quoteClosed) endRecord();

  if (sections.some(item => !item.header.length)) {
    throw new Error('Uma base está sem cabeçalho.');
  }

  return sections;
}
