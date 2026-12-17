'use client';

import { useEffect, useState } from 'react';
import type { Task } from '../../../../packages/shared/src/types';
import { parseFocus, remainingFocus, toggleFocus, type FocusClock } from '../../../../packages/shared/src/focus-clock';
import { useAuth } from '../../components/auth/AuthProvider';

type Props = { tasks: Task[]; onComplete: (task: Task) => Promise<unknown> };

export function FocusSession(props: Props) {
  const { user } = useAuth();
  if (!user) return null;
  return <Timer key={user.id} {...props} storageKey={'zenith:focus:' + user.id} />;
}

function Timer({ tasks, onComplete, storageKey }: Props & { storageKey: string }) {
  const pending = tasks.filter(task => !task.completed && task.status === 'ACTIVE');
  const [id, setId] = useState('');
  const [minutes, setMinutes] = useState('25');
  const [busy, setBusy] = useState(false);
  const [volatile, setVolatile] = useState(false);
  const [clock, setClock] = useState<FocusClock | null>(() => {
    try { return parseFocus(sessionStorage.getItem(storageKey)); } catch { return null; }
  });
  const [now, setNow] = useState(() => Date.now());
  const task = pending.find(item => item.id === clock?.taskId);
  const selected = pending.find(item => item.id === id) ?? pending[0];
  const seconds = clock ? Math.ceil(remainingFocus(clock, now) / 1000) : 0;
  const ticking = Boolean(task && clock?.until && seconds > 0);

  useEffect(() => {
    if (!ticking) return;
    const update = () => setNow(Date.now());
    const interval = window.setInterval(update, 1000);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', update);
    };
  }, [ticking]);

  function save(next: FocusClock | null) {
    setClock(next);
    try {
      if (next) sessionStorage.setItem(storageKey, JSON.stringify(next));
      else sessionStorage.removeItem(storageKey);
      setVolatile(false);
    } catch { setVolatile(true); }
  }

  if (!selected) return null;
  return <section className="card space-y-3 p-4 sm:p-5" aria-labelledby="focus-heading">
    <h2 id="focus-heading" className="font-orbitron text-base font-bold">Sessão de foco</h2>
    {clock && task ? <>
      <p className="break-words text-sm">Em foco: {task.title}</p>
      <div role="timer" aria-label="Tempo restante" className="text-3xl font-semibold tabular-nums">
        {String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}
      </div>
      <p role="status" className="text-sm">{!seconds ? 'Tempo encerrado. A tarefa continua pendente.' : ticking ? 'Foco em andamento.' : 'Foco pausado.'}</p>
      <div className="flex flex-wrap gap-2">
        {seconds > 0 && <button type="button" disabled={busy} className="btn btn-secondary min-h-11"
          onClick={event => {
            const at = Math.round(performance.timeOrigin + event.timeStamp);
            setNow(at);
            save(toggleFocus(clock, at));
          }}>{ticking ? 'Pausar foco' : 'Retomar foco'}</button>}
        <button type="button" className="btn btn-ghost min-h-11" disabled={busy} onClick={() => save(null)}>Encerrar foco</button>
        <button type="button" className="btn btn-primary min-h-11" disabled={busy} onClick={async () => {
          setBusy(true);
          try {
            if (await onComplete(task) === true) save(null);
          } finally { setBusy(false); }
        }}>Concluir tarefa em foco</button>
      </div>
    </> : <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
      event.preventDefault();
      const durationMs = Number(minutes) * 60000;
      const at = Math.round(performance.timeOrigin + event.timeStamp);
      setNow(at);
      save({ taskId: selected.id, durationMs, remainingMs: durationMs, until: at + durationMs });
    }}>
      <label className="min-w-0 flex-1 basis-56 text-sm">Tarefa para focar
        <select className="input block w-full min-h-11" value={selected.id} onChange={event => setId(event.target.value)}>
          {pending.map((item, index) => <option key={item.id} value={item.id}>{index + 1}. {item.title}</option>)}
        </select>
      </label>
      <label className="text-sm">Duração do foco em minutos
        <input className="input block w-28 min-h-11" type="number" min={1} max={1440} required
          value={minutes} onChange={event => setMinutes(event.target.value)} />
      </label>
      <button className="btn btn-primary min-h-11">Iniciar foco</button>
    </form>}
    <p className="text-xs text-[var(--color-text-secondary)]">{volatile ? 'Não foi possível salvar o relógio nesta aba.' : 'O relógio continua ao recarregar esta aba. Encerrar o foco mantém a tarefa pendente.'}</p>
  </section>;
}
