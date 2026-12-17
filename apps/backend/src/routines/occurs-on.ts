import { civilDateAnchor, getCivilDate } from '../../../../packages/shared/src/civil-date';

export const routineFrequencyPattern = /^(?:daily|weekdays|weekly|monthly|days:(?=[0-6])0?1?2?3?4?5?6?)$/;

export function occursOn(routine: { frequency: string; createdAt: string | Date }, civilDate: string): boolean {
  if (routine.frequency === 'daily') return true;
  const date = civilDateAnchor(civilDate);
  if (routine.frequency.startsWith('days:')) return routineFrequencyPattern.test(routine.frequency) && routine.frequency.includes(String(date.getUTCDay()));
  if (routine.frequency === 'weekdays') return date.getUTCDay() >= 1 && date.getUTCDay() <= 5;
  const creationInstant = typeof routine.createdAt === 'string' ? new Date(routine.createdAt) : routine.createdAt;
  const createdDate = civilDateAnchor(getCivilDate(creationInstant));

  if (routine.frequency === 'weekly') return date.getUTCDay() === createdDate.getUTCDay();
  if (routine.frequency === 'monthly') return date.getUTCDate() === createdDate.getUTCDate();
  return false;
}
