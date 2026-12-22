import { describe, expect, it } from 'vitest';
import type { LoadItem } from '@/api/load';
import type { AbsenceDto, ChangeDto } from '@/api/types';
import {
  busyPairsOf,
  canJoin,
  canSplit,
  defaultTeacherDiscipline,
  isJoin,
  joinPartner,
  lessonSelectable,
  loadSplitTeachers,
  loadTeachers,
  newChangeLabel,
  newChangeRequest,
  pairRange,
  pairsOfDay,
  prefillFromDeclined,
  prefillFromParams,
  standaloneChanges,
  standaloneHeading,
  teacherChangeKind,
  teacherDisciplines,
  validateNewChange,
  type NewChangeValues,
} from './new-change';

const NB = ' ';
const STP = {
  id: 'd-stp',
  shortName: 'СТП',
  name: 'Сучасні технології проєктування',
  color: null,
};
const DK = {
  id: 'd-dk',
  shortName: 'ДК',
  name: 'Ділові комунікації',
  color: null,
};
const LESSON = { id: 'l-1', pair: 3, subgroup: 0, discipline: STP };

const load = [
  {
    group: { id: 'g1', code: '4КІ1' },
    discipline: DK,
    teachers: [
      {
        subgroup: 0,
        teacher: {
          id: 't-dk',
          shortName: 'Коваль О.П.',
          displayName: 'Коваль',
        },
      },
    ],
  },
  {
    group: { id: 'g1', code: '4КІ1' },
    discipline: {
      id: 'd-eng',
      shortName: 'Ін.мова',
      name: 'Іноземна мова',
      color: null,
    },
    teachers: [
      {
        subgroup: 2,
        teacher: {
          id: 't-b',
          shortName: 'Гарболінська',
          displayName: 'Гарболінська',
        },
      },
      {
        subgroup: 1,
        teacher: {
          id: 't-a',
          shortName: 'Прокопчук',
          displayName: 'Прокопчук',
        },
      },
    ],
  },
  {
    group: { id: 'g1', code: '4КІ1' },
    discipline: STP,
    teachers: [
      {
        subgroup: 0,
        teacher: {
          id: 't-dk',
          shortName: 'Коваль О.П.',
          displayName: 'Коваль',
        },
      },
    ],
  },
  {
    group: { id: 'g2', code: '4КІ2' },
    discipline: DK,
    teachers: [
      {
        subgroup: 0,
        teacher: { id: 't-x', shortName: 'Інший', displayName: 'Інший' },
      },
    ],
  },
] as unknown as LoadItem[];

const base: NewChangeValues = {
  mode: 'additional',
  groupId: 'g1',
  date: '2026-11-20',
  pairs: [3, 4],
  subgroup: 0,
  disciplineId: DK.id,
  teacherId: 't-dk',
  roomId: null,
  lesson: null,
  reasonCode: 'OTHER',
  reasonText: ' Відпрацювання ',
};

describe('посилання з «Обліку годин»', () => {
  it('«Додати пари» відкриває додаткову пару для групи й дисципліни, «Вичит.» — вичитану', () => {
    expect(prefillFromParams(new URLSearchParams('group=g1&discipline=d-dk&suggest=ADDITIONAL'))).toEqual({
      mode: 'additional',
      groupId: 'g1',
      disciplineId: 'd-dk',
      missingLessons: null,
    });
    // «Додати 2 пари»: скільки бракує — у формі; сміття в адресі не рахуємо
    expect(prefillFromParams(new URLSearchParams('group=g1&discipline=d-dk&suggest=ADDITIONAL&lessons=2'))?.missingLessons).toBe(2);
    expect(prefillFromParams(new URLSearchParams('group=g1&discipline=d-dk&suggest=ADDITIONAL&lessons=abc'))?.missingLessons).toBeNull();
    expect(prefillFromParams(new URLSearchParams('group=g1&suggest=DISCIPLINE_FINISHED&lessons=2'))?.missingLessons).toBeNull();
    expect(prefillFromParams(new URLSearchParams('group=g1&discipline=d-dk&suggest=DISCIPLINE_FINISHED&date=2026-11-24'))?.mode).toBe('finished');
  });

  it('без пропозиції (звичайні «Заміни», вибір пари) — нічого не відкриваємо', () => {
    expect(prefillFromParams(new URLSearchParams('date=2026-11-20&lesson=l-1'))).toBeNull();
    expect(prefillFromParams(new URLSearchParams('suggest=SOMETHING'))).toBeNull();
  });
});

describe('додаткова пара', () => {
  it('номери пар — лише ті, що є цього дня за дзвінками; без дзвінків — усі вісім', () => {
    expect(pairsOfDay([1, 2, 3, 4, 5, 6].map((pair) => ({ pair })))).toEqual([1, 2, 3, 4, 5, 6]);
    expect(pairsOfDay([])).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(pairsOfDay(undefined)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('пари — лише суцільним блоком', () => {
    expect(pairRange([4, 3])).toEqual({ from: 3, to: 4 });
    expect(pairRange([5])).toEqual({ from: 5, to: 5 });
    expect(pairRange([2, 4])).toBeNull();
    expect(pairRange([])).toBeNull();
  });

  it('викладач — з навантаження групи (по підгрупах — за порядком)', () => {
    expect(loadTeachers(load, 'g1', DK.id).map((t) => t.teacher.id)).toEqual(['t-dk']);
    expect(loadTeachers(load, 'g1', 'd-eng').map((t) => t.subgroup)).toEqual([1, 2]);
    expect(loadTeachers(load, 'g2', 'd-eng')).toEqual([]);
    expect(loadTeachers(undefined, 'g1', DK.id)).toEqual([]);
  });

  it('тіло запиту: ADDITIONAL без пари-оригіналу, діапазон пар, причина «інше» з приміткою', () => {
    expect(newChangeRequest(base)).toEqual({
      kind: 'ADDITIONAL',
      date: '2026-11-20',
      pairFrom: 3,
      pairTo: 4,
      groupId: 'g1',
      subgroup: 0,
      newDisciplineId: DK.id,
      newTeacherId: 't-dk',
      newRoomId: null,
      reasonCode: 'OTHER',
      reasonText: 'Відпрацювання',
      absenceId: null,
    });
  });

  it('без примітки — причина «Додаткова пара», а не порожнє «Інше»', () => {
    expect(newChangeRequest({ ...base, reasonText: '  ' })).toMatchObject({
      reasonCode: 'OTHER',
      reasonText: 'Додаткова пара',
    });
  });

  it('незаповнене — помилки полів і жодного запиту', () => {
    const empty = {
      ...base,
      groupId: null,
      pairs: [1, 3],
      disciplineId: null,
      teacherId: null,
    };
    expect(validateNewChange(empty)).toEqual({
      groupId: 'Оберіть групу',
      pairs: 'Додаткові пари мають іти підряд',
      disciplineId: 'Оберіть дисципліну',
      teacherId: 'Оберіть викладача',
    });
    expect(newChangeRequest(empty)).toBeNull();
    expect(validateNewChange({ ...base, pairs: [] }).pairs).toBe('Оберіть пару');
  });
});

describe('зміна наявної пари', () => {
  it('аудиторія: ROOM_CHANGE на цю пару, лише з новою аудиторією', () => {
    const room = {
      ...base,
      mode: 'room' as const,
      lesson: LESSON,
      roomId: 'r-14',
    };
    expect(newChangeRequest(room)).toEqual({
      kind: 'ROOM_CHANGE',
      date: '2026-11-20',
      pairFrom: 3,
      groupId: 'g1',
      subgroup: 0,
      originalLessonId: 'l-1',
      newRoomId: 'r-14',
      reasonCode: 'OTHER',
      reasonText: 'Заміна аудиторії',
      absenceId: null,
    });
    expect(validateNewChange({ ...room, roomId: null })).toEqual({
      roomId: 'Оберіть аудиторію',
    });
    expect(validateNewChange({ ...room, lesson: null })).toEqual({
      lesson: 'Оберіть пару групи',
    });
  });

  it('інший викладач: своя дисципліна — REPLACE_DISCIPLINE («Зв.зам.»), та сама — REPLACE_TEACHER', () => {
    const teacher = {
      ...base,
      mode: 'teacher' as const,
      lesson: LESSON,
      teacherId: 't-dk',
      disciplineId: DK.id,
      reasonCode: 'MUTUAL' as const,
    };
    expect(teacherChangeKind(teacher)).toBe('REPLACE_DISCIPLINE');
    expect(newChangeRequest(teacher)).toMatchObject({
      kind: 'REPLACE_DISCIPLINE',
      newTeacherId: 't-dk',
      newDisciplineId: DK.id,
      reasonCode: 'MUTUAL',
      reasonText: null,
    });
    const same = {
      ...teacher,
      disciplineId: STP.id,
      reasonCode: 'ABSENT' as const,
    };
    expect(newChangeRequest(same)).toMatchObject({
      kind: 'REPLACE_TEACHER',
      newDisciplineId: null,
      originalLessonId: 'l-1',
    });
    expect(validateNewChange({ ...same, reasonCode: 'OTHER', reasonText: ' ' }).reasonText).toBeDefined();
    expect(validateNewChange({ ...same, teacherId: null }).teacherId).toBe('Оберіть викладача');
  });

  it('дисципліни замінника — ті, що він веде в цій групі', () => {
    expect(teacherDisciplines(load, 'g1', 't-dk').map((d) => d.id)).toEqual([DK.id, STP.id]);
    expect(teacherDisciplines(load, 'g2', 't-dk')).toEqual([]);
  });

  it('вичитано: DISCIPLINE_FINISHED з причиною «Вичит.» і без заміни', () => {
    expect(newChangeRequest({ ...base, mode: 'finished', lesson: LESSON })).toMatchObject({
      kind: 'DISCIPLINE_FINISHED',
      originalLessonId: 'l-1',
      reasonCode: 'FINISHED',
    });
  });

  it('«пари не буде»: CANCEL з причиною, без викладача й аудиторії', () => {
    const cancel = { ...base, mode: 'cancel' as const, lesson: LESSON, reasonCode: 'ABSENT' as const };
    expect(newChangeRequest(cancel)).toEqual({
      kind: 'CANCEL',
      date: base.date,
      pairFrom: 3,
      groupId: base.groupId,
      subgroup: 0,
      originalLessonId: 'l-1',
      absenceId: null,
      reasonCode: 'ABSENT',
      reasonText: null,
    });
    // «інше» без слів у розпорядження не піде
    expect(validateNewChange({ ...cancel, reasonCode: 'OTHER', reasonText: ' ' })).toHaveProperty('reasonText');
    expect(newChangeRequest({ ...cancel, reasonCode: 'OTHER', reasonText: ' Конф. ' })).toMatchObject({ reasonCode: 'OTHER', reasonText: 'Конф.' });
    expect(validateNewChange({ ...cancel, lesson: null })).toEqual({ lesson: 'Оберіть пару групи' });
  });

  it('обрати можна кожну пару, яка відбудеться, — і з опублікованого розпорядження; «вичитано» — лише звичайну', () => {
    for (const mode of ['teacher', 'room', 'cancel'] as const) {
      for (const kind of ['REGULAR', 'SUBSTITUTED', 'ADDITIONAL', 'MOVED', 'ROOM_CHANGED', 'BLOCK'] as const) {
        expect(lessonSelectable({ kind, changeId: 'c' }, mode)).toBe(true);
      }
      expect(lessonSelectable({ kind: 'CANCELLED', changeId: 'c' }, mode)).toBe(false);
    }
    expect(lessonSelectable({ kind: 'REGULAR', changeId: null }, 'finished')).toBe(true);
    expect(lessonSelectable({ kind: 'REGULAR', changeId: 'c' }, 'finished')).toBe(false);
    expect(lessonSelectable({ kind: 'ADDITIONAL', changeId: null }, 'finished')).toBe(false);
  });
});

describe('інші зміни на сторінці', () => {
  const change = (patch: Partial<ChangeDto>): ChangeDto =>
    ({
      id: 'c',
      absenceId: null,
      status: 'CONFIRMED',
      date: '2026-11-20',
      pairFrom: 3,
      pairTo: 3,
      group: { id: 'g1', code: '4КІ1' },
      ...patch,
    }) as ChangeDto;

  const absence = (patch: Partial<AbsenceDto> = {}): AbsenceDto =>
    ({ id: 'abs', dateFrom: '2026-11-19', dateTo: '2026-11-20', pairs: null, status: 'ACTIVE', ...patch }) as AbsenceDto;

  it('лише без відсутності й ще чинні, за датою й парою', () => {
    const list = standaloneChanges(
      [
        change({ id: 'b', pairFrom: 5, pairTo: 5 }),
        change({ id: 'a', pairFrom: 1, pairTo: 2 }),
        change({ id: 'x', absenceId: 'abs' }),
        change({ id: 'y', status: 'CANCELLED' }),
      ],
      [absence()],
    );
    expect(list.map((c) => c.id)).toEqual(['a', 'b']);
  });

  it('опубліковане рішення, чию відсутність скасували чи вкоротили, лишається видним: у розпорядженні воно є', () => {
    const published = change({ id: 'p', absenceId: 'abs', status: 'APPLIED' });
    expect(standaloneChanges([published], [absence()])).toEqual([]);
    expect(standaloneChanges([published], [absence({ pairs: [2, 3] })])).toEqual([]);
    for (const absences of [[], [absence({ id: 'other' })], [absence({ pairs: [1, 2] })], [absence({ dateTo: '2026-11-19' })]]) {
      expect(standaloneChanges([published], absences).map((c) => c.id)).toEqual(['p']);
    }
  });

  it('зміна з відмовою лишається в списку: пари немає, доки диспетчер не вирішить', () => {
    const list = standaloneChanges([change({ id: 'd', status: 'DECLINED' }), change({ id: 'y', status: 'CANCELLED' })], []);
    expect(list.map((c) => c.id)).toEqual(['d']);
  });

  it('відмову, після якої на тій самій парі вже є новіша зміна, вдруге вирішувати не просимо', () => {
    const at = (time: string) => `2026-11-19T${time}:00Z`;
    const refused = change({ id: 'd', kind: 'ADDITIONAL', status: 'DECLINED', originalLessonId: null, createdAt: at('08:00') });
    const next = change({ id: 'n', kind: 'ADDITIONAL', originalLessonId: null, createdAt: at('09:00') });
    expect(standaloneChanges([refused, next], []).map((c) => c.id)).toEqual(['n']);
    expect(standaloneChanges([refused, { ...next, status: 'CANCELLED' }], []).map((c) => c.id)).toEqual(['d']);
  });

  it('після відмови — та сама пара для іншого викладача', () => {
    const additional = change({
      id: 'add',
      kind: 'ADDITIONAL',
      status: 'DECLINED',
      pairFrom: 3,
      pairTo: 4,
      subgroup: 0,
      new: { discipline: DK, teacher: { id: 't-1', shortName: 'Стахова О.А.' }, room: { id: 'r-307', name: '307' } },
    } as Partial<ChangeDto>);
    expect(prefillFromDeclined(additional)).toEqual({
      mode: 'additional',
      groupId: 'g1',
      disciplineId: 'd-dk',
      date: '2026-11-20',
      pairs: [3, 4],
      subgroup: 0,
      roomId: 'r-307',
      replaces: { changeId: 'add', teacherId: 't-1' },
    });
    // пара однієї підгрупи лишається її парою, а не стає парою всієї групи
    expect(prefillFromDeclined({ ...additional, subgroup: 2 })).toMatchObject({ mode: 'additional', subgroup: 2 });
    const manual = change({
      id: 'm',
      kind: 'REPLACE_TEACHER',
      status: 'DECLINED',
      originalLessonId: 'l-1',
      new: { discipline: null, teacher: { id: 't-2', shortName: 'Колесник А.' }, room: null },
    } as Partial<ChangeDto>);
    expect(prefillFromDeclined(manual)).toMatchObject({ mode: 'teacher', lessonId: 'l-1', date: '2026-11-20', replaces: { changeId: 'm', teacherId: 't-2' } });
    // без відмови чи без викладача — нічого переобирати
    expect(prefillFromDeclined({ ...additional, status: 'CONFIRMED' })).toBeNull();
    expect(prefillFromDeclined(change({ kind: 'ROOM_CHANGE', status: 'DECLINED', new: { discipline: null, teacher: null, room: null } }))).toBeNull();
  });

  it('заголовок: число не відривається від «пара»', () => {
    expect(standaloneHeading(change({ pairFrom: 3, pairTo: 4 }), false)).toBe(`4КІ1 · 3–4${NB}пари`);
    expect(standaloneHeading(change({}), true)).toMatch(new RegExp(`· 4КІ1 · 3${NB}пара$`));
    // пара однієї підгрупи: друга навчається, тож кажемо, яку саме
    expect(standaloneHeading(change({ kind: 'CANCEL', subgroup: 1 }), false)).toBe(`4КІ1 (1 п/г) · 3${NB}пара`);
    // обʼєднання підгруп стосується всієї групи, хоч і записане з підгрупою обраної пари
    expect(standaloneHeading(change({ kind: 'REPLACE_DISCIPLINE', subgroup: 1, joinLessonId: 'l-2' }), false)).toBe(`4КІ1 · 3${NB}пара`);
    expect(newChangeLabel('additional', '4КІ1', { from: 3, to: 4 }, 'пт 20.11')).toBe(`Додаткова пара — 4КІ1, 3–4${NB}пари, пт 20.11`);
  });
});

describe('«Інший викладач»: дисципліна за замовчуванням', () => {
  it('та сама, що в пари, якщо замінник її веде; інакше — його своя («Зв.зам.»)', () => {
    const lesson = { discipline: DK } as never;
    expect(defaultTeacherDiscipline([STP, DK] as never, lesson)).toBe('d-dk');
    expect(defaultTeacherDiscipline([STP] as never, lesson)).toBe('d-stp');
    expect(defaultTeacherDiscipline([], lesson)).toBe('d-dk');
    expect(defaultTeacherDiscipline([], null)).toBeNull();
  });
});

describe('«Інший викладач»: поділ пари всієї групи на підгрупи', () => {
  const split: NewChangeValues = {
    ...base,
    mode: 'teacher',
    lesson: LESSON,
    disciplineId: 'd-eng',
    teacherId: 't-a',
    roomId: 'r-11',
    reasonCode: 'MUTUAL',
    reasonText: '',
    split: true,
    secondTeacherId: 't-b',
    secondRoomId: null,
  };

  it('дисципліна підгрупами — коли за навантаженням у неї є викладачі обох підгруп', () => {
    expect(loadSplitTeachers(loadTeachers(load, 'g1', 'd-eng'))).toEqual({ first: 't-a', second: 't-b' });
    expect(loadSplitTeachers(loadTeachers(load, 'g1', DK.id))).toBeNull();
    expect(loadSplitTeachers([])).toBeNull();
  });

  it('обидві підгрупи в одного викладача — не поділ (core вимагає двох різних)', () => {
    const teacher = { id: 't-a', shortName: 'А', displayName: 'А' };
    const same = [
      { subgroup: 1, teacher },
      { subgroup: 2, teacher },
    ] as Parameters<typeof loadSplitTeachers>[0];
    expect(loadSplitTeachers(same)).toBeNull();
  });

  it('ділити можна лише пару всієї групи іншою дисципліною', () => {
    expect(canSplit(split)).toBe(true);
    expect(canSplit({ ...split, lesson: { ...LESSON, subgroup: 1 } })).toBe(false);
    expect(canSplit({ ...split, disciplineId: STP.id })).toBe(false);
    expect(canSplit({ ...split, mode: 'room' })).toBe(false);
    expect(canSplit({ ...split, lesson: null })).toBe(false);
  });

  it('тіло запиту: REPLACE_DISCIPLINE, 1 підгрупа — new*, 2 підгрупа — second*', () => {
    expect(newChangeRequest(split)).toEqual({
      kind: 'REPLACE_DISCIPLINE',
      date: '2026-11-20',
      pairFrom: 3,
      groupId: 'g1',
      subgroup: 0,
      originalLessonId: 'l-1',
      absenceId: null,
      newTeacherId: 't-a',
      newDisciplineId: 'd-eng',
      newRoomId: 'r-11',
      secondTeacherId: 't-b',
      secondRoomId: null,
      reasonCode: 'MUTUAL',
      reasonText: null,
    });
  });

  it('без поділу (вимкнено чи пара підгрупи) — звичайна заміна без second*', () => {
    const plain = newChangeRequest({ ...split, split: false, roomId: null });
    expect(plain).toMatchObject({ kind: 'REPLACE_DISCIPLINE', newTeacherId: 't-a' });
    expect(plain).not.toHaveProperty('secondTeacherId');
    const subgroupLesson = newChangeRequest({ ...split, lesson: { ...LESSON, subgroup: 2 } });
    expect(subgroupLesson).not.toHaveProperty('secondTeacherId');
  });

  it('обидва викладачі обовʼязкові й різні', () => {
    expect(validateNewChange({ ...split, teacherId: null }).teacherId).toBe('Оберіть викладача 1 підгрупи');
    expect(validateNewChange({ ...split, secondTeacherId: null }).secondTeacherId).toBe('Оберіть викладача 2 підгрупи');
    expect(validateNewChange({ ...split, secondTeacherId: 't-a' }).secondTeacherId).toBe('Підгрупи мають вести різні викладачі');
    expect(newChangeRequest({ ...split, secondTeacherId: 't-a' })).toBeNull();
    expect(validateNewChange(split)).toEqual({});
  });
});

describe('«Інший викладач»: пари обох підгруп → одна пара всієї групи', () => {
  const ENG = { id: 'd-eng', shortName: 'Ін.мова', name: 'Іноземна мова', color: null };
  const krysak = { id: 't-kr', shortName: 'Крисак Л.', displayName: 'Крисак Л.' };
  const kharchenko = { id: 't-kh', shortName: 'Харченко О.', displayName: 'Харченко О.' };
  const first = { id: 'l-1', pair: 3, subgroup: 1, discipline: ENG, teacher: krysak, room: null };
  const second = { id: 'l-2', pair: 3, subgroup: 2, discipline: ENG, teacher: kharchenko, room: null };
  const join: NewChangeValues = {
    ...base,
    mode: 'teacher',
    lesson: first,
    disciplineId: DK.id,
    teacherId: 't-dk',
    roomId: null,
    reasonCode: 'MUTUAL',
    reasonText: '',
    join: true,
    joinLesson: second,
  };
  const day = [
    { ...first, kind: 'REGULAR' as const, changeId: null },
    { ...second, kind: 'REGULAR' as const, changeId: null },
    { id: 'l-3', pair: 4, subgroup: 2, kind: 'REGULAR' as const, changeId: null },
  ];

  it('пара іншої підгрупи — на тій самій парі, і з розпорядження теж, крім скасованої; для пари всієї групи її немає', () => {
    expect(joinPartner(day, first)?.id).toBe('l-2');
    expect(joinPartner(day, second)?.id).toBe('l-1');
    expect(joinPartner(day, { ...first, subgroup: 0 })).toBeNull();
    expect(joinPartner(day, null)).toBeNull();
    expect(joinPartner([day[0]!, { ...day[1]!, kind: 'SUBSTITUTED', changeId: 'c-1' }], first)?.id).toBe('l-2');
    expect(joinPartner([day[0]!, { ...day[1]!, kind: 'CANCELLED' }], first)).toBeNull();
  });

  it('обʼєднати можна лише пару підгрупи іншою дисципліною й лише з іншою підгрупою тієї самої пари', () => {
    expect(canJoin(join)).toBe(true);
    expect(canJoin({ ...join, disciplineId: ENG.id })).toBe(false);
    expect(canJoin({ ...join, lesson: { ...first, subgroup: 0 } })).toBe(false);
    expect(canJoin({ ...join, joinLesson: null })).toBe(false);
    expect(canJoin({ ...join, joinLesson: { ...second, subgroup: 1 } })).toBe(false);
    expect(canJoin({ ...join, joinLesson: { ...second, pair: 4 } })).toBe(false);
    expect(canJoin({ ...join, mode: 'room' })).toBe(false);
    // поділ і обʼєднання не перетинаються: поділ — лише для пари всієї групи
    expect(canSplit(join)).toBe(false);
    expect(isJoin({ ...join, join: false })).toBe(false);
  });

  it('тіло запиту: REPLACE_DISCIPLINE з joinLessonId, підгрупа обраної пари, без second*', () => {
    expect(newChangeRequest(join)).toEqual({
      kind: 'REPLACE_DISCIPLINE',
      date: '2026-11-20',
      pairFrom: 3,
      groupId: 'g1',
      subgroup: 1,
      originalLessonId: 'l-1',
      absenceId: null,
      newTeacherId: 't-dk',
      newDisciplineId: DK.id,
      newRoomId: null,
      joinLessonId: 'l-2',
      reasonCode: 'MUTUAL',
      reasonText: null,
    });
    expect(newChangeRequest({ ...join, roomId: 'r-11', reasonCode: 'OTHER', reasonText: ' Практика ' })).toMatchObject({
      newRoomId: 'r-11',
      reasonCode: 'OTHER',
      reasonText: 'Практика',
    });
  });

  it('без обʼєднання (вимкнено чи та сама дисципліна) — звичайна заміна підгрупи без joinLessonId', () => {
    const plain = newChangeRequest({ ...join, join: false });
    expect(plain).toMatchObject({ kind: 'REPLACE_DISCIPLINE', subgroup: 1 });
    expect(plain).not.toHaveProperty('joinLessonId');
    const same = newChangeRequest({ ...join, disciplineId: ENG.id });
    expect(same).toMatchObject({ kind: 'REPLACE_TEACHER' });
    expect(same).not.toHaveProperty('joinLessonId');
  });

  it('викладач і причина «Інше» обовʼязкові, як і для будь-якої заміни', () => {
    expect(validateNewChange({ ...join, teacherId: null }).teacherId).toBe('Оберіть викладача');
    expect(newChangeRequest({ ...join, teacherId: null })).toBeNull();
    expect(validateNewChange({ ...join, reasonCode: 'OTHER', reasonText: ' ' }).reasonText).toBeDefined();
    expect(validateNewChange(join)).toEqual({});
  });

  it('друга спроба після відмови від обʼєднання — теж для всієї групи', () => {
    const declined = {
      id: 'c-9',
      kind: 'REPLACE_DISCIPLINE',
      status: 'DECLINED',
      date: '2026-11-20',
      group: { id: 'g1', code: '3КІ2' },
      originalLessonId: 'l-1',
      joinLessonId: 'l-2',
      new: { teacher: { id: 't-dk' } },
    } as unknown as ChangeDto;
    expect(prefillFromDeclined(declined)).toMatchObject({ mode: 'teacher', lessonId: 'l-1', join: true });
    expect(prefillFromDeclined({ ...declined, joinLessonId: null })).not.toHaveProperty('join');
  });
});

describe('busyPairsOf: які пари групи вже зайняті', () => {
  const change = (patch: Partial<ChangeDto>): ChangeDto =>
    ({
      id: 'c',
      kind: 'ADDITIONAL',
      status: 'CONFIRMED',
      date: '2026-11-10',
      pairFrom: 5,
      pairTo: 5,
      group: { id: 'g-1', code: '2КІ1' },
      new: { discipline: DK, teacher: null, room: null },
      ...patch,
    }) as ChangeDto;

  it('пари розкладу без скасованих; та сама дисципліна на пару — один раз', () => {
    const busy = busyPairsOf(
      [
        { pair: 1, kind: 'REGULAR', discipline: STP },
        { pair: 1, kind: 'REGULAR', discipline: STP },
        { pair: 2, kind: 'CANCELLED', discipline: DK },
      ],
      [],
      'g-1',
      '2026-11-10',
    );
    expect([...busy]).toEqual([[1, 'СТП']]);
  });

  it('ще не опублікована додаткова пара тієї ж групи й дати (щойно додана) — теж зайнята, на всі свої пари', () => {
    const busy = busyPairsOf([{ pair: 5, kind: 'REGULAR', discipline: STP }], [change({ pairFrom: 5, pairTo: 6 })], 'g-1', '2026-11-10');
    expect(busy.get(5)).toBe('СТП, ДК');
    expect(busy.get(6)).toBe('ДК');
  });

  it('скасована чи відхилена зміна, інша група, інша дата чи не додаткова пара — слот не тримають', () => {
    const busy = busyPairsOf(
      [],
      [
        change({ id: 'x1', status: 'CANCELLED' }),
        change({ id: 'x2', status: 'DECLINED' }),
        change({ id: 'x3', group: { id: 'g-2', code: '3КІ1' } as ChangeDto['group'] }),
        change({ id: 'x4', date: '2026-11-11' }),
        change({ id: 'x5', kind: 'ROOM_CHANGE' }),
      ],
      'g-1',
      '2026-11-10',
    );
    expect(busy.size).toBe(0);
  });
});
