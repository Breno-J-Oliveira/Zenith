import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, Put } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CurrentUser, ZenithUser } from '../auth/current-user.decorator';
import { isCivilDate } from '../common/is-civil-date';
import { PrismaService } from '../prisma.service';

import { isChecklist, type Step } from './checklist';

function conflict(): never {
  throw new ConflictException('Outra aba alterou este registro. Recarregue antes de editar.');
}

async function saveVersion(revision: number, create: () => Promise<unknown>, update: () => Promise<{ count: number }>) {
  if (!Number.isSafeInteger(revision) || revision < 0) throw new BadRequestException('Versão inválida.');
  if (revision === 0) {
    try { await create(); } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2014'].includes(error.code)) conflict();
      throw error;
    }
  } else if (!(await update()).count) conflict();
  return revision + 1;
}

@Controller('execution')
export class ExecutionController {
  constructor(private readonly db: PrismaService) {}

  private async personal(userId: string, id: string) {
    const task = await this.db.task.findFirst({
      where: { id, userId, goalId: null, routineId: null, milestoneId: null },
      select: { checklist: true },
    });
    if (!task) throw new NotFoundException('Tarefa pessoal não encontrada.');
    return task.checklist;
  }

  @Get('checklists/:id')
  async checklist(@CurrentUser() user: ZenithUser, @Param('id') id: string) {
    const row = await this.personal(user.id, id);
    return { items: row ? JSON.parse(row.items) as Step[] : [], revision: row?.revision ?? 0 };
  }

  @Put('checklists/:id')
  async saveChecklist(@CurrentUser() user: ZenithUser, @Param('id') taskId: string,
    @Body() body: { revision: number; items: Step[] }) {
    if (!isChecklist(body?.items)) throw new BadRequestException('Use até 100 etapas com 1 a 200 caracteres cada.');
    await this.personal(user.id, taskId);
    const items = JSON.stringify(body.items.map(item => ({ title: item.title.trim(), done: item.done })));
    const revision = await saveVersion(body.revision,
      () => this.db.taskChecklist.create({ data: { task: { connect: { id: taskId, userId: user.id, goalId: null, routineId: null, milestoneId: null } }, items } }),
      () => this.db.taskChecklist.updateMany({
        where: { taskId, revision: body.revision, task: { userId: user.id } },
        data: { items, revision: { increment: 1 } },
      }));
    return { revision, items: JSON.parse(items) as Step[] };
  }

  @Get('reviews/:date')
  async review(@CurrentUser() user: ZenithUser, @Param('date') date: string) {
    if (!isCivilDate(date)) throw new BadRequestException('Dia inválido.');
    return await this.db.dailyReview.findUnique({
      where: { userId_date: { userId: user.id, date } }, select: { note: true, revision: true },
    }) ?? { note: '', revision: 0 };
  }

  @Put('reviews/:date')
  async saveReview(@CurrentUser() user: ZenithUser, @Param('date') date: string,
    @Body() body: { revision: number; note: string }) {
    if (!isCivilDate(date) || typeof body?.note !== 'string' || body.note.length > 2000) {
      throw new BadRequestException('Informe um dia válido e uma nota de até 2000 caracteres.');
    }
    const userId = user.id;
    const note = body.note.trim();
    const revision = await saveVersion(body.revision,
      () => this.db.dailyReview.create({ data: { userId, date, note } }),
      () => this.db.dailyReview.updateMany({
        where: { userId, date, revision: body.revision }, data: { note, revision: { increment: 1 } },
      }));
    return { note, revision };
  }
}
