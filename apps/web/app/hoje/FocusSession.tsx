'use client';

import { useEffect, useState } from 'react';
import type { Task } from '../../../../packages/shared/src/types';
import { elapsedSeconds, parseFocus, remainingFocus, toggleFocus, type FocusClock } from '../../../../packages/shared/src/focus-clock';
import { apiGet, apiPost } from '@/lib/api';
import { useAuth } from '../../components/auth/AuthProvider';

type Entry = { id: string; task: { title: string }; durationSeconds: number; createdAt: string };

function sessionId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(bytes, (byte, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + byte.toString(16).padStart(2, '0')).join('');
}

function History() {
  const [entries, setEntries] = useState<Entry[]>();
  const [failed, setFailed] = useState(false);
  const [day, setDay] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    apiGet<Entry[]>('/focus-sessions', { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setEntries(data); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [attempt]);
  if (failed) return <div role="alert">Não foi possível consultar as sessões.
    <button type="button" className="btn btn-secondary min-h-11" onClick={() => {
      setFailed(false);
      setAttempt(value => value + 1);
    }}>Tentar novamente</button></div>;
  if (!entries) return <p role="status">Consultando sessões…</p>;
  if (!entries.length) return <p>Nenhuma sessão salva.</p>;
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });
  const visible = entries.filter(entry => !day || date.format(new Date(entry.createdAt)) === day);
  const seconds = visible.reduce((sum, entry) => sum + entry.durationSeconds, 0);
  return <>
    <p>Até 30 sessões recentes. Excluir a tarefa remove as sessões associadas.</p>
    <label>Filtrar sessões por dia (Brasília)
      <input type="date" className="input min-h-11" value={day} onChange={event => setDay(event.target.value)} />
    </label>
    {day && <button type="button" className="btn btn-secondary min-h-11" onClick={() => setDay('')}>Limpar data</button>}
    <p role="status">{visible.length ? `Tempo nas sessões exibidas: ${Math.floor(seconds / 60)} min ${seconds % 60} s` : 'Nenhuma das últimas 30 sessões nesta data.'}</p>
    <ol>{visible.map(entry => <li key={entry.id} className="break-words py-2">
      <strong>{entry.task.title}</strong> · {Math.floor(entry.durationSeconds / 60)} min {entry.durationSeconds % 60} s
      <time className="block" dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString('pt-BR', {
        timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short',
      })}</time>
    </li>)}</ol>
  </>;
}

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
  const [historyOpen, setHistoryOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [volatile, setVolatile] = useState(false);
  const [clock, setClock] = useState<FocusClock | null>(() => {
    try { return parseFocus(sessionStorage.getItem(storageKey)); } catch { return null; }
  });
  const [failed, setFailed] = useState(Boolean(clock?.saving));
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

  async function record(current: FocusClock, at: number) {
    const durationSeconds = elapsedSeconds(current, at);
    if (busy || !durationSeconds) return;
    const frozen = {
      ...current, saving: true, remainingMs: remainingFocus(current, at), until: null,
      requestId: current.requestId ?? sessionId(),
    };
    save(frozen);
    setBusy(true);
    setNotice('');
    try {
      await apiPost('/focus-sessions', { requestId: frozen.requestId, durationSeconds, taskId: current.taskId });
      setFailed(false);
      save(null);
      setRevision(value => value + 1);
      setNotice('Sessão salva no histórico. A tarefa continua pendente.');
    } catch {
      setFailed(true);
    } finally { setBusy(false); }
  }

  return <section className="card space-y-3 p-4 sm:p-5" aria-labelledby="focus-heading">
    <h2 id="focus-heading" className="font-orbitron text-base font-bold">Sessão de foco</h2>
    {notice && <p role="status">{notice}</p>}
    {failed && task && <p role="alert">Não foi possível confirmar o registro. Tente salvar novamente.</p>}
    {!selected ? <p className="text-sm">Planeje uma tarefa pessoal para hoje para iniciar o foco.</p> : clock && task ? <>
      <p className="break-words text-sm">Em foco: {task.title}</p>
      <div role="timer" aria-label="Tempo restante" className="text-3xl font-semibold tabular-nums">
        {String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}
      </div>
      <p role="status" className="text-sm">{!seconds ? 'Tempo encerrado. A tarefa continua pendente.' : ticking ? 'Foco em andamento.' : 'Foco pausado.'}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-secondary min-h-11"
          disabled={busy || elapsedSeconds(clock, now) < 1}
          onClick={event => void record(clock, Math.round(performance.timeOrigin + event.timeStamp))}>
          Salvar sessão e encerrar
        </button>
        {seconds > 0 && !failed && <button type="button" disabled={busy} className="btn btn-secondary min-h-11"
          onClick={event => {
            const at = Math.round(performance.timeOrigin + event.timeStamp);
            setNow(at);
            save(toggleFocus(clock, at));
          }}>{ticking ? 'Pausar foco' : 'Retomar foco'}</button>}
        <button type="button" className="btn btn-ghost min-h-11" disabled={busy} onClick={() => { save(null); setFailed(false); }}>Encerrar foco</button>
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
      setNotice('');
      setFailed(false);
      save({ requestId: sessionId(), taskId: selected.id, durationMs, remainingMs: durationMs, until: at + durationMs });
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
    <p className="text-xs">Apenas “Salvar sessão e encerrar” registra o tempo no histórico. Pausas não contam.</p>
    <details className="text-sm" onToggle={event => setHistoryOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer py-3">Histórico de foco</summary>
      {historyOpen && <History key={revision} />}
    </details>
  </section>;
}
