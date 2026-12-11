'use client';

// Necessário para export estático — useSearchParams precisa de Suspense boundary
import { FileText, FolderInput } from 'lucide-react';
import { Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ShellLayout } from '../../components/layout/ShellLayout';
import Link from 'next/link';
import { apiGet, apiPatch, apiPost } from '@/lib/api';

interface PageItem {
  id: string;
  title: string;
  parentId: string | null;
  icon: string | null;
  createdAt: string;
  updatedAt: string;
}

function PaginasPageContent() {
  const router = useRouter();
  const createFromShortcut = useSearchParams().get('new') === 'true';
  const [pages, setPages] = useState<PageItem[]>([]);
  const [listStatus, setListStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const creatingPage = useRef(false);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [movingPage, setMovingPage] = useState<PageItem | null>(null);
  const [moveNotice, setMoveNotice] = useState('');
  const focusPage = useRef<string | null>(null);

  useEffect(() => {
    if (focusPage.current && !movingPage) {
      document.getElementById(moveButtonId(focusPage.current))?.focus();
      focusPage.current = null;
    }
  }, [movingPage]);

  function toggleExpanded(id: string) {
    setExpanded(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function openMove(page: PageItem) {
    setMoveNotice('');
    setMovingPage(page);
  }

  function closeMove(id: string) {
    focusPage.current = id;
    setMovingPage(null);
  }

  async function movePage(page: PageItem, parentId: string | null) {
    const updated = await apiPatch<PageItem>('/pages/' + encodeURIComponent(page.id), { parentId });
    setPages(current => current.map(item => item.id === updated.id ? updated : item));
    if (updated.parentId) {
      const byId = new Map(pages.map(item => [item.id, item]));
      const path = [updated.parentId, ...ancestorIds(byId, updated.parentId)];
      setExpanded(current => new Set([...current, ...path]));
    }
    closeMove(updated.id);
    setMoveNotice('Página movida.');
  }

  const createPage = useCallback(async () => {
    if (creatingPage.current) return;
    creatingPage.current = true;
    setCreating(true);
    setCreateError('');

    try {
      const page = await apiPost<PageItem>('/pages', { title: 'Nova Página' });
      const destination = `/paginas/${page.id}/`;
      if (createFromShortcut) router.replace(destination);
      else router.push(destination);
    } catch {
      creatingPage.current = false;
      setCreating(false);
      setCreateError('Não foi possível confirmar a criação da página. Tente novamente.');
    }
  }, [createFromShortcut, router]);

  useEffect(() => {
    if (createFromShortcut) void createPage();
  }, [createFromShortcut, createPage]);

  useEffect(() => {
    const controller = new AbortController();
    apiGet<PageItem[]>('/pages', { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        if (!Array.isArray(data)) throw new Error('Resposta inválida ao carregar páginas');
        setPages(data);
        setListStatus('ready');
      })
      .catch(() => {
        if (!controller.signal.aborted) setListStatus('error');
      });
    return () => controller.abort();
  }, [loadAttempt]);

  function retryLoadingPages() {
    setListStatus('loading');
    setLoadAttempt(attempt => attempt + 1);
  }

  const rootPages = pages.filter(p => !p.parentId);
  const totalPages = pages.length;

  return (
    <ShellLayout>
      <div className="max-w-4xl mx-auto animate-fade-in">
        {/* Header */}
        <div className="flex items-center justify-between mb-8">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-[var(--color-violet-subtle,rgba(108,76,255,0.08))] text-[var(--color-violet,#6C4CFF)]">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="16" y1="13" x2="8" y2="13" />
                <line x1="16" y1="17" x2="8" y2="17" />
              </svg>
            </div>
            <div>
              <h1 className="font-orbitron text-2xl font-bold text-[var(--color-text)]">Páginas</h1>
              {listStatus === 'ready' && (
                <p className="text-[var(--color-text-dim)] text-sm">{totalPages} {totalPages === 1 ? 'página' : 'páginas'}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void createPage()}
            disabled={creating}
            className="btn btn-primary"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            {creating ? 'Criando página…' : 'Nova Página'}
          </button>
        </div>
        {createError && <p className="mb-4 text-sm text-[var(--color-danger)]" role="alert">{createError}</p>}

        <p role="status" className={moveNotice ? 'mb-4 text-sm text-[var(--color-text)]' : 'sr-only'}>
          {moveNotice}
        </p>

        {/* Content */}
        {listStatus === 'loading' ? (
          <div role="status" className="flex flex-col items-center justify-center py-16">
            <div aria-hidden="true" className="w-12 h-12 rounded-full border-2 border-[var(--color-surface-2)] border-t-[var(--color-violet,#6C4CFF)] animate-spin mb-4" />
            <p className="text-[var(--color-text-dim)] text-sm">Carregando páginas...</p>
          </div>
        ) : listStatus === 'error' ? (
          <div className="card space-y-4 p-6 text-center">
            <div role="alert"><p className="font-semibold text-[var(--color-text)]">Não foi possível carregar suas páginas.</p></div>
            <button type="button" className="btn btn-secondary min-h-11" onClick={retryLoadingPages}>
              Tentar novamente
            </button>
          </div>
        ) : rootPages.length === 0 ? (
          <div className="card p-12 text-center hud-border">
            <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-[var(--color-surface-2)] flex items-center justify-center">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="var(--color-text-muted)" strokeWidth="1.5">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
              </svg>
            </div>
            <p className="font-orbitron text-lg text-[var(--color-text)] mb-2">Nenhuma página</p>
            <p className="text-[var(--color-text-dim)] text-sm mb-4">Clique em &quot;Nova Página&quot; para começar a organizar suas ideias.</p>
          </div>
        ) : (
          <div className="card p-4 hud-border">
            <div className="space-y-1">
              {rootPages.map(page => (
                <PageRow
                  key={page.id}
                  page={page}
                  allPages={pages}
                  depth={0}
                  expanded={expanded}
                  onToggle={toggleExpanded}
                  onMove={openMove}
                />
              ))}
            </div>
          </div>
        )}
      </div>
      {movingPage && (
        <MovePageDialog
          page={movingPage}
          pages={pages}
          onMove={parentId => movePage(movingPage, parentId)}
          onCancel={() => closeMove(movingPage.id)}
        />
      )}
    </ShellLayout>
  );
}

export default function PaginasPage() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-[var(--color-bg)]"><p className="text-[var(--color-text-dim)]">Carregando...</p></div>}>
      <PaginasPageContent />
    </Suspense>
  );
}

interface PageRowProps {
  page: PageItem;
  allPages: PageItem[];
  depth: number;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  onMove: (page: PageItem) => void;
}

function PageRow({ page, allPages, depth, expanded, onToggle, onMove }: PageRowProps) {
  const isExpanded = expanded.has(page.id);
  const children = allPages.filter(p => p.parentId === page.id);

  return (
    <div>
      <div
        className="flex items-center gap-3 py-2.5 px-3 rounded-lg hover:bg-[var(--color-surface-2)]/50 transition-all duration-200 group"
        style={{ paddingLeft: `${Math.min(depth, 4) * 12 + 12}px` }}
      >
        {children.length > 0 ? (
          <button
            type="button"
            onClick={() => onToggle(page.id)}
            aria-expanded={isExpanded}
            aria-label={isExpanded ? 'Recolher subpáginas de ' + page.title : 'Expandir subpáginas de ' + page.title}
            className="w-5 h-5 flex items-center justify-center rounded text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)] transition-all"
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className={`transition-transform duration-200 ${isExpanded ? 'rotate-90' : ''}`}
            >
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        ) : (
          <span className="w-5" />
        )}
        <span className="text-base">{page.icon || (<FileText aria-hidden="true" className="h-4 w-4 text-[var(--color-primary)]" />)}</span>
        <Link
          href={`/paginas/${page.id}`}
          className="text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-primary)] transition-colors min-w-0 break-words flex-1 font-medium"
        >
          {page.title}
        </Link>
        <button
          id={moveButtonId(page.id)}
          type="button"
          onClick={() => onMove(page)}
          aria-label={'Mover página: ' + page.title}
          className="btn btn-ghost min-h-11 min-w-11 shrink-0 justify-center px-2 text-xs"
        >
          <FolderInput aria-hidden="true" size={16} />
          <span className="hidden sm:inline">Mover</span>
        </button>
      </div>
      {isExpanded && children.length > 0 && (
        <div className="animate-fade-in">
          {children.map(child => (
            <PageRow
              key={child.id}
              page={child}
              allPages={allPages}
              depth={depth + 1}
              expanded={expanded}
              onToggle={onToggle}
              onMove={onMove}
            />
          ))}
        </div>
      )}
    </div>
  );
}


function moveButtonId(id: string) {
  return 'move-page-' + id;
}

function ancestorIds(byId: Map<string, PageItem>, id: string): string[] {
  const visited = new Set([id]);
  const ancestors: string[] = [];
  let parentId = byId.get(id)?.parentId;
  while (parentId && !visited.has(parentId)) {
    visited.add(parentId);
    ancestors.push(parentId);
    parentId = byId.get(parentId)?.parentId;
  }
  return ancestors;
}

interface MovePageDialogProps {
  page: PageItem;
  pages: PageItem[];
  onMove: (parentId: string | null) => Promise<void>;
  onCancel: () => void;
}

function MovePageDialog({ page, pages, onMove, onCancel }: MovePageDialogProps) {
  const [destination, setDestination] = useState(page.parentId ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const dialogRef = useRef<HTMLDialogElement>(null);
  const destinationRef = useRef<HTMLSelectElement>(null);
  const requestPending = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    destinationRef.current?.focus();
    return () => dialog.close();
  }, []);

  const byId = new Map(pages.map(item => [item.id, item]));
  const destinations = pages
    .filter(item => item.id !== page.id)
    .map(item => ({ item, ancestors: ancestorIds(byId, item.id) }))
    .filter(({ ancestors }) => !ancestors.includes(page.id));
  const unchanged = (destination || null) === page.parentId;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (requestPending.current || unchanged) return;
    requestPending.current = true;
    setSaving(true);
    setError('');

    try {
      await onMove(destination || null);
    } catch {
      requestPending.current = false;
      setSaving(false);
      setError('Não foi possível mover a página. Tente novamente.');
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="move-page-title"
      onCancel={event => {
        event.preventDefault();
        if (!requestPending.current) onCancel();
      }}
      className="m-auto w-[calc(100%_-_2rem)] max-w-md rounded-xl border border-[var(--border-default)] bg-[var(--color-surface-1)] p-5 text-[var(--color-text)] shadow-xl backdrop:bg-black/60"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <h2 id="move-page-title" className="text-lg font-semibold">Mover página</h2>
          <p className="mt-1 break-words text-sm text-[var(--color-text-dim)]">{page.title}</p>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="move-page-destination" className="block text-sm font-medium">Destino</label>
          <select
            ref={destinationRef}
            id="move-page-destination"
            className="input min-h-11 w-full"
            value={destination}
            onChange={event => {
              setDestination(event.target.value);
              setError('');
            }}
            disabled={saving}
          >
            <option value="">Raiz</option>
            {destinations.map(({ item, ancestors }) => (
              <option key={item.id} value={item.id}>
                {[...ancestors].reverse().map(id => byId.get(id)?.title).filter(Boolean).concat(item.title).join(' / ')}
              </option>
            ))}
          </select>
        </div>
        {error && <p role="alert" className="text-sm text-[var(--color-danger)]">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn btn-secondary min-h-11" disabled={saving} onClick={onCancel}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primary min-h-11" disabled={saving || unchanged}>
            {saving ? 'Movendo…' : 'Mover'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
