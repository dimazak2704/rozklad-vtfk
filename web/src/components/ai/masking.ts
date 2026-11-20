/**
 * Позначки, якими core `RosterMasker` і `PseudonymMap` (0b-5b) замінюють персональні дані перед відправкою до ШІ,
 * і як їх назвати людині.
 */
const TOKEN_LABEL: Readonly<Record<string, string>> = {
  EMAIL: 'e-mail',
  PHONE: 'телефон',
  NUMBER: 'довге число',
  RECORD_BOOK: 'номер заліковки',
  NAME: 'імʼя',
  PERSON: 'людина не зі списку',
  INITIALS: 'ініціали',
  DATA: 'приховані дані',
};

const TOKEN = /\[([A-Z][A-Z_]*\d*)\]/g;

export interface MaskedPart {
  kind: 'text' | 'token';
  value: string;
}

/** Людська назва позначки: `S3` → «студент 3», `EMAIL` → «e-mail»; невідома — сама позначка. */
export function maskTokenLabel(token: string): string {
  const student = /^S(\d+)$/.exec(token);
  if (student) return `студент ${student[1]}`;
  return TOKEN_LABEL[token] ?? token;
}

/** Розбиває текст на шматки й позначки (`[S1]`, `[EMAIL]`). */
export function splitMasked(text: string): MaskedPart[] {
  const parts: MaskedPart[] = [];
  let last = 0;
  for (const match of text.matchAll(TOKEN)) {
    const index = match.index;
    if (index > last) parts.push({ kind: 'text', value: text.slice(last, index) });
    parts.push({ kind: 'token', value: match[1] ?? '' });
    last = index + match[0].length;
  }
  if (last < text.length) parts.push({ kind: 'text', value: text.slice(last) });
  return parts;
}
