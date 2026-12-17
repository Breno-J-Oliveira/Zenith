'use client';

import { useEffect, useRef, useState } from 'react';
import { addCivilDays, civilDateAnchor } from '../../../../packages/shared/src/civil-date';
import { EventBadge } from '../../components/calendar/EventBadge';
import { loadCalendarEvents, type CalendarEvent } from '../../components/calendar/events';

const label = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'short' });

export function UpcomingWeek({ today, revision, onSelectDate }: {
  today: string;
  revision: number;
  onSelectDate: (date: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <div className="mb-5">
      <button type="button" ref={trigger} className="btn btn-secondary min-h-11"
        aria-expanded={expanded} aria-controls="upcoming-week" onClick={() => setExpanded(value => !value)}>
        Próximos 7 dias
      </button>
      <div id="upcoming-week" hidden={!expanded}>
        {expanded && <WeekList key={today + ':' + revision} today={today} onOpen={day => {
          onSelectDate(day);
          setExpanded(false);
          trigger.current?.focus();
        }} />}
      </div>
    </div>
  );
}

function WeekList({ today, onOpen }: { today: string; onOpen: (day: string) => void }) {
  const [events, setEvents] = useState<CalendarEvent[] | 'error'>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    loadCalendarEvents(today, addCivilDays(today, 6), controller.signal)
      .then(result => { if (!controller.signal.aborted) setEvents(result); })
      .catch(() => { if (!controller.signal.aborted) setEvents('error'); });
    return () => controller.abort();
  }, [today, attempt]);

  if (!events) return <p role="status" className="py-3">Carregando os próximos dias…</p>;
  if (events === 'error') return (
    <div className="space-y-2 py-3">
      <p role="alert">Não foi possível carregar os próximos sete dias.</p>
      <button type="button" className="btn btn-secondary min-h-11" onClick={() => {
        setEvents(undefined);
        setAttempt(value => value + 1);
      }}>Tentar novamente</button>
    </div>
  );

  return (
    <section className="card mt-3 divide-y divide-[var(--color-surface-2)]" aria-label="Próximos 7 dias">
      {Array.from({ length: 7 }, (_, index) => {
        const day = addCivilDays(today, index);
        const items = events.filter(event => event.start.slice(0, 10) === day);
        const title = label.format(civilDateAnchor(day));
        return (
          <div className="px-4 py-2" key={day}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold"><time dateTime={day}>{index === 0 ? 'Hoje · ' : ''}{title}</time></h3>
              <button type="button" className="btn btn-ghost min-h-11 text-sm" aria-label={'Abrir agenda de ' + title}
                onClick={() => onOpen(day)}>Abrir dia</button>
            </div>
            {!items.length ? <p className="pb-2 text-sm text-[var(--color-text-secondary)]">Nada planejado.</p> : (
              <ul className="space-y-2 pb-2">
                {items.map(event => (
                  <li key={event.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-mono text-xs">{event.start.includes('T') ? event.start.slice(11, 16) : 'Sem horário'}</span>
                    <EventBadge type={event.type} />
                    <span className="min-w-0 break-words">{event.title}</span>
                    {event.done && <span className="text-[var(--color-text-secondary)]">Concluída</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </section>
  );
}
