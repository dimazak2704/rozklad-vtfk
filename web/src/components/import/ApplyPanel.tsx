import { ArrowRight, CircleCheck, CircleX, Play, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useOrder } from '@/api/admin-daily';
import { activeSemesterOf, useSemesters } from '@/api/calendar';
import { isApiError } from '@/api/errors';
import { isSkipped, useApplyImport, type ImportApplyResult, type ImportJob } from '@/api/import';
import { Button, buttonClass, notify } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatNumericDate } from '@/lib/date';
import { countLabel } from '@/lib/labels';
import { confirm } from '@/stores/confirm';
import { blockingReason, catalogUnavailable, nothingToApply, type ReviewTab } from './decisions';
import { trackFinal } from '@/lib/undo/actions';

interface ApplyPanelProps {
  job: ImportJob;
  onShowTab: (tab: ReviewTab) => void;
  /** Вкладка, яку людина вже бачить: туди не треба «вести», а причину не треба повторювати двічі. */
  activeTab?: ReviewTab;
  /** Вкладка з незбереженими змінами: застосувалися б старі, тож спершу просимо зберегти. */
  unsavedTab?: ReviewTab;
}

const TAB_BUTTON: Record<ReviewTab, string> = { decisions: 'До рішень', draft: 'До чернетки', report: 'До звіту' };
const TAB_NAME: Record<ReviewTab, string> = { decisions: '«Рішення»', draft: '«Чернетка»', report: '«Звіт»' };

const APPLY_EFFECT: Record<ImportJob['kind'], string> = {
  TIMETABLE_XLSX: 'Буде створено чернетку версії розкладу, а також нові записи каталогу й псевдоніми за вашими рішеннями, якщо вони є. Опублікований розклад не зміниться.',
  DISCIPLINE_PROGRAM: 'Години з програми запишуться в навантаження вибраних груп (замінять наявні для цієї дисципліни).',
  CURRICULUM: 'Години плану запишуться в навантаження вибраних груп за дисциплінами, що мають збіг.',
  ORDER_DOCUMENT: 'Рядки розпорядження запишуться як історичні зміни на його дату. Поточні заміни це не зачепить.',
  ACADEMIC_CALENDAR_XLSX:
    'Періоди графіка запишуться в календар: імпортовані раніше оновляться, змінені вручну лишаться як є. Пари груп перебудуються від сьогодні, тижні теорії збережуться для груп.',
};

const NOTHING_TO_APPLY = 'Застосування нічого не запише: періоди, пари груп і тижні теорії вже такі, як у файлі.';

/** Що записано в core: підсумок кроків застосування людськими словами (порожні кроки пропускаємо). */
function resultLines(result: ImportApplyResult): string[] {
  const lines: string[] = [];
  const catalog = result.catalog;
  if (catalog && !isSkipped(catalog)) {
    const parts = [
      catalog.created ? countLabel(catalog.created, ['новий запис', 'нові записи', 'нових записів']) : null,
      catalog.updated ? `оновлено ${catalog.updated}` : null,
      catalog.unchanged ? `без змін ${catalog.unchanged}` : null,
    ].filter(Boolean);
    if (parts.length > 0) lines.push(`Каталог: ${parts.join(', ')}.`);
    lines.push(...catalog.warnings);
  }
  const timetable = result.timetable;
  if (timetable) {
    const conflicts = timetable.hardConflicts
      ? `, ${countLabel(timetable.hardConflicts, ['конфлікт', 'конфлікти', 'конфліктів'])}`
      : '';
    lines.push(`Версія розкладу «${timetable.name}»: ${countLabel(timetable.lessonCount, ['заняття', 'заняття', 'занять'])}${conflicts}.`);
  }
  const calendar = result.calendar;
  if (calendar) {
    const parts = [
      calendar.created ? `створено ${calendar.created}` : null,
      calendar.updated ? `оновлено ${calendar.updated}` : null,
      calendar.deleted ? `видалено ${calendar.deleted}` : null,
      calendar.unchanged ? `без змін ${calendar.unchanged}` : null,
    ].filter(Boolean);
    lines.push(`Календар ${calendar.academicYear}: ${parts.length > 0 ? parts.join(', ') : 'змін немає'}.`);
    if (calendar.skippedManual) lines.push(`Змінені вручну не чіпали: ${calendar.skippedManual}.`);
  }
  const order = result.changes;
  if (order) {
    const rows = countLabel(order.itemCount, ['рядок', 'рядки', 'рядків']);
    const name = `${order.kind === 'AMENDMENT' ? 'Доповнення' : 'Розпорядження'} №${order.number} на ${formatNumericDate(order.date)}`;
    // архів уже міг мати це розпорядження: повторний імпорт або оновлює його рядки, або нічого не змінює
    lines.push(`${name}: ${order.created ? rows : order.replaced ? `рядки оновлено, тепер ${rows}` : `уже було в архіві, ${rows}`}.`);
  }
  const load = result.load;
  if (load && !isSkipped(load)) {
    const parts = [
      load.created ? countLabel(load.created, ['новий рядок', 'нові рядки', 'нових рядків']) : null,
      load.updated ? `оновлено ${load.updated}` : null,
      load.unchanged ? `без змін ${load.unchanged}` : null,
    ].filter(Boolean);
    if (parts.length > 0) lines.push(`Навантаження: ${parts.join(', ')}.`);
  }
  return lines;
}

/** Навантаження семестру імпорту й групи, якій записали години; груп кілька — усе. Код групи importer уже зіставив із записом каталогу у звіті. */
function loadLink(job: ImportJob): string {
  const codes = job.options?.groupCodes ?? [];
  const id = codes.length === 1 ? job.report.find((row) => row.type === 'GROUP' && row.raw === codes[0])?.matched?.id : undefined;
  const params = new URLSearchParams();
  if (job.semesterId) params.set('semester', job.semesterId);
  if (id) params.set('group', id);
  const search = params.toString();
  return search ? `/admin/load?${search}` : '/admin/load';
}

/** Секунди від моменту, коли почалося застосування (живий лічильник замість вигаданого відсотка). */
function useElapsed(running: boolean): number {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!running) return undefined;
    const startedAt = Date.now();
    const timer = setInterval(() => setElapsed(Math.round((Date.now() - startedAt) / 1000)), 1000);
    return () => {
      clearInterval(timer);
      setElapsed(0);
    };
  }, [running]);
  return running ? elapsed : 0;
}

/**
 * Нижня панель перегляду: що станеться після застосування, кнопка (з підтвердженням), хід застосування
 * і результат з посиланнями туди, де видно зміни.
 */
export function ApplyPanel({ job, onShowTab, activeTab, unsavedTab }: ApplyPanelProps) {
  const apply = useApplyImport(job.id);
  const applying = job.status === 'APPLYING';
  const elapsed = useElapsed(applying);

  const unchanged = nothingToApply(job);

  // завдання — історія, а внесене ним розпорядження могли вже видалити з архіву: посилання вело б у нікуди
  const imported = job.status === 'APPLIED' ? (job.result?.changes ?? null) : null;
  const importedOrder = useOrder(imported?.orderId ?? null);
  // редактор розкладу показує лише активний семестр: з розкладом іншого посилання відкрило б чужу версію
  const semesters = useSemesters().data;
  const timetableSemester = job.kind === 'TIMETABLE_XLSX' ? semesters?.find((s) => s.id === job.semesterId) : undefined;
  const otherSemester = timetableSemester && timetableSemester.id !== activeSemesterOf(semesters)?.id ? timetableSemester : null;
  const orderDeleted = imported !== null && isApiError(importedOrder.error) && importedOrder.error.isNotFound;

  // хід видно в самій панелі; тост — про кінець: за хвилину сторінку могли прокрутити до звіту
  const started = useRef(false);
  useEffect(() => {
    if (!started.current || job.status === 'APPLYING') return;
    started.current = false;
    if (job.status === 'APPLIED') notify.success(unchanged ? 'Позначено як перевірене' : 'Імпорт застосовано');
  }, [job.status, unchanged]);

  const start = async () => {
    const ok = await confirm({
      title: unchanged ? `Позначити «${job.fileName}» як перевірений?` : `Застосувати «${job.fileName}»?`,
      description: unchanged ? `Змін немає — календар уже такий. ${NOTHING_TO_APPLY}` : APPLY_EFFECT[job.kind],
      confirmLabel: unchanged ? 'Позначити як перевірене' : 'Застосувати',
      onConfirm: () => {
        started.current = true;
        return apply.mutateAsync();
      },
    });
    if (!ok) return;
    if (unchanged) trackFinal(`Позначено як перевірене «${job.fileName}»`, 'Календар не змінювався');
    else trackFinal(`Застосовано імпорт «${job.fileName}»`, 'Застосований імпорт не скасовується');
  };

  if (job.status === 'APPLIED') {
    const lines = job.result ? resultLines(job.result) : [];
    const versionId = job.result?.timetable?.versionId;
    const links =
      job.kind === 'TIMETABLE_XLSX'
        ? [
            ...(otherSemester ? [] : [{ to: versionId ? `/admin/timetable?version=${versionId}` : '/admin/timetable', label: 'Відкрити редактор розкладу' }]),
            { to: '/admin/catalog/teachers', label: 'Перевірити викладачів' },
          ]
        : job.kind === 'ORDER_DOCUMENT'
          ? [
              job.result?.changes
                ? {
                    to: `/admin/orders?date=${job.result.changes.date}&order=${job.result.changes.orderId}`,
                    label: job.result.changes.kind === 'AMENDMENT' ? 'Відкрити доповнення' : 'Відкрити розпорядження',
                  }
                : { to: '/admin/orders?view=archive', label: 'До архіву розпоряджень' },
            ]
          : job.kind === 'ACADEMIC_CALENDAR_XLSX'
            ? [{ to: '/admin/calendar', label: 'Відкрити календар' }]
            : [{ to: loadLink(job), label: 'Відкрити навантаження' }];
    return (
      <section aria-label="Результат імпорту" className="flex flex-col gap-3 rounded-panel border border-add bg-add-subtle px-4 py-3.5">
        <p className="flex items-center gap-2 text-heading font-semibold text-add">
          <CircleCheck aria-hidden="true" className="size-5" />
          {unchanged ? 'Позначено як перевірене: календар уже такий' : 'Імпорт застосовано'}
        </p>
        {lines.length > 0 ? (
          <ul className="flex flex-col gap-0.5 text-ui text-primary figures">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : null}
        {otherSemester ? (
          <p className="text-ui text-primary">
            Чернетку збережено для «{otherSemester.name}». Редактор розкладу покаже її, коли цей семестр стане активним.
          </p>
        ) : null}
        {orderDeleted ? (
          <p className="text-ui font-semibold text-primary">{imported.kind === 'AMENDMENT' ? 'Доповнення видалено' : 'Розпорядження видалено'}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {links.map((link) => (
              <Link key={link.to} to={link.to} className={buttonClass({ variant: 'secondary', size: 'sm' })}>
                {link.label}
                <ArrowRight aria-hidden="true" className="size-4" />
              </Link>
            ))}
          </div>
        )}
      </section>
    );
  }

  if (applying) {
    return (
      <section aria-label="Застосування імпорту" aria-live="polite" className="flex flex-col gap-2.5 rounded-panel border border-accent-subtle bg-selected px-4 py-3.5">
        <p className="flex items-center justify-between gap-3 text-ui font-semibold text-primary">
          <span>{unchanged ? 'Позначаємо як перевірене…' : 'Застосовуємо: записуємо дані в систему…'}</span>
          {/* лічильник щосекунди не зачитуємо: у живій області лише зміни стану */}
          <span aria-hidden="true" className="text-caption font-normal text-muted figures">
            {elapsed} с
          </span>
        </p>
        <div
          role="progressbar"
          aria-label="Хід застосування"
          aria-valuetext={`Триває ${elapsed} с`}
          className="relative h-1.5 overflow-hidden rounded-full bg-surface"
        >
          <span className="absolute inset-y-0 w-1/3 rounded-full bg-accent motion-safe:animate-[nav-progress_1.4s_var(--ease-in-out)_infinite] motion-reduce:w-full motion-reduce:opacity-50" />
        </div>
        <p className="text-caption text-secondary">{APPLY_EFFECT[job.kind]}</p>
        <p className="text-caption text-secondary">Зазвичай кілька секунд, великий файл — до хвилини.</p>
      </section>
    );
  }

  const failed = job.status === 'FAILED';
  // сервер сам каже, чи можна застосовувати (READY, FAILED чи повернене core без блокувальних рядків)
  const canApply = job.canApply;
  const blocked = job.status === 'NEEDS_REVIEW' && !canApply;
  // core відхилив застосування: причина в job.error, завдання знову на перевірці
  const rejected = job.status === 'NEEDS_REVIEW' && Boolean(job.error);
  const reason = blockingReason(job);
  // людина вже на потрібній вкладці: там і пояснення, і дія — тут лише коротко
  const here = activeTab !== undefined && reason.tab === activeTab;
  const unsaved = canApply ? unsavedTab : undefined;
  const unsavedPlace = unsaved && unsaved !== activeTab ? `на вкладці ${TAB_NAME[unsaved]}` : 'нижче';

  return (
    <section
      aria-label="Застосування імпорту"
      className={cn(
        'flex flex-wrap items-center gap-3 rounded-panel border px-4 py-3',
        // заблоковане — спокійна панель з реченням кольору стану, а не друга бурштинова плашка
        failed || rejected ? 'border-cancel bg-danger-subtle' : 'border-default bg-surface',
      )}
    >
      <div className="flex min-w-0 grow basis-64 flex-col gap-0.5">
        {failed || rejected ? (
          <p className="flex items-start gap-2 text-ui font-semibold text-danger">
            <CircleX aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0 wrap-anywhere">{job.error ?? 'Імпорт не вдався.'}</span>
          </p>
        ) : null}
        {unsaved ? (
          <p className="text-ui font-semibold text-change">
            {/* коди графіка зберігає не «Зберегти», а «Перевірити знову» */}
            {job.kind === 'ACADEMIC_CALENDAR_XLSX' && unsaved === 'draft'
              ? `Спершу натисніть «Перевірити знову» ${unsavedPlace}: інакше зміни в кодах не потраплять в імпорт.`
              : `Спершу збережіть зміни ${unsavedPlace}: інакше вони не потраплять в імпорт.`}
          </p>
        ) : blocked && catalogUnavailable(job) ? (
          <p className="text-ui font-semibold text-change">Застосувати можна, коли назви з файлу буде звірено з каталогом.</p>
        ) : blocked && here ? (
          <p className="text-ui font-semibold text-change">Застосувати можна, коли виправите позначене нижче.</p>
        ) : blocked && reason.decisions > 0 ? (
          <p className="text-ui font-semibold text-change">
            Щоб застосувати, вирішіть {countLabel(reason.decisions, ['рядок', 'рядки', 'рядків'])} на вкладці «Рішення».
          </p>
        ) : blocked && reason.errors.length > 0 ? (
          <p className="text-ui font-semibold text-change">
            Щоб застосувати, виправте на вкладці {TAB_NAME[reason.tab]}: {reason.errors[0]?.message}
            {reason.errors.length > 1 ? ` (і ще ${countLabel(reason.errors.length - 1, ['рядок', 'рядки', 'рядків'])})` : ''}
          </p>
        ) : !failed && !rejected ? (
          <p className="text-ui font-semibold text-primary">{unchanged ? 'Змін немає — календар уже такий' : 'Готово до застосування'}</p>
        ) : null}
        <p className={cn('text-caption text-secondary', ((blocked && here) || unsaved) && 'sr-only')}>
          {failed && !canApply
            ? 'Чернетки немає: файл не розібрано, тож застосовувати нічого.'
            : rejected && canApply
              ? 'Спершу усуньте причину, названу вище: без змін повторна спроба дасть ту саму відповідь.'
              : unchanged
                ? NOTHING_TO_APPLY
                : APPLY_EFFECT[job.kind]}
        </p>
      </div>
      {blocked && !here && (reason.decisions > 0 || reason.errors.length > 0) ? (
        <Button variant="secondary" onClick={() => onShowTab(reason.tab)}>
          {TAB_BUTTON[reason.tab]}
        </Button>
      ) : unsaved && unsaved !== activeTab ? (
        <Button variant="secondary" onClick={() => onShowTab(unsaved)}>
          {TAB_BUTTON[unsaved]}
        </Button>
      ) : null}
      {failed && !canApply ? (
        // розбір не вдався — повторювати нічого, тож замість вимкненої кнопки шлях до нового завантаження
        <Link to="/admin/import" className={buttonClass({ variant: 'secondary' })}>
          <Upload aria-hidden="true" className="size-4" />
          Завантажити файл ще раз
        </Link>
      ) : (
        <Button
          variant={unchanged && !failed && !rejected ? 'secondary' : 'primary'}
          disabled={!canApply || unsaved !== undefined}
          loading={apply.isPending}
          iconStart={unchanged && !failed && !rejected ? <CircleCheck aria-hidden="true" className="size-4" /> : <Play aria-hidden="true" className="size-4" />}
          onClick={() => void start()}
        >
          {failed || rejected ? 'Спробувати ще раз' : unchanged ? 'Позначити як перевірене' : 'Застосувати'}
        </Button>
      )}
    </section>
  );
}
