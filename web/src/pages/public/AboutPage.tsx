import { ExternalLink, LogIn, Send } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { usePublicMeta, useTelegramEnabled } from '@/api/meta';
import type { LessonView, LessonViewKind } from '@/api/types';
import { paths } from '@/app/routes';
import { QrPlate } from '@/components/public/QrPlate';
import { TELEGRAM_BOT_HANDLE, TELEGRAM_BOT_URL } from '@/components/public/telegram';
import { LessonCell, LessonLinksContext } from '@/components/schedule';
import { Disclosure, PageHeader, ParityBadge, ParityMark, buttonClass } from '@/components/ui';
import { cn } from '@/lib/cn';
import { LESSON_VIEW_KIND_LABEL } from '@/lib/labels';

/** Приклад заняття для легенди: лише ілюстрація станів, не дані розкладу. */
function example(kind: LessonViewKind, extra: Partial<LessonView> = {}): LessonView {
  return {
    id: `example-${kind}`,
    pair: 2,
    startsAt: '09:40',
    endsAt: '10:40',
    discipline: { id: 'example-stp', shortName: 'СТП', name: 'Сучасні технології проєктування', color: null },
    teacher: { id: 'example-teacher', shortName: 'Кренцін', displayName: 'Кренцін' },
    room: { id: 'example-room', name: '301', type: 'CLASSROOM' },
    group: { id: 'example-group', code: '4КІ1', course: 4 },
    subgroup: 0,
    kind,
    online: false,
    original: null,
    reasonText: null,
    changeId: null,
    ...extra,
  };
}

const LEGEND: ReadonlyArray<{ lesson: LessonView; text: string }> = [
  { lesson: example('REGULAR'), text: 'Один колір картки й крапки — та сама дисципліна на всіх сторінках.' },
  {
    lesson: example('SUBSTITUTED', {
      discipline: { id: 'example-ndeksm', shortName: 'НДЕКСМ', name: 'Надійність, діагностика та експлуатація компʼютерних систем і мереж', color: null },
      teacher: { id: 'example-teacher-2', shortName: 'Непийвода', displayName: 'Непийвода' },
      original: {
        discipline: { id: 'example-stp', shortName: 'СТП', name: 'Сучасні технології проєктування', color: null },
        teacher: { id: 'example-teacher', shortName: 'Кренцін', displayName: 'Кренцін' },
        room: null,
        pair: null,
      },
      reasonText: 'Зв.зам.',
    }),
    text: 'Що було — закреслено, а причину («викладач відсутній», «взаємна заміна») видно в подробицях пари.',
  },
  { lesson: example('CANCELLED', { reasonText: 'Відп.' }), text: 'Група приходить пізніше чи йде раніше.' },
  { lesson: example('ADDITIONAL', { pair: 5, startsAt: '13:30', endsAt: '14:30' }), text: 'Відпрацювання чи перенесене заняття.' },
  {
    lesson: example('MOVED', { pair: 4, startsAt: '12:10', endsAt: '13:10', original: { discipline: null, teacher: null, room: null, pair: 2 } }),
    text: 'Пару перенесли на інший час цього дня. На старому місці буде «Пари не буде».',
  },
  {
    lesson: example('ROOM_CHANGED', { room: { id: 'example-room-2', name: '309', type: 'CLASSROOM' }, original: { discipline: null, teacher: null, room: { id: 'example-room', name: '301', type: 'CLASSROOM' }, pair: null } }),
    text: 'Аудиторії вказані в порядку «стара → нова».',
  },
  { lesson: example('BLOCK', { pair: 1, startsAt: '08:30', endsAt: '09:30' }), text: 'Розпорядження поставило групі одне заняття на кілька пар поспіль.' },
];

const HELP = [
  ['Як зберегти свою групу?', 'Головна сторінка сама показує пари групи, яку ви відкривали останньою. Щоб мати під рукою кілька розкладів, відкрийте в розкладі меню «⋯» і виберіть «Додати в обране»: посилання з’явиться під пошуком на головній.'],
  ['Як додати пари в календар?', 'У меню розкладу групи чи викладача виберіть «Додати в календар…». Можна підписатися в Google Календарі чи календарі телефона або завантажити файл .ics.'],
  ['Де знайти друк і QR-код?', 'У меню розкладу є друк тижня на аркуші A4. Для аудиторії можна також надрукувати табличку з QR-кодом на двері.'],
] as const;

function Block({ title, children, id }: { title: string; children: ReactNode; id: string }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="font-display text-title font-bold text-primary">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** «Про систему» (вимога методички): що вміє, як читати розклад, Telegram-бот (коли він працює), для викладачів. */
export default function AboutPage() {
  const meta = usePublicMeta();
  const telegram = useTelegramEnabled();

  return (
    <div className="flex flex-col gap-8">
      {/* довідкова сторінка: звичайний заголовок, без картини головної (вона — знак «зараз») і без плиток-дублікатів меню */}
      <div className="flex flex-col gap-3">
        <PageHeader
          size="headline"
          title="Про систему"
          meta={meta.data?.collegeName ? <span className="wrap-anywhere">{meta.data.collegeName}</span> : undefined}
        />
        <p className="max-w-prose text-body text-secondary">Розклад груп, викладачів та аудиторій доступний без входу. Заміни вже враховані.</p>
      </div>

      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] xl:gap-12">
        <div className="flex min-w-0 flex-col gap-8">
          <Block title="Як читати розклад" id="about-legend">
            <p className="max-w-prose text-body text-secondary">
              Натисніть на приклад, щоб побачити подробиці. У своєму розкладі з цієї картки можна перейти до викладача чи аудиторії.
            </p>
            <ul className="flex flex-col divide-y divide-[var(--border-color-separator)] rounded-panel border border-default bg-surface">
              {LEGEND.map(({ lesson, text }) => (
                <li key={lesson.id} className="grid items-center gap-x-5 gap-y-2 p-3 sm:grid-cols-[17rem_minmax(0,1fr)]">
                  {/* «список», а не клітинка сітки: у навчальному прикладі назва не обрізається */}
                  {/* слово стану («Інша аудиторія» теж) пише сама клітинка — приклад його не дублює */}
                  <div className="flex min-w-0 flex-col">
                    <LessonLinksContext value={{ self: null, search: '', example: true }}>
                      <LessonCell lesson={lesson} perspective="group" variant="list" />
                    </LessonLinksContext>
                  </div>
                  <p className="text-ui text-secondary">
                    <span className="font-semibold text-primary">{LESSON_VIEW_KIND_LABEL[lesson.kind]}.</span> {text}
                  </p>
                </li>
              ))}
            </ul>
            <p className="max-w-prose text-ui text-secondary">
              <span className="font-semibold text-primary">Вичитано</span> — години дисципліни закінчилися, пари більше не
              буде. <span className="font-semibold text-primary">Обʼєднання підгруп</span> — викладач однієї підгрупи веде
              пару для обох підгруп разом.
            </p>
            <div className="flex flex-col gap-2 pt-2">
              <h3 className="flex items-center gap-2 text-heading font-semibold text-primary">
                <ParityMark parity="NUMERATOR" className="text-secondary" />
                Чисельник і знаменник
              </h3>
              <p className="max-w-prose text-ui text-secondary">
                У друкованому розкладі верхній рядок діє в чисельник, нижній — у знаменник. Спільні пари проходять щотижня. На сайті одразу видно заняття вибраного тижня.
              </p>
              {meta.data?.parity ? (
                <p className="flex flex-wrap items-center gap-2 text-ui text-secondary">
                  Цього тижня <ParityBadge parity={meta.data.parity} weekNumber={meta.data.weekNumber} size="sm" />
                </p>
              ) : null}
            </div>
          </Block>

          <Block title="Про проєкт" id="about-project">
            <p className="max-w-prose text-body text-secondary">
              Систему створено як курсовий проєкт. Офіційні новини й документи коледжу —{' '}
              <a href="https://vtc.vn.ua" target="_blank" rel="noreferrer" className="press-text inline-flex items-center gap-1 font-semibold text-accent">
                <span className="u-line">vtc.vn.ua</span>
                <ExternalLink aria-hidden="true" className="size-3.5" />
              </a>
              .
            </p>
          </Block>
        </div>

        <aside className="flex min-w-0 flex-col gap-7" aria-label="Допомога й доступ">
          <Block title="Часті запитання" id="about-features">
            <div className="divide-y divide-[var(--border-color-separator)] border-y border-separator">
              {HELP.map(([question, answer]) => (
                <Disclosure key={question} summary={question} className="py-1.5">
                  <p className="pb-2 ps-5.5 text-ui text-secondary">{answer}</p>
                </Disclosure>
              ))}
              <Disclosure summary="Як встановити на телефон?" className="py-1.5">
                <p id="about-install" className="pb-2 ps-5.5 text-ui text-secondary">
                  У меню браузера виберіть «Додати на головний екран». У Safari відкрийте «Поділитися», потім «На початковий екран».
                  Без інтернету можна переглянути збережені тижні з позначкою про час оновлення.
                </p>
              </Disclosure>
            </div>
          </Block>

          {/* на телефоні QR нічого не дає (сканувати нічим): лише кнопка, і одразу під заголовком */}
          {telegram ? (
            <section aria-labelledby="about-bot" className="flex flex-col gap-3">
              <h2 id="about-bot" className="text-heading font-bold text-primary">
                Telegram-бот {TELEGRAM_BOT_HANDLE}
              </h2>
              <a
                href={TELEGRAM_BOT_URL}
                target="_blank"
                rel="noreferrer"
                className={buttonClass({ variant: 'primary', className: 'self-start md:order-last' })}
              >
                <Send aria-hidden="true" className="size-4" />
                Відкрити бота
              </a>
              <p className="text-ui text-secondary">
                Розклад групи на сьогодні й завтра у два дотики, а групові чати отримують свої рядки розпорядження одразу
                після публікації. Викладачам бот повідомляє про заміни, а відповісти можна однією кнопкою.
              </p>
              <QrPlate value={TELEGRAM_BOT_URL} size={152} label={`QR-код: бот ${TELEGRAM_BOT_HANDLE}`} className="self-start max-md:hidden" />
            </section>
          ) : null}

          <section aria-labelledby="about-teachers" className={cn('flex flex-col gap-3', telegram && 'border-t border-separator pt-6')}>
            <h2 id="about-teachers" className="text-heading font-bold text-primary">
              Викладачам
            </h2>
            <p className="text-ui text-secondary">
              У кабінеті можна відповісти на запит про заміну, повідомити про відсутність і подати побажання до розкладу.
              {telegram ? null : ' Про нові заміни приходить лист на корпоративну пошту.'} Для входу потрібне запрошення.
            </p>
            <Link to={paths.login('/me')} className={buttonClass({ variant: 'secondary', className: 'self-start' })}>
              <LogIn aria-hidden="true" className="size-4" />
              Увійти в кабінет
            </Link>
          </section>
        </aside>
      </div>
    </div>
  );
}
