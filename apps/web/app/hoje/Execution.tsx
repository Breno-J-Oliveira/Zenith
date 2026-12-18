'use client';

import { useEffect, useRef, useState } from 'react';
import type { Task } from '../../../../packages/shared/src/types';
import { apiGet, apiPut } from '@/lib/api';

type Step = { title: string; done: boolean };
type List = { revision: number; items: Step[] };
type Review = { revision: number; note: string };

function useRecord<T extends { revision: number }>(path: string) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const lock = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    apiGet<T>(path, { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) setData(value);
    }).catch(() => {
      if (!controller.signal.aborted) setError('Não foi possível carregar.');
    });
    return () => controller.abort();
  }, [path, attempt]);

  async function save(next: T) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      setData(await apiPut<T>(path, next));
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível confirmar a alteração.');
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const status = error ? <div role="alert" className="text-sm">
    {error} <button type="button" className="btn btn-secondary min-h-11" disabled={busy}
      onClick={() => { setData(undefined); setError(''); setAttempt(n => n + 1); }}>Recarregar dados</button>
  </div> : !data ? <p role="status">Carregando…</p> : null;
  return { data, busy, save, status };
}

export function TaskSteps({ task }: { task: Task }) {
  const [opened, setOpened] = useState(false);
  return <details className="text-sm" onToggle={event => { if (event.currentTarget.open) setOpened(true); }}>
    <summary className="cursor-pointer py-3" aria-label={`Subtarefas: ${task.title}`}>Subtarefas</summary>
    {opened && <Checklist task={task} />}
  </details>;
}

function Checklist({ task }: { task: Task }) {
  const { data, busy, save, status } = useRecord<List>('/execution/checklists/' + encodeURIComponent(task.id));
  const [text, setText] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  async function copySteps(items: Step[]) {
    setCopyStatus('');
    try {
      await navigator.clipboard.writeText(items.map(item => item.title).join('\n'));
      setCopyStatus('Lista copiada. Cole em outra tarefa para reutilizar as etapas sem as marcações.');
    } catch {
      setCopyStatus('O navegador não permitiu copiar. Verifique a permissão da área de transferência.');
    }
  }
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const invalid = lines.some(line => line.length > 200) || lines.length + (data?.items.length ?? 0) > 100;
  return <div className="space-y-2 pb-3">{status}
    {data && <>
      <p role="status">{data.items.filter(item => item.done).length} de {data.items.length} concluídas</p>
      {data.items.length > 0 && <button type="button" className="btn btn-secondary min-h-11"
        disabled={busy} onClick={() => void copySteps(data.items)}>Copiar lista de subtarefas</button>}
      {copyStatus && <p aria-live="polite">{copyStatus}</p>}
      {data.items.map((item, index) => <div className="flex items-center gap-2" key={index}>
        <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2">
          <input type="checkbox" disabled={busy} checked={item.done} onChange={() => void save({
            ...data, items: data.items.map((step, i) => i === index ? { ...step, done: !step.done } : step),
          })} />
          <span className={item.done ? 'break-words line-through' : 'break-words'}>{item.title}</span>
        </label>
        <button className="btn btn-ghost min-h-11" type="button" aria-label={'Remover subtarefa: ' + item.title}
          disabled={busy} onClick={() => void save({ ...data, items: data.items.filter((_, i) => i !== index) })}>Remover</button>
      </div>)}
      <form className="space-y-2" onSubmit={async event => {
        event.preventDefault();
        if (invalid || !lines.length) return;
        if (await save({ ...data, items: [...data.items, ...lines.map(title => ({ title, done: false }))] })) setText('');
      }}>
        <label className="block">Uma subtarefa por linha
          <textarea className="input block w-full" disabled={busy} rows={2} value={text}
            onChange={event => setText(event.target.value)} />
        </label>
        {invalid && <p role="alert">Use até 100 subtarefas com até 200 caracteres cada.</p>}
        <button type="submit" className="btn btn-secondary min-h-11" disabled={busy || invalid || !lines.length}>Adicionar subtarefas</button>
      </form>
    </>}
  </div>;
}

export function DayReview({ today, tasks, incomplete }: { today: string; tasks: Task[]; incomplete: boolean }) {
  const [opened, setOpened] = useState(false);
  const pending = tasks.filter(task => !task.completed && task.status === 'ACTIVE');
  return <details className="card p-4 sm:p-5" onToggle={event => { if (event.currentTarget.open) setOpened(true); }}>
    <summary className="cursor-pointer font-semibold">Fechar o dia</summary>
    <div className="mt-3 space-y-3 text-sm">
      {incomplete ? <p>Não foi possível conferir todas as tarefas.</p> : <>
        <p>Tarefas pessoais de hoje · {tasks.filter(task => task.completed).length} concluídas · {pending.length} pendentes</p>
        {opened && pending.length > 0 && <ul className="list-disc pl-5">{pending.map(task =>
          <li className="break-words" key={task.id}>{task.title}</li>)}</ul>}
      </>}
      <p>Salvar a revisão não altera a agenda. As pendências permanecem nas datas escolhidas.</p>
      {opened && <ReviewEditor today={today} />}
    </div>
  </details>;
}

function ReviewEditor({ today }: { today: string }) {
  const [date, setDate] = useState(today);
  const [dirty, setDirty] = useState(false);
  return <>
    <label className="block">Data da anotação
      <input className="input block max-w-full" type="date" disabled={dirty} value={date} max={today}
        onChange={event => { if (event.target.value && event.target.validity.valid) setDate(event.target.value); }} />
    </label>
    <Note key={date} date={date} setDirty={setDirty} />
  </>;
}

function Note({ date, setDirty }: { date: string; setDirty: (value: boolean) => void }) {
  const { data, busy, save, status } = useRecord<Review>('/execution/reviews/' + date);
  const [draft, setDraft] = useState<string>();
  const [saved, setSaved] = useState(false);
  return <>{status}{data && <form className="space-y-2" onSubmit={async event => {
    event.preventDefault();
    if (await save({ ...data, note: draft ?? data.note })) {
      setDraft(undefined); setDirty(false); setSaved(true);
    }
  }}>
    <label className="block">Nota de fechamento (opcional)
      <textarea className="input block w-full" maxLength={2000} rows={3} readOnly={busy}
        placeholder="O que vale lembrar amanhã?" value={draft ?? data.note}
        onChange={event => { setDraft(event.target.value); setDirty(true); setSaved(false); }} />
    </label>
    <button className="btn btn-primary min-h-11" disabled={busy}>{busy ? 'Salvando…' : 'Salvar fechamento'}</button>
    {draft !== undefined && <button type="button" className="btn btn-ghost min-h-11" disabled={busy}
      onClick={() => { setDraft(undefined); setDirty(false); }}>Descartar edição</button>}
    {draft === undefined && (saved || data.revision > 0) && <p role="status">Fechamento salvo.</p>}
  </form>}</>;
}
