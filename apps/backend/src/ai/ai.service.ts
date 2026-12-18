import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { getCivilDate } from '../../../../packages/shared/src/civil-date';
import { aiProvider } from '../../../../packages/shared/src/ai';
import { ParsedAIResult, AILogEntry } from '../../../../packages/shared/src/types';
import { GeminiProvider } from './gemini.provider';
import { GoalsService } from '../goals/goals.service';
import { RoutinesService } from '../routines/routines.service';
import { SchedulerService } from '../scheduler/scheduler.service';
import { PrismaService } from '../prisma.service';
import { AgentProposalService, isWriteTool } from '../chat/agent-proposal.service';

@Injectable()
export class AIService {
  private readonly logger = new Logger(AIService.name);
  private geminiProvider: GeminiProvider | null = null;

  constructor(
    private readonly goalsService: GoalsService,
    private readonly routinesService: RoutinesService,
    private readonly schedulerService: SchedulerService,
    private readonly prisma: PrismaService,
    private readonly proposals: AgentProposalService,
  ) {
    try {
      this.geminiProvider = new GeminiProvider();
      this.logger.log('GeminiProvider inicializado — IA real ativa');
    } catch (err) {
      this.logger.warn(`GeminiProvider não inicializado: ${err.message}. Usando MockAIProvider apenas.`);
    }
  }

  async parse(userId: string, input: string) {
    const text = typeof input === 'string' ? input.trim() : '';
    if (!text || text.length > 4000) {
      throw new BadRequestException('Informe uma mensagem de 1 a 4000 caracteres.');
    }
    let result: ParsedAIResult;
    let source: 'gemini' | 'mock' = 'gemini';
    if (this.geminiProvider) {
      try {
        result = await this.geminiProvider.parse(text);
      } catch {
        this.logger.warn('Provedor de IA indisponível. Usando o analisador local.');
        result = await aiProvider.parse(text);
        source = 'mock';
      }
    } else {
      result = await aiProvider.parse(text);
      source = 'mock';
    }

    const tool = result.intent.toLowerCase();
    if (!isWriteTool(tool) || !result.payload) {
      return { source, proposal: null, message: 'Nenhuma proposta foi preparada. Especifique o que deseja organizar.' };
    }
    const args = tool === 'log_expense' && 'amount' in result.payload
      ? {
        ...result.payload,
        category: result.payload.category?.replace(/^./u, first => first.toLocaleUpperCase('pt-BR')),
        date: result.payload.date?.includes('T')
          ? getCivilDate(new Date(result.payload.date))
          : result.payload.date,
      }
      : result.payload;
    const draft = await this.proposals.prepare(userId, tool, args);
    const [proposal] = await this.proposals.save(userId, null, [draft]);
    return { source, proposal, message: 'Uma proposta aguarda confirmação.' };
  }

  async getLog(userId: string): Promise<AILogEntry[]> {
    const records = await this.prisma.aILog.findMany({
      where: { userId },
      orderBy: { timestamp: 'desc' },
      take: 50,
    });
    return records.map(r => ({
      id: r.id,
      timestamp: r.timestamp.toISOString(),
      input: r.input,
      result: JSON.parse(r.result),
    }));
  }

  async getBriefing(userId: string): Promise<{ text: string; source: 'gemini' | 'template' }> {
    const today = getCivilDate();

    const goals = await this.goalsService.findAll(userId);
    // Uma consulta evita contar duas vezes tarefas planejadas que também vencem hoje.
    const tasks = await this.prisma.task.findMany({
      where: {
        userId, bucket: 'inbox', status: 'ACTIVE', completed: false,
        OR: [{ date: today }, { deadline: { lte: today } }],
      },
      select: { date: true, deadline: true, goalId: true, routineId: true, time: true, title: true },
    });
    const overdue = tasks.filter(task => task.deadline && task.deadline < today).length;
    const due = tasks.filter(task => task.deadline === today).length;
    const appointments = await this.schedulerService.findAll(userId);
    const todayAppointments = appointments.filter(a => a.date === today);
    const allTodayItems = [
      ...tasks.map(task => ({ title: task.title, time: task.time ?? '—', type: task.routineId ? 'rotina' : 'tarefa' })),
      ...todayAppointments.map(a => ({ title: a.title, time: `${a.startTime}-${a.endTime}`, type: 'compromisso' })),
    ];

    const goalProgress = await Promise.all(
      goals.map(async g => ({
        title: g.title,
        progress: await this.goalsService.getProgress(userId, g.id),
      }))
    );

    // Não envie títulos pessoais ao provedor. Contagens de prazos são determinísticas.
    if (this.geminiProvider && !due && !overdue && tasks.every(t => t.goalId || t.routineId)) {
      try {
        const activeRoutines = (await this.routinesService.findAll(userId)).filter(r => r.active);
        const prompt = `Você é o assistente do Zenith. Gere um briefing diário curto e amigável (máximo 3 frases) baseado nos dados abaixo. Comece com "Bom dia!" ou saudação apropriada. Seja encorajador mas conciso.

Dados do dia ${today}:
- ${allTodayItems.length} itens agendados: ${allTodayItems.slice(0, 12).map(i => `${i.title} (${i.type}, ${i.time})`).join(', ') || 'nenhum'}
- ${goals.length} metas ativas: ${goalProgress.slice(0, 12).map(g => `${g.title} em ${g.progress}%`).join(', ') || 'nenhuma'}
- ${activeRoutines.length} rotinas ativas

Gere apenas o texto do briefing, sem JSON.`;

        const model = this.geminiProvider['genAI'].getGenerativeModel({ model: this.geminiProvider['model'] });
        const result = await model.generateContent([{ text: prompt }]);
        const text = result.response.text().trim();
        return { text, source: 'gemini' };
      } catch (err) {
        this.logger.warn(`Gemini briefing falhou: ${err.message}. Usando template.`);
      }
    }

    // Fallback template
    const parts: string[] = [];
    parts.push(`Bom dia! Você tem ${allTodayItems.length} ${allTodayItems.length === 1 ? 'item' : 'itens'} hoje`);
    if (todayAppointments.length > 0) {
      parts.push(`, incluindo ${todayAppointments.map(a => `${a.title} às ${a.startTime}`).join(' e ')}`);
    }
    parts.push('.');
    if (due) parts.push(due === 1 ? ' Um prazo vence hoje.' : ` ${due} prazos vencem hoje.`);
    if (overdue) parts.push(overdue === 1 ? ' Um prazo está vencido.' : ` ${overdue} prazos estão vencidos.`);
    if (goalProgress.length > 0) {
      const topGoal = goalProgress.sort((a, b) => b.progress - a.progress)[0];
      parts.push(` Sua meta "${topGoal.title}" está em ${topGoal.progress}% — continue assim!`);
    }
    if (allTodayItems.length === 0) {
      parts.push(' Nenhuma tarefa pendente ou compromisso para hoje.');
    }

    return { text: parts.join(''), source: 'template' };
  }
}
