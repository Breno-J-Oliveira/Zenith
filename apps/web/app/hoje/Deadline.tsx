import type { Task } from '../../../../packages/shared/src/types';

interface DeadlineProps {
  task: Task;
  today: string;
  busy: boolean;
  onSave: (deadline: string | null) => Promise<boolean>;
}

export function Deadline({ task, today, busy, onSave }: DeadlineProps) {
  const { deadline, title } = task;
  const hint = !deadline || task.completed ? '' : deadline < today ? ' · Vencido'
    : deadline === today ? ' · Vence hoje' : task.date && task.date > deadline ? ' · Planejada após o prazo' : '';

  return (
    <details className="text-sm">
      <summary className="cursor-pointer py-3" aria-label={`Prazo: ${title}`}>
        {deadline ? `Prazo: ${deadline.split('-').reverse().join('/')}${hint}` : 'Definir prazo'}
      </summary>
      <form className="flex flex-wrap items-end gap-2" onSubmit={async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const date = new FormData(form).get('deadline');
        if (typeof date === 'string' && date && await onSave(date)) {
          form.closest('details')?.removeAttribute('open');
          form.closest('details')?.querySelector('summary')?.focus();
        }
      }}>
        <p className="w-full text-[var(--color-text-secondary)]">O prazo não altera o dia planejado.</p>
        <label className="min-w-0">Prazo de entrega
          <input type="date" className="input block min-h-11" name="deadline" key={deadline ?? 'empty'}
            aria-label={`Prazo de entrega: ${title}`} defaultValue={deadline ?? ''} disabled={busy}
            min="0001-01-01" max="9999-12-31" required />
        </label>
        <button className="btn btn-secondary min-h-11" disabled={busy}>Salvar prazo</button>
        {deadline && <button type="button" className="btn btn-ghost min-h-11" disabled={busy}
          onClick={() => void onSave(null)}>Remover prazo</button>}
      </form>
    </details>
  );
}
