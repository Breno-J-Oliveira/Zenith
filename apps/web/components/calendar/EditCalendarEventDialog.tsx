'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { civilDateAnchor } from '../../../../packages/shared/src/civil-date';
import { moveCalendarEvent, type CalendarEvent } from './events';

interface Props {
  event: CalendarEvent;
  onCancel: () => void;
  onSaved: (message: string) => void;
  onOpenAppointment: () => void;
}

export function EditCalendarEventDialog({ event, onCancel, onSaved, onOpenAppointment }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dateField = useRef<HTMLInputElement>(null);
  const timeField = useRef<HTMLInputElement>(null);
  const [date, setDate] = useState(event.start.slice(0, 10));
  const [time, setTime] = useState(event.start.slice(11, 16));
  const [errors, setErrors] = useState<{ date?: string; time?: string }>({});
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const isRoutine = event.type === 'routine';

  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    dateField.current?.focus();
    return () => { modal?.close(); };
  }, []);

  async function save(submission: FormEvent<HTMLFormElement>) {
    submission.preventDefault();
    if (saving) return;

    const parsed = civilDateAnchor(date);
    const dateError = !date || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date
      ? 'Informe uma data válida.' : undefined;
    const timeError = isRoutine && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)
      ? 'Informe uma hora válida.' : undefined;
    setErrors({ date: dateError, time: timeError });
    setSaveError('');
    if (dateError || timeError) {
      (dateError ? dateField : timeField).current?.focus();
      return;
    }

    setSaving(true);
    try {
      const message = await moveCalendarEvent(event, isRoutine ? date + 'T' + time + ':00' : date);
      onSaved(message);
    } catch {
      setSaveError('Não foi possível reagendar o item. Confira os dados antes de tentar novamente.');
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="calendar-edit-title" aria-describedby="calendar-edit-item"
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto rounded-xl border border-[var(--border-default)] bg-[var(--color-surface-1)] p-5 text-[var(--color-text)] shadow-lg backdrop:bg-black/60"
      onCancel={event => { event.preventDefault(); if (!saving) onCancel(); }}>
      <h2 id="calendar-edit-title" className="font-orbitron text-base font-semibold">Editar data e hora</h2>
      <p id="calendar-edit-item" className="mt-2 break-words text-sm text-[var(--color-text-secondary)]">{event.title}</p>
      {event.type === 'appointment' ? (
        <div className="mt-4 space-y-4">
          <p className="text-sm">Para reagendar um compromisso, abra o editor na agenda.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary min-h-11" autoFocus onClick={onOpenAppointment}>Abrir na agenda</button>
            <button type="button" className="btn btn-ghost min-h-11" onClick={onCancel}>Cancelar</button>
          </div>
        </div>
      ) : (
        <form className="mt-4 space-y-4" noValidate onSubmit={save}>
          <fieldset disabled={saving} className="grid min-w-0 gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="calendar-edit-date" className="text-sm font-semibold">Data</label>
              <input id="calendar-edit-date" ref={dateField} className="input mt-1 min-h-11 min-w-0 w-full" type="date" value={date}
                required aria-invalid={Boolean(errors.date)} aria-describedby={errors.date ? 'calendar-date-error' : undefined}
                onChange={event => { setDate(event.target.value); setErrors(current => ({ ...current, date: undefined })); }} />
              {errors.date && <p id="calendar-date-error" role="alert" className="mt-1 text-sm text-[var(--color-danger)]">{errors.date}</p>}
            </div>
            {isRoutine && (
              <div className="min-w-0">
                <label htmlFor="calendar-edit-time" className="text-sm font-semibold">Hora</label>
                <input id="calendar-edit-time" ref={timeField} className="input mt-1 min-h-11 min-w-0 w-full" type="time" value={time}
                  required aria-invalid={Boolean(errors.time)} aria-describedby={errors.time ? 'calendar-time-error' : undefined}
                  onChange={event => { setTime(event.target.value); setErrors(current => ({ ...current, time: undefined })); }} />
                {errors.time && <p id="calendar-time-error" role="alert" className="mt-1 text-sm text-[var(--color-danger)]">{errors.time}</p>}
              </div>
            )}
          </fieldset>
          {saveError && <p role="alert" className="text-sm text-[var(--color-danger)]">{saveError}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn btn-primary min-h-11" disabled={saving}>{saving ? 'Salvando…' : 'Salvar'}</button>
            <button type="button" className="btn btn-ghost min-h-11" disabled={saving} onClick={onCancel}>Cancelar</button>
          </div>
        </form>
      )}
    </dialog>
  );
}
