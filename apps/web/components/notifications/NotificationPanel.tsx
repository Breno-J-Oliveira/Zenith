'use client';

import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { apiGet, apiPatch, apiDelete, ApiRequestError } from '@/lib/api';

interface Notice {
  id: string;
  title: string;
  body: string;
  read: boolean;
  relatedType?: string;
  relatedId?: string;
  createdAt: string;
}
type Target = { title: string; detail: string };
const filters = { all: 'Todas', unread: 'Não lidas', read: 'Lidas' };
const pageSize = 20;
const date = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });

export function NotificationPanel({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [filter, setFilter] = useState<keyof typeof filters>('all');
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [items, setItems] = useState<Notice[] | null>(null);
  const [counts, setCounts] = useState<{ total: number; unread: number }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [target, setTarget] = useState<Target | null>(null);
  const [message, setMessage] = useState('');

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const params = { limit: String(pageSize), offset: String(offset), unread: String(filter === 'unread'), status: filter };
    Promise.all([
      apiGet<Notice[]>('/notifications', { params, signal }),
      apiGet<{ total: number; unread: number }>('/notifications/count', { signal }),
    ]).then(([list, totals]) => {
      if (signal.aborted) return;
      if (!list.length && offset) {
        setOffset(Math.max(0, offset - pageSize));
        return;
      }
      setItems(list);
      setCounts(totals);
    }).catch(() => {
      if (!signal.aborted) setError('Não foi possível carregar as notificações.');
    });
    return () => controller.abort();
  }, [filter, offset, revision]);

  function refresh(nextOffset = offset) {
    setItems(null);
    setCounts(undefined);
    setError('');
    setMessage('');
    setTarget(null);
    setOffset(nextOffset);
    setRevision(value => value + 1);
  }

  async function change(request: () => Promise<unknown>, success: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await request();
      refresh();
      setMessage(success);
    } catch {
      setError('Não foi possível confirmar a alteração. Atualize a lista para conferir.');
    } finally {
      setBusy(false);
    }
  }

  async function openTarget(id: string) {
    setBusy(true);
    setTarget(null);
    setError('');
    setMessage('');
    try {
      setTarget(await apiGet<Target>(`/notifications/${encodeURIComponent(id)}/target`));
    } catch (cause) {
      setError(cause instanceof ApiRequestError && cause.status === 404
        ? 'O item foi removido ou você não tem acesso a ele.'
        : 'Não foi possível abrir o item. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  const totals = counts && { all: counts.total, unread: counts.unread, read: counts.total - counts.unread };
  return (
    <dialog ref={dialog} onCancel={onClose} aria-labelledby="notifications-heading"
      className="fixed m-auto w-[min(32rem,94vw)] max-h-[90dvh] rounded-2xl bg-[var(--color-surface-1)] text-[var(--color-text)] shadow-xl backdrop:bg-black/50">
      <div className="sticky top-0 z-10 bg-[var(--color-surface-1)] px-4 pt-3">
        <div className="flex items-center justify-between">
          <h2 id="notifications-heading" className="font-orbitron text-base font-bold">Notificações</h2>
          <button className="btn btn-ghost min-h-11 min-w-11" aria-label="Fechar notificações" onClick={() => { dialog.current?.close(); onClose(); }}>
            <X aria-hidden="true" size={18} />
          </button>
        </div>
        <div className="flex flex-wrap gap-1 py-2" role="group" aria-label="Filtrar notificações">
          {(Object.keys(filters) as (keyof typeof filters)[]).map(key => (
            <button key={key} disabled={busy} aria-pressed={filter === key} aria-label={filters[key]}
              className={`min-h-11 flex-1 rounded-lg px-1 text-sm ${filter === key ? 'bg-[var(--color-surface-2)] font-bold underline underline-offset-4' : ''}`}
              onClick={() => { setFilter(key); refresh(0); }}>
              {filters[key]} {totals && `(${totals[key]})`}
            </button>
          ))}
        </div>
        {error && <div role="alert" className="pb-2 text-sm">{error} <button className="underline" onClick={() => refresh()}>Atualizar lista</button></div>}
        {message && <p role="status" className="pb-2 text-sm">{message}</p>}
        {target && <div role="status" className="rounded-lg bg-[var(--color-surface-2)] p-3 break-words text-sm">
          <strong>{target.title}</strong><p>{target.detail}</p>
          <button className="min-h-11 underline" onClick={() => setTarget(null)}>Fechar detalhes</button>
        </div>}
      </div>
      <div className="px-4 pb-4">
        {!items && !error && <p role="status">Carregando notificações…</p>}
        {counts && counts.unread > 0 && filter !== 'read' && <button disabled={busy} className="btn btn-ghost min-h-11"
          onClick={() => change(() => apiPatch('/notifications/read-all'), 'Todas marcadas como lidas.')}>Marcar todas como lidas</button>}
        {items?.length === 0 && <p className="py-4">Nenhuma notificação neste filtro.</p>}
        <ul className="divide-y divide-[var(--border-subtle)]">
          {items?.map(item => (
            <li className="space-y-1 py-3 break-words text-sm" key={item.id}>
              <time dateTime={item.createdAt} className="text-xs text-[var(--color-text-secondary)]">{date.format(new Date(item.createdAt))}</time>
              <h3 className="font-semibold">{item.title}</h3>
              <p>{item.body}</p>
              <div className="flex flex-wrap gap-2">
                {item.relatedId && ['routine', 'appointment'].includes(item.relatedType ?? '') &&
                  <button disabled={busy} className="btn btn-secondary min-h-11" onClick={() => openTarget(item.id)}>
                    {item.relatedType === 'routine' ? 'Abrir rotina' : 'Abrir compromisso'}
                  </button>}
                {!item.read && <button disabled={busy} className="btn btn-ghost min-h-11"
                  onClick={() => change(() => apiPatch(`/notifications/${encodeURIComponent(item.id)}/read`), 'Notificação lida.')}>Marcar como lida</button>}
                <button disabled={busy} className="btn btn-ghost min-h-11" aria-label={`Excluir notificação: ${item.title}`}
                  onClick={() => change(() => apiDelete(`/notifications/${encodeURIComponent(item.id)}`), 'Notificação excluída.')}>Excluir</button>
              </div>
            </li>
          ))}
        </ul>
        {totals && totals[filter] > pageSize && <div className="flex justify-between">
          <button className="btn btn-ghost min-h-11" disabled={busy || !offset} onClick={() => refresh(offset - pageSize)}>Anterior</button>
          <button className="btn btn-ghost min-h-11" disabled={busy || offset + pageSize >= totals[filter]} onClick={() => refresh(offset + pageSize)}>Próxima</button>
        </div>}
      </div>
    </dialog>
  );
}
