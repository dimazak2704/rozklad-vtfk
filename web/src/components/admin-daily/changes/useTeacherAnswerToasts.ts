import { useEffect, useRef } from 'react';
import { useServerEvent } from '@/api/live';
import type { Uuid } from '@/api/types';
import { notify } from '@/components/ui';
import { answerToast, teacherAnswered } from '../model';
import { useTeacherLabel } from '../useTeacherLabel';
import { entryOfDecision } from './changes-target';
import type { ChangesWorkspace } from './useChangesWorkspace';

interface AnswerInput {
  workspace: ChangesWorkspace;
  /** Чи зміна — власна дія диспетчера (про неї тост уже був). */
  isOwn: (changeId: Uuid) => boolean;
  /** Короткий «пульс» на рядку пари. */
  pulse: (lessonId: Uuid) => void;
}

/**
 * Відповідь викладача (кабінет чи Telegram): тост одним реченням і короткий «пульс» на рядку пари. Подія приходить і
 * тоді, коли в рішенні змінили лише причину, а останній запис історії той самий, — удруге про відповідь не кажемо.
 */
export function useTeacherAnswerToasts({ workspace, isOwn, pulse }: AnswerInput) {
  const name = useTeacherLabel();
  // скільки записів історії зміни вже враховано. Лише перше читання: свіжіше могло прийти раніше за саму подію
  const known = useRef(new Map<Uuid, number>());
  const { changesById } = workspace;
  useEffect(() => {
    for (const { id, history } of changesById.values()) {
      if (!known.current.has(id)) known.current.set(id, history.length);
    }
  }, [changesById]);
  useServerEvent('change.updated', (change) => {
    const before = known.current.get(change.id) ?? 0;
    known.current.set(change.id, Math.max(before, change.history.length));
    if (change.history.length <= before) return;
    const last = change.history.at(-1);
    if (!last || !teacherAnswered(last.from, last.to, change.approvalMode)) return;
    if (isOwn(change.id) || change.date < workspace.from || change.date > workspace.to) return;
    const entry = entryOfDecision(workspace.entries, change);
    const toast = answerToast(change, change.new.teacher ? name(change.new.teacher) : 'Викладач');
    notify[toast.tone](toast.text);
    if (entry) pulse(entry.item.lesson.id);
  });
}
