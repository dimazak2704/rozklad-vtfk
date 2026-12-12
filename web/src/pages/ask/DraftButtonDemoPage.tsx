import { useState } from 'react';
import { curatedGroupsOf, useMe } from '@/api/me';
import { DraftButton } from '@/components/ai/DraftButton';
import { Field, PageHeader, Textarea } from '@/components/ui';

/**
 * Вітрина «Чернетки з ШІ» (лише `npm run dev`): кнопка біля поля коментаря й біля нотатки куратора — так, як її
 * вмонтує Integration 3 у `CommentDialog` журналу й картку студента. У мок-API ціль `TEXT_DRAFT` вмикається на
 * сторінці «ШІ» адміністратора (типово вимкнена за DEC-10 — тоді кнопки немає).
 */
export default function DraftButtonDemoPage() {
  const me = useMe();
  const groupId = curatedGroupsOf(me.data)[0]?.id ?? null;
  const [comment, setComment] = useState('');
  const [message, setMessage] = useState('');
  return (
    <div className="flex max-w-2xl flex-col gap-8">
      <PageHeader title="Чернетка з ШІ" size="headline" />
      <section className="flex flex-col gap-2" aria-label="Коментар до оцінки">
        <Field label="Коментар до оцінки">
          <Textarea value={comment} onChange={(event) => setComment(event.target.value)} rows={3} />
        </Field>
        <DraftButton kind="GRADE_COMMENT" context="Оцінка 3 за практичну 5, не пояснив алгоритм" discipline="СТП" groupId={groupId} onInsert={setComment} />
      </section>
      <section className="flex flex-col gap-2" aria-label="Повідомлення батькам">
        <Field label="Повідомлення батькам">
          <Textarea value={message} onChange={(event) => setMessage(event.target.value)} rows={4} />
        </Field>
        <DraftButton kind="PARENT_MESSAGE" context="За жовтень 26 год пропусків без довідок" groupId={groupId} onInsert={setMessage} />
      </section>
    </div>
  );
}
