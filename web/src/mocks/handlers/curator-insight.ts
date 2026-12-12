/**
 * Мок-API другої частини «Моєї групи» (C-04…C-06, лейн 2-5b) у формі `CuratorInsightDtos` core (лейн 2-5a):
 * зведення оцінок групи, ризики з поясненнями, картка студента, особисті нотатки куратора з `If-Match`, мітки
 * групи в усіх журналах і живий підрахунок правил для адміністратора.
 *
 * Оцінки ЗГЕНЕРОВАНІ детерміновано для дисциплін розкладу 4КІ1 і студентів мок-контингенту (імена синтетичні):
 * третій студент списку має двійки й низький середній, восьмий — дві двійки з однієї дисципліни, решта — четвірки
 * й п'ятірки. Одна дисципліна веде журнал у 12-бальній шкалі, щоб було видно переведення в п'ятибальну.
 * Мітки групи тут живуть окремо від мок-журналу: на справжньому сервері мітка з'являється в легенді кожного журналу.
 */
import { http, HttpResponse } from 'msw';
import type { CuratorRuleSetRequest, GradeCellDto, GradeDisciplineDto, GradeScale, RiskReasonDto, RiskRule } from '@/api/curator';
import type { DisciplineRef, FieldErrorDto, GroupDto, IsoDate, SemesterDto, Uuid } from '@/api/types';
import { DEV_ROLES } from '@/auth/devUser';
import { addDays, compareIsoDates, isIsoDate } from '@/lib/date';
import { ACTIVE_SEMESTER, groupNamed, lessonsOn, SEMESTERS } from '../fixtures';
import { mockId } from '../ids';
import { apiPath, badRequest, notFound, problem, readJson } from '../kit';
import { createMockStore } from '../store';
import { DEMO_GROUP_CODE, findStudent, groupMembers, isMemberOn } from './contingent';
import { curatorMockKit as kit } from './curator';
import { demoGradebookId, LABEL_REMOTE_ID } from './gradebook';
import { meFor } from './me';
import { mockNow } from './meta';

const CURATOR_NAME = 'Кренцін М. Д.';
const NOTE_MAX = 2000;

// ───────────────────────── Згенеровані оцінки ─────────────────────────

/** Детермінований «кидок кубика» 0..1 з ключа (FNV-1a), як у моку пропусків. */
function chance(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) / 0x1_0000_0000;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Дисципліни групи за розкладом семестру; друга за абеткою — у 12-бальній шкалі. */
const disciplineCache = new Map<string, GradeDisciplineDto[]>();
function disciplinesOf(group: GroupDto, semester: SemesterDto): GradeDisciplineDto[] {
  const cacheKey = `${group.id}/${semester.id}`;
  const cached = disciplineCache.get(cacheKey);
  if (cached) return cached;
  const found = new Map<Uuid, DisciplineRef>();
  for (let date = semester.startsOn; compareIsoDates(date, semester.endsOn) <= 0; date = addDays(date, 1)) {
    for (const lesson of lessonsOn(date)) if (lesson.group.id === group.id && lesson.discipline) found.set(lesson.discipline.id, lesson.discipline);
  }
  const list = [...found.values()]
    .sort((a, b) => a.shortName.localeCompare(b.shortName, 'uk'))
    .map((d, index): GradeDisciplineDto => {
      let gradebookId: Uuid;
      try {
        gradebookId = demoGradebookId(d.shortName);
      } catch {
        gradebookId = mockId('gradebook', `${group.code}/${d.shortName}`);
      }
      return { gradebookId, disciplineId: d.id, shortName: d.shortName, name: d.name, scale: index === 1 ? 'TWELVE' : 'FIVE' };
    });
  disciplineCache.set(cacheKey, list);
  return list;
}

/** 12 → 5 за таблицею рейтингу коледжу (спрощено: 10–12 → 5, 7–9 → 4, 4–6 → 3, 1–3 → 2). */
const twelveToFive = (grade: number) => (grade >= 10 ? 5 : grade >= 7 ? 4 : grade >= 4 ? 3 : 2);

function cellFor(studentIndex: number, studentId: Uuid, discipline: GradeDisciplineDto, disciplineIndex: number): GradeCellDto {
  const key = `${studentId}/${discipline.disciplineId}`;
  const count = 3 + Math.floor(chance(`${key}/count`) * 7);
  const weak = studentIndex === 2 || (studentIndex === 7 && disciplineIndex === 0);
  const grades: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const roll = chance(`${key}/${i}`);
    const five = weak ? (roll < 0.55 ? 2 : roll < 0.85 ? 3 : 4) : roll < 0.1 ? 3 : roll < 0.55 ? 4 : 5;
    grades.push(discipline.scale === 'TWELVE' ? Math.min(12, Math.max(1, five * 2 + Math.floor(chance(`${key}/${i}/12`) * 3))) : five);
  }
  const fives = discipline.scale === 'TWELVE' ? grades.map(twelveToFive) : grades;
  const average = round2(grades.reduce((a, b) => a + b, 0) / grades.length);
  const averageFive = round2(fives.reduce((a, b) => a + b, 0) / fives.length);
  const notCertified = studentIndex === 2 && disciplineIndex === 2 ? 1 : 0;
  return {
    average,
    averageFive,
    gradedCount: count,
    lastControlPeriod: count >= 6 ? Math.round(average) : null,
    twos: fives.filter((g) => g <= 2).length,
    notCertified,
  };
}

function gradeTable(group: GroupDto, semester: SemesterDto) {
  const asOf = kit.asOfIn(semester);
  const disciplines = disciplinesOf(group, semester);
  const members = groupMembers(group.id, semester.startsOn, asOf);
  const rows = members.map((member, index) => {
    // кожен п'ятий студент — у другій підгрупі й не в журналі останньої дисципліни
    const cells = disciplines.map((d, di) => (index % 5 === 4 && di === disciplines.length - 1 ? null : cellFor(index, member.student.id, d, di)));
    const known = cells.filter((c): c is GradeCellDto => c !== null && c.averageFive !== null);
    return {
      student: kit.wireStudent(member.student),
      active: isMemberOn(member.student.id, group.id, asOf),
      cells,
      averageFive: known.length ? round2(known.reduce((a, c) => a + (c.averageFive ?? 0), 0) / known.length) : null,
      twos: known.reduce((a, c) => a + c.twos, 0),
      notCertified: known.reduce((a, c) => a + c.notCertified, 0),
    };
  });
  return { asOf, disciplines, rows };
}

// ───────────────────────── Ризики ─────────────────────────

type RiskParams = { twosMin: number; notCertifiedMin: number; averageBelow: number; absenceLevel: 'WARN' | 'CRITICAL' };

const formatDecimal = (value: number) => value.toFixed(1).replace('.', ',');

function plural(n: number, forms: readonly [string, string, string]): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return forms[0];
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1];
  return forms[2];
}

/** Причини ризику студента з реченнями, як `RiskService` у core. */
function reasonsFor(
  row: ReturnType<typeof gradeTable>['rows'][number],
  disciplines: GradeDisciplineDto[],
  attendance: { measuredHours: number; level: 'NONE' | 'WARN' | 'CRITICAL' },
  risk: RiskParams,
  warnHours: number,
  criticalHours: number,
): RiskReasonDto[] {
  const reasons: RiskReasonDto[] = [];
  row.cells.forEach((cell, index) => {
    const d = disciplines[index];
    if (!cell || !d) return;
    const discipline = { id: d.disciplineId, shortName: d.shortName, name: d.name };
    if (cell.twos >= risk.twosMin) {
      const text = `${d.shortName}: ${cell.twos} ${plural(cell.twos, ['незадовільна оцінка', 'незадовільні оцінки', 'незадовільних оцінок'])} (поріг — ${risk.twosMin})`;
      reasons.push({ rule: 'TWOS', discipline, value: cell.twos, threshold: risk.twosMin, text });
    }
    if (cell.notCertified >= risk.notCertifiedMin) {
      reasons.push({ rule: 'NOT_CERTIFIED', discipline, value: cell.notCertified, threshold: risk.notCertifiedMin, text: `${d.shortName}: не атестований (${cell.notCertified} «на», поріг — ${risk.notCertifiedMin})` });
    }
  });
  if (row.averageFive !== null && row.averageFive < risk.averageBelow) {
    reasons.push({
      rule: 'AVERAGE',
      discipline: null,
      value: row.averageFive,
      threshold: risk.averageBelow,
      text: `Середній бал ${formatDecimal(row.averageFive)} (поріг — нижче ${formatDecimal(risk.averageBelow)})`,
    });
  }
  const levelHit = risk.absenceLevel === 'WARN' ? attendance.level !== 'NONE' : attendance.level === 'CRITICAL';
  if (levelHit) {
    const threshold = risk.absenceLevel === 'WARN' ? warnHours : criticalHours;
    reasons.push({
      rule: 'ABSENCES',
      discipline: null,
      value: attendance.measuredHours,
      threshold,
      text: `Пропуски без поважної причини: ${attendance.measuredHours} год (поріг — ${threshold} год)`,
    });
  }
  return reasons;
}

function riskTable(group: GroupDto, semester: SemesterDto, draft?: { risk: RiskParams; warnHours: number; criticalHours: number }) {
  const rules = kit.rules();
  const risk = draft?.risk ?? rules.risk;
  const warnHours = draft?.warnHours ?? rules.absenceWarnHours;
  const criticalHours = draft?.criticalHours ?? rules.absenceCriticalHours;
  const table = gradeTable(group, semester);
  const hoursOf = kit.hoursByStudent(group, semester, table.asOf);
  const rows = table.rows.map((row) => {
    const attendance = hoursOf(row.student.id);
    const level = draft ? kit.levelFor(attendance.measuredHours, warnHours, criticalHours) : attendance.level;
    const reasons = reasonsFor(row, table.disciplines, { measuredHours: attendance.measuredHours, level }, risk, warnHours, criticalHours);
    return { row, attendance: { ...attendance, level }, reasons, atRisk: reasons.length > 0 };
  });
  const byRule: Partial<Record<RiskRule, number>> = {};
  for (const r of rows) for (const rule of new Set(r.reasons.map((x) => x.rule))) byRule[rule] = (byRule[rule] ?? 0) + 1;
  return { ...table, rows, byRule, atRisk: rows.filter((r) => r.atRisk).length };
}

// ───────────────────────── Нотатки й мітки ─────────────────────────

interface NoteRecord {
  id: Uuid;
  groupId: Uuid;
  studentId: Uuid;
  body: string;
  createdBy: string;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string | null;
  version: number;
}

function seedNotes(): NoteRecord[] {
  const group = groupNamed(DEMO_GROUP_CODE);
  const members = groupMembers(group.id, ACTIVE_SEMESTER.startsOn, ACTIVE_SEMESTER.endsOn);
  const note = (index: number, body: string, createdAt: string): NoteRecord[] => {
    const member = members[index];
    if (!member) return [];
    return [{ id: mockId('curator-note', `${member.student.id}/${createdAt}`), groupId: group.id, studentId: member.student.id, body, createdBy: CURATOR_NAME, createdAt, updatedBy: CURATOR_NAME, updatedAt: createdAt, version: 0 }];
  };
  return [
    ...note(2, 'Демо-дані: поговорив з батьками 12.11, обіцяли довідку з лікарні.', '2026-11-12T13:40:00Z'),
    ...note(2, 'Демо-дані: домовились про відпрацювання двох лабораторних.', '2026-11-16T09:10:00Z'),
    ...note(7, 'Демо-дані: працює вечорами, просить індивідуальний графік.', '2026-11-05T10:00:00Z'),
  ];
}
const noteStore = createMockStore<NoteRecord[]>(seedNotes);

const LABEL_HEADMAN_ID = mockId('gradebook-label', 'headman');
const LABEL_SCHEDULE_ID = mockId('gradebook-label', 'individual-schedule');
const OPTIONS = [
  { id: LABEL_HEADMAN_ID, name: 'Староста', meaning: 'Староста групи', colorToken: 'accent', visibleToStudent: true, own: false },
  { id: LABEL_REMOTE_ID, name: 'Дистанційне навчання', meaning: 'Навчається дистанційно', colorToken: 'room', visibleToStudent: true, own: false },
  { id: LABEL_SCHEDULE_ID, name: 'Індивідуальний графік', meaning: 'Навчається за індивідуальним графіком', colorToken: 'change', visibleToStudent: false, own: false },
] as const;

interface LabelRecord {
  id: Uuid;
  groupId: Uuid;
  studentId: Uuid;
  labelId: Uuid;
  /** null — у всіх журналах групи; інакше мітка одного журналу (лише читання для куратора). */
  discipline: { id: Uuid; shortName: string; name: string } | null;
  validFrom: IsoDate | null;
  validTo: IsoDate | null;
  version: number;
}

function seedLabels(): LabelRecord[] {
  const group = groupNamed(DEMO_GROUP_CODE);
  const members = groupMembers(group.id, ACTIVE_SEMESTER.startsOn, ACTIVE_SEMESTER.endsOn);
  const label = (index: number, labelId: Uuid, discipline: LabelRecord['discipline'] = null): LabelRecord[] => {
    const member = members[index];
    if (!member) return [];
    return [{ id: mockId('curator-label', `${member.student.id}/${labelId}`), groupId: group.id, studentId: member.student.id, labelId, discipline, validFrom: ACTIVE_SEMESTER.startsOn, validTo: null, version: 0 }];
  };
  const first = disciplinesOf(group, ACTIVE_SEMESTER)[0];
  return [
    ...label(0, LABEL_HEADMAN_ID),
    ...label(3, LABEL_REMOTE_ID),
    ...label(11, LABEL_REMOTE_ID),
    ...label(19, LABEL_REMOTE_ID),
    ...(first ? label(7, LABEL_SCHEDULE_ID, { id: first.disciplineId, shortName: first.shortName, name: first.name }) : []),
  ];
}
const labelStore = createMockStore<LabelRecord[] | null>(() => null);
const labels = (): LabelRecord[] => {
  const current = labelStore.get();
  if (current) return current;
  const seeded = seedLabels();
  labelStore.set(seeded);
  return seeded;
};

const isMine = (note: NoteRecord) => note.createdBy === CURATOR_NAME;

function noteDto(note: NoteRecord) {
  return { ...note, mine: isMine(note) };
}

function labelDto(record: LabelRecord) {
  const option = OPTIONS.find((o) => o.id === record.labelId);
  const student = findStudent(record.studentId);
  return {
    id: record.id,
    student: student ? kit.wireStudent(student) : { id: record.studentId, shortName: '—', fullName: '—' },
    labelId: record.labelId,
    name: option?.name ?? 'Мітка',
    meaning: option?.meaning ?? null,
    colorToken: option?.colorToken ?? null,
    visibleToStudent: option?.visibleToStudent ?? false,
    groupWide: record.discipline === null,
    discipline: record.discipline,
    validFrom: record.validFrom,
    validTo: record.validTo,
    editable: record.discipline === null,
    version: record.version,
  };
}

const chipOf = (record: LabelRecord) => {
  const dto = labelDto(record);
  return { id: dto.id, labelId: dto.labelId, name: dto.name, colorToken: dto.colorToken, groupWide: dto.groupWide };
};

function versionFrom(request: Request): number | Response {
  const match = request.headers.get('If-Match')?.match(/^(?:W\/)?"(\d+)"$/);
  if (!match) return problem({ status: 428, slug: 'precondition-required', code: 'IF_MATCH_REQUIRED', detail: 'Потрібна версія запису (If-Match).' });
  return Number(match[1]);
}

/** Нотатки: куратор групи й адміністратор (DEC-22). Інші персонали в моку не відрізняються від куратора. */
function noteIn(group: GroupDto, id: string | undefined): NoteRecord {
  const note = noteStore.get().find((n) => n.id === id && n.groupId === group.id);
  if (!note) throw notFound('Нотатку не знайдено.');
  return note;
}

function validateBody(body: unknown): FieldErrorDto[] {
  if (typeof body !== 'string' || !body.trim()) return [{ field: 'body', message: 'Напишіть текст нотатки.' }];
  if (body.length > NOTE_MAX) return [{ field: 'body', message: 'Нотатка — до 2000 символів.' }];
  return [];
}

function memberOrNull(group: GroupDto, semester: SemesterDto, studentId: string | undefined) {
  return groupMembers(group.id, semester.startsOn, semester.endsOn).find((m) => m.student.id === studentId) ?? null;
}

/** Група студента в семестрі, яку можна відкрити: куратор бачить лише свою, адміністратор — будь-яку; інакше 404. */
function cardGroup(studentId: string | undefined, semester: SemesterDto): GroupDto {
  const group = groupNamed(DEMO_GROUP_CODE);
  if (!memberOrNull(group, semester, studentId)) throw notFound('Студента не знайдено.');
  return kit.accessibleGroup(group.id);
}

const semesterOr = (url: URL): SemesterDto => (url.searchParams.get('semesterId') ? kit.semesterFrom(url) : ACTIVE_SEMESTER);

// ───────────────────────── Обробники ─────────────────────────

export const handlers = [
  http.get(apiPath('/me/curator/groups/:groupId/grades'), ({ params, request }) => {
    const group = kit.accessibleGroup(params.groupId as string);
    const semester = semesterOr(new URL(request.url));
    const table = gradeTable(group, semester);
    const disciplineAverages = table.disciplines.map((_, index) => {
      const values = table.rows.map((r) => r.cells[index]?.averageFive).filter((v): v is number => typeof v === 'number');
      return values.length ? round2(values.reduce((a, b) => a + b, 0) / values.length) : null;
    });
    const all = table.rows.map((r) => r.averageFive).filter((v): v is number => v !== null);
    return HttpResponse.json({
      group: kit.wireGroup(group),
      semester: kit.semesterRef(semester),
      asOf: table.asOf,
      disciplines: table.disciplines,
      rows: table.rows,
      disciplineAverages,
      averageFive: all.length ? round2(all.reduce((a, b) => a + b, 0) / all.length) : null,
    });
  }),

  http.get(apiPath('/me/curator/groups/:groupId/risks'), ({ params, request }) => {
    const group = kit.accessibleGroup(params.groupId as string);
    const semester = semesterOr(new URL(request.url));
    const rules = kit.rules();
    const table = riskTable(group, semester);
    const notes = noteStore.get();
    const groupLabels = labels().filter((l) => l.groupId === group.id);
    return HttpResponse.json({
      group: kit.wireGroup(group),
      semester: kit.semesterRef(semester),
      asOf: table.asOf,
      rules: { version: rules.version, thresholds: kit.thresholds(), risk: rules.risk, debtsKnown: false },
      students: table.rows.length,
      atRisk: table.atRisk,
      byRule: table.byRule,
      rows: table.rows.map((r) => ({
        student: r.row.student,
        active: r.row.active,
        atRisk: r.atRisk,
        reasons: r.reasons,
        measuredHours: r.attendance.measuredHours,
        level: r.attendance.level,
        noteCount: notes.filter((n) => n.groupId === group.id && n.studentId === r.row.student.id).length,
        labels: groupLabels.filter((l) => l.studentId === r.row.student.id).map(chipOf),
      })),
    });
  }),

  http.get(apiPath('/me/curator/students/:studentId'), ({ params, request }) => {
    const semester = semesterOr(new URL(request.url));
    const group = cardGroup(params.studentId as string, semester);
    const table = riskTable(group, semester);
    const entry = table.rows.find((r) => r.row.student.id === params.studentId);
    if (!entry) return notFound('Студента не знайдено.');
    return HttpResponse.json(
      {
        student: entry.row.student,
        group: kit.wireGroup(group),
        semester: kit.semesterRef(semester),
        asOf: table.asOf,
        thresholds: kit.thresholds(),
        attendance: { hours: entry.attendance.hours, measuredHours: entry.attendance.measuredHours, level: entry.attendance.level },
        grades: table.disciplines.map((discipline, index) => ({ discipline, grades: entry.row.cells[index] ?? null })),
        risk: { atRisk: entry.atRisk, reasons: entry.reasons, debtsKnown: false },
        labels: labels().filter((l) => l.groupId === group.id && l.studentId === entry.row.student.id).map(labelDto),
        notes: noteStore
          .get()
          .filter((n) => n.groupId === group.id && n.studentId === entry.row.student.id)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map(noteDto),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }),

  http.get(apiPath('/me/curator/groups/:groupId/students/:studentId/notes'), ({ params }) => {
    const group = kit.accessibleGroup(params.groupId as string);
    const member = memberOrNull(group, ACTIVE_SEMESTER, params.studentId as string);
    if (!member) return notFound('Студента не знайдено.');
    const items = noteStore
      .get()
      .filter((n) => n.groupId === group.id && n.studentId === member.student.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(noteDto);
    return HttpResponse.json({ student: kit.wireStudent(member.student), group: kit.wireGroup(group), items });
  }),

  http.post(apiPath('/me/curator/groups/:groupId/students/:studentId/notes'), async ({ params, request }) => {
    const group = kit.accessibleGroup(params.groupId as string);
    const member = memberOrNull(group, ACTIVE_SEMESTER, params.studentId as string);
    if (!member) return notFound('Студента не знайдено.');
    const body = (await readJson<{ body?: unknown } | null>(request)) ?? {};
    const errors = validateBody(body.body);
    if (errors.length) return badRequest('Перевірте нотатку.', errors);
    const now = mockNow().toISOString();
    const note: NoteRecord = {
      id: mockId('curator-note', `${member.student.id}/${now}/${noteStore.get().length}`),
      groupId: group.id,
      studentId: member.student.id,
      body: (body.body as string).trim(),
      createdBy: DEV_ROLES.includes('ADMIN') && !DEV_ROLES.includes('TEACHER') ? meFor(DEV_ROLES).username : CURATOR_NAME,
      createdAt: now,
      // як у core: новий запис уже має «змінив» і «коли» — ті самі, що й створення, версія 0
      updatedBy: DEV_ROLES.includes('ADMIN') && !DEV_ROLES.includes('TEACHER') ? meFor(DEV_ROLES).username : CURATOR_NAME,
      updatedAt: now,
      version: 0,
    };
    noteStore.set([...noteStore.get(), note]);
    return HttpResponse.json(noteDto(note), { status: 201, headers: { ETag: '"0"' } });
  }),

  http.put(apiPath('/me/curator/groups/:groupId/notes/:noteId'), async ({ params, request }) => {
    const group = kit.accessibleGroup(params.groupId as string);
    const note = noteIn(group, params.noteId as string);
    const version = versionFrom(request);
    if (version instanceof Response) return version;
    if (version !== note.version) return problem({ status: 409, slug: 'stale-data', code: 'CURATOR_NOTE_CHANGED', detail: 'Нотатку вже змінили. Оновіть дані.' });
    const body = (await readJson<{ body?: unknown } | null>(request)) ?? {};
    const errors = validateBody(body.body);
    if (errors.length) return badRequest('Перевірте нотатку.', errors);
    const saved: NoteRecord = { ...note, body: (body.body as string).trim(), updatedBy: CURATOR_NAME, updatedAt: mockNow().toISOString(), version: note.version + 1 };
    noteStore.set(noteStore.get().map((n) => (n.id === note.id ? saved : n)));
    return HttpResponse.json(noteDto(saved), { headers: { ETag: `"${saved.version}"` } });
  }),

  http.delete(apiPath('/me/curator/groups/:groupId/notes/:noteId'), ({ params, request }) => {
    const group = kit.accessibleGroup(params.groupId as string);
    const note = noteIn(group, params.noteId as string);
    const version = versionFrom(request);
    if (version instanceof Response) return version;
    if (version !== note.version) return problem({ status: 409, slug: 'stale-data', code: 'CURATOR_NOTE_CHANGED', detail: 'Нотатку вже змінили. Оновіть дані.' });
    noteStore.set(noteStore.get().filter((n) => n.id !== note.id));
    return new HttpResponse(null, { status: 204 });
  }),

  http.get(apiPath('/me/curator/groups/:groupId/labels'), ({ params, request }) => {
    const group = kit.accessibleGroup(params.groupId as string);
    const semester = semesterOr(new URL(request.url));
    return HttpResponse.json({
      group: kit.wireGroup(group),
      semester: kit.semesterRef(semester),
      options: OPTIONS,
      items: labels().filter((l) => l.groupId === group.id).map(labelDto),
    });
  }),

  http.post(apiPath('/me/curator/groups/:groupId/labels'), async ({ params, request }) => {
    const group = kit.accessibleGroup(params.groupId as string);
    const body = (await readJson<{ studentId?: string; labelId?: string; semesterId?: string; validFrom?: string | null; validTo?: string | null } | null>(request)) ?? {};
    const semester = body.semesterId ? SEMESTERS.find((s) => s.id === body.semesterId) : ACTIVE_SEMESTER;
    if (!semester) return notFound('Семестр не знайдено.');
    const errors: FieldErrorDto[] = [];
    const member = memberOrNull(group, semester, body.studentId);
    if (!member) errors.push({ field: 'studentId', message: 'Оберіть студента.' });
    if (!OPTIONS.some((o) => o.id === body.labelId)) errors.push({ field: 'labelId', message: 'Оберіть мітку.' });
    const validFrom = body.validFrom ?? null;
    const validTo = body.validTo ?? null;
    if (validFrom !== null && !isIsoDate(validFrom)) errors.push({ field: 'validFrom', message: 'Дата у форматі РРРР-ММ-ДД.' });
    if (validTo !== null && !isIsoDate(validTo)) errors.push({ field: 'validTo', message: 'Дата у форматі РРРР-ММ-ДД.' });
    else if (validTo !== null && compareIsoDates(validTo, validFrom ?? semester.startsOn) < 0) errors.push({ field: 'validTo', message: 'Не раніше за початок дії.' });
    if (member && labels().some((l) => l.groupId === group.id && l.studentId === member.student.id && l.labelId === body.labelId && l.discipline === null)) {
      errors.push({ field: 'labelId', message: 'Ця мітка вже стоїть у студента.' });
    }
    if (errors.length || !member) return badRequest('Перевірте мітку.', errors);
    const record: LabelRecord = {
      id: mockId('curator-label', `${member.student.id}/${body.labelId}/${labels().length}`),
      groupId: group.id,
      studentId: member.student.id,
      labelId: body.labelId as Uuid,
      discipline: null,
      validFrom: validFrom ?? semester.startsOn,
      validTo,
      version: 0,
    };
    labelStore.set([...labels(), record]);
    return HttpResponse.json(labelDto(record), { status: 201, headers: { ETag: '"0"' } });
  }),

  http.delete(apiPath('/me/curator/groups/:groupId/labels/:id'), ({ params, request }) => {
    const group = kit.accessibleGroup(params.groupId as string);
    const record = labels().find((l) => l.id === params.id && l.groupId === group.id && l.discipline === null);
    if (!record) return notFound('Мітку не знайдено.');
    const version = versionFrom(request);
    if (version instanceof Response) return version;
    if (version !== record.version) return problem({ status: 409, slug: 'stale-data', code: 'CURATOR_LABEL_CHANGED', detail: 'Мітку вже змінили. Оновіть дані.' });
    labelStore.set(labels().filter((l) => l.id !== record.id));
    return new HttpResponse(null, { status: 204 });
  }),

  // роль ADMIN перевіряє сервер (матриця 2-5a); мок рахує по 4КІ1 — єдиній групі мок-контингенту з оцінками
  http.post(apiPath('/admin/curator/rules/preview'), async ({ request }) => {
    const body = (await readJson<Partial<Omit<CuratorRuleSetRequest, 'version'>> & { absenceWarnHours?: number; absenceCriticalHours?: number; risk?: RiskParams } | null>(request)) ?? {};
    const warn = body.absenceWarnHours;
    const critical = body.absenceCriticalHours;
    if (typeof warn !== 'number' || typeof critical !== 'number' || critical <= warn || !body.risk) {
      return badRequest('Перевірте правила.', [{ field: 'absenceCriticalHours', message: 'Другий поріг має бути більшим за перший.' }]);
    }
    const group = groupNamed(DEMO_GROUP_CODE);
    const table = riskTable(group, ACTIVE_SEMESTER, { risk: body.risk, warnHours: warn, criticalHours: critical });
    return HttpResponse.json({
      semester: kit.semesterRef(ACTIVE_SEMESTER),
      asOf: table.asOf,
      groups: 1,
      students: table.rows.length,
      atRisk: table.atRisk,
      byRule: table.byRule,
      debtsKnown: false,
    });
  }),
];

/** Для тестів: id міток-варіантів. */
export const MOCK_LABEL_OPTION_IDS = { headman: LABEL_HEADMAN_ID, remote: LABEL_REMOTE_ID, schedule: LABEL_SCHEDULE_ID } as const;
export type MockGradeScale = GradeScale;
