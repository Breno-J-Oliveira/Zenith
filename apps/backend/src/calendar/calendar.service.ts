import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { GoalsService } from '../goals/goals.service';
import { RoutinesService } from '../routines/routines.service';
import { SchedulerService } from '../scheduler/scheduler.service';
import { ConflictResolver } from '../shared/conflict-resolver.service';
import { isCivilDate } from '../common/is-civil-date';
import { addCivilDays } from '../../../../packages/shared/src/civil-date';

export interface CalendarEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  type: 'task' | 'appointment' | 'routine';
  sourceId: string;
  done?: boolean;
  personal?: boolean;
}

export interface RescheduleDTO {
  eventId: string;
  type: 'task' | 'appointment';
  newStart: string;
  newEnd?: string;
}

export interface RescheduleResult {
  event: CalendarEvent;
  moved: Array<{ taskId: string; taskTitle: string; from: { date: string; time: string }; to: { date: string; time: string } }>;
  message: string;
}

const DATE_TIME = /^(\d{4}-\d{2}-\d{2})(?:T((?:[01]\d|2[0-3]):[0-5]\d)(?::([0-5]\d)(?:\.(\d{1,3}))?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/;

function parseCalendarDateTime(value: unknown, field: string, defaultTime: string) {
  const match = typeof value === 'string' ? DATE_TIME.exec(value) : null;
  if (!match || match[0] !== value || !isCivilDate(match[1])) {
    throw new BadRequestException(field + ' deve conter uma data e hora válidas.');
  }
  const [, date, time = defaultTime, seconds = '00', fraction = '0'] = match;
  // A agenda trabalha com horário civil. O deslocamento do FullCalendar
  // descreve o fuso da grade, sem alterar os campos civis escolhidos.
  const civilInstant = Date.parse(date + 'T' + time + ':' + seconds + '.' + fraction.padEnd(3, '0') + 'Z');
  return { date, time, civilInstant };
}

@Injectable()
export class CalendarService {
  constructor(
    private readonly goalsService: GoalsService,
    private readonly routinesService: RoutinesService,
    private readonly schedulerService: SchedulerService,
    private readonly conflictResolver: ConflictResolver,
  ) {}

  async getEvents(userId: string, from: string, to: string): Promise<CalendarEvent[]> {
    const events: CalendarEvent[] = [];

    // Tasks from goals (with date)
    const goalsTasks = await this.goalsService.getTasks(userId);
    for (const task of goalsTasks) {
      if (!task.date) continue;
      if (task.date >= from && task.date <= to) {
        events.push({
          id: `cal-task-${task.id}`,
          title: task.title,
          start: `${task.date}T00:00:00`,
          end: `${task.date}T01:00:00`,
          type: 'task',
          personal: !task.goalId && !task.milestoneId,
          sourceId: task.id,
          done: task.completed,
        });
      }
    }

    // Tasks from routines (generated)
    const routineTasks = await this.routinesService.getGeneratedTasks(userId);
    for (const task of routineTasks) {
      if (!task.date) continue;
      if (task.date >= from && task.date <= to) {
        const time = (task as any).time || '08:00';
        const duration = (task as any).duration || 60;
        const endMinutes = this.conflictResolver.toMinutes(time) + duration;
        events.push({
          id: `cal-rtask-${task.id}`,
          title: task.title,
          start: `${task.date}T${time}:00`,
          end: this.endOfOccurrence(task.date, endMinutes),
          type: 'routine',
          sourceId: task.id,
          done: task.completed,
        });
      }
    }

    // Appointments
    const appointments = await this.schedulerService.findAll(userId);
    for (const appt of appointments) {
      if (appt.date >= from && appt.date <= to) {
        events.push({
          id: `cal-appt-${appt.id}`,
          title: appt.title,
          start: `${appt.date}T${appt.startTime}:00`,
          end: `${appt.date}T${appt.endTime}:00`,
          type: 'appointment',
          sourceId: appt.id,
        });
      }
    }

    return events.sort((a, b) => a.start.localeCompare(b.start));
  }

  async reschedule(userId: string, dto: RescheduleDTO): Promise<RescheduleResult> {
    if (dto?.type !== 'task' && dto?.type !== 'appointment') {
      throw new BadRequestException('Tipo de evento inválido.');
    }
    const pattern = dto.type === 'task' ? /^cal-rtask-(\S+)$/ : /^cal-appt-(\S+)$/;
    const match = typeof dto.eventId === 'string' ? pattern.exec(dto.eventId) : null;
    if (!match || match[0] !== dto.eventId) throw new BadRequestException('Identificador de evento inválido.');
    const sourceId = match[1];

    const start = parseCalendarDateTime(dto.newStart, 'O início', '08:00');
    const end = dto.newEnd === undefined ? undefined : parseCalendarDateTime(dto.newEnd, 'O fim', '00:00');
    if (end && end.civilInstant <= start.civilInstant) {
      throw new BadRequestException('O fim deve ocorrer depois do início.');
    }
    const { date: newDate, time: newTime } = start;

    if (dto.type === 'task') {
      const occurrence = (await this.routinesService.getGeneratedTasks(userId)).find(item => item.id === sourceId);
      if (!occurrence) throw new NotFoundException('Ocorrência de rotina não encontrada.');
      const taskDuration = (occurrence as { duration?: number }).duration ?? 60;
      if (!Number.isInteger(taskDuration) || taskDuration <= 0 || taskDuration > 1440) {
        throw new BadRequestException('A duração da ocorrência deve ser positiva e de até 1440 minutos.');
      }
      if (end && end.civilInstant - start.civilInstant > 24 * 60 * 60 * 1000) {
        throw new BadRequestException('A duração não pode superar 1440 minutos.');
      }

      const task = await this.routinesService.updateGeneratedTask(userId, sourceId, {
        date: newDate,
        time: newTime,
      } as any);

      // Check for conflicts with other events on the new date
      const dayTasks = await this.routinesService.getTasksForDate(userId, newDate);
      const moved: RescheduleResult['moved'] = [];

      const taskStart = this.conflictResolver.toMinutes(newTime);
      const taskEnd = taskStart + taskDuration;

      for (const other of dayTasks) {
        if (other.id === sourceId) continue;
        const otherTime = (other as any).time || '00:00';
        const otherDuration = (other as any).duration || 60;
        const otherStart = this.conflictResolver.toMinutes(otherTime);
        const otherEnd = otherStart + otherDuration;

        if (this.conflictResolver.hasConflict(taskStart, taskEnd, otherStart, otherEnd)) {
          const busy = await this.buildBusyListForDate(userId, newDate, other.id, sourceId);
          const newSlot = this.conflictResolver.findFreeSlot({
            conflictStart: taskStart,
            conflictEnd: taskEnd,
            duration: otherDuration,
            busy,
          });
          if (newSlot) {
            await this.routinesService.updateGeneratedTask(userId, other.id, { time: newSlot.time } as any);
            moved.push({
              taskId: other.id,
              taskTitle: other.title,
              from: { date: newDate, time: otherTime },
              to: { date: newDate, time: newSlot.time },
            });
          }
        }
      }

      const message = moved.length > 0
        ? `Reorganizei sua rotina do dia ${newDate.split('-').reverse().join('/')}. ${moved.map(m => `${m.taskTitle} movida para ${m.to.time}`).join(', ')}.`
        : 'Tarefa reagendada sem conflitos.';

      const event: CalendarEvent = {
        id: `cal-rtask-${sourceId}`,
        title: task?.title || 'Task',
        start: dto.newStart,
        end: dto.newEnd ?? this.endOfOccurrence(newDate, taskEnd),
        type: 'routine',
        sourceId,
        done: task?.completed,
      };

      return { event, moved, message };
    }

    const appointments = await this.schedulerService.findAll(userId);
    if (!appointments.some((appointment) => appointment.id === sourceId)) {
      throw new NotFoundException('Compromisso não encontrado');
    }

    const event: CalendarEvent = {
      id: `cal-appt-${sourceId}`,
      title: 'Appointment',
      start: dto.newStart,
      end: dto.newEnd || dto.newStart,
      type: 'appointment',
      sourceId,
    };
    return { event, moved: [], message: 'Compromissos não podem ser reagendados via drag-and-drop ainda.' };
  }

  private endOfOccurrence(date: string, endMinutes: number): string {
    const endDate = addCivilDays(date, Math.floor(endMinutes / 1440));
    const endTime = this.conflictResolver.fromMinutes(endMinutes % 1440);
    return endDate + 'T' + endTime + ':00';
  }

  private async buildBusyListForDate(userId: string, date: string, excludeTaskId: string, alsoExcludeTaskId: string) {
    const dayTasks = await this.routinesService.getTasksForDate(userId, date);
    const busy = dayTasks
      .filter(t => t.id !== excludeTaskId && t.id !== alsoExcludeTaskId)
      .map(t => {
        const s = this.conflictResolver.toMinutes((t as any).time || '00:00');
        return { start: s, end: s + ((t as any).duration || 60) };
      });

    const appointments = await this.schedulerService.findAll(userId);
    for (const appt of appointments.filter(a => a.date === date)) {
      busy.push({
        start: this.conflictResolver.toMinutes(appt.startTime),
        end: this.conflictResolver.toMinutes(appt.endTime),
      });
    }

    return busy;
  }
}
