import { PAGE_EXPORT_VERSION, planPageImport, type PageImportPlan } from './zenith-page-transfer';

type JsonRecord = Record<string, unknown>;
type ImportField = 'string' | 'nullableString' | 'boolean' | 'int';

const requiredFields = {
  goals: ['title'],
  tasks: ['title'],
  routines: ['title', 'time'],
  appointments: ['title', 'date', 'startTime', 'endTime'],
  pages: [],
} as const;

type ImportKey = keyof typeof requiredFields;

const optionalFields = {
  goals: { description: 'nullableString', category: 'string', priority: 'string', status: 'string', deadline: 'nullableString' },
  tasks: { description: 'nullableString', date: 'nullableString', completed: 'boolean', status: 'string', goalId: 'nullableString' },
  routines: { frequency: 'string', duration: 'int', active: 'boolean' },
  appointments: {},
  pages: { title: 'string', icon: 'nullableString' },
} as const satisfies Record<ImportKey, Record<string, ImportField>>;

const importKeys = Object.keys(requiredFields) as ImportKey[];
const omittedCollections = new Set(['databases', 'notifications', 'chatThreads', 'chatMessages']);

type Scalar = { string: string; nullableString: string | null; boolean: boolean; int: number };
type ImportRecord<Key extends ImportKey> = JsonRecord & { id: string } &
  Record<(typeof requiredFields)[Key][number], string> & {
    [Field in keyof (typeof optionalFields)[Key]]?:
      Scalar[(typeof optionalFields)[Key][Field] & ImportField];
  };
export type JsonImportData = { [Key in ImportKey]?: ImportRecord<Key>[] };

export interface JsonImportPlan {
  data: JsonImportData;
  portablePages?: PageImportPlan['pages'];
  counts: Record<string, number>;
  ignored: string[];
  errors: string[];
}

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isField(value: unknown, type: ImportField): boolean {
  switch (type) {
    case 'nullableString': return value === null || typeof value === 'string';
    case 'int': return typeof value === 'number' && Number.isInteger(value) && value >= -2147483648 && value <= 2147483647;
    default: return typeof value === type;
  }
}

function ignoredEntries(data: JsonRecord, plan: JsonImportPlan['data'], legacyPages: boolean): string[] {
  const ignored = new Set<string>();
  for (const key of Object.keys(data)) {
    const collection = data[key];
    if (importKeys.includes(key as ImportKey) || collection == null || (Array.isArray(collection) && !collection.length)) continue;
    ignored.add(omittedCollections.has(key) ? key : 'other');
  }

  if (plan.goals?.some(goal => Array.isArray(goal.milestones) && goal.milestones.length)) ignored.add('milestones');
  if (legacyPages && plan.pages?.some(page => page.parentId != null || (Array.isArray(page.blocks) && page.blocks.length))) ignored.add('pageLinks');
  if (plan.tasks?.some(task => task.milestoneId != null || task.routineId != null || task.time != null || task.duration != null)) ignored.add('taskDetails');
  if (plan.routines?.some(routine => routine.adaptable === false)) ignored.add('routineDetails');
  return [...ignored];
}

function storeValidatedRecords<Key extends ImportKey>(data: JsonImportData, key: Key, records: JsonRecord[]) {
  data[key] = records as JsonImportData[Key];
}

export function planJsonImport(buffer: Buffer): JsonImportPlan {
  const plan: JsonImportPlan = { data: {}, counts: {}, ignored: [], errors: [] };
  let payload: unknown;
  try {
    payload = JSON.parse(buffer.toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    plan.errors.push('O arquivo contém JSON inválido.');
    return plan;
  }

  if (!isRecord(payload) || !isRecord(payload.data)) {
    plan.errors.push('O JSON precisa conter um objeto de dados.');
    return plan;
  }

  if (payload.version !== undefined && payload.version !== '1.0.0' && payload.version !== PAGE_EXPORT_VERSION) {
    plan.errors.push('A versão do arquivo JSON não é aceita.');
    return plan;
  }

  for (const key of importKeys) {
    const collection = payload.data[key];
    if (collection === undefined) continue;
    if (!Array.isArray(collection)) {
      plan.errors.push('A seção ' + key + ' precisa ser uma lista.');
      continue;
    }
    const ids = new Set<string>();
    const records = collection.filter(entry => {
      if (!isRecord(entry) || typeof entry.id !== 'string' || !entry.id.trim() || ids.has(entry.id)) return false;
      if (!requiredFields[key].every(field => typeof entry[field] === 'string')) return false;
      if (!Object.entries(optionalFields[key]).every(([field, type]) => entry[field] === undefined || isField(entry[field], type))) return false;
      ids.add(entry.id);
      return true;
    });
    if (records.length !== collection.length) {
      plan.errors.push('A seção ' + key + ' contém identificadores repetidos ou registros inválidos.');
    }
    storeValidatedRecords(plan.data, key, records);
    plan.counts[key] = records.length;
  }

  if (payload.version === PAGE_EXPORT_VERSION && plan.data.pages) {
    const pages = planPageImport(plan.data.pages);
    plan.ignored = ignoredEntries(payload.data, plan.data, false);
    if (pages.omittedLinks) plan.ignored.push('pageLinks');
    if (pages.omittedBlocks) plan.ignored.push('pageBlocks');
    plan.errors.push(...pages.errors);
    plan.portablePages = pages.pages;
    plan.counts.pages = pages.pages.length;
    plan.counts.blocks = pages.pages.reduce((total, page) => total + page.blocks.length, 0);
  } else {
    plan.ignored = ignoredEntries(payload.data, plan.data, true);
  }
  return plan;
}
