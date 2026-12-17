import type { Task } from '@zenith/shared';
import { apiGet, apiPatch, apiPost, apiPut } from '@/lib/api';

export interface CalendarEvent {
  id: string;
  title: string;
  start: string;
  end?: string;
  type: 'task' | 'appointment' | 'routine';
  sourceId: string;
  done?: boolean;
  personal?: boolean;
}

export async function loadCalendarEvents(from: string, to: string, signal?: AbortSignal) {
  const options = { params: { from, to }, signal };
  const [events, tasks] = await Promise.all([
    apiGet<CalendarEvent[]>('/calendar', options),
    apiGet<Task[]>('/tasks', options),
  ]);
  const taskById = new Map(tasks.map(task => [task.id, task]));
  const scheduled = new Set<string>();
  const agenda = events.flatMap(event => {
    if (event.type === 'appointment') return [event];
    const task = taskById.get(event.sourceId);
    if (task?.status === 'CANCELLED') return [];
    scheduled.add(event.sourceId);
    if (event.type !== 'task') return [event];
    const personal = event.personal ?? (task ? !task.goalId && !task.milestoneId : false);
    return [{ ...event, start: event.start.slice(0, 10), end: undefined, personal }];
  });
  for (const task of tasks) {
    if (!task.date || task.status === 'CANCELLED' || scheduled.has(task.id)) continue;
    agenda.push({
      id: `cal-task-${task.id}`, title: task.title, start: task.date,
      type: 'task', sourceId: task.id, done: task.completed || task.status === 'COMPLETED',
      personal: !task.goalId && !task.milestoneId,
    });
  }
  return agenda.sort((first, second) => first.start.localeCompare(second.start));
}

export async function moveCalendarEvent(event: CalendarEvent, newStart: string, newEnd?: string) {
  if (event.type === 'task') {
    const path = '/tasks/' + (event.personal ? 'personal/' : '') + encodeURIComponent(event.sourceId);
    const body = { date: newStart.slice(0, 10) };
    if (event.personal) await apiPatch(path, body);
    else await apiPut(path, body);
    return 'Data da tarefa atualizada.';
  }
  const result = await apiPatch<{ message: string }>('/calendar/reschedule', {
    eventId: event.id, type: 'task', newStart, newEnd,
  });
  return result.message;
}


export interface CalendarMovePreview {
  revision: string;
  event: CalendarEvent;
  moved: Array<{ taskId: string; taskTitle: string; from: { date: string; time: string }; to: { date: string; time: string } }>;
  message: string;
}

export function previewCalendarMove(event: CalendarEvent, newStart: string) {
  return apiPost<CalendarMovePreview>('/calendar/reschedule/preview', { eventId: event.id, type: 'task', newStart });
}

export function confirmCalendarMove(event: CalendarEvent, newStart: string, revision: string) {
  return apiPost<CalendarMovePreview>('/calendar/reschedule/confirm', { eventId: event.id, type: 'task', newStart, revision });
}
