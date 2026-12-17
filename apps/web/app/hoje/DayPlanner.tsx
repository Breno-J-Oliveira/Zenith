'use client';

import { useEffect, useRef, useState } from 'react';
import { apiGet, apiPut } from '@/lib/api';
import { reservedMinutesForDay } from '../../../../packages/shared/src/day-capacity';

interface Plan { date: string; capacityMinutes: number; priorities: string[]; revision: number }
interface Item { sourceId: string; title: string; type: string; done?: boolean; personal?: { duration?: number }; start?: string; end?: string }

export function DayPlanner({ date, items, schedule, incomplete }: { date: string; items: Item[]; schedule: Item[]; incomplete: boolean }) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [minutes, setMinutes] = useState('480');
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const pending = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    apiGet<Plan>('/day-plan', { params: { date }, signal: controller.signal })
      .then(value => {
        if (controller.signal.aborted) return;
        setPlan(value); setMinutes(String(value.capacityMinutes)); setSelected(value.priorities); setMessage('');
      }).catch(() => { if (!controller.signal.aborted) setError('Não foi possível carregar seu plano.'); });
    return () => controller.abort();
  }, [date, reload]);
  const candidates = items.filter(item => item.type !== 'appointment');
  const ids = new Set(candidates.map(item => item.sourceId));
  const priorities = selected.filter(id => ids.has(id));
  const estimated = items.reduce((total, item) => total + (item.done ? 0 : item.personal?.duration ?? 0), 0);
  const scheduled = reservedMinutesForDay(date, schedule);
  const reserved = scheduled + estimated;
  const capacity = Number(minutes);
  const valid = minutes.trim() !== '' && Number.isInteger(capacity) && capacity >= 0 && capacity <= 1440;
  async function save() {
    if (pending.current || !plan || !valid) return;
    pending.current = true; setBusy(true); setError(''); setMessage('');
    try {
      const value = await apiPut<Plan>('/day-plan', { capacityMinutes: capacity, priorities, revision: plan.revision }, { params: { date } });
      setPlan(value); setSelected(value.priorities); setMessage('Plano do dia salvo.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível salvar seu plano.');
    } finally { pending.current = false; setBusy(false); }
  }
  return <section className="card p-4 sm:p-5 space-y-3" aria-labelledby="day-plan-heading">
    <h2 id="day-plan-heading" className="font-orbitron text-base font-bold">Planejar meu dia</h2>
    <p className="text-sm text-[var(--color-text-secondary)]">Escolha até três prioridades. Seu plano fica salvo na conta para esta data.</p>
    {incomplete && <p role="status" className="text-sm">A agenda está incompleta. Aguarde ou tente carregar novamente antes de planejar.</p>}
    {plan && <form onChangeCapture={() => setMessage('')} onSubmit={event => { event.preventDefault(); void save(); }} className="space-y-3">
      <label className="block text-sm">Tempo disponível hoje (minutos)
        <input className="input mt-1 w-full sm:max-w-48" type="number" min="0" max="1440" step="1" value={minutes}
          disabled={busy} onChange={event => setMinutes(event.target.value)} required />
      </label>
      <p className="text-sm" aria-live="polite">{scheduled} min reservados em rotinas e compromissos pendentes. {estimated} min estimados em tarefas pessoais.
        {valid && (reserved > capacity ? ` O plano excede a disponibilidade em ${reserved - capacity} min.` : ` Restam ${capacity - reserved} min para tarefas e pausas.`)}
      </p>
      <p className="text-xs text-[var(--color-text-dim)]">Horários sobrepostos contam uma vez. Tarefas sem estimativa ainda não entram nessa conta.</p>
      <fieldset disabled={busy || incomplete} className="space-y-1">
        <legend className="text-sm font-medium">Prioridades de hoje ({priorities.length}/3)</legend>
        {candidates.length === 0 && <p className="text-sm">Planeje uma tarefa para hoje para escolher suas prioridades.</p>}
        {candidates.map(item => <label key={item.sourceId} className="flex items-center gap-3 min-h-11 break-words text-sm">
          <input type="checkbox" checked={priorities.includes(item.sourceId)}
            disabled={!priorities.includes(item.sourceId) && priorities.length >= 3}
            onChange={event => setSelected(current => event.target.checked ? [...current.filter(id => ids.has(id)), item.sourceId] : current.filter(id => id !== item.sourceId))} />
          <span>{item.title}{item.done ? ' — concluída' : ''}</span>
        </label>)}
        {priorities.length > 1 && <ol aria-label="Ordem das prioridades" className="space-y-1 border-t border-[var(--color-surface-2)] pt-2">
          {priorities.map((id, index) => {
            const title = candidates.find(item => item.sourceId === id)?.title;
            return <li key={id} className="flex items-center gap-3 text-sm">
              <select className="input min-h-11 w-20 shrink-0" aria-label={`Posição de ${title}`} value={index}
                onChange={event => {
                  const position = Number(event.target.value);
                  const next = priorities.filter(value => value !== id);
                  next.splice(position, 0, id);
                  setSelected(next);
                  setMessage(`${title} agora está na posição ${position + 1}. Salve o plano para confirmar.`);
                }}>
                {priorities.map((value, rank) => <option key={value} value={rank}>{rank + 1}ª</option>)}
              </select>
              <span className="min-w-0 break-words">{title}</span>
            </li>;
          })}
        </ol>}
      </fieldset>
      <button type="submit" className="btn btn-primary min-h-11" disabled={busy || incomplete || !valid}>{busy ? 'Salvando plano…' : 'Salvar plano do dia'}</button>
    </form>}
    {!plan && !error && <p role="status">Carregando plano…</p>}
    {message && <p role="status" className="text-sm">{message}</p>}
    {error && <div className="space-y-2"><p role="alert" className="text-sm text-[var(--color-danger)]">{error}</p>
      <button type="button" className="btn btn-secondary min-h-11" disabled={busy} onClick={() => { setPlan(null); setError(''); setReload(value => value + 1); }}>Recarregar plano</button></div>}
  </section>;
}
