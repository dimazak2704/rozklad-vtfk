import { Plus, X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useSavingOrderNotes, useUpdateOrderNotes } from '@/api/admin-daily';
import { isApiError } from '@/api/errors';
import type { OrderDto } from '@/api/types';
import { Button, IconButton, notify, Textarea } from '@/components/ui';
import { useElementRegistry } from '@/hooks/useElementRegistry';
import { useFocusRescue } from '@/hooks/useFocusRescue';
import { track } from '@/lib/undo/actions';
import { JournalBlockedError } from '@/lib/undo/errors';
import { discardNotes, editNotes, hasUnsavedNotes, newNoteRow, notesSaved, notesToSave, registerNotesSaver, useNoteRows } from './unsaved-notes';

const MAX_NOTE = 500;

/**
 * Примітки внизу розпорядження (практика, дистанційне навчання, аудиторії). Календарні примітки сервер
 * підставляє сам; диспетчер може їх уточнити, додати чи прибрати до публікації.
 * Незбережений текст живе за id документа (`unsaved-notes`): сусідній документ, архів і живі оновлення його не стирають.
 * Батько задає `key` за id документа.
 */
export function NotesEditor({ order }: { order: OrderDto }) {
  const update = useUpdateOrderNotes();
  const saving = useSavingOrderNotes(order.id);
  const { rows, dirty } = useNoteRows(order);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const baseId = useId();
  const fields = useElementRegistry();
  const formRef = useRef<HTMLFormElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  // кнопка, яку натиснули, зникає (збережено, скасовано, примітку прибрано) — фокус лишається в примітках
  useFocusRescue(formRef, addRef);

  // той самий текст зберіг хтось інший: незбереженого вже немає
  useEffect(() => {
    if (!dirty && hasUnsavedNotes(order.id)) discardNotes(order.id);
  }, [dirty, order.id]);

  // публікація може спершу зберегти примітки тим самим способом, що й кнопка
  const saveRef = useRef<() => Promise<boolean>>(() => Promise.resolve(true));
  useLayoutEffect(() => registerNotesSaver(order.id, () => saveRef.current()), [order.id]);

  const addNote = () => {
    const row = newNoteRow();
    editNotes(order, (current) => [...current, row]);
    // фокус — у нове поле: пробіл чи Enter далі пишуть текст, а не додають ще порожніх приміток
    requestAnimationFrame(() => fields.get(row.key)?.focus());
  };

  /** true — примітки на сервері (чи зберігати нічого), false — помилка в полі чи на сервері. */
  const save = async (event?: FormEvent): Promise<boolean> => {
    event?.preventDefault();
    if (!dirty) return true;
    if (saving) return false;
    const sent = rows.filter((row) => row.text.trim() !== '');
    const local: Record<string, string> = {};
    for (const row of sent) {
      if (row.text.trim().length > MAX_NOTE) local[row.key] = `Не довше ${MAX_NOTE} символів`;
    }
    setErrors(local);
    const [firstWrong] = Object.keys(local);
    if (firstWrong !== undefined) {
      fields.get(firstWrong)?.focus();
      return false;
    }
    try {
      const before = order.notes;
      const after = notesToSave(sent);
      const saved = await update.mutateAsync({ id: order.id, notes: after, version: order.version });
      notesSaved(order, saved, rows);
      // у журнал дій: Ctrl+Z повертає попередні примітки з версією після збереження
      let version = saved.version;
      const put = async (next: string[]) => {
        if (hasUnsavedNotes(order.id)) throw new JournalBlockedError('Спершу збережіть або скасуйте зміни в примітках', 'failed');
        version = (await update.mutateAsync({ id: order.id, notes: next, version })).version;
      };
      track({ label: 'Змінено примітки розпорядження', undo: () => put(before), redo: () => put(after) });
      return true;
    } catch (error) {
      if (isApiError(error) && error.isStaleData) {
        // чернетку перечитано (useUpdateOrderNotes), наступне збереження піде вже з новою версією
        notify.error('Чернетка щойно змінилася, а ваш текст на місці. Перевірте його й збережіть ще раз.');
        return false;
      }
      if (isApiError(error)) {
        const server: Record<string, string> = {};
        for (const { field, message } of error.errors) {
          const row = sent[Number(/^notes\[(\d+)\]$/.exec(field)?.[1])];
          if (row) server[row.key] = message;
        }
        setErrors(server);
      }
      notify.error(error, 'Не вдалося зберегти примітки');
      return false;
    }
  };
  useLayoutEffect(() => {
    saveRef.current = () => save();
  });

  return (
    <form ref={formRef} noValidate aria-label="Примітки розпорядження" onSubmit={(event) => void save(event)} className="flex flex-col gap-3">
      {dirty ? <p className="text-caption text-secondary">Примітки друкуються під таблицею. Календарні додаються автоматично.</p> : null}
      {rows.length > 0 ? (
        <ol className="flex flex-col gap-2">
          {rows.map((row, index) => {
            const id = `${baseId}-note-${row.key}`;
            const error = errors[row.key];
            return (
              <li key={row.key} className="flex flex-col gap-1">
                <div className="flex items-start gap-1.5">
                  <label htmlFor={id} className="sr-only">
                    Примітка {index + 1}
                  </label>
                  <Textarea
                    id={id}
                    ref={fields.register(row.key)}
                    rows={2}
                    value={row.text}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? `${id}-error` : undefined}
                    onChange={(event) => {
                      const text = event.target.value;
                      editNotes(order, (current) => current.map((item) => (item.key === row.key ? { ...item, text } : item)));
                    }}
                    className="min-h-14"
                  />
                  <IconButton
                    label={`Прибрати примітку ${index + 1}`}
                    icon={<X aria-hidden="true" className="size-4" />}
                    size="sm"
                    onClick={() => editNotes(order, (current) => current.filter((item) => item.key !== row.key))}
                  />
                </div>
                {error ? (
                  <p id={`${id}-error`} className="text-caption font-medium text-danger">
                    {error}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button ref={addRef} size="sm" variant="ghost" iconStart={<Plus aria-hidden="true" className="size-4" />} onClick={addNote}>
          Додати примітку
        </Button>
        {dirty ? (
          <>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setErrors({});
                discardNotes(order.id);
              }}
              disabled={saving}
            >
              Скасувати зміни
            </Button>
            <Button type="submit" size="sm" variant="secondary" loading={saving}>
              Зберегти примітки
            </Button>
          </>
        ) : null}
      </div>
    </form>
  );
}
