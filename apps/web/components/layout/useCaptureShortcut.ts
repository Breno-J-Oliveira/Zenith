import { useCallback, useEffect, useState, type RefObject } from 'react';
import { useRouter } from 'next/navigation';

const preferenceKey = 'zenith:capture-shortcut';

export function useCaptureShortcut(more: RefObject<HTMLDetailsElement | null>) {
  const router = useRouter();
  const [shortcut, setShortcut] = useState('N');

  useEffect(() => {
    let value: string | null = null;
    try { value = localStorage.getItem(preferenceKey); } catch { return; }
    if (value === 'Q' || value === '') setShortcut(value);
  }, []);

  function configure(value: string) {
    setShortcut(value);
    try { localStorage.setItem(preferenceKey, value); } catch { /* Vale nesta tela. */ }
  }

  const capture = useCallback(() => {
    if (more.current) more.current.open = false;
    const input = document.getElementById('capture-title');
    if (!input) return router.push('/hoje/?new=true');
    input.focus({ preventScroll: true });
    input.scrollIntoView({ block: 'center' });
  }, [more, router]);

  useEffect(() => {
    if (!shortcut) return;
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.isComposing || !event.altKey ||
        event.shiftKey || event.metaKey || event.ctrlKey || event.code !== 'Key' + shortcut) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable ||
        target.closest('input, textarea, select, [role="textbox"]'))) return;
      if (document.querySelector('dialog[open], [aria-modal="true"]')) return;
      event.preventDefault();
      capture();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [capture, shortcut]);

  return { capture, shortcut, configure };
}
