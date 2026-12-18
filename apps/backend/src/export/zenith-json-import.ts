import { isChecklist, type Step } from '../day-plan/checklist';
import { routineFrequencyPattern } from '../routines/occurs-on';
import { isCivilDate } from '../common/is-civil-date';
import { PAGE_EXPORT_VERSION, planPageImport, type PageImportPlan } from './zenith-page-transfer';

type JsonRecord = Record<string, unknown>;
export interface JsonImportMilestone extends JsonRecord {
  id: string;
  title: string;
  goalId?: string;
  deadline?: string | null;
  completed?: boolean;
  createdAt?: string;
}

type Scalar = {
  steps: Step[];
  capacity: number;
  priorities: string[];
  string: string;
  nullableString: string | null;
  nullableIdentifier: string | null;
  nullableDate: string | null;
  time: string;
  nullableTime: string | null;
  duration: number;
  nullableDuration: number | null;
  boolean: boolean;
  bucket: string;
  taskStatus: string;
  goalStatus: string;
  frequency: string;
  instant: string;
  milestones: JsonImportMilestone[];
};
type ImportField = keyof Scalar;

const requiredFields = {
  checklists: [],
  dailyReviews: ['date', 'note'],
  dayPlans: ['date'],
  goals: ['title'],
  tasks: ['title'],
  routines: ['title', 'time'],
  appointments: ['title', 'date', 'startTime', 'endTime'],
  pages: [],
} as const;

type ImportKey = keyof typeof requiredFields;

const optionalFields = {
  checklists: { items: 'steps' },
  dailyReviews: {},
  dayPlans: { capacityMinutes: 'capacity', priorities: 'priorities' },
  goals: {
    description: 'nullableString', category: 'string', priority: 'string', status: 'goalStatus',
    deadline: 'nullableDate', milestones: 'milestones',
  },
  tasks: {
    bucket: 'bucket', deadline: 'nullableDate', description: 'nullableString', date: 'nullableDate', completed: 'boolean', status: 'taskStatus',
    goalId: 'nullableIdentifier', routineId: 'nullableIdentifier', milestoneId: 'nullableIdentifier',
    time: 'nullableTime', duration: 'nullableDuration',
  },
  routines: {
    resumeOn: 'nullableDate', time: 'time', frequency: 'frequency', duration: 'duration', active: 'boolean',
    adaptable: 'boolean', createdAt: 'instant',
  },
  appointments: { startTime: 'time', endTime: 'time' },
  pages: { title: 'string', icon: 'nullableString' },
} as const satisfies Record<ImportKey, Record<string, ImportField>>;

const importKeys = Object.keys(requiredFields) as ImportKey[];
const omittedCollections = new Set(['focusSessions', 'taskActivities', 'databases', 'notifications', 'chatThreads', 'chatMessages']);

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

function isIdentifier(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isTime(value: unknown): value is string {
  return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) && value.length === 5;
}

function isDuration(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 1440;
}

function isInstant(value: unknown): value is string {
  return typeof value === 'string' && isCivilDate(value.slice(0, 10)) &&
    /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value) &&
    value === value.trim() && Number.isFinite(Date.parse(value));
}

function isMilestone(value: unknown): value is JsonImportMilestone {
  return isRecord(value) && isIdentifier(value.id) && typeof value.title === 'string' &&
    (value.goalId === undefined || isIdentifier(value.goalId)) &&
    (value.deadline == null || isCivilDate(value.deadline)) &&
    (value.completed === undefined || typeof value.completed === 'boolean') &&
    (value.createdAt === undefined || isInstant(value.createdAt));
}

const fieldChecks: Record<ImportField, (value: unknown) => boolean> = {
  capacity: value => Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 1440,
  priorities: value => Array.isArray(value) && value.length <= 3 && value.every(isIdentifier) && new Set(value).size === value.length,
  string: value => typeof value === 'string',
  nullableString: value => value === null || typeof value === 'string',
  nullableIdentifier: value => value === null || isIdentifier(value),
  steps: isChecklist,
  nullableDate: value => value === null || isCivilDate(value),
  time: isTime,
  nullableTime: value => value === null || isTime(value),
  duration: isDuration,
  nullableDuration: value => value === null || isDuration(value),
  boolean: value => typeof value === 'boolean',
  bucket: value => value === 'inbox' || value === 'someday' || value === 'archived',
  taskStatus: value => value === 'ACTIVE' || value === 'COMPLETED' || value === 'CANCELLED',
  goalStatus: value => value === 'ACTIVE' || value === 'COMPLETED' || value === 'PAUSED' || value === 'CANCELLED',
  frequency: value => typeof value === 'string' && routineFrequencyPattern.test(value),
  instant: isInstant,
  milestones: value => Array.isArray(value) && value.every(isMilestone),
};

function validateGoalMilestones(plan: JsonImportPlan) {
  const ids = new Set<string>();
  for (const goal of plan.data.goals ?? []) {
    for (const milestone of goal.milestones ?? []) {
      if (ids.has(milestone.id) || (milestone.goalId !== undefined && milestone.goalId !== goal.id)) {
        plan.errors.push('As metas contêm marcos repetidos ou associados à meta incorreta.');
        return;
      }
      ids.add(milestone.id);
    }
  }
  if (ids.size) plan.counts.milestones = ids.size;
}
function ignoredEntries(data: JsonRecord, plan: JsonImportPlan['data'], legacyPages: boolean): string[] {
  const ignored = new Set<string>();
  for (const key of Object.keys(data)) {
    const collection = data[key];
    if (importKeys.includes(key as ImportKey) || collection == null || (Array.isArray(collection) && !collection.length)) continue;
    ignored.add(omittedCollections.has(key) ? key : 'other');
  }

  if (legacyPages && plan.pages?.some(page => page.parentId != null || (Array.isArray(page.blocks) && page.blocks.length))) ignored.add('pageLinks');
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
      if (!isRecord(entry) || !isIdentifier(entry.id) || ids.has(entry.id)) return false;
      if (!requiredFields[key].every(field => typeof entry[field] === 'string')) return false;
      if (!Object.entries(optionalFields[key]).every(([field, type]) => entry[field] === undefined || fieldChecks[type](entry[field]))) return false;
      if (key === 'appointments' &&
          (!isCivilDate(entry.date) || !isTime(entry.startTime) || !isTime(entry.endTime) || entry.endTime <= entry.startTime)) return false;
      if (key === 'checklists' && !isChecklist(entry.items)) return false;
      if (key === 'dailyReviews' && (!isCivilDate(entry.date) || typeof entry.note !== 'string' || entry.note.length > 2000)) return false;
      if (key === 'dayPlans' && (!isCivilDate(entry.date) || entry.capacityMinutes === undefined || !Array.isArray(entry.priorities))) return false;
      ids.add(entry.id);
      return true;
    });
    if (records.length !== collection.length) {
      plan.errors.push('A seção ' + key + ' contém identificadores repetidos ou registros inválidos.');
    }
    storeValidatedRecords(plan.data, key, records);
    plan.counts[key] = records.length;
  }

  if (plan.data.dayPlans && new Set(plan.data.dayPlans.map(plan => plan.date)).size !== plan.data.dayPlans.length) {
    plan.errors.push('Os planos contêm datas repetidas.');
  }
  if (plan.data.dailyReviews && new Set(plan.data.dailyReviews.map(row => row.date)).size !== plan.data.dailyReviews.length) {
    plan.errors.push('Há fechamentos repetidos para o mesmo dia.');
  }
  validateGoalMilestones(plan);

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
