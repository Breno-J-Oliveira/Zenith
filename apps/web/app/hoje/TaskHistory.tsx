'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { History } from 'lucide-react';
import { civilDateAnchor, ZENITH_TIME_ZONE } from '../../../../packages/shared/src/civil-date';
import { apiGet } from '@/lib/api';

interface HistoryEvent {
  id: string;
  kind: 'deadline' | 'someday' | 'archived' | 'restored' | 'estimated' | 'edited' | 'cancelled' | 'rescheduled' | 'completed' | 'reopened';
  fromDate: string | null;
  toDate: string | null;
  createdAt: string;
}

interface HistoryResult {
  taskId: string;
  attempt: number;
  items?: HistoryEvent[];
  error?: boolean;
}

const dayFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'UTC' });
const instantFormat = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short', timeStyle: 'short', timeZone: ZENITH_TIME_ZONE,
});

function civilDay(date: string) {
  const value = civilDateAnchor(date);
  return Number.isNaN(value.getTime()) ? 'data indisponível' : dayFormat.format(value);
}

function describe(event: HistoryEvent) {
  if (event.kind === 'deadline') return 'Prazo de entrega alterado.';
  if (event.kind === 'someday') return 'Movida para Algum dia.';
  if (event.kind === 'archived') return 'Arquivada.';
  if (event.kind === 'restored') return 'Restaurada na caixa de entrada.';
  if (event.kind === 'estimated') return 'Estimativa de tempo alterada.';
  if (event.kind === 'edited') return 'Título ou descrição alterados.';
  if (event.kind === 'cancelled') return 'Cancelada.';
  if (event.kind === 'completed') return 'Concluída.';
  if (event.kind === 'reopened') return 'Reaberta.';
  if (event.kind !== 'rescheduled') return 'Alteração registrada.';
  if (event.toDate === null) return 'Devolvida à caixa de entrada.';
  if (event.fromDate === null) return `Planejada para ${civilDay(event.toDate)}.`;
  return `Replanejada de ${civilDay(event.fromDate)} para ${civilDay(event.toDate)}.`;
}

export function TaskHistory({ taskId, title }: { taskId: string; title: string }) {
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<HistoryResult | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const headingId = useId();
  const current = result?.taskId === taskId && result.attempt === attempt ? result : null;

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    apiGet<HistoryEvent[]>(`/tasks/personal/${encodeURIComponent(taskId)}/history`, { signal: controller.signal })
      .then(items => {
        if (!controller.signal.aborted) setResult({ taskId, attempt, items: items.slice(0, 50) });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ taskId, attempt, error: true });
      });
    return () => controller.abort();
  }, [open, taskId, attempt]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  return <div className="min-w-0">
    <button ref={trigger} type="button" aria-label={`Ver histórico: ${title}`} aria-expanded={open}
      aria-controls={panelId} className="inline-flex min-h-11 items-center gap-2 rounded-md px-2 text-sm text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-2)]"
      onClick={() => {
        if (open) close();
        else { setAttempt(value => value + 1); setOpen(true); }
      }}>
      <History size={15} aria-hidden="true" /> Histórico
    </button>
    {open && <section id={panelId} aria-labelledby={headingId} className="mt-2 rounded-lg border border-[var(--color-surface-2)] p-3"
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); close(); } }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={headingId} className="text-sm font-semibold">Histórico da tarefa</h3>
        <button type="button" className="min-h-11 rounded-md px-2 text-sm underline underline-offset-4" onClick={close}>Fechar histórico</button>
      </div>
      <p className="mb-3 text-xs text-[var(--color-text-secondary)]">Até 50 alterações mais recentes. Eventos anteriores à ativação do histórico não aparecem aqui.</p>
      {!current && <p role="status" className="text-sm">Carregando histórico…</p>}
      {current?.error && <div className="space-y-1 text-sm">
        <p role="alert">Não foi possível carregar o histórico.</p>
        <button type="button" className="min-h-11 rounded-md px-2 underline underline-offset-4"
          onClick={() => setAttempt(value => value + 1)}>Tentar novamente</button>
      </div>}
      {current?.items && (current.items.length === 0
        ? <p className="text-sm text-[var(--color-text-secondary)]">Nenhuma alteração registrada nesta tarefa.</p>
        : <ol aria-label="Alterações recentes" className="space-y-3">
          {current.items.map(event => {
            const created = new Date(event.createdAt);
            const validInstant = !Number.isNaN(created.getTime());
            return <li key={event.id} className="space-y-1 text-sm">
              <p>{describe(event)}</p>
              <time dateTime={validInstant ? event.createdAt : undefined} className="block text-xs text-[var(--color-text-secondary)]">
                {validInstant ? instantFormat.format(created) : 'Horário indisponível'}
              </time>
            </li>;
          })}
        </ol>)}
    </section>}
  </div>;
}
