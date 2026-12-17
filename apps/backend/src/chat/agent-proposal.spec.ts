import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, readFile, readdir, rmdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { GoalsService } from '../goals/goals.service';
import { TasksService } from '../tasks/tasks.service';
import { RoutinesService } from '../routines/routines.service';
import { DatabasesService } from '../databases/databases.service';
import { SchedulerService } from '../scheduler/scheduler.service';
import { ConflictResolver } from '../shared/conflict-resolver.service';
import { AgentProposalService, WRITE_TOOLS } from './agent-proposal.service';
import { AgentService } from './agent.service';
import { ChatService } from './chat.service';

let directory: string;
let prisma: PrismaService;
let anotherClient: PrismaService;
let proposals: AgentProposalService;
let otherProposals: AgentProposalService;
let agent: AgentService;
let tasks: TasksService;
let threadId: string;
const owner = 'proposal-owner';
const visitor = 'proposal-visitor';

function createServices(client: PrismaService) {
  const goals = new GoalsService(client);
  const routineService = new RoutinesService(client);
  const taskService = new TasksService(goals, client);
  const scheduler = new SchedulerService(routineService, new ConflictResolver(), client);
  const databases = new DatabasesService(client);
  const proposals = new AgentProposalService(client, goals, taskService, routineService, scheduler, databases);
  return { proposals, taskService, agent: new AgentService(proposals, goals, taskService, routineService, scheduler, databases) };
}

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'zenith-proposals-'));
  const datasourceUrl = 'file:' + join(directory, 'proposal.db').replace(/\\/g, '/');
  prisma = new PrismaService({ datasourceUrl });
  anotherClient = new PrismaService({ datasourceUrl });
  for (const directory of [
    '20260709181125_init', '20260709182748_add_pages_blocks', '20260711005624_add_fase8_database_flexivel',
    '20260711091030_add_chat_and_notifications', '20261213000000_add_agent_proposals',
    '20261214150000_task_activity', '20261217170000_daily_organization',
  ]) {
    const migration = await readFile(join(process.cwd(), 'prisma/migrations', directory, 'migration.sql'), 'utf8');
    for (const sql of migration.split(';').map(statement => statement.trim()).filter(Boolean)) {
      await prisma.$executeRawUnsafe(sql);
    }
  }
  await prisma.user.createMany({ data: [owner, visitor].map(id => ({ id, email: id + '@example.test', name: id })) });
  threadId = (await prisma.chatThread.create({ data: { userId: owner } })).id;
  const services = createServices(prisma);
  proposals = services.proposals;
  agent = services.agent;
  tasks = services.taskService;
  otherProposals = createServices(anotherClient).proposals;
});

after(async () => {
  await Promise.all([prisma?.$disconnect(), anotherClient?.$disconnect()]);
  if (directory) {
    for (const file of await readdir(directory)) await unlink(join(directory, file));
    await rmdir(directory);
  }
});

function fakeProvider(calls: Array<{ name: string; args: Record<string, unknown> }>, interruption = false) {
  let attempts = 0;
  Object.assign(agent, { genAI: {
    getGenerativeModel: () => ({ startChat: () => {
      attempts++;
      return { sendMessage: async (input: string | unknown[]) => {
        if (Array.isArray(input) && interruption) throw new Error('503 overloaded');
        return { response: {
          functionCalls: () => Array.isArray(input) ? [] : calls,
          text: () => 'Tudo foi criado com sucesso segundo o modelo.',
        } };
      } };
    } }),
  } });
  return () => attempts;
}

test('chat writes a proposal only, skips retry after a proposed write, and enforces ownership and exactly-once confirmation', async () => {
  const attempts = fakeProvider([{ name: 'create_task', args: { title: 'Organizar documentos', userId: visitor } }], true);
  const chat = new ChatService(prisma, agent, proposals);
  await assert.rejects(chat.sendMessage(visitor, threadId, 'mensagem'), NotFoundException);
  const result = await chat.sendMessage(owner, threadId, 'Organizar documentos');
  assert.equal(attempts(), 1);
  assert.equal(await prisma.task.count(), 0);
  assert.equal(await prisma.aILog.count(), 0);
  assert.equal(result.proposals.length, 1);
  assert.match(result.assistantMessage.content, /aguarda confirmação/);
  assert.doesNotMatch(result.assistantMessage.content, /segundo o modelo/);
  const [proposal] = result.proposals;
  await assert.rejects(proposals.decide(visitor, proposal.id, 'confirm'), NotFoundException);
  assert.equal((await chat.getThread(owner, threadId)).proposals[0].id, proposal.id);

  const confirmed = await Promise.all([
    proposals.decide(owner, proposal.id, 'confirm'),
    otherProposals.decide(owner, proposal.id, 'confirm'),
  ]);
  assert.deepEqual(confirmed[0].result, confirmed[1].result);
  assert.equal(await prisma.task.count({ where: { userId: owner } }), 1);
  assert.equal(await prisma.task.count({ where: { userId: visitor } }), 0);
  assert.equal(confirmed[0].status, 'CONFIRMED');
  await assert.rejects(proposals.decide(owner, proposal.id, 'reject'), ConflictException);
});

test('proposal validation, rejection, expiry and transaction rollback leave domain records intact', async () => {
  await assert.rejects(proposals.prepare(owner, 'create_appointment', {
    title: 'Invalid', date: '2026-02-29', startTime: '08:00', endTime: '09:00',
  }), BadRequestException);
  const draft = await proposals.prepare(owner, 'create_task', { title: 'Ligação' });
  const [rejected, expired] = await proposals.save(owner, threadId, [draft, draft]);
  assert.equal((await proposals.decide(owner, rejected.id, 'reject')).status, 'REJECTED');
  await assert.rejects(proposals.decide(owner, rejected.id, 'confirm'), ConflictException);
  await prisma.agentProposal.update({ where: { id: expired.id }, data: { expiresAt: new Date(0) } });
  assert.equal((await proposals.decide(owner, expired.id, 'confirm')).status, 'EXPIRED');
  assert.equal(await prisma.task.count({ where: { title: 'Ligação' } }), 0);

  const [rollback] = await proposals.save(owner, threadId, [await proposals.prepare(owner, 'create_database', {
    title: 'Não deve persistir', properties: [{ name: 'Status', type: 'text' }],
  })]);
  await prisma.$executeRawUnsafe("CREATE TRIGGER fail_test_property BEFORE INSERT ON Property WHEN NEW.name = 'Status' BEGIN SELECT RAISE(ABORT, 'forced test failure'); END");
  await assert.rejects(proposals.decide(owner, rollback.id, 'confirm'));
  assert.equal(await prisma.database.count({ where: { title: 'Não deve persistir' } }), 0);
  assert.equal((await prisma.agentProposal.findUniqueOrThrow({ where: { id: rollback.id } })).status, 'PENDING');
  await prisma.$executeRawUnsafe('DROP TRIGGER fail_test_property');
});

test('each write tool can be confirmed through the same transactional dispatch', async () => {
  const byTool = new Set<string>();
  const confirm = async (tool: typeof WRITE_TOOLS[number], args: Record<string, unknown>) => {
    byTool.add(tool);
    const [proposal] = await proposals.save(owner, threadId, [await proposals.prepare(owner, tool, args)]);
    assert.equal(proposal.status, 'PENDING');
    const confirmed = await proposals.decide(owner, proposal.id, 'confirm');
    assert.equal(confirmed.status, 'CONFIRMED');
    assert.ok(confirmed.result?.id);
    return confirmed.result.id;
  };
  const goalId = await confirm('create_goal', { title: 'Aprender' });
  const taskId = await confirm('create_task', { title: 'Estudar', goalId });
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).goalId, goalId);
  await confirm('complete_task', { taskId });
  await confirm('complete_task', { taskId });
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).completed, true);
  const routineId = await confirm('create_routine', { title: 'Rotina diária', time: '11:15' });
  assert.equal(await prisma.task.count({ where: { routineId } }), 7);
  await confirm('update_routine_time', { routineId, newTime: '11:30' });
  assert.equal((await prisma.routine.findUniqueOrThrow({ where: { id: routineId } })).time, '11:30');
  const appointmentId = await confirm('create_appointment', { title: 'Reunião', date: '2026-10-05', startTime: '08:00', endTime: '09:00' });
  assert.equal((await prisma.appointment.findUniqueOrThrow({ where: { id: appointmentId } })).userId, owner);
  await confirm('create_database_from_preset', { presetType: 'finance' });
  const expense = await confirm('log_expense', { description: 'Café', amount: 8 });
  assert.ok(await prisma.row.findUnique({ where: { id: expense } }));
  const databaseId = await confirm('create_database', { title: 'Base própria', properties: [{ name: 'Nome', type: 'text' }] });
  const rowId = await confirm('add_to_database', { databaseId, values: { Nome: 'Registro' } });
  assert.equal((await prisma.row.findUniqueOrThrow({ where: { id: rowId } })).databaseId, databaseId);
  assert.deepEqual([...byTool].sort(), [...WRITE_TOOLS].sort());
});

test('the manual task path works when AI is unavailable', async () => {
  Object.assign(agent, { genAI: null });
  const result = await agent.process(owner, threadId, 'Uma pergunta');
  assert.match(result.text, /indisponível/);
  assert.deepEqual(result.proposals, []);
  const captured = await tasks.capture(owner, { title: 'Proteger fluxo manual', requestId: 'fcbb08e7-43ec-4cec-bffc-98f47901885d' });
  const planned = await tasks.updatePersonal(owner, captured.id, { date: '2026-10-05' });
  assert.equal(planned.date, '2026-10-05');
  const completed = await tasks.updatePersonal(owner, captured.id, { completed: true });
  assert.equal(completed.completed, true);
});
