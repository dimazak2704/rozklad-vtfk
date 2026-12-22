import { useState, type ReactNode } from 'react';
import { useUpdateChange } from '@/api/admin-daily';
import { errorMessage, isApiError, onlyWarnings, STALE_DATA_MESSAGE } from '@/api/errors';
import type { ChangeDto, ReasonCode, Uuid } from '@/api/types';
import { Button, Combobox, Field, notify } from '@/components/ui';
import { changePairNumbers } from '@/lib/change-pairs';
import { roomLabel } from '@/lib/schedule';
import { ReasonPicker } from './ReasonPicker';
import { useRoomOptions } from './useRoomOptions';

/**
 * Правки вже ухваленого рішення (PUT з `version`): причина чи аудиторія; викладача й дисципліну так не змінити. Якщо
 * рішення тим часом змінилося (бот, інший диспетчер), core відповідає 409 — показуємо це й перечитуємо дані, а форму
 * не закриваємо.
 */
export type DecisionEdit = 'reason' | 'room';

function failure(cause: unknown, fallback: string): string {
  if (!isApiError(cause)) return fallback;
  return cause.isStaleData ? STALE_DATA_MESSAGE : errorMessage(cause);
}

interface EditorFrameProps {
  children: ReactNode;
  error: string | null;
  saving: boolean;
  saveLabel?: string;
  onSave: () => void;
  onDone: () => void;
}

function EditorFrame({ children, error, saving, saveLabel = 'Зберегти', onSave, onDone }: EditorFrameProps) {
  return (
    <div className="flex flex-col gap-2 rounded-control border border-separator bg-surface px-3 py-2.5">
      {children}
      {error ? (
        <p role="alert" className="text-caption font-medium text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" loading={saving} onClick={onSave}>
          {saveLabel}
        </Button>
        <Button size="sm" variant="secondary" disabled={saving} onClick={onDone}>
          Скасувати
        </Button>
      </div>
    </div>
  );
}

function ReasonEditor({ change, onDone }: { change: ChangeDto; onDone: () => void }) {
  const update = useUpdateChange();
  const [code, setCode] = useState<ReasonCode>(change.reasonCode);
  const [text, setText] = useState(change.reasonText ?? '');
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (code === 'OTHER' && !text.trim()) {
      setError('Напишіть причину — її надрукують у розпорядженні.');
      return;
    }
    setError(null);
    try {
      await update.mutateAsync({
        id: change.id,
        body: { newRoomId: change.new.room?.id ?? null, reasonCode: code, reasonText: code === 'OTHER' ? text.trim() : null, version: change.version },
      });
      notify.success('Причину змінено');
      onDone();
    } catch (cause) {
      setError(failure(cause, 'Не вдалося зберегти причину.'));
    }
  };

  return (
    <EditorFrame error={error} saving={update.isPending} onSave={() => void save()} onDone={onDone}>
      <ReasonPicker code={code} text={text} onCodeChange={setCode} onTextChange={setText} />
    </EditorFrame>
  );
}

function RoomEditor({ change, onDone }: { change: ChangeDto; onDone: () => void }) {
  const update = useUpdateChange();
  const [roomId, setRoomId] = useState<Uuid | null>(change.new.room?.id ?? null);
  const [error, setError] = useState<string | null>(null);
  // 409 лише з попередженнями (замала, не того типу): диспетчер може зберегти все одно
  const [warned, setWarned] = useState(false);
  const rooms = useRoomOptions({ date: change.date, pairs: changePairNumbers(change), ownRoomId: change.original.room?.id, heldRoomId: change.new.room?.id });
  const before = roomLabel(change.original.room?.name);

  const save = async () => {
    if (!roomId) {
      setError('Оберіть аудиторію.');
      return;
    }
    setError(null);
    try {
      await update.mutateAsync({
        id: change.id,
        body: {
          newRoomId: roomId,
          reasonCode: change.reasonCode,
          reasonText: change.reasonText,
          version: change.version,
          ...(warned ? { acceptWarnings: true } : {}),
        },
      });
      notify.success('Аудиторію змінено');
      onDone();
    } catch (cause) {
      setWarned(onlyWarnings(cause) !== null);
      setError(failure(cause, 'Не вдалося зберегти аудиторію.'));
    }
  };

  return (
    <EditorFrame
      error={error}
      saving={update.isPending}
      saveLabel={warned ? 'Зберегти все одно' : undefined}
      onSave={() => void save()}
      onDone={onDone}
    >
      <Field label="Нова аудиторія">
        <Combobox
          value={roomId}
          onValueChange={(next) => {
            setRoomId(next);
            setWarned(false);
            setError(null);
          }}
          options={rooms.options}
          loading={rooms.loading}
          placeholder={before ? `Як у пари: ${before}` : 'Оберіть аудиторію'}
          searchPlaceholder="Номер аудиторії"
        />
      </Field>
    </EditorFrame>
  );
}

/** Форма правки під рішенням: одна на рішення, відкривають її з «⋯». */
export function DecisionEditor({ edit, change, onDone }: { edit: DecisionEdit; change: ChangeDto; onDone: () => void }) {
  return edit === 'room' ? <RoomEditor change={change} onDone={onDone} /> : <ReasonEditor change={change} onDone={onDone} />;
}
