import { useQueryClient } from '@tanstack/react-query';
import { createElement, useEffect, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { bellsQuery } from '@/api/meta';
import { bellProfilesQuery } from '@/api/public';
import type { BellSlotDto, LessonView, ScheduleDto } from '@/api/types';
import { useGridNames } from '@/components/schedule/grid-names';
import { GridNamesProvider } from '@/components/schedule/GridNames';
import { noLessonsReasons } from '@/components/schedule/practice';
import { weekTimes } from '@/components/schedule/week-times';
import { bellsByWeekday } from '@/lib/bells';
import { now as clockNow } from '@/lib/clock';
import { formatDateRange, formatDayMonth, formatInstant, parseIsoDate } from '@/lib/date';
import { capitalize, isFinishedLesson, PARITY_LABEL, reasonInWords, weekdayName, weekdayShort } from '@/lib/labels';
import { asSentence, lessonCounterpart, lessonsByPair, pairRange, roomLabel, type Perspective } from '@/lib/schedule';
import { safeDecode } from '@/lib/url';
import { loadedQrCode, loadQrCode, type QrCodeProps } from '../qr-code';
import { changeSummary } from '../schedule/schedule-utils';
import type { PrintMode } from './usePrintMode';

interface SchedulePrintProps {
  mode: PrintMode;
  schedule: ScheduleDto | undefined;
  perspective: Perspective;
  /** «Розклад групи», «Розклад викладача», «Аудиторія». */
  kindLabel: string;
  /** «4КІ1», «Кренцін», «301». */
  title: string;
  /** Повна адреса сторінки — для QR-коду. */
  url: string;
  weekNumber?: number | null;
}

/** Скільки чекати після відкриття сторінки, щоб тихо довантажити бібліотеку QR-кодів для друку. */
const QR_PRELOAD_MS = 4000;

/**
 * Друк: аркуш будується лише перед друком (`beforeprint`, синхронно — браузер знімає сторінку вже з ним) і
 * зникає після нього. Так звичайне відкриття розкладу не будує вдруге весь тиждень і QR-код, яких на екрані
 * не видно. Мітка часу — момент друку, щоб на папері було видно, наскільки він свіжий.
 */
function usePrintedAt(): Date | null {
  const [printedAt, setPrintedAt] = useState<Date | null>(null);
  useEffect(() => {
    const onBeforePrint = () => flushSync(() => setPrintedAt(clockNow()));
    const onAfterPrint = () => setPrintedAt(null);
    window.addEventListener('beforeprint', onBeforePrint);
    window.addEventListener('afterprint', onAfterPrint);
    // QR-код друкується синхронно, тож бібліотеку беремо наперед, коли сторінка вже відкрилась
    const timer = window.setTimeout(() => void loadQrCode().catch(() => undefined), QR_PRELOAD_MS);
    return () => {
      window.removeEventListener('beforeprint', onBeforePrint);
      window.removeEventListener('afterprint', onAfterPrint);
      window.clearTimeout(timer);
    };
  }, []);
  return printedAt;
}

/** QR-код на папері; бібліотека ще не встигла завантажитись — лишається адреса текстом поруч. */
function PrintQr(props: QrCodeProps) {
  const qr = loadedQrCode();
  return qr ? createElement(qr, props) : null;
}

function PrintedLesson({ lesson, perspective }: { lesson: LessonView; perspective: Perspective }) {
  const cancelled = lesson.kind === 'CANCELLED';
  const finished = isFinishedLesson(lesson);
  const changed = lesson.kind !== 'REGULAR';
  const names = useGridNames();
  const counterpart = lessonCounterpart(lesson, perspective, names);
  return (
    <div className="flex flex-col gap-px leading-tight">
      <span className="flex items-baseline gap-1">
        <b className={`font-condensed text-ui ${cancelled ? 'line-through' : ''}`}>{lesson.discipline.shortName}</b>
        {lesson.subgroup > 0 ? <span className="text-meta">{lesson.subgroup} п/г</span> : null}
        {lesson.online ? <span className="text-meta">онлайн</span> : null}
      </span>
      <span className={`text-meta ${cancelled ? 'line-through' : ''}`}>
        {[counterpart, roomLabel(lesson.room?.name)].filter(Boolean).join(' · ')}
      </span>
      {changed ? (
        <span className="text-meta font-semibold">
          {cancelled ? (finished ? 'ВИЧИТАНО' : 'ПАРИ НЕ БУДЕ') : `ЗМІНА: ${changeSummary(lesson, names)}`}
          {lesson.reasonText && !finished ? ` (${reasonInWords(lesson.reasonText)})` : ''}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Дзвінки тижня для колонки часу: ті самі, що в сітці на екрані, — з кешу, бо аркуш будується синхронно. Їх ще
 * немає — час із самих занять. Блок пар до уваги не беремо: у старішого core він закінчується з останньою парою.
 */
function usePrintBells(schedule: ScheduleDto): Map<number, BellSlotDto[]> {
  const client = useQueryClient();
  const profiles = client.getQueryData(bellProfilesQuery().queryKey)?.profiles;
  const active = schedule.days.map((day) => client.getQueryData(bellsQuery(day.date).queryKey)?.profile.id).find(Boolean);
  const bells = bellsByWeekday(active, profiles);
  if (bells) return bells;
  return new Map(
    schedule.days.map((day) => [
      day.weekday,
      day.lessons.flatMap(({ kind, pair, startsAt, endsAt }) => (kind !== 'BLOCK' && startsAt && endsAt ? [{ pair, startsAt, endsAt }] : [])),
    ]),
  );
}

function WeekSheet({ schedule, perspective, kindLabel, title, url, weekNumber, printedAt }: Omit<SchedulePrintProps, 'mode'> & { schedule: ScheduleDto; printedAt: Date | null }) {
  const range = pairRange(schedule.days);
  const { rows: times, exceptions } = weekTimes(schedule.days, usePrintBells(schedule));
  const access = loadedQrCode() ? 'кодом' : 'адресою';
  const byDay = schedule.days.map((day) => lessonsByPair(day.lessons));
  const parity = schedule.days[0]?.parity;
  const pairs = range ? Array.from({ length: range.last - range.first + 1 }, (_, i) => range.first + i) : [];
  const { year } = parseIsoDate(schedule.from);
  const lastYear = parseIsoDate(schedule.to).year;
  // тиждень на межі років: «28 грудня 2026 – 1 січня 2027»
  const dates =
    year === lastYear
      ? `${formatDateRange(schedule.from, schedule.to)} ${year}`
      : `${formatDayMonth(schedule.from)} ${year} – ${formatDayMonth(schedule.to)} ${lastYear}`;
  const reasons = noLessonsReasons(schedule.days, perspective, { supervisors: true });

  return (
    <div className="flex flex-col gap-3 text-primary">
      <header className="flex items-start justify-between gap-6 border-b-2 border-strong pb-2">
        <div className="flex flex-col gap-1">
          <p className="text-ui">{kindLabel}</p>
          <p className="font-condensed text-display leading-none font-bold">{title}</p>
          <p className="text-ui">
            {dates}
            {parity ? ` · ${PARITY_LABEL[parity]}` : ''}
            {weekNumber ? ` · ${weekNumber} тиждень` : ''}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <p className="max-w-[16rem] text-end text-meta">
            Актуальний розклад і заміни — за {access}:
            <br />
            {/* цю адресу людина переписує з паперу: «/g/4КІ1», а не «/g/4%D0%9A…» */}
            <span className="break-all">{safeDecode(url)}</span>
          </p>
          <PrintQr value={url} size={92} level="M" marginSize={0} bgColor="transparent" fgColor="currentColor" />
        </div>
      </header>

      {pairs.length === 0 ? (
        <div className="flex flex-col gap-1 py-10 text-center text-body">
          <p>На цей тиждень пар немає.</p>
          {reasons.length > 0 ? <p>{asSentence(reasons.join('; '))}</p> : null}
        </div>
      ) : (
        <table className="w-full table-fixed border-collapse text-start">
          <colgroup>
            <col className="w-[4.5rem]" />
            {schedule.days.map((day) => (
              <col key={day.date} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th className="border border-strong px-1.5 py-1 text-start text-meta">Пара</th>
              {schedule.days.map((day) => (
                <th key={day.date} className="border border-strong px-1.5 py-1 text-start text-ui">
                  {capitalize(weekdayName(day.weekday))}{' '}
                  <span className="font-normal figures">
                    {day.date.slice(8, 10)}.{day.date.slice(5, 7)}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pairs.map((pair) => {
              const time = times.get(pair);
              return (
                <tr key={pair}>
                  <th scope="row" className="border border-strong px-1.5 py-1 text-start align-top">
                    <span className="block font-condensed text-title leading-none font-bold">{pair}</span>
                    {time ? (
                      <span className="text-meta font-normal figures">
                        {time.startsAt}–{time.endsAt}
                      </span>
                    ) : null}
                    {/* як у сітці на екрані: день, у який ця пара йде в інший час («Пт 14:50–15:50») */}
                    {exceptions.get(pair)?.map(({ weekday, time: other }) => (
                      <span key={weekday} className="mt-0.5 block text-meta font-normal figures">
                        {weekdayShort(weekday)} {other.startsAt}–{other.endsAt}
                      </span>
                    ))}
                  </th>
                  {schedule.days.map((day, index) => {
                    const lessons = byDay[index]?.get(pair) ?? [];
                    return (
                      <td key={day.date} className="border border-strong px-1.5 py-1 align-top">
                        {!day.studyDay ? (
                          pair === pairs[0] ? <span className="text-meta">{day.note ?? 'Не навчальний день'}</span> : null
                        ) : (
                          <div className="flex flex-col gap-1.5">
                            {lessons.map((lesson) => (
                              <PrintedLesson key={lesson.id} lesson={lesson} perspective={perspective} />
                            ))}
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <footer className="flex justify-between gap-6 text-meta">
        <span>{printedAt ? `Станом на ${formatInstant(printedAt.toISOString())}. ` : ''}Зміни після друку дивіться за {loadedQrCode() ? 'QR-кодом' : 'адресою вгорі'}.</span>
        <span className="font-semibold">Розклад ВТФК</span>
      </footer>
    </div>
  );
}

function DoorSheet({ kindLabel, title, url }: Pick<SchedulePrintProps, 'kindLabel' | 'title' | 'url'>) {
  return (
    <div className="flex min-h-[262mm] flex-col items-center justify-center gap-[9mm] text-center text-primary">
      <p className="text-title">{kindLabel}</p>
      <p className="font-condensed text-[118pt] leading-none font-extrabold tracking-[-0.01em]">{title}</p>
      <PrintQr value={url} size={420} level="M" marginSize={0} bgColor="transparent" fgColor="currentColor" />
      <p className="max-w-[150mm] text-title">{loadedQrCode() ? 'Наведіть камеру телефона на код' : 'Відкрийте на телефоні адресу'}: розклад на сьогодні й тиждень, заміни та дзвінки</p>
      <p className="text-body break-all">{safeDecode(url)}</p>
      <p className="text-heading font-bold">Розклад ВТФК</p>
    </div>
  );
}

/**
 * Аркуш для друку (портал у <body>): тиждень на A4 альбомно або табличка з QR-кодом на двері (A4 книжково).
 * Є в документі лише під час друку; тоді ховається все, крім нього (print.css).
 */
export function SchedulePrint(props: SchedulePrintProps) {
  const printedAt = usePrintedAt();
  const { mode, schedule } = props;
  if (!printedAt) return null;
  if (mode === 'week' && !schedule) return null;
  return createPortal(
    <div data-theme="light" className={`print-sheet print-sheet--${mode} bg-surface`} aria-hidden="true">
      {mode === 'week' && schedule ? (
        <GridNamesProvider days={schedule.days}>
          <WeekSheet {...props} schedule={schedule} printedAt={printedAt} />
        </GridNamesProvider>
      ) : (
        <DoorSheet kindLabel={props.kindLabel} title={props.title} url={props.url} />
      )}
    </div>,
    document.body,
  );
}
