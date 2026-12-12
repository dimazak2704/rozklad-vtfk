import { useEffect, useRef, useState, type RefObject } from 'react';
import { useDeleteNote, useSaveNote, type NoteDto } from '@/api/curator';
import { isApiError, STALE_DATA_MESSAGE } from '@/api/errors';
import type { Uuid } from '@/api/types';
import { DraftButton } from '@/components/ai/DraftButton';
import { Button, Field, MoreMenu, notify, Textarea } from '@/components/ui';
import { formatInstant } from '@/lib/date';
import { confirm } from '@/stores/confirm';

export const NOTE_MAX = 2000;

/** Текст першої помилки поля `body` або загальне пояснення. */
function noteError(error: unknown): string {
  if (isApiError(error)) {
    if (error.status === 409) return STALE_DATA_MESSAGE;
    const field = error.errors.find((e) => e.field === 'body');
    if (field) return field.message;
    return error.message;
  }
  return 'Не вдалося зберегти нотатку. Спробуйте ще раз.';
}

function NoteForm({
  groupId,
  studentId,
  note,
  onDone,
  inputRef,
  onMountFocus,
}: {
  groupId: Uuid;
  studentId: Uuid;
  note?: NoteDto;
  onDone?: () => void;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  /** Поставити фокус у поле, щойно форма змонтувалась (вкладку відкрили кнопкою «Додати нотатку»). */
  onMountFocus?: () => void;
}) {
  const save = useSaveNote(groupId);
  const mountFocus = useRef(onMountFocus);
  useEffect(() => {
    // вміст вкладки Radix монтується на кадр пізніше за перемикання: фокус ставимо саме тут
    if (!mountFocus.current) return;
    inputRef?.current?.focus();
    mountFocus.current();
  }, [inputRef]);
  const [body, setBody] = useState(note?.body ?? '');
  const [error, setError] = useState<string | null>(null);
  const trimmed = body.trim();

  const submit = async () => {
    if (!trimmed) {
      setError('Напишіть текст нотатки.');
      return;
    }
    setError(null);
    try {
      await save.mutateAsync(note ? { id: note.id, version: note.version, body: trimmed } : { studentId, body: trimmed });
      notify.success(note ? 'Нотатку змінено' : 'Нотатку додано');
      if (!note) setBody('');
      onDone?.();
    } catch (caught) {
      setError(noteError(caught));
    }
  };

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      className="flex flex-col gap-3"
    >
      <Field label={note ? 'Текст нотатки' : 'Нова нотатка'} hint={note ? undefined : 'Бачите лише ви, наступний куратор групи й адміністратор.'} error={error ?? undefined}>
        <Textarea
          ref={inputRef}
          rows={note ? 3 : 2}
          maxLength={NOTE_MAX}
          value={body}
          onChange={(event) => setBody(event.target.value)}
        />
      </Field>
      {note ? null : (
        <DraftButton kind="PARENT_MESSAGE" groupId={groupId} studentId={studentId} label="Чернетка повідомлення батькам з ШІ" onInsert={setBody} />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant={note ? 'primary' : 'secondary'} loading={save.isPending} loadingLabel="Зберігаємо" disabled={!trimmed}>
          {note ? 'Зберегти' : 'Додати нотатку'}
        </Button>
        {note ? (
          <Button variant="ghost" onClick={onDone} disabled={save.isPending}>
            Скасувати
          </Button>
        ) : null}
        {body.length > NOTE_MAX - 200 ? <span className="text-caption text-muted figures">{`${body.length} з ${NOTE_MAX}`}</span> : null}
      </div>
    </form>
  );
}

/**
 * Особисті нотатки куратора про студента (DEC-22): нові першими, змінити чи видалити можна свою.
 * Нотатки лишаються з групою після зміни куратора.
 */
export function NotesPanel({
  groupId,
  studentId,
  notes,
  inputRef,
  onMountFocus,
}: {
  groupId: Uuid;
  studentId: Uuid;
  notes: NoteDto[];
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  /** Є — поле нової нотатки отримує фокус при монтуванні, а колбек повідомляє, що фокус поставлено. */
  onMountFocus?: () => void;
}) {
  const [editing, setEditing] = useState<Uuid | null>(null);
  const remove = useDeleteNote(groupId);
  const fallbackRef = useRef<HTMLTextAreaElement | null>(null);

  return (
    <div className="flex flex-col gap-6">
      <NoteForm groupId={groupId} studentId={studentId} inputRef={inputRef ?? fallbackRef} onMountFocus={onMountFocus} />
      {notes.length === 0 ? (
        <p className="text-ui text-secondary text-pretty">Нотаток ще немає. Запишіть, про що домовились зі студентом чи батьками.</p>
      ) : (
        <ul className="flex flex-col" aria-label="Нотатки куратора">
          {notes.map((note) => (
            <li key={note.id} className="border-b border-separator py-3 last:border-b-0">
              {editing === note.id ? (
                <NoteForm groupId={groupId} studentId={studentId} note={note} onDone={() => setEditing(null)} />
              ) : (
                <div className="flex min-w-0 items-start gap-2">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <p className="text-ui whitespace-pre-line text-pretty break-words text-primary">{note.body}</p>
                    <p className="text-caption text-muted">
                      {[note.createdBy, formatInstant(note.createdAt)].filter(Boolean).join(', ')}
                      {/* новий запис уже має час зміни, рівний створенню: «змінено» — лише після правки (версія > 0) */}
                      {note.version > 0 && note.updatedAt ? ` · змінено ${formatInstant(note.updatedAt)}` : ''}
                    </p>
                  </div>
                  {note.mine ? (
                    <MoreMenu
                      label="Дії з нотаткою"
                      items={[
                        { label: 'Змінити', onSelect: () => setEditing(note.id) },
                        {
                          label: 'Видалити',
                          tone: 'danger',
                          onSelect: () =>
                            void confirm({
                              title: 'Видалити нотатку?',
                              objectName: note.body.length > 60 ? `${note.body.slice(0, 60)}…` : note.body,
                              confirmLabel: 'Видалити',
                              tone: 'danger',
                              onConfirm: () => remove.mutateAsync(note).catch(() => undefined),
                            }),
                        },
                      ]}
                    />
                  ) : null}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
