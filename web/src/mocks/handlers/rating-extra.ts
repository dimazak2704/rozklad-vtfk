/**
 * Mock of extra points and the student's rating forecast (core `rating`, lane 3-2a), following
 * `StudentRatingController`, `CuratorRatingClaimController`, `AdminExtraTypeController` and their services:
 *
 * - `GET/PUT /admin/rating/extra-types` — the catalogue with one `version`; a stored type missing from the PUT turns
 *   inactive; stale → 409 `stale-data` `RATING_EXTRA_TYPES_CHANGED`; field errors 400 (`types[i].name`, …).
 * - `/student/me/rating` (forecast for the demo `student1` of 4КІ1), `…/simulate` (validation, 60 a minute → 429
 *   `RATING_SIMULATION_LIMIT`, the shortest path ported from core `ImprovementPath`), `…/extra-types`, `…/claims`
 *   (multipart: 400 fields, 413 over 5 MB, 422 unsupported type, outside a semester, after the deadline),
 *   `…/claims/{id}/evidence` (own claims only).
 * - `/me/curator/claims` — the curated group's claims (all for the admin), approve/reject with `If-Match`
 *   (428 without, 409 stale, 409 already decided, reject needs a note).
 *
 * Scores come from the client copy of the formula (`components/rating/calculator.ts`, checked against the shared
 * `testdata/rating-cases.json`), so the numbers follow the server rules. Every name and achievement is synthetic.
 */
import { http, HttpResponse } from 'msw';
import type {
  ClaimDto,
  ClaimStatus,
  DisciplineForecast,
  ExtraTypeChange,
  ExtraTypeDto,
  ExtraTypesDto,
  ExtraTypesUpdate,
  ForecastDto,
  PathDto,
  PathStep,
  SimulationRequest,
} from '@/api/rating';
import type { DisciplineRef, FieldErrorDto, IsoDate, Uuid } from '@/api/types';
import { DEV_ROLES } from '@/auth/devUser';
import { scoreCandidate, toFivePoint, type RatingCandidate, type RatingOutcome, type RatingScore } from '@/components/rating/calculator';
import { toNumber } from '@/components/rating/decimal';
import { DEFAULT_CONVERSION, DEFAULT_SCHEME } from '@/components/rating/defaults';
import { addDays, compareIsoDates, todayInKyiv } from '@/lib/date';
import { ACTIVE_SEMESTER, groupNamed, groupRef, SEMESTERS, TEMPLATE_LESSONS } from '../fixtures';
import { mockId } from '../ids';
import { apiPath, badRequest, notFound, problem, readJson } from '../kit';
import { createMockStore } from '../store';
import { DEMO_GROUP_CODE, groupMembers, toStudentRef } from './contingent';
import { mockCuratedGroups } from './curator';
import { meFor, STUDENT_ME } from './me';

const STUDENT = STUDENT_ME.extensions!.student!;
const GROUP = groupNamed(DEMO_GROUP_CODE);
const ADMIN_NAME = 'Адміністратор';
const MAX_EVIDENCE = 5 * 1024 * 1024;
const SIMULATIONS_PER_MINUTE = 60;
const LABEL = 'прогноз';

const isAdmin = () => DEV_ROLES.includes('ADMIN');

// ───────────────────────── Demo files ─────────────────────────

/** A tiny synthetic «certificate» picture (generated, 160×112). */
const CERTIFICATE_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAKAAAABwCAIAAAAWk+xVAAABO0lEQVR42u3aMQqDQBBAUQ9mlcJD5GBJkTpn8hopJZWCEAK2s+w4' +
  'PvjVlj5wcNzhu3x+jdN96/9E5+ooOAAGLMBKC7wfqWqAqwN7RZvBAizAAizAAgwYMGABFmABVlXgqy39AQMGDBgwYMCAAQOWzyQB' +
  'FmABFmDAgAELsAALsAALMGDAgAVYVwF+vN4KDDBgwIDNYDNYgAVYgAVYgAEDBuxJAbbbyrC3AgwYMGCZwQIswAIswIABA/akAMu9' +
  'aLXYVQEGDBiwzGABFmABFmABBgwYsAALsAAL8Im6PedjgMvSNmUGnEi3hTHgXLrhxoDT6cYaA86oG2gMGDDgHrpRxoABAwYswIAB' +
  'AwYMGLDvYMCAAdtFy98k+R/M2I0Od7IACzBgwIAFWIDVG3g/UtUAVwf2ijaDBViA1QV4BeK9Ke86JRYIAAAAAElFTkSuQmCC';

/** The smallest PDF a viewer opens: one empty A4 page. */
const EMPTY_PDF =
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
  '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n';

const base64Bytes = (value: string) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));

// ───────────────────────── Catalogue ─────────────────────────

const typeId = (key: string) => mockId('rating-extra-type', key);

// ДЕМО: синтетичний перелік досягнень, не положення коледжу
const catalogue = createMockStore<ExtraTypesDto>(() => ({
  version: 0,
  claimWindowDays: 14,
  types: [
    { id: typeId('olympiad'), name: 'Олімпіада: призове місце', description: 'Обласний або всеукраїнський етап.', points: 5, evidenceRequired: true, active: true, position: 0 },
    { id: typeId('conference'), name: 'Доповідь на конференції', description: null, points: 3, evidenceRequired: true, active: true, position: 1 },
    { id: typeId('sport'), name: 'Спортивні змагання', description: 'Участь у збірній коледжу.', points: 2, evidenceRequired: true, active: true, position: 2 },
    { id: typeId('volunteer'), name: 'Волонтерство', description: null, points: 1.5, evidenceRequired: false, active: true, position: 3 },
  ],
  updatedAt: '2026-09-01T07:00:00Z',
  updatedBy: 'admin',
}));

const activeTypes = () => catalogue.get().types.filter((t) => t.active).sort((a, b) => a.position - b.position);

function catalogueProblems(body: ExtraTypesUpdate): FieldErrorDto[] {
  const errors: FieldErrorDto[] = [];
  if (!Number.isInteger(body.claimWindowDays) || body.claimWindowDays < 0 || body.claimWindowDays > 180) {
    errors.push({ field: 'claimWindowDays', message: 'Строк подання — від 0 до 180 днів.' });
  }
  if (!Array.isArray(body.types) || body.types.length > 100) {
    errors.push({ field: 'types', message: 'Досягнень може бути не більше 100.' });
    return errors;
  }
  const known = new Map(catalogue.get().types.map((t) => [t.id, t]));
  const names = new Set<string>();
  body.types.forEach((type, i) => {
    const name = (type.name ?? '').trim();
    if (type.id && !known.has(type.id)) errors.push({ field: `types[${i}].id`, message: 'Такого досягнення немає.' });
    if (!name) errors.push({ field: `types[${i}].name`, message: 'Вкажіть назву досягнення.' });
    else if (name.length > 200) errors.push({ field: `types[${i}].name`, message: 'Назва — до 200 символів.' });
    else if (type.active !== false) {
      const key = name.toLocaleLowerCase('uk');
      if (names.has(key)) errors.push({ field: `types[${i}].name`, message: 'Така назва вже є серед активних.' });
      names.add(key);
    }
    if ((type.description ?? '').length > 500) errors.push({ field: `types[${i}].description`, message: 'Опис — до 500 символів.' });
    const points = Number(type.points);
    if (!Number.isFinite(points) || points < 0.01 || points > 100 || Math.round(points * 100) !== points * 100) {
      errors.push({ field: `types[${i}].points`, message: 'Бали — від 0,01 до 100, до двох знаків після коми.' });
    }
  });
  return errors;
}

function saveCatalogue(body: ExtraTypesUpdate): ExtraTypesDto {
  const listed = new Set(body.types.map((t) => t.id).filter(Boolean));
  const next: ExtraTypeDto[] = body.types.map((change: ExtraTypeChange, position) => ({
    id: change.id ?? crypto.randomUUID(),
    name: change.name.trim(),
    description: change.description?.trim() ? change.description.trim() : null,
    points: Number(change.points),
    evidenceRequired: change.evidenceRequired ?? true,
    active: change.active ?? true,
    position,
  }));
  const dropped = catalogue
    .get()
    .types.filter((t) => !listed.has(t.id))
    .map((t, i) => ({ ...t, active: false, position: next.length + i }));
  const all = [...next, ...dropped].sort((a, b) => Number(b.active) - Number(a.active) || a.position - b.position);
  return catalogue.update((current) => ({
    version: current.version + 1,
    claimWindowDays: body.claimWindowDays,
    types: all,
    updatedAt: new Date().toISOString(),
    updatedBy: 'admin',
  }));
}

// ───────────────────────── Claims ─────────────────────────

interface StoredClaim {
  dto: ClaimDto;
  studentId: Uuid;
  file: { bytes: Uint8Array; contentType: string } | null;
}

const members = () => groupMembers(GROUP.id, ACTIVE_SEMESTER.startsOn, ACTIVE_SEMESTER.endsOn).map((m) => m.student);

function semesterOf(date: IsoDate) {
  return SEMESTERS.find((s) => compareIsoDates(s.startsOn, date) <= 0 && compareIsoDates(date, s.endsOn) <= 0);
}

function demoClaim(
  key: string,
  studentIndex: number,
  type: ExtraTypeDto,
  title: string,
  achievedOn: IsoDate,
  status: ClaimStatus,
  file: StoredClaim['file'] & { fileName: string },
): StoredClaim | null {
  const student = members()[studentIndex];
  if (!student) return null;
  const ref = toStudentRef(student);
  const semester = semesterOf(achievedOn) ?? ACTIVE_SEMESTER;
  return {
    studentId: student.id,
    file: { bytes: file.bytes, contentType: file.contentType },
    dto: {
      id: mockId('rating-claim', key),
      status,
      type: { id: type.id, name: type.name },
      points: type.points,
      title,
      achievedOn,
      semester: { id: semester.id, name: semester.name },
      group: groupRef(GROUP),
      student: { id: ref.id, fullName: ref.fullName, shortName: ref.shortName },
      evidence: { contentType: file.contentType, fileName: file.fileName, sizeBytes: file.bytes.length },
      decisionNote: null,
      decidedBy: status === 'SUBMITTED' ? null : ADMIN_NAME,
      decidedAt: status === 'SUBMITTED' ? null : '2026-11-10T09:00:00Z',
      createdAt: `${achievedOn}T15:00:00Z`,
      version: status === 'SUBMITTED' ? 0 : 1,
    },
  };
}

// ДЕМО: заявки синтетичних студентів 4КІ1 (назви досягнень вигадані)
const claims = createMockStore<StoredClaim[]>(() => {
  const types = catalogue.get().types;
  const [olympiad, conference, sport] = [types[0]!, types[1]!, types[2]!];
  const png = { bytes: base64Bytes(CERTIFICATE_PNG), contentType: 'image/png', fileName: 'dyplom.png' };
  const pdf = { bytes: new TextEncoder().encode(EMPTY_PDF), contentType: 'application/pdf', fileName: 'gramota.pdf' };
  const studentIndex = Math.max(0, members().findIndex((s) => s.id === STUDENT.id));
  return [
    demoClaim('demo-1', studentIndex, olympiad, 'Обласна олімпіада з програмування, ІІ місце (демо)', '2026-11-05', 'SUBMITTED', png),
    demoClaim('demo-2', 2, conference, 'Студентська конференція «Цифрові технології» (демо)', '2026-10-22', 'SUBMITTED', pdf),
    demoClaim('demo-3', 4, sport, 'Міські змагання з волейболу (демо)', '2026-10-14', 'APPROVED', png),
  ].filter((c): c is StoredClaim => c !== null);
});

const forStudent = (claim: StoredClaim): ClaimDto => ({ ...claim.dto, student: null });

function decide(request: Request, id: string | undefined, status: 'APPROVED' | 'REJECTED', note: string | null): Response {
  const claim = claims.get().find((c) => c.dto.id === id);
  const visible = claim && (isAdmin() || mockCuratedGroups().some((g) => g.id === claim.dto.group.id));
  if (!claim || !visible) return notFound('Заявку не знайдено.');
  const ifMatch = request.headers.get('If-Match');
  if (!ifMatch) {
    return problem({ status: 428, slug: 'bad-request', code: 'IF_MATCH_REQUIRED', detail: 'Не вказано версію заявки (заголовок If-Match). Оновіть сторінку та повторіть дію.' });
  }
  const version = Number(ifMatch.replace(/^W\//, '').replace(/"/g, ''));
  if (version !== claim.dto.version) {
    return problem({ status: 409, slug: 'stale-data', code: 'RATING_CLAIM_CHANGED', title: 'Дані змінилися', detail: 'Заявку щойно змінили. Оновіть сторінку та повторіть дію.' });
  }
  if (claim.dto.status !== 'SUBMITTED') {
    return problem({ status: 409, slug: 'conflict', code: 'RATING_CLAIM_ALREADY_DECIDED', title: 'Заявку вже розглянуто', detail: 'Цю заявку вже погоджено або відхилено. Оновіть сторінку.' });
  }
  const trimmed = note?.trim() ? note.trim() : null;
  if (trimmed && trimmed.length > 500) return badRequest('Перевірте поля.', [{ field: 'note', message: 'Коментар — до 500 символів.' }]);
  if (status === 'REJECTED' && !trimmed) return badRequest('Перевірте поля.', [{ field: 'note', message: 'Напишіть, чому заявку відхилено.' }]);
  const decidedBy = isAdmin() ? ADMIN_NAME : (meFor(DEV_ROLES).teacher?.shortName ?? ADMIN_NAME);
  const next: StoredClaim = {
    ...claim,
    dto: { ...claim.dto, status, decisionNote: trimmed, decidedBy, decidedAt: new Date().toISOString(), version: claim.dto.version + 1 },
  };
  claims.update((all) => all.map((c) => (c.dto.id === claim.dto.id ? next : c)));
  return HttpResponse.json(next.dto, { headers: { ETag: `"${next.dto.version}"` } });
}

function evidenceResponse(claim: StoredClaim | undefined): Response {
  if (!claim) return notFound('Заявку не знайдено.');
  if (!claim.file || !claim.dto.evidence) return notFound('До заявки не додано доказу.');
  return new HttpResponse(claim.file.bytes.slice().buffer, {
    headers: {
      'Content-Type': claim.file.contentType,
      'Content-Disposition': `inline; filename="${claim.dto.evidence.fileName}"`,
      'Cache-Control': 'no-store, private',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/** The type from the first bytes, like core's sniffing (the declared type is not trusted). */
function sniff(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-') return 'application/pdf';
  return null;
}

const EXTENSION: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' };

async function submit(request: Request): Promise<Response> {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return badRequest('Очікуємо форму з полями заявки.');
  }
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' ? value.trim() : '';
  };
  const errors: FieldErrorDto[] = [];
  const type = activeTypes().find((t) => t.id === text('typeId'));
  if (!type) errors.push({ field: 'typeId', message: 'Оберіть досягнення зі списку.' });
  const title = text('title');
  if (!title) errors.push({ field: 'title', message: 'Опишіть досягнення.' });
  else if (title.length > 300) errors.push({ field: 'title', message: 'Опис — до 300 символів.' });
  const achievedOn = text('achievedOn');
  const today = todayInKyiv();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(achievedOn)) errors.push({ field: 'achievedOn', message: 'Вкажіть дату досягнення.' });
  else if (compareIsoDates(achievedOn, today) > 0) errors.push({ field: 'achievedOn', message: 'Дата не може бути в майбутньому.' });
  const part = form.get('evidence');
  const file = part instanceof File && part.size > 0 ? part : null;
  if (file && file.size > MAX_EVIDENCE) {
    return problem({ status: 413, slug: 'bad-request', code: 'RATING_EVIDENCE_TOO_LARGE', title: 'Файл завеликий', detail: 'Доказ має бути не більшим за 5 МБ.' });
  }
  if (type?.evidenceRequired && !file) errors.push({ field: 'evidence', message: 'Для цього досягнення потрібне фото або PDF.' });
  if (errors.length > 0) return badRequest('Перевірте поля заявки.', errors);
  const bytes = file ? new Uint8Array(await file.arrayBuffer()) : null;
  const contentType = bytes ? sniff(bytes) : null;
  if (bytes && !contentType) {
    return problem({ status: 422, slug: 'business-rule', code: 'RATING_EVIDENCE_UNSUPPORTED', title: 'Непідтримуваний файл', detail: 'Додайте фото (JPEG чи PNG) або PDF, який відкривається.' });
  }
  const semester = semesterOf(achievedOn);
  if (!semester) {
    return problem({ status: 422, slug: 'business-rule', code: 'RATING_CLAIM_OUTSIDE_SEMESTER', detail: 'Дата досягнення не припадає на жоден семестр. Перевірте дату.' });
  }
  const lastDay = addDays(semester.endsOn, catalogue.get().claimWindowDays);
  if (compareIsoDates(today, lastDay) > 0) {
    const [y, m, d] = lastDay.split('-');
    return problem({
      status: 422,
      slug: 'business-rule',
      code: 'RATING_CLAIM_DEADLINE_PASSED',
      detail: `Заявки за цей семестр приймалися до ${d}.${m}.${y} включно.`,
      extensions: { lastDay },
    });
  }
  const id = crypto.randomUUID();
  const stored: StoredClaim = {
    studentId: STUDENT.id,
    file: bytes && contentType ? { bytes, contentType } : null,
    dto: {
      id,
      status: 'SUBMITTED',
      type: { id: type!.id, name: type!.name },
      points: type!.points,
      title,
      achievedOn,
      semester: { id: semester.id, name: semester.name },
      group: groupRef(GROUP),
      student: (() => {
        const me = members().find((s) => s.id === STUDENT.id);
        const ref = me ? toStudentRef(me) : null;
        return ref ? { id: ref.id, fullName: ref.fullName, shortName: ref.shortName } : { id: STUDENT.id, fullName: 'Демо-студент', shortName: 'Демо-студент' };
      })(),
      evidence: bytes && contentType ? { contentType, fileName: `dokaz.${EXTENSION[contentType]}`, sizeBytes: bytes.length } : null,
      decisionNote: null,
      decidedBy: null,
      decidedAt: null,
      createdAt: new Date().toISOString(),
      version: 0,
    },
  };
  claims.update((all) => [stored, ...all]);
  return HttpResponse.json(forStudent(stored), { status: 201, headers: { ETag: '"0"', Location: `/api/student/me/rating/claims/${id}` } });
}

// ───────────────────────── Forecast ─────────────────────────

interface Book {
  gradebookId: Uuid;
  discipline: DisciplineRef;
  coefficient: number;
  /** Unrounded КП mean or running average; `null` = nothing yet. */
  value: number | null;
  source: DisciplineForecast['source'];
}

/** Deterministic 0..1 from a key (FNV-1a), the same idea as the cabinet mock. */
function chance(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) / 0xffffffff;
}

/** The student's disciplines (subgroup 1 and whole-group pairs of 4КІ1), by name. */
const books: Book[] = (() => {
  const byId = new Map<Uuid, DisciplineRef>();
  for (const lesson of TEMPLATE_LESSONS) {
    if (lesson.group.id !== STUDENT.groupId || (lesson.subgroup !== 0 && lesson.subgroup !== 1)) continue;
    byId.set(lesson.discipline.id, lesson.discipline);
  }
  return [...byId.values()]
    .sort((a, b) => a.name.localeCompare(b.name, 'uk'))
    .map((discipline, index) => {
      const roll = chance(discipline.shortName);
      // ДЕМО: синтетичні середні 3,2…4,9 і два коефіцієнти, відмінні від типового
      const value = Math.round((3.2 + roll * 1.7) * 100) / 100;
      return {
        gradebookId: mockId('student-gradebook', discipline.shortName),
        discipline,
        coefficient: index === 0 ? 1.5 : index === 1 ? 0.5 : 1,
        value,
        source: roll < 0.7 ? 'CONTROL_PERIODS' : 'AVERAGE',
      };
    });
})();

const byGradebook = new Map(books.map((b) => [b.gradebookId, b]));
const roundHalfUp = (value: number) => Math.floor(value + 0.5);

function extrasOf(semesterId: Uuid) {
  const mine = claims.get().filter((c) => c.studentId === STUDENT.id && c.dto.semester.id === semesterId);
  const sum = (status: ClaimStatus) => mine.filter((c) => c.dto.status === status).reduce((acc, c) => acc + c.dto.points, 0);
  return { approved: sum('APPROVED'), pending: sum('SUBMITTED'), pendingCount: mine.filter((c) => c.dto.status === 'SUBMITTED').length };
}

function outcomesOf(simulated: ReadonlyMap<Uuid, number>): RatingOutcome[] {
  return books.map((book) => {
    const tried = simulated.get(book.gradebookId);
    const grade = tried ?? (book.value === null ? null : roundHalfUp(book.value));
    return grade === null
      ? { disciplineId: book.discipline.id, coefficient: book.coefficient, kind: 'MISSING' }
      : { disciplineId: book.discipline.id, coefficient: book.coefficient, kind: 'GRADE', grade, scale: 'FIVE' };
  });
}

function scoreOf(outcomes: readonly RatingOutcome[], extraPoints: number): RatingScore {
  const candidate: RatingCandidate = { studentId: STUDENT.id, funding: 'REGIONAL_ORDER', outcomes, extraPoints };
  return scoreCandidate(DEFAULT_SCHEME, DEFAULT_CONVERSION, candidate);
}

const num = (f: { n: bigint; d: bigint } | null) => (f === null ? null : toNumber(f));

function forecastDto(simulated: ReadonlyMap<Uuid, number>, extraOverride: number | null): ForecastDto {
  const extras = extrasOf(ACTIVE_SEMESTER.id);
  const outcomes = outcomesOf(simulated);
  const score = scoreOf(outcomes, extraOverride ?? extras.approved);
  const today = todayInKyiv();
  const asOf = compareIsoDates(today, ACTIVE_SEMESTER.endsOn) > 0 ? ACTIVE_SEMESTER.endsOn : today;
  return {
    semester: { id: ACTIVE_SEMESTER.id, name: ACTIVE_SEMESTER.name, startsOn: ACTIVE_SEMESTER.startsOn, endsOn: ACTIVE_SEMESTER.endsOn },
    label: LABEL,
    asOf,
    scheme: { academicMax: 90, extraCap: 10, totalCap: 100, decimals: 2 },
    score: {
      average: num(score.average),
      academic: toNumber(score.academic),
      extraRaw: toNumber(score.extraRaw),
      extraApplied: toNumber(score.extraApplied),
      total: toNumber(score.total),
      admitted: score.exclusions.length === 0,
      exclusions: score.exclusions,
    },
    funding: 'REGIONAL_ORDER',
    fundingEligible: true,
    extras,
    disciplines: books.map((book, i) => {
      const term = score.terms[i]!;
      const tried = simulated.has(book.gradebookId);
      return {
        gradebookId: book.gradebookId,
        discipline: book.discipline,
        scale: 'FIVE',
        scaleMin: 1,
        scaleMax: 5,
        source: tried ? 'SIMULATED' : book.value === null ? 'NONE' : book.source,
        value: book.value,
        kind: term.kind,
        grade: term.grade,
        fivePoint: num(term.fivePoint),
        coefficient: book.coefficient,
        weighted: num(term.weighted),
        note: term.note,
      };
    }),
  };
}

/** Port of core `ImprovementPath.find` for five-point gradebooks. */
function shortestPath(simulated: ReadonlyMap<Uuid, number>, extra: number, target: number): PathDto {
  const outcomes = outcomesOf(simulated);
  const steps = new Map<Uuid, PathStep>();
  const record = (index: number, to: number) => {
    const book = books[index]!;
    const from = outcomes[index]!.grade!;
    const earlier = steps.get(book.gradebookId);
    steps.set(book.gradebookId, { gradebookId: book.gradebookId, discipline: book.discipline, scale: 'FIVE', fromGrade: earlier?.fromGrade ?? from, toGrade: to });
    outcomes[index] = { ...outcomes[index]!, grade: to };
  };
  outcomes.forEach((o, i) => {
    if (o.kind === 'GRADE' && toFivePoint(DEFAULT_CONVERSION, 'FIVE', o.grade!) < 3) record(i, 3);
  });
  let score = scoreOf(outcomes, extra);
  let budget = outcomes.length * 5 + 1;
  while (toNumber(score.total) < target && budget-- > 0) {
    let best = -1;
    outcomes.forEach((o, i) => {
      if (o.kind !== 'GRADE' || o.grade! >= 5) return;
      const current = best < 0 ? null : outcomes[best]!;
      if (
        current === null ||
        Number(o.coefficient) > Number(current.coefficient) ||
        (Number(o.coefficient) === Number(current.coefficient) &&
          (o.grade! < current.grade! || (o.grade === current.grade && o.disciplineId < current.disciplineId)))
      ) {
        best = i;
      }
    });
    if (best < 0) break;
    record(best, outcomes[best]!.grade! + 1);
    score = scoreOf(outcomes, extra);
  }
  return {
    target,
    reachable: toNumber(score.total) >= target,
    admitted: score.exclusions.length === 0,
    blockers: score.exclusions.filter((e) => e !== 'UNSATISFACTORY'),
    total: toNumber(score.total),
    steps: [...steps.values()],
  };
}

/** Calls in the current minute (core `SimulationLimiter`: 60 a minute per student). */
const limiter = createMockStore(() => ({ minute: 0, count: 0 }));

function simulate(body: SimulationRequest): Response {
  const minute = Math.floor(Date.now() / 60_000);
  const state = limiter.get();
  const count = state.minute === minute ? state.count + 1 : 1;
  limiter.set({ minute, count });
  if (count > SIMULATIONS_PER_MINUTE) {
    const response = problem({ status: 429, slug: 'too-many-requests', code: 'RATING_SIMULATION_LIMIT', title: 'Забагато запитів', detail: 'Забагато розрахунків поспіль. Зачекайте хвилинку.' });
    response.headers.set('Retry-After', String(60 - Math.floor((Date.now() / 1000) % 60)));
    return response;
  }
  if (body.semesterId && body.semesterId !== ACTIVE_SEMESTER.id) return notFound('Семестр не знайдено.');
  const errors: FieldErrorDto[] = [];
  const grades = body.grades ?? [];
  if (grades.length > 60) errors.push({ field: 'grades', message: 'Не більше 60 оцінок за раз.' });
  const simulated = new Map<Uuid, number>();
  grades.forEach((change, i) => {
    if (!byGradebook.has(change.gradebookId)) errors.push({ field: `grades[${i}].gradebookId`, message: 'Такої дисципліни у вашому прогнозі немає.' });
    else if (!Number.isInteger(change.grade) || change.grade < 1 || change.grade > 5) errors.push({ field: `grades[${i}].grade`, message: 'Оцінка — від 1 до 5.' });
    else simulated.set(change.gradebookId, change.grade);
  });
  if (body.extraPoints !== undefined && (typeof body.extraPoints !== 'number' || body.extraPoints < 0 || body.extraPoints > 1000)) {
    errors.push({ field: 'extraPoints', message: 'Додаткові бали — від 0 до 1000.' });
  }
  if (body.target !== undefined && (typeof body.target !== 'number' || body.target < 0 || body.target > 100)) {
    errors.push({ field: 'target', message: 'Ціль — від 0 до 100 балів.' });
  }
  if (errors.length > 0) return badRequest('Перевірте значення.', errors);
  const extra = body.extraPoints ?? null;
  const forecast = forecastDto(simulated, extra);
  const path = body.target === undefined ? null : shortestPath(simulated, extra ?? forecast.extras.approved, body.target);
  return HttpResponse.json({ forecast, path });
}

// ───────────────────────── Handlers ─────────────────────────

export const handlers = [
  http.get(apiPath('/admin/rating/extra-types'), () => HttpResponse.json(catalogue.get())),

  http.put(apiPath('/admin/rating/extra-types'), async ({ request }) => {
    const body = await readJson<ExtraTypesUpdate>(request);
    if (body.version !== catalogue.get().version) {
      return problem({
        status: 409,
        slug: 'stale-data',
        code: 'RATING_EXTRA_TYPES_CHANGED',
        title: 'Дані змінилися',
        detail: 'Перелік досягнень щойно змінив інший адміністратор. Оновіть сторінку та повторіть дію.',
      });
    }
    const errors = catalogueProblems(body);
    if (errors.length > 0) return badRequest('Перевірте перелік досягнень.', errors);
    return HttpResponse.json(saveCatalogue(body));
  }),

  http.get(apiPath('/student/me/rating'), ({ request }) => {
    const semesterId = new URL(request.url).searchParams.get('semesterId');
    if (semesterId && semesterId !== ACTIVE_SEMESTER.id) return notFound('Семестр не знайдено.');
    return HttpResponse.json(forecastDto(new Map(), null));
  }),

  http.post(apiPath('/student/me/rating/simulate'), async ({ request }) => simulate(await readJson<SimulationRequest>(request))),

  http.get(apiPath('/student/me/rating/extra-types'), () =>
    HttpResponse.json({ claimWindowDays: catalogue.get().claimWindowDays, types: activeTypes() }),
  ),

  http.get(apiPath('/student/me/rating/claims'), () =>
    HttpResponse.json({ items: claims.get().filter((c) => c.studentId === STUDENT.id).map(forStudent) }),
  ),

  http.post(apiPath('/student/me/rating/claims'), ({ request }) => submit(request)),

  http.get(apiPath('/student/me/rating/claims/:id/evidence'), ({ params }) =>
    evidenceResponse(claims.get().find((c) => c.dto.id === params.id && c.studentId === STUDENT.id)),
  ),

  http.get(apiPath('/me/curator/claims'), ({ request }) => {
    const status = new URL(request.url).searchParams.get('status');
    const curated = new Set(mockCuratedGroups().map((g) => g.id));
    const visible = claims
      .get()
      .filter((c) => isAdmin() || curated.has(c.dto.group.id))
      .sort((a, b) => b.dto.createdAt.localeCompare(a.dto.createdAt));
    const items = visible.filter((c) => !status || c.dto.status === status).slice(0, 200).map((c) => c.dto);
    return HttpResponse.json({ items, pending: items.filter((c) => c.status === 'SUBMITTED').length });
  }),

  http.post(apiPath('/me/curator/claims/:id/approve'), async ({ request, params }) => {
    const body = await readJson<{ note?: string | null }>(request).catch(() => ({ note: null }));
    return decide(request, params.id as string, 'APPROVED', body?.note ?? null);
  }),

  http.post(apiPath('/me/curator/claims/:id/reject'), async ({ request, params }) => {
    const body = await readJson<{ note?: string | null }>(request).catch(() => ({ note: null }));
    return decide(request, params.id as string, 'REJECTED', body?.note ?? null);
  }),

  http.get(apiPath('/me/curator/claims/:id/evidence'), ({ params }) => {
    const claim = claims.get().find((c) => c.dto.id === params.id);
    const visible = claim && (isAdmin() || mockCuratedGroups().some((g) => g.id === claim.dto.group.id));
    return evidenceResponse(visible ? claim : undefined);
  }),
];
