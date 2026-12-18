'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useRef } from 'react';
import { useCaptureShortcut } from './useCaptureShortcut';
import {
  CalendarCheck, CalendarDays, ChartNoAxesColumn, Database, Ellipsis,
  FileText, LayoutDashboard, Plus, Repeat, Target,
} from 'lucide-react';

const daily = [
  { label: 'Hoje', href: '/hoje', icon: CalendarCheck },
  { label: 'Calendário', href: '/calendario', icon: CalendarDays },
  { label: 'Metas', href: '/metas', icon: Target },
  { label: 'Rotinas', href: '/rotinas', icon: Repeat },
];

const workspace = [
  { label: 'Painel', href: '/dashboard', icon: LayoutDashboard },
  { label: 'Relatório', href: '/relatorio', icon: ChartNoAxesColumn },
  { label: 'Páginas', href: '/paginas', icon: FileText },
  { label: 'Bases de dados', href: '/databases', icon: Database },
];

export function Sidebar() {
  const pathname = usePathname();
  const more = useRef<HTMLDetailsElement>(null);

  const { capture, shortcut, configure } = useCaptureShortcut(more);
  const captureAction = (mobile: boolean) => (
    <button type="button" onClick={capture} aria-keyshortcuts={shortcut ? 'Alt+' + shortcut : undefined}
      className={mobile ? 'flex flex-col items-center justify-center gap-1 text-[11px] font-semibold'
        : 'btn btn-secondary min-h-11 w-full justify-start'}>
      <Plus aria-hidden="true" size={18} /> Capturar
    </button>
  );
  const preference = (
    <label className="block px-2 py-1 text-xs">Atalho de captura
      <select className="input mt-1 block min-h-11 w-full" value={shortcut}
        onChange={event => configure(event.target.value)}>
        <option value="N">Alt + N</option>
        <option value="Q">Alt + Q</option>
        <option value="">Desativado</option>
      </select>
    </label>
  );

  const isActive = (href: string) => pathname === href || pathname?.startsWith(href + '/');
  const navItem = ({ label, href, icon: Icon }: (typeof daily)[number], mobileBar = false) => (
    <Link key={href} href={href + '/'} aria-current={isActive(href) ? 'page' : undefined}
      onClick={() => { if (more.current) more.current.open = false; }}
      className={`${mobileBar
        ? 'flex min-w-0 flex-col items-center justify-center gap-1 px-0.5 py-1 text-[11px] leading-tight'
        : 'flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-sm'
      } ${isActive(href)
        ? 'bg-[var(--color-primary-subtle)] font-bold text-[var(--color-text)]'
        : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-2)]'}`}>
      <Icon aria-hidden="true" size={18} className={isActive(href) ? 'text-[var(--color-primary)]' : ''} />
      <span>{label}</span>
    </Link>
  );

  return (
    <>
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-52 overflow-y-auto border-r border-[var(--color-surface-2)] bg-[var(--color-surface-1)] pt-20 md:block">
        <nav aria-label="Navegação principal" className="space-y-3 px-3 pb-4">
          {captureAction(false)}
          <div className="space-y-1">{daily.map(item => navItem(item))}</div>
          <div className="space-y-1 border-t border-[var(--color-surface-2)] pt-3">
            {workspace.map(item => navItem(item))}
          </div>
          {preference}
        </nav>
      </aside>
      <nav aria-label="Navegação móvel"
        className="fixed inset-x-0 bottom-0 z-40 grid h-[calc(3.75rem+env(safe-area-inset-bottom))] grid-cols-5 items-stretch border-t border-[var(--color-surface-2)] bg-[var(--color-surface-1)] pb-[env(safe-area-inset-bottom)] md:hidden">
        {daily.map(item => item.href === '/metas' ? <div className="grid" key="capture">{captureAction(true)}</div> : navItem(item, true))}
        <details ref={more} className="group" onKeyDown={event => {
          if (event.key !== 'Escape' || !more.current?.open) return;
          more.current.open = false;
          more.current.querySelector('summary')?.focus();
        }}>
          <summary className="flex h-full cursor-pointer list-none flex-col items-center justify-center gap-1 px-0.5 py-1 text-[11px] leading-tight text-[var(--color-text-secondary)] [&::-webkit-details-marker]:hidden group-open:bg-[var(--color-surface-2)]">
            <Ellipsis aria-hidden="true" size={18} /> Mais
          </summary>
          <div className="absolute inset-x-3 bottom-full mb-2 max-h-[calc(100dvh-9rem)] overflow-y-auto space-y-1 rounded-xl border border-[var(--color-surface-3)] bg-[var(--color-surface-1)] p-2 shadow-xl">
            {daily.filter(item => item.href === '/metas').map(item => navItem(item))}
            {workspace.map(item => navItem(item))}
            {preference}
          </div>
        </details>
      </nav>
    </>
  );
}
