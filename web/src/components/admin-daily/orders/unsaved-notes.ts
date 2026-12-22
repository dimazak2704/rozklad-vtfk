import { useMemo, useSyncExternalStore } from 'react';
import type { OrderDto, Uuid } from '@/api/types';

/** Рядок редактора: ключ сталий, щоб поле з курсором не підмінило інше, коли примітки оновлює сервер. */
export interface NoteRow {
  key: string;
  text: string;
}

/** Незбережена правка приміток одного документа. */
interface NotesDraft {
  /** Примітки на сервері, від яких людина почала правити. */
  base: readonly string[];
  rows: readonly NoteRow[];
}

type NotesOrder = Pick<OrderDto, 'id' | 'notes'>;

/** Зберігає примітки, які зараз у редакторі: true — збережено (чи нічого зберігати), false — помилка в полі чи на сервері. */
export type SaveNotes = () => Promise<boolean>;

// Правки живуть за id документа, а не в редакторі: сусідній документ, архів чи живе оновлення його перемонтовують.
// Запис журналу дій теж переживає редактор, тож питає про незбережене тут.
const drafts = new Map<Uuid, NotesDraft>();
const savers = new Map<Uuid, SaveNotes>();
const listeners = new Set<() => void>();
let ids: readonly Uuid[] = [];
let rowSeq = 0;

function emit() {
  ids = [...drafts].filter(([, draft]) => isUnsaved(draft)).map(([id]) => id);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((text, index) => text === b[index]);
/** Що піде на сервер: без пробілів по краях і без порожніх полів — вони не правка. */
const clean = (notes: readonly string[]) => notes.map((text) => text.trim()).filter(Boolean);
const textsOf = (rows: readonly NoteRow[]) => rows.map((row) => row.text);
const rowsOf = (notes: readonly string[]): NoteRow[] => notes.map((text, index) => ({ key: `${index}`, text }));
const isUnsaved = (draft: NotesDraft) => !same(clean(textsOf(draft.rows)), clean(draft.base));

/** Примітки, які зберігаємо. */
export const notesToSave = (rows: readonly NoteRow[]): string[] => clean(textsOf(rows));

/**
 * Правка поверх свіжих приміток сервера: чуже нове додаємо в кінець, прибране на сервері зникає, якщо людина його не
 * правила. Порядок і текст самої людини не чіпаємо.
 */
export function rebaseNotes(draft: NotesDraft, notes: readonly string[]): readonly NoteRow[] {
  if (same(draft.base, notes)) return draft.rows;
  const mine = new Set(notesToSave(draft.rows));
  const removed = draft.base.filter((text) => !notes.includes(text));
  const added = notes.filter((text) => !draft.base.includes(text) && !mine.has(text.trim()));
  return [...draft.rows.filter((row) => !removed.includes(row.text)), ...added.map((text) => ({ key: `server:${text}`, text }))];
}

const currentRows = (order: NotesOrder, draft = drafts.get(order.id)) => (draft ? rebaseNotes(draft, order.notes) : rowsOf(order.notes));

export function newNoteRow(): NoteRow {
  rowSeq += 1;
  return { key: `new:${rowSeq}`, text: '' };
}

/** Правка приміток документа. Повернули все, як на сервері, — правки немає. */
export function editNotes(order: NotesOrder, change: (rows: readonly NoteRow[]) => readonly NoteRow[]) {
  const rows = change(currentRows(order));
  if (same(textsOf(rows), order.notes)) drafts.delete(order.id);
  else drafts.set(order.id, { base: order.notes, rows });
  emit();
}

/** Відкинути незбережене: в одному документі або в усіх (людина пішла без збереження). */
export function discardNotes(orderId?: Uuid) {
  if (orderId === undefined) drafts.clear();
  else drafts.delete(orderId);
  emit();
}

/**
 * Сервер зберіг `sent` — примітки редактора поверх `before`. Те, що людина дописала, поки йшов запит, лишається
 * незбереженим; примітка колеги, яку редактор узяв із сервера, — теж уже збережена, а не «прибрана».
 */
export function notesSaved(before: NotesOrder, saved: NotesOrder, sent: readonly NoteRow[]) {
  const draft = drafts.get(saved.id);
  if (!draft) return;
  const rows = currentRows(before, draft);
  if (same(textsOf(rows), textsOf(sent))) drafts.delete(saved.id);
  else drafts.set(saved.id, { base: saved.notes, rows });
  emit();
}

/** Примітки документа для редактора: незбережена правка поверх свіжих із сервера. */
export function useNoteRows(order: NotesOrder): { rows: readonly NoteRow[]; dirty: boolean } {
  const draft = useSyncExternalStore(subscribe, () => drafts.get(order.id));
  return useMemo(() => {
    const rows = currentRows(order, draft);
    return { rows, dirty: !same(notesToSave(rows), clean(order.notes)) };
  }, [order, draft]);
}

export function hasUnsavedNotes(orderId: Uuid): boolean {
  return ids.includes(orderId);
}

/** Документи з незбереженими примітками — показані зараз чи ні. */
export function useUnsavedNoteIds(): readonly Uuid[] {
  return useSyncExternalStore(subscribe, () => ids);
}

/** Незбережений текст документа (для чернетки, якої вже немає: показати й дати скопіювати). */
export function unsavedNoteTexts(orderId: Uuid): string[] {
  return notesToSave(drafts.get(orderId)?.rows ?? []);
}

/** Редактор на екрані каже, як зберегти його примітки: публікація зберігає їх спершу. */
export function registerNotesSaver(orderId: Uuid, save: SaveNotes) {
  savers.set(orderId, save);
  return () => {
    // прибираємо лише свій запис: новий редактор того ж документа міг уже зареєструватися
    if (savers.get(orderId) === save) savers.delete(orderId);
  };
}

/** Зберігає незбережені примітки документа, якщо вони є. */
export function saveUnsavedNotes(orderId: Uuid): Promise<boolean> {
  if (!hasUnsavedNotes(orderId)) return Promise.resolve(true);
  return savers.get(orderId)?.() ?? Promise.resolve(false);
}
