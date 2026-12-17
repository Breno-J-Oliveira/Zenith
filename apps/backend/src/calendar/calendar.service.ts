import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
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
    private readonly prisma: PrismaService,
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

  async previewReschedule(userId: string, dto: RescheduleDTO) {
    return this.prisma.$transaction(tx => this.planReschedule(userId, dto, tx));
  }

  async confirmReschedule(userId: string, dto: RescheduleDTO & { revision: string }) {
    if (typeof dto?.revision !== 'string' || !/^[a-f0-9]{64}$/.test(dto.revision)) {
      throw new BadRequestException('Visualize o reagendamento antes de confirmar.');
    }
    return this.commitReschedule(userId, dto, dto.revision);
  }

  // Contrato legado preservado; todas as gravações agora são atômicas.
  async reschedule(userId: string, dto: RescheduleDTO): Promise<RescheduleResult> {
    return this.commitReschedule(userId, dto);
  }

  private async commitReschedule(userId: string, dto: RescheduleDTO, revision?: string): Promise<RescheduleResult> {
    return this.prisma.$transaction(async tx => {
      // Adquire a trava de escrita SQLite antes de ler a agenda e calcular a proposta.
      const { count } = await tx.user.updateMany({ where: { id: userId }, data: { id: userId } });
      if (!count) throw new NotFoundException('Conta não encontrada.');
      const plan = await this.planReschedule(userId, dto, tx);
      if (revision !== undefined && revision !== plan.revision) {
        throw new ConflictException('A agenda mudou. Visualize novamente antes de confirmar.');
      }
      if (dto.type === 'appointment') return plan;
      const sourceId = plan.event.sourceId;
      const target = { date: plan.event.start.slice(0, 10), time: plan.event.start.slice(11, 16) };
      await tx.task.update({ where: { id: sourceId, userId }, data: target });
      for (const move of plan.moved) {
        await tx.task.update({ where: { id: move.taskId, userId }, data: move.to });
      }
      return { ...plan, message: plan.moved.length ? `Reagendamento confirmado. ${plan.moved.length} ocorrência(s) reorganizada(s).` : 'Tarefa reagendada sem conflitos.' };
    });
  }

  private async planReschedule(userId: string, dto: RescheduleDTO, tx: Prisma.TransactionClient): Promise<RescheduleResult & { revision: string }> {
    if (dto?.type !== 'task' && dto?.type !== 'appointment') throw new BadRequestException('Tipo de evento inválido.');
    const pattern = dto.type === 'task' ? /^cal-rtask-(\S+)$/ : /^cal-appt-(\S+)$/;
    const match = typeof dto.eventId === 'string' ? pattern.exec(dto.eventId) : null;
    if (!match || match[0] !== dto.eventId) throw new BadRequestException('Identificador de evento inválido.');
    const sourceId = match[1];
    const start = parseCalendarDateTime(dto.newStart, 'O início', '08:00');
    const end = dto.newEnd === undefined ? undefined : parseCalendarDateTime(dto.newEnd, 'O fim', '00:00');
    if (end && (end.civilInstant <= start.civilInstant || end.civilInstant - start.civilInstant > 86400000)) {
      throw new BadRequestException('O fim deve ocorrer após o início, com duração de até 1440 minutos.');
    }
    if (dto.type === 'appointment') {
      const appointment = await tx.appointment.findFirst({ where: { id: sourceId, userId } });
      if (!appointment) throw new NotFoundException('Compromisso não encontrado.');
      return {
        event: { id: dto.eventId, sourceId, type: 'appointment', title: appointment.title, start: dto.newStart, end: dto.newEnd || dto.newStart },
        moved: [], message: 'Compromissos não podem ser reagendados via drag-and-drop ainda.', revision: this.revision(appointment),
      };
    }
    const source = await tx.task.findFirst({ where: { id: sourceId, userId, routineId: { not: null }, status: { not: 'CANCELLED' } } });
    if (!source) throw new NotFoundException('Ocorrência de rotina não encontrada.');
    const duration = source.duration ?? 60;
    if (!Number.isInteger(duration) || duration <= 0 || duration > 1440) throw new BadRequestException('A duração da ocorrência deve ser positiva e de até 1440 minutos.');
    const previousDate = addCivilDays(start.date, -1);
    const nextDate = addCivilDays(start.date, 1);
    const dayOffset = (date: string | null) => date === previousDate ? -1440 : date === nextDate ? 1440 : 0;
    const tasks = await tx.task.findMany({ where: { userId, routineId: { not: null }, date: { in: [previousDate, start.date, nextDate] }, status: { not: 'CANCELLED' } }, orderBy: [{ time: 'asc' }, { id: 'asc' }] });
    const appointments = await tx.appointment.findMany({ where: { userId, date: { in: [previousDate, start.date, nextDate] } }, orderBy: { id: 'asc' } });
    const routines = await tx.routine.findMany({ where: { userId }, select: { id: true, adaptable: true }, orderBy: { id: 'asc' } });
    const revision = this.revision({ userId, source, tasks, appointments, routines, target: { date: start.date, time: start.time } });
    const taskStart = this.conflictResolver.toMinutes(start.time);
    const taskEnd = taskStart + duration;
    const moved: RescheduleResult['moved'] = [];
    const positions = new Map(tasks.filter(t => t.id !== sourceId).map(t => [t.id, {
      ...t, start: dayOffset(t.date) + this.conflictResolver.toMinutes(t.time || '00:00'), duration: t.duration || 60,
    }]));
    const fixed = appointments.map(a => ({
      start: dayOffset(a.date) + this.conflictResolver.toMinutes(a.startTime),
      end: dayOffset(a.date) + this.conflictResolver.toMinutes(a.endTime),
    }));
    if (fixed.some(slot => this.conflictResolver.hasConflict(taskStart, taskEnd, slot.start, slot.end))) {
      throw new ConflictException('Esse horário conflita com um compromisso. Escolha outro horário.');
    }
    const adaptable = new Map(routines.map(r => [r.id, r.adaptable]));
    for (const other of positions.values()) {
      if (!this.conflictResolver.hasConflict(taskStart, taskEnd, other.start, other.start + other.duration)) continue;
      if (other.completed || other.status === 'COMPLETED' || adaptable.get(other.routineId!) === false || other.date !== start.date) {
        throw new ConflictException('Esse horário conflita com uma ocorrência que não pode ser movida automaticamente.');
      }
      const busy = [...fixed, { start: taskStart, end: taskEnd }, ...Array.from(positions.values()).filter(t => t.id !== other.id).map(t => ({ start: t.start, end: t.start + t.duration }))];
      const slot = this.conflictResolver.findFreeSlot({ conflictStart: taskStart, conflictEnd: taskEnd, duration: other.duration, busy });
      if (!slot) throw new ConflictException('Não há horário livre para reorganizar todas as ocorrências. Escolha outro horário.');
      moved.push({ taskId: other.id, taskTitle: other.title, from: { date: other.date!, time: other.time || '00:00' }, to: { date: start.date, time: slot.time } });
      other.start = this.conflictResolver.toMinutes(slot.time);
    }
    const event: CalendarEvent = { id: dto.eventId, sourceId, type: 'routine', title: source.title, start: start.date + 'T' + start.time + ':00', end: this.endOfOccurrence(start.date, taskEnd), done: source.completed };
    return { event, moved, revision, message: moved.length ? `A proposta reorganiza ${moved.length} ocorrência(s). Nada foi salvo ainda.` : 'Prévia sem conflitos. Nada foi salvo ainda.' };
  }

  private revision(value: unknown): string {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex');
  }

  private endOfOccurrence(date: string, endMinutes: number): string {
    const endDate = addCivilDays(date, Math.floor(endMinutes / 1440));
    const endTime = this.conflictResolver.fromMinutes(endMinutes % 1440);
    return endDate + 'T' + endTime + ':00';
  }
}
