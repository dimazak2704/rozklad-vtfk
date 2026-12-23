/**
 * Порядкові числівники з дефісом, як пишуть у розкладі й розпорядженнях:
 * «10-й тиждень», «2-га пара», «з 4-ї пари».
 */

/** Нерозривний дефіс: «3‑ї» не ламається на «3-» і «ї» в кінці рядка. */
const HYPHEN = '\u2011';

/** Закінчення жіночого роду в називному відмінку: 1-ша, 2-га, 3-тя, 4-та, 7-ма, 8-ма. */
function feminineSuffix(n: number): string {
  const lastTwo = Math.abs(n) % 100;
  const last = Math.abs(n) % 10;
  if (lastTwo >= 11 && lastTwo <= 19) return 'та';
  if (last === 1) return 'ша';
  if (last === 2) return 'га';
  if (last === 3) return 'тя';
  if (last === 7 || last === 8) return 'ма';
  return 'та';
}

/** «10-й тиждень» (чоловічий рід, називний відмінок). */
export function weekOrdinal(n: number): string {
  return `${n}${HYPHEN}й тиждень`;
}

/** «10-й тиж.» — коротко для щільних рядків. */
export function weekOrdinalShort(n: number): string {
  return `${n}${HYPHEN}й тиж.`;
}

/** «2-га» — порядковий номер пари без слова «пара». */
export function pairOrdinal(n: number): string {
  return `${n}${HYPHEN}${feminineSuffix(n)}`;
}

/** «2-га пара». */
export function pairOrdinalLabel(n: number): string {
  return `${pairOrdinal(n)} пара`;
}

/** «4-ї» — родовий відмінок: «з 4-ї пари», «до 2-ї пари». */
export function pairOrdinalGenitive(n: number): string {
  return `${n}${HYPHEN}ї`;
}

/** «1-шу», «3-тю» — знахідний відмінок: «перенесено на 3-тю пару». */
export function pairOrdinalAccusative(n: number): string {
  return pairOrdinal(n).replace(/а$/, 'у').replace(/я$/, 'ю');
}

/** Звичайний дефіс замість нерозривного: для тексту, який копіюють у чат або читає екранний диктор. */
export function plainHyphens(text: string): string {
  return text.replaceAll(HYPHEN, '-');
}
