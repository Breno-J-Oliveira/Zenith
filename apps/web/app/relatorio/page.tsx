'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, CalendarClock, CheckCircle2, Circle } from 'lucide-react';
import Link from 'next/link';
import { addCivilDays, getCivilDate } from '../../../../packages/shared/src/civil-date';
import type { Task } from '../../../../packages/shared/src/types';
import { ShellLayout } from '../../components/layout/ShellLayout';
import { apiGet, apiPatch, apiPut } from '@/lib/api';

type ScheduledTask = Task & { date: string };
type Period = 'review' | 'upcoming';
type ReviewChange = { completed: boolean } | { date: string | null };
interface PersonalTasks {
  inbox: Task[];
  upcoming: Task[];
  overdue: Task[];
}

function displayDay(date: string) {
  const [, month, day] = date.split('-');
  return `${day}/${month}`;
}

function groupByDate(tasks: ScheduledTask[]) {
  const groups = new Map<string, ScheduledTask[]>();
  for (const task of tasks) {
    const group = groups.get(task.date) ?? [];
    group.push(task);
    groups.set(task.date, group);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b));
}

function isComplete(task: Task) {
  return task.completed || task.status === 'COMPLETED';
}

export default function RelatorioPage() {
  const today = getCivilDate();
  const [period, setPeriod] = useState<Period>('review');
  const [tasks, setTasks] = useState<ScheduledTask[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [reload, setReload] = useState(0);
  const [personalIds, setPersonalIds] = useState<Set<string>>(new Set());
  const [savingId, setSavingId] = useState<string | null>(null);
  const saving = useRef<string | null>(null);
  const [actionError, setActionError] = useState<{ id: string; change: ReviewChange } | null>(null);
  const [notice, setNotice] = useState('');
  const summary = useRef<HTMLDivElement>(null);
  const lookingAhead = period === 'upcoming';
  const from = addCivilDays(today, lookingAhead ? 1 : -6);
  const to = lookingAhead ? addCivilDays(today, 7) : today;

  useEffect(() => {
    const controller = new AbortController();
    setState('loading');
    Promise.all([
      apiGet<Task[]>('/tasks', { params: { from, to }, signal: controller.signal }),
      apiGet<PersonalTasks>('/tasks/personal', { params: { from }, signal: controller.signal }),
    ])
      .then(([response, personal]) => {
        if (controller.signal.aborted) return;
        setPersonalIds(new Set([...personal.inbox, ...personal.upcoming, ...personal.overdue].map(task => task.id)));
        setTasks(response.filter((task): task is ScheduledTask =>
          Boolean(task.date && task.date >= from && task.date <= to)));
        setState('ready');
      })
      .catch(() => { if (!controller.signal.aborted) setState('error'); });
    return () => controller.abort();
  }, [from, to, reload]);

  const pending = tasks.filter(task => task.status === 'ACTIVE' && !isComplete(task));
  const completed = tasks.filter(isComplete);
  const visible = lookingAhead ? pending : [...pending, ...completed];
  const days = groupByDate(visible);

  function selectPeriod(next: Period) {
    if (next === period || saving.current) return;
    setActionError(null);
    setNotice('');
    setState('loading');
    setPeriod(next);
  }

  async function changeTask(task: ScheduledTask, change: ReviewChange) {
    if (saving.current) return;
    saving.current = task.id;
    setSavingId(task.id);
    setActionError(null);
    setNotice('');
    try {
      // Estado explícito, em vez de toggle, permite repetir após perda de resposta.
      const saved = personalIds.has(task.id)
        ? await apiPatch<Task>(`/tasks/personal/${encodeURIComponent(task.id)}`, change)
        : await apiPut<Task>(`/tasks/${encodeURIComponent(task.id)}`, change);
      const staysInPeriod = Boolean(saved.date && saved.date >= from && saved.date <= to);
      setTasks(current => current.flatMap(item => item.id !== saved.id ? [item]
        : staysInPeriod ? [saved as ScheduledTask] : []));
      if ('completed' in change) {
        setNotice(saved.completed ? 'Tarefa concluída.' : 'Tarefa devolvida aos pendentes.');
      } else {
        setNotice(!saved.date ? 'Tarefa devolvida à caixa de entrada.'
          : `Tarefa planejada para ${displayDay(saved.date)}.`);
      }
      // A ação pode remover a linha do período ou da lista de próximos dias.
      if (!staysInPeriod || (lookingAhead && isComplete(saved))) summary.current?.focus();
    } catch {
      setActionError({ id: task.id, change });
    } finally {
      saving.current = null;
      setSavingId(null);
    }
  }

  return (
    <ShellLayout>
      <div className="mx-auto max-w-4xl">
        <header className="border-b border-[var(--color-surface-2)] pb-5 sm:pb-7">
          <Link href="/hoje/" className="inline-flex min-h-10 items-center gap-2 text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-text)]">
            <ArrowLeft size={15} aria-hidden="true" /> Hoje
          </Link>
          <h1 className="mt-2 font-orbitron text-2xl font-bold tracking-tight sm:text-3xl">Revisão semanal</h1>
          <p className="mt-2 max-w-xl text-base leading-snug text-[var(--color-text-secondary)]">Veja o andamento do que planejou e prepare os próximos dias.</p>
        </header>
        <div className="flex flex-wrap items-center justify-between gap-3 py-5">
          <div role="group" aria-label="Período do relatório" className="inline-flex min-w-0 flex-wrap gap-1 rounded-lg bg-[var(--color-surface-1)] p-1">
            {([
              ['review', 'Últimos 7 dias'],
              ['upcoming', 'Próximos 7 dias'],
            ] as const).map(([value, label]) => (
              <button key={value} type="button" aria-pressed={value === period} disabled={savingId !== null} onClick={() => selectPeriod(value)}
                className={`min-h-11 rounded-md px-3 text-sm font-semibold ${value === period
                  ? 'bg-[var(--color-surface-3)] text-[var(--color-text)]'
                  : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-2)]'}`}>
                {label}
              </button>
            ))}
          </div>
          <p className="flex items-center gap-2 font-mono text-xs text-[var(--color-text-secondary)]">
            <CalendarClock size={15} aria-hidden="true" /> {displayDay(from)} a {displayDay(to)}
          </p>
        </div>
        <p role="status" aria-live="polite" className="text-sm text-[var(--color-text-secondary)]">{notice}</p>
        {state === 'loading' && <p role="status" className="py-8 text-[var(--color-text-secondary)]">Carregando tarefas…</p>}
        {state === 'error' && (
          <div className="card space-y-3 p-4">
            <p role="alert">Não foi possível carregar as tarefas deste período.</p>
            <button type="button" className="btn btn-primary" onClick={() => setReload(attempt => attempt + 1)}>
              Tentar novamente
            </button>
          </div>
        )}
        {state === 'ready' && (
          <section aria-label={lookingAhead ? 'Tarefas dos próximos dias' : 'Tarefas planejadas no período'}>
            <div ref={summary} tabIndex={-1} aria-label="Resumo da revisão" className="flex flex-wrap gap-x-5 gap-y-1 pb-4 text-sm text-[var(--color-text-secondary)]">
              <span><strong className="text-[var(--color-text)]">{pending.length}</strong> {pending.length === 1 ? 'pendente' : 'pendentes'}</span>
              {!lookingAhead && <span><strong className="text-[var(--color-text)]">{completed.length}</strong> {completed.length === 1 ? 'concluída' : 'concluídas'}</span>}
            </div>
            {days.length > 0 && <p className="pb-3 text-sm text-[var(--color-text-secondary)]">Conclua ou dê um novo destino às pendências. Cada ação altera somente esta tarefa.</p>}
            {!days.length ? (
              <div className="rounded-xl border border-[var(--color-surface-2)] bg-[var(--color-surface-1)] p-5">
                <p className="font-semibold">{lookingAhead ? 'Nenhuma tarefa pendente nos próximos dias.' : 'Nenhuma tarefa planejada neste período.'}</p>
                <Link href="/hoje/" className="mt-3 inline-flex min-h-10 items-center font-semibold text-[var(--color-text)] underline decoration-[var(--color-primary)] decoration-2 underline-offset-4">Planejar em Hoje</Link>
              </div>
            ) : (
              <div className="divide-y divide-[var(--color-surface-2)] rounded-xl border border-[var(--color-surface-2)] bg-[var(--color-surface-1)]">
                {days.map(([date, items]) => (
                  <section key={date} className="grid gap-2 px-4 py-3 sm:grid-cols-[5rem_1fr] sm:px-5">
                    <h2 className="self-start py-1 font-mono text-xs text-[var(--color-text-secondary)]">
                      <time dateTime={date}>{displayDay(date)}</time>
                    </h2>
                    <ul className="min-w-0 space-y-1">
                      {items.map(task => {
                        const complete = isComplete(task);
                        const Icon = complete ? CheckCircle2 : Circle;
                        return (
                          <li key={task.id} className="min-w-0 py-2 leading-snug" aria-busy={savingId === task.id}>
                            <div className="flex min-w-0 items-start gap-2">
                              <button type="button" disabled={savingId !== null}
                                aria-label={`${complete ? 'Reabrir' : 'Concluir'} ${task.title}`}
                                onClick={() => void changeTask(task, { completed: !complete })}
                                className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md hover:bg-[var(--color-surface-2)] disabled:opacity-50">
                                <Icon size={19} aria-hidden="true" className={complete ? 'text-[var(--color-success)]' : 'text-[var(--color-text-secondary)]'} />
                              </button>
                              <span className="min-w-0 self-center break-words">
                                <span className="sr-only">{complete ? 'Concluída' : 'Pendente'}. </span><span>{task.title}</span>
                                {task.deadline && <span className="block text-sm">
                                  Prazo: {task.deadline.split('-').reverse().join('/')}{!complete && task.deadline < today ? ' · Vencido' : ''}
                                </span>}
                              </span>
                            </div>
                            {!complete && (
                              <div role="group" aria-label={`Planejar ${task.title}`} className="ml-11 flex flex-wrap gap-2">
                                {task.date !== today && <button type="button" disabled={savingId !== null}
                                  className="min-h-11 rounded-md px-2 text-sm underline underline-offset-4 disabled:opacity-50"
                                  onClick={() => void changeTask(task, { date: today })}>Hoje</button>}
                                {task.date !== addCivilDays(today, 1) && <button type="button" disabled={savingId !== null}
                                  className="min-h-11 rounded-md px-2 text-sm underline underline-offset-4 disabled:opacity-50"
                                  onClick={() => void changeTask(task, { date: addCivilDays(today, 1) })}>Amanhã</button>}
                                {personalIds.has(task.id) && <button type="button" disabled={savingId !== null}
                                  className="min-h-11 rounded-md px-2 text-sm underline underline-offset-4 disabled:opacity-50"
                                  onClick={() => void changeTask(task, { date: null })}>Caixa de entrada</button>}
                              </div>
                            )}
                            {savingId === task.id && <p role="status" className="ml-11 text-sm">Salvando alteração…</p>}
                            {actionError?.id === task.id && <div className="ml-11 text-sm">
                              <p role="alert">Não foi possível confirmar a alteração. Tente novamente.</p>
                              <button type="button" disabled={savingId !== null} className="min-h-11 underline underline-offset-4"
                                onClick={() => void changeTask(task, actionError.change)}>Tentar novamente</button>
                            </div>}
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </ShellLayout>
  );
}
