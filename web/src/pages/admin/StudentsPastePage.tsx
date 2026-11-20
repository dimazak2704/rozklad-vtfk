import { ClipboardCheck, ClipboardPaste } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useCatalogOptions } from '@/api/catalog';
import { useBulkStudents } from '@/api/contingent';
import { isApiError } from '@/api/errors';
import type { BulkRowDto, BulkStudentsRequest, BulkStudentsResultDto } from '@/api/types';
import { DateInput } from '@/components/calendar/DateInput';
import { FormAlert } from '@/components/catalog/FormParts';
import { STUDENT_FORMS } from '@/components/contingent/labels';
import { PastePreview } from '@/components/contingent/PastePreview';
import { Button, buttonClass, Combobox, Field, Input, notify, PageHeader, Panel, Textarea } from '@/components/ui';
import { formatNumericDate, isIsoDate, todayInKyiv } from '@/lib/date';
import { countLabel } from '@/lib/labels';
import { trackFinal } from '@/lib/undo/actions';

const EXAMPLE = ['ПІБ\t№ залікової книжки\tФінансування\tПідгрупа', 'Мельник Тарас Олегович\tКІ-26-001\tбюджет\t1'].join('\n');

type Outcome =
  | { kind: 'preview'; result: BulkStudentsResultDto; request: BulkStudentsRequest }
  | { kind: 'applied'; result: BulkStudentsResultDto }
  | { kind: 'rejected'; rows: BulkRowDto[]; message: string };

const sameRequest = (a: BulkStudentsRequest, b: BulkStudentsRequest) =>
  a.groupId === b.groupId && a.enrolledOn === b.enrolledOn && (a.orderRef ?? '') === (b.orderRef ?? '') && a.text === b.text;

/** «2 нових, 1 оновиться, 3 без змін, 1 з помилкою» — лише ненульові частини. */
function summary(result: BulkStudentsResultDto, applied: boolean): string {
  const parts = [
    result.created > 0 ? `${result.created} ${applied ? 'додано' : 'нових'}` : null,
    result.updated > 0 ? `${result.updated} ${applied ? 'оновлено' : 'оновиться'}` : null,
    result.unchanged > 0 ? `${result.unchanged} без змін` : null,
    result.errors > 0 ? `${countLabel(result.errors, ['рядок', 'рядки', 'рядків'])} з помилками` : null,
  ].filter(Boolean);
  return parts.join(', ');
}

/**
 * Вставка списку групи з Google Таблиць: скопіюйте стовпці (ПІБ, залікова, e-mail, фінансування, підгрупа) і
 * вставте сюди. Спершу «Перевірити» — сервер показує, що станеться з кожним рядком, нічого не зберігаючи;
 * «Додати» пише все або нічого.
 */
export default function StudentsPastePage() {
  const [params, setParams] = useSearchParams();
  const groupId = params.get('group');
  const groups = useCatalogOptions('groups');
  const bulk = useBulkStudents();
  const [enrolledOn, setEnrolledOn] = useState(todayInKyiv());
  const [orderRef, setOrderRef] = useState('');
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const request = (): BulkStudentsRequest | null => {
    if (!groupId) return fail('Оберіть групу, у яку вставляєте список.');
    if (!isIsoDate(enrolledOn)) return fail('Вкажіть дату зарахування у форматі дд.мм.рррр.');
    if (text.trim() === '') return fail('Вставте хоча б один рядок зі студентом.');
    return { groupId, enrolledOn, orderRef: orderRef.trim() || null, text };
  };
  function fail(message: string): null {
    setProblem(message);
    return null;
  }

  const run = async (dryRun: boolean) => {
    setProblem(null);
    const body = request();
    if (!body) return;
    try {
      const result = await bulk.mutateAsync({ dryRun, body });
      if (dryRun) {
        setOutcome({ kind: 'preview', result, request: body });
        return;
      }
      setOutcome({ kind: 'applied', result });
      setText('');
      trackFinal(
        `${result.group.code}: вставлено список (${summary(result, true)})`,
        'Студентів зі вставки змінюють у їхніх картках.',
      );
      notify.success(`Список ${result.group.code} збережено: ${summary(result, true)}`);
    } catch (error) {
      if (isApiError(error) && error.pasteRows.length > 0) {
        setOutcome({ kind: 'rejected', rows: error.pasteRows, message: error.message });
      } else {
        setProblem(isApiError(error) && error.errors.length > 0 ? error.errors.map((e) => e.message).join(' ') : error instanceof Error ? error.message : 'Не вдалося перевірити список.');
      }
    }
  };

  const current = groupId ? { groupId, enrolledOn, orderRef: orderRef.trim() || null, text } : null;
  const fresh = outcome?.kind === 'preview' && current !== null && sameRequest(outcome.request, current);
  const stale = outcome?.kind === 'preview' && !fresh;
  const preview = outcome?.kind === 'preview' ? outcome.result : null;
  const writes = preview ? preview.created + preview.updated : 0;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Вставити список групи" />

      <Panel>
        <div className="flex flex-col gap-4">
          <FormAlert message={problem} />
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Група" required>
              <Combobox
                value={groupId}
                onValueChange={(value) => {
                  const next = new URLSearchParams(params);
                  if (value) next.set('group', value);
                  else next.delete('group');
                  setParams(next, { replace: true });
                }}
                options={(groups.items ?? []).map((g) => ({ value: g.id, label: g.code, description: `${g.course} курс` }))}
                placeholder="Оберіть групу"
                searchPlaceholder="Код: 4КІ1 або 4ki1"
                loading={groups.isPending}
              />
            </Field>
            <Field label="Зараховано з" required hint="Нові студенти навчаються в групі з цієї дати.">
              <DateInput value={enrolledOn} onChange={setEnrolledOn} />
            </Field>
            <Field label="Наказ" hint="Напр., № 101-к від 28.08.2026">
              <Input value={orderRef} onChange={(event) => setOrderRef(event.target.value)} autoComplete="off" />
            </Field>
          </div>
          <Field
            label="Рядки з таблиці"
            required
            hint="Стовпці: ПІБ, № залікової, e-mail, фінансування («бюджет», «контракт»), підгрупа. Рядок заголовка задає порядок; порожні клітинки нічого не стирають. До 200 рядків."
          >
            <Textarea
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault();
                  void run(true);
                }
              }}
              rows={10}
              spellCheck={false}
              placeholder={EXAMPLE}
              className="font-mono"
            />
          </Field>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant={fresh ? 'secondary' : 'primary'}
              iconStart={<ClipboardCheck aria-hidden="true" className="size-4" />}
              loading={bulk.isPending && bulk.variables?.dryRun === true}
              loadingLabel="Перевіряємо"
              onClick={() => void run(true)}
            >
              Перевірити
            </Button>
            {fresh && preview ? (
              <Button
                variant="primary"
                iconStart={<ClipboardPaste aria-hidden="true" className="size-4" />}
                disabled={!preview.canApply || writes === 0}
                loading={bulk.isPending && bulk.variables?.dryRun === false}
                loadingLabel="Зберігаємо"
                onClick={() => void run(false)}
              >
                {preview.canApply ? (writes > 0 ? `Зберегти ${countLabel(writes, STUDENT_FORMS)}` : 'Нічого зберігати') : 'Спершу виправте помилки'}
              </Button>
            ) : null}
            <span className="text-caption text-muted">Ctrl+Enter — перевірити</span>
          </div>
        </div>
      </Panel>

      <section aria-label="Результат" aria-live="polite" className="flex flex-col gap-3">
        {stale ? <p className="text-ui text-change">Дані змінилися після перевірки — перевірте ще раз, перш ніж зберігати.</p> : null}
        {preview ? (
          <>
            <p className="text-body text-secondary">
              <span className="font-[650] text-primary">{preview.group.code}</span> з {formatNumericDate(preview.enrolledOn)}: {summary(preview, false) || 'порожньо'}.
              {preview.canApply ? ' Ще нічого не збережено.' : ' Виправте рядки з помилками в таблиці й вставте знову: збережеться все або нічого.'}
            </p>
            <Panel flush>
              <PastePreview rows={preview.rows} />
            </Panel>
          </>
        ) : null}
        {outcome?.kind === 'rejected' ? (
          <>
            <FormAlert message={outcome.message} />
            <Panel flush>
              <PastePreview rows={outcome.rows} />
            </Panel>
          </>
        ) : null}
        {outcome?.kind === 'applied' ? (
          <>
            <p className="text-body text-secondary">
              <span className="font-[650] text-primary">{outcome.result.group.code}</span>: {summary(outcome.result, true)}.{' '}
              <Link to={`/admin/students?group=${outcome.result.group.id}`} className={buttonClass({ variant: 'ghost', size: 'sm' })}>
                Відкрити список {outcome.result.group.code}
              </Link>
            </p>
            <Panel flush>
              <PastePreview rows={outcome.result.rows} applied />
            </Panel>
          </>
        ) : null}
      </section>
    </div>
  );
}
