import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { getCivilDate, getCivilDayBounds } from '../../../../packages/shared/src/civil-date';
import { PrismaService } from '../prisma.service';
import { occursOn } from '../routines/occurs-on';

export type NotificationType = 'info' | 'success' | 'warning' | 'error' | 'reminder';

export interface CreateNotificationDTO {
  title: string;
  body: string;
  type?: NotificationType;
  relatedType?: string;
  relatedId?: string;
}

export interface NotificationCount {
  total: number;
  unread: number;
  byType: Record<NotificationType, number>;
}

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Lista notificações do utilizador.
   * @param userId id do utilizador
   * @param unreadOnly se true devolve só não lidas
   * @param type filtro opcional por tipo (info, success, warning, error, reminder)
   * @param limit máximo de notificações (default 50)
   */
  async findAll(userId: string, unreadOnly = false, type?: NotificationType, limit = 50, readOnly = false, offset = 0) {
    const records = await this.prisma.notification.findMany({
      where: {
        userId,
        ...(unreadOnly ? { read: false } : readOnly ? { read: true } : {}),
        ...(type && { type: type as any }),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: offset,
      take: limit,
    });
    return records.map((r) => this.format(r));
  }

  /**
   * Conta notificações: total, não lidas, e por tipo.
   * Usado pelo frontend para o badge do sino de notificações.
   */
  async count(userId: string): Promise<NotificationCount> {
    const records = await this.prisma.notification.findMany({
      where: { userId },
      select: { read: true, type: true },
    });
    const byType: Record<string, number> = {
      info: 0, success: 0, warning: 0, error: 0, reminder: 0,
    };
    let unread = 0;
    for (const r of records) {
      byType[r.type] = (byType[r.type] || 0) + 1;
      if (!r.read) unread++;
    }
    return { total: records.length, unread, byType: byType as any };
  }

  async findOne(userId: string, id: string) {
    const record = await this.prisma.notification.findFirst({
      where: { id, userId },
    });
    if (!record) throw new NotFoundException(`Notificação ${id} não encontrada`);
    return this.format(record);
  }

  async target(userId: string, notificationId: string) {
    const { relatedType, relatedId } = await this.findOne(userId, notificationId);
    if (relatedId && relatedType === 'routine') {
      const routine = await this.prisma.routine.findFirst({
        where: { id: relatedId, userId },
        select: { title: true, time: true, duration: true, active: true, resumeOn: true },
      });
      if (routine) {
        const active = routine.active || (routine.resumeOn && routine.resumeOn <= getCivilDate());
        return { title: routine.title, detail: `${routine.time} · ${routine.duration} min · ${active ? 'Ativa' : 'Pausada'}` };
      }
    }
    if (relatedId && relatedType === 'appointment') {
      const item = await this.prisma.appointment.findFirst({
        where: { id: relatedId, userId }, select: { title: true, date: true, startTime: true, endTime: true },
      });
      if (item) return { title: item.title, detail: `${item.date.split('-').reverse().join('/')} · ${item.startTime} · ${item.endTime}` };
    }
    throw new NotFoundException('Item indisponível.');
  }

  async create(userId: string, dto: CreateNotificationDTO) {
    const record = await this.prisma.notification.create({
      data: {
        userId,
        title: dto.title,
        body: dto.body,
        type: (dto.type || 'info') as any,
        relatedType: dto.relatedType,
        relatedId: dto.relatedId,
      },
    });
    return this.format(record);
  }

  /**
   * Auto-cria notificação quando um compromisso é criado.
   * Chamado pelo SchedulerService.createAppointment.
   */
  async createForAppointment(userId: string, appointmentId: string, title: string, date: string, startTime: string) {
    return this.create(userId, {
      title: `Compromisso: ${title}`,
      body: `${date.split('-').reverse().join('/')} às ${startTime}`,
      type: 'reminder',
      relatedType: 'appointment',
      relatedId: appointmentId,
    });
  }

  /**
   * Auto-cria notificação para rotinas que estão agendadas para hoje.
   * Chamado pelo /notifications/auto-check (que pode ser invocado por cron).
   */
  async notifyTodaysRoutines(userId: string, instant = new Date()) {
    const date = getCivilDate(instant);
    const routines = await this.prisma.routine.findMany({
      where: { userId, OR: [{ active: true }, { resumeOn: { lte: date } }] },
    });
    const { start, end } = getCivilDayBounds(instant);
    const notifications: ReturnType<NotificationsService['format']>[] = [];
    for (const routine of routines) {
      if (!occursOn(routine, date)) continue;

      const dedupeKey = JSON.stringify([userId, 'routine', routine.id, date]);
      const existing = await this.prisma.notification.findFirst({
        where: {
          userId,
          relatedType: 'routine',
          relatedId: routine.id,
          OR: [
            { dedupeKey },
            // As notificações anteriores à migração não têm chave de deduplicação.
            { dedupeKey: null, createdAt: { gte: start, lt: end } },
          ],
        },
        select: { id: true },
      });
      if (existing) continue;

      try {
        const notification = await this.prisma.notification.create({
          data: {
            userId,
            title: `Rotina: ${routine.title}`,
            body: `Não esqueça da sua rotina de hoje às ${routine.time}!`,
            type: 'reminder',
            relatedType: 'routine',
            relatedId: routine.id,
            dedupeKey,
            createdAt: instant,
          },
        });
        notifications.push(this.format(notification));
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) ||
            error.code !== 'P2002' ||
            !Array.isArray(error.meta?.target) ||
            !error.meta.target.includes('dedupeKey')) {
          throw error;
        }
      }
    }
    return { count: notifications.length, notifications };
  }

  /**
   * Auto-cria notificação quando a IA reorganiza algo (ex: reagendamento de rotina).
   * Chamado pelo SchedulerService.reorganizeDay quando moved.length > 0.
   */
  async createForAIReorg(userId: string, movedTasks: Array<{ taskTitle: string; toTime: string }>) {
    if (movedTasks.length === 0) return null;
    const summary = movedTasks.map((m) => `• ${m.taskTitle} → ${m.toTime}`).join('\n');
    return this.create(userId, {
      title: `IA reorganizou ${movedTasks.length} tarefa(s)`,
      body: `Para liberar espaço para o novo compromisso:\n${summary}`,
      type: 'info',
      relatedType: 'ai_reorg',
    });
  }

  async markAsRead(userId: string, id: string) {
    const existing = await this.findOne(userId, id);
    const record = await this.prisma.notification.update({
      where: { id: existing.id },
      data: { read: true },
    });
    return this.format(record);
  }

  async markAllAsRead(userId: string) {
    await this.prisma.notification.updateMany({
      where: { userId, read: false },
      data: { read: true },
    });
    return { success: true };
  }

  async remove(userId: string, id: string) {
    const existing = await this.findOne(userId, id);
    await this.prisma.notification.delete({ where: { id: existing.id } });
    return { success: true };
  }

  async clearAll(userId: string) {
    await this.prisma.notification.deleteMany({
      where: { userId },
    });
    return { success: true };
  }

  private format(r: any) {
    return {
      id: r.id,
      title: r.title,
      body: r.body,
      type: r.type as NotificationType,
      read: r.read,
      relatedType: r.relatedType,
      relatedId: r.relatedId,
      createdAt: r.createdAt.toISOString(),
    };
  }
}
