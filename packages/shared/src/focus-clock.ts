export type FocusClock = { saving?: boolean; requestId?: string; taskId: string; durationMs: number; until: number | null; remainingMs: number };

export function remainingFocus(clock: FocusClock, now: number) {
  return clock.until === null ? clock.remainingMs : Math.max(0, Math.min(clock.durationMs, clock.until - now));
}

export function toggleFocus(clock: FocusClock, now: number): FocusClock {
  const remainingMs = remainingFocus(clock, now);
  return { ...clock, remainingMs, until: clock.until === null ? now + remainingMs : null };
}

export function parseFocus(raw: string | null): FocusClock | null {
  if (!raw) return null;
  try {
    const clock: FocusClock = JSON.parse(raw);
    if ((clock?.saving !== undefined && typeof clock.saving !== 'boolean') ||
      (clock?.requestId !== undefined && typeof clock.requestId !== 'string') || typeof clock?.taskId !== 'string' || !clock.taskId ||
      !Number.isSafeInteger(clock.durationMs) || clock.durationMs < 60000 || clock.durationMs > 86400000 ||
      !Number.isSafeInteger(clock.remainingMs) || clock.remainingMs < 0 || clock.remainingMs > clock.durationMs ||
      (clock.until !== null && !Number.isSafeInteger(clock.until))) return null;
    return clock;
  } catch { return null; }
}

export function elapsedSeconds(clock: FocusClock, now: number) {
  return Math.floor((clock.durationMs - remainingFocus(clock, now)) / 1000);
}
