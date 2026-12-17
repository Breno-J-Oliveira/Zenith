'use client';

import { useRef, useState, type ReactNode } from 'react';
import type { Task } from '../../../../packages/shared/src/types';
import { addCivilDays } from '../../../../packages/shared/src/civil-date';
import { formatTaskDate } from './PersonalTaskControls';

interface Props {
  tasks: Task[];
  today: string;
  disabled: boolean;
  archive: (task: Task) => Promise<boolean>;
  plan: (task: Task, date: string) => Promise<boolean>;
  children: (task: Task) => ReactNode;
}

export function InboxBatch({ tasks, today, disabled, plan, archive, children }: Props) {
  const [selecting, setSelecting] = useState(false);
  const [ids, setIds] = useState<string[]>([]);
  const [date, setDate] = useState('');
  const [retryTarget, setRetryTarget] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const result = useRef<HTMLParagraphElement>(null);
  const selected = tasks.filter(task => ids.includes(task.id));
  const blocked = disabled || busy || !selected.length;

  function select(next: string[]) {
    setIds(next);
    setRetryTarget('');
    setMessage('');
  }

  async function schedule(target: string) {
    const archiving = target === 'archive';
    if (blocked || running.current || !target || (!archiving && target < today)) return;
    running.current = true;
    setBusy(true);
    setRetryTarget('');
    const failed: string[] = [];
    try {
      // Cada confirmação atualiza a lista. Não disputar a escrita no SQLite.
      for (const [index, task] of selected.entries()) {
        setMessage(`${archiving ? 'Arquivando' : 'Planejando'} ${index + 1} de ${selected.length}…`);
        if (!await (archiving ? archive(task) : plan(task, target))) failed.push(task.id);
      }
      setIds(failed);
      const summary = archiving
        ? `Arquivadas: ${selected.length - failed.length} de ${selected.length}.`
        : `${selected.length - failed.length} de ${selected.length} ${selected.length === 1 ? 'tarefa planejada' : 'tarefas planejadas'} para ${formatTaskDate(target)}.`;
      setMessage(failed.length ? `${summary} Sem confirmação: ${failed.length}. As falhas continuam selecionadas.` : summary);
      setRetryTarget(failed.length ? target : '');
      setSelecting(failed.length > 0);
      requestAnimationFrame(() => result.current?.focus());
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return <>
    {(selecting || tasks.length > 1) && (
      <button type="button" className="btn btn-ghost min-h-11" disabled={disabled || busy}
        aria-expanded={selecting} onClick={() => { select([]); setSelecting(!selecting); }}>
        {selecting ? 'Cancelar seleção' : 'Selecionar tarefas'}
      </button>
    )}
    {selecting && (
      <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); void schedule(date); }}>
        <p className="w-full text-sm" aria-live="polite">Selecionadas: {selected.length} de {tasks.length}</p>
        <button type="button" className="btn btn-secondary min-h-11" disabled={blocked} onClick={() => void schedule(today)}>Planejar para hoje</button>
        <button type="button" className="btn btn-secondary min-h-11" disabled={blocked} onClick={() => void schedule(addCivilDays(today, 1))}>Planejar para amanhã</button>
        <label className="text-sm min-w-0">Escolher data para o lote
          <input className="input block min-h-11" type="date" min={today} value={date} required disabled={busy}
            onChange={event => setDate(event.target.value)} />
        </label>
        <button className="btn btn-primary min-h-11" disabled={blocked || !date || date < today}>Aplicar data</button>
        <button type="button" className="btn btn-ghost min-h-11" disabled={blocked} onClick={() => void schedule('archive')}>Arquivar seleção</button>
      </form>
    )}
    {(message || busy) && <p tabIndex={-1} role="status" ref={result} className="text-sm">{message}</p>}
    {(retryTarget === 'archive' || retryTarget >= today) && (
      <button type="button" disabled={blocked} className="btn btn-secondary min-h-11" onClick={() => void schedule(retryTarget)}>
        Tentar novamente só as falhas
      </button>
    )}
    {tasks.length > 0 && <ul className="divide-y divide-[var(--border-subtle)]">
      {tasks.map(task => (
        <li key={task.id} className="space-y-2 py-3">
          {selecting ? (
            <label className="flex min-h-11 items-center gap-3 break-words text-sm">
              <input type="checkbox" aria-label={`Selecionar: ${task.title}`} checked={ids.includes(task.id)} disabled={busy || disabled}
                onChange={event => select(event.target.checked ? [...ids, task.id] : ids.filter(id => id !== task.id))} />
              <span className="min-w-0">{task.title}</span>
            </label>
          ) : children(task)}
        </li>
      ))}
    </ul>}
  </>;
}
