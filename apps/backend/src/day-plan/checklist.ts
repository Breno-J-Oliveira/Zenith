export type Step = { title: string; done: boolean };
export function isChecklist(value: unknown): value is Step[] {
  return Array.isArray(value) && value.length <= 100 && value.every(item =>
    item && typeof item.title === 'string' && item.title.trim() && item.title.length <= 200 &&
    typeof item.done === 'boolean' && Object.keys(item).length === 2);
}
