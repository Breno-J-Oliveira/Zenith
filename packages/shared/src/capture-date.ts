import { addCivilDays, civilDateAnchor } from './civil-date';

// Só o último termo pode ser uma sugestão. A captura sem confirmação mantém o texto.
export function captureDateSuggestion(input: string, today: string) {
  const match = /^(.+?)\s+(hoje|amanh[ãa]|\d{1,2}\/\d{1,2})$/iu.exec(input.trim());
  if (!match) return null;
  const title = match[1].trim();
  const suffix = match[2].toLowerCase();
  if (suffix === 'hoje') return { title, date: today };
  if (suffix.startsWith('amanh')) return { title, date: addCivilDays(today, 1) };

  const [day, month] = suffix.split('/').map(part => part.padStart(2, '0'));
  const year = Number(today.slice(0, 4));
  // Não avance vários anos em silêncio para resolver um 29/02 inexistente.
  const date = `${month + '-' + day < today.slice(5) ? year + 1 : year}-${month}-${day}`;
  const anchor = civilDateAnchor(date);
  if (!Number.isFinite(anchor.getTime()) || anchor.toISOString().slice(0, 10) !== date) return null;
  return { title, date };
}
