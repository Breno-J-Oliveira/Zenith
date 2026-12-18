import { Injectable, Logger } from '@nestjs/common';
import { PrismaService, MOCK_USER_ID } from '../prisma.service';
import { csvField, csvProtectionMarker } from './zenith-csv';
import { exportPortableBlocks, PAGE_EXPORT_VERSION } from './zenith-page-transfer';

/**
 * ExportService — exporta todos os dados do usuário em JSON ou CSV.
 *
 * O JSON inclui TODAS as entidades (metas, tarefas, rotinas, compromissos,
 * páginas, databases com rows, notificações, threads de chat).
 * O CSV é focado em dados tabulares (rows dos databases).
 */
@Injectable()
export class ExportService {
  private readonly logger = new Logger(ExportService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Export completo do usuário em JSON.
   * Estrutura: { version, exportedAt, userId, data: { ... } }
   */
  async exportAllAsJson(userId: string = MOCK_USER_ID) {
    this.logger.log(`Exportando dados JSON para userId=${userId}`);
    const [
      goals, tasks, routines, appointments,
      pages, databases, notifications, chatThreads, chatMessages, checklists, dailyReviews, focusSessions, dayPlans, taskActivities,
    ] = await this.prisma.$transaction([
      this.prisma.goal.findMany({ where: { userId }, include: { milestones: true } }),
      this.prisma.task.findMany({ where: { userId } }),
      this.prisma.routine.findMany({ where: { userId } }),
      this.prisma.appointment.findMany({ where: { userId } }),
      this.prisma.page.findMany({
        where: { userId },
        include: { blocks: { orderBy: [{ order: 'asc' }, { id: 'asc' }] } },
      }),
      this.prisma.database.findMany({ where: { userId }, include: { properties: true, rows: true, views: true } }),
      this.prisma.notification.findMany({ where: { userId } }),
      this.prisma.chatThread.findMany({ where: { userId } }),
      this.prisma.chatMessage.findMany({ where: { thread: { userId } } }),
      this.prisma.taskChecklist.findMany({ where: { task: { userId } } }),
      this.prisma.dailyReview.findMany({ where: { userId } }),
      this.prisma.focusSession.findMany({ where: { userId, task: { userId } } }),
      this.prisma.dayPlan.findMany({ where: { userId } }),
      this.prisma.taskActivity.findMany({ where: { userId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
    ]);

    const taskById = new Map(tasks.map(task => [task.id, task]));
    const ownedPageIds = new Set(pages.map(page => page.id));
    return {
      version: PAGE_EXPORT_VERSION,
      exportedAt: new Date().toISOString(),
      userId,
      data: {
        ...(dayPlans.length ? { dayPlans: dayPlans.map(plan => ({ ...plan, priorities: (JSON.parse(plan.priorities) as string[]).filter(id => {
          const task = taskById.get(id);
          return task && task.date === plan.date && task.status !== 'CANCELLED';
        }) })) } : {}),
        ...(checklists.length ? { checklists: checklists.map(row => ({ id: row.taskId, items: JSON.parse(row.items) })) } : {}),
        ...(dailyReviews.length ? { dailyReviews } : {}),
        ...(focusSessions.length ? { focusSessions } : {}),
        ...(taskActivities.length ? { taskActivities } : {}),
        goals,
        tasks,
        routines,
        appointments,
        pages: pages.map(({ blocks, ...page }) => {
          const omittedParent = page.parentId != null && !ownedPageIds.has(page.parentId);
          return {
            ...page,
            parentId: omittedParent ? null : page.parentId,
            ...(omittedParent && { omittedParent }),
            ...exportPortableBlocks(blocks),
          };
        }),
        databases,
        notifications,
        chatThreads,
        chatMessages,
      },
      summary: {
        goalsCount: goals.length,
        tasksCount: tasks.length,
        routinesCount: routines.length,
        appointmentsCount: appointments.length,
        pagesCount: pages.length,
        databasesCount: databases.length,
        notificationsCount: notifications.length,
        chatThreadsCount: chatThreads.length,
        chatMessagesCount: chatMessages.length,
      },
    };
  }

  /**
   * Export tabular de databases em CSV.
   * Cada database vira uma seção com seu nome.
   * Linhas são convertidas para CSV com as colunas do schema.
   */
  async exportAllAsCsv(userId: string = MOCK_USER_ID): Promise<string> {
    this.logger.log(`Exportando dados CSV para userId=${userId}`);
    const databases = await this.prisma.database.findMany({
      where: { userId },
      include: {
        properties: { orderBy: [{ order: 'asc' }, { id: 'asc' }] },
        rows: { orderBy: [{ order: 'asc' }, { id: 'asc' }] },
      },
    });

    const lines: string[] = [];
    lines.push(csvProtectionMarker);
    lines.push('# Zenith export — databases tabulares');
    lines.push(`# exportado em: ${new Date().toISOString()}`);
    lines.push('');

    for (const db of databases) {
      lines.push(`##,${csvField(db.title)}`);
      // Header
      const header = ['id', 'order', ...db.properties.map((p) => csvField(p.name))];
      lines.push(header.join(','));
      // Rows
      for (const row of db.rows) {
        let values: any = {};
        try { values = JSON.parse(row.values); } catch { /* ignore */ }
        const cells = [
          csvField(row.id),
          String(row.order),
          ...db.properties.map((p) => csvField(String(values[p.id] ?? ''))),
        ];
        lines.push(cells.join(','));
      }
      lines.push('');
    }

    return lines.join('\n');
  }

}
