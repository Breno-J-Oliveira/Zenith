import type { Task } from '@zenith/shared';
import { addCivilDays, getCivilDate } from '../../../../packages/shared/src/civil-date';
import { GoalDeadline } from './MilestoneItem';

export function ProjectTaskPlan({ task, busy, onPlan }: {
  task: Task;
  busy: boolean;
  onPlan: (date: string | null) => void;
}) {
  const today = getCivilDate();
  const tomorrow = addCivilDays(today, 1);
  return (
    <div className="mb-2 space-y-1 text-sm">
      <p className="flex flex-wrap items-center gap-2 text-dim">
        {task.date ? <>{task.date < today ? 'Atrasada' : 'Planejada'} <GoalDeadline deadline={task.date} /></> : 'Sem data'}
      </p>
      <div className="flex flex-wrap items-center gap-1">
        <button type="button" className="btn btn-secondary min-h-11" disabled={busy || task.date === today}
          aria-label={`Planejar para hoje: ${task.title}`} onClick={() => onPlan(getCivilDate())}>Hoje</button>
        <button type="button" className="btn btn-ghost min-h-11" disabled={busy || task.date === tomorrow}
          aria-label={`Planejar para amanhã: ${task.title}`} onClick={() => onPlan(addCivilDays(getCivilDate(), 1))}>Amanhã</button>
      </div>
      <details>
        <summary className="cursor-pointer py-3" aria-label={`Editar data: ${task.title}`}>Escolher outra data</summary>
        <form className="flex flex-wrap gap-2" onSubmit={event => {
          event.preventDefault();
          const date = new FormData(event.currentTarget).get('date');
          if (typeof date === 'string' && date) onPlan(date);
        }}>
          <input type="date" name="date" aria-label={`Data planejada: ${task.title}`} defaultValue={task.date}
            min={today} max="9999-12-31" disabled={busy} required className="input min-h-11 min-w-0 max-w-full" />
          <button type="submit" className="btn btn-primary min-h-11" disabled={busy}>Salvar data</button>
          {task.date && <button type="button" className="btn btn-ghost min-h-11" disabled={busy}
            aria-label={`Retirar da agenda: ${task.title}`} onClick={() => onPlan(null)}>Retirar da agenda</button>}
        </form>
      </details>
    </div>
  );
}
