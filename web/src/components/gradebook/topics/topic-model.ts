/**
 * Чиста логіка плану тем (J-02): тексти прогресу й рядків, чернетка плану (додати, змінити, перемістити,
 * видалити), запит PUT з чернетки, групування підказок для панелі «Теми пар».
 */
import type {
  TopicItemDto,
  TopicItemRequest,
  TopicKind,
  TopicPlanDto,
  TopicProgressDto,
  TopicSuggestionDto,
} from '@/api/topics';
import type { GradebookColumnDto, GradebookLessonLogDto, IsoDate, Uuid } from '@/api/types';
import { compareIsoDates } from '@/lib/date';
import { plural } from '@/lib/labels';

export const TOPIC_KIND_LABEL: Readonly<Record<TopicKind, string>> = {
  LECTURE: 'Лекція',
  PRACTICE: 'Практичне',
  LAB: 'Лабораторна',
  SEMINAR: 'Семінар',
  OTHER: 'Інше',
};

export const TOPIC_KINDS: readonly TopicKind[] = ['LECTURE', 'PRACTICE', 'LAB', 'SEMINAR', 'OTHER'];

export const hoursLabel = (hours: number) => `${hours} ${plural(hours, ['година', 'години', 'годин'])}`;
export const pairsLabel = (pairs: number) => `${pairs} ${plural(pairs, ['пара', 'пари', 'пар'])}`;

/**
 * «Пройдено 18 з 32 тем · відставання 2 пари». Без тем — null (план порожній, речення нічого не скаже);
 * без відставання друга частина зникає, а не пише «0 пар».
 */
export function progressSentence(progress: TopicProgressDto): string | null {
  if (progress.topics === 0) return null;
  const head = `Пройдено ${progress.coveredTopics} з ${progress.topics} ${plural(progress.topics, ['теми', 'тем', 'тем'])}`;
  return progress.lagPairs > 0 ? `${head} · відставання ${pairsLabel(progress.lagPairs)}` : head;
}

/** Частка пройдених тем для тонкої смуги під реченням (0..1). */
export function progressShare(progress: TopicProgressDto): number {
  return progress.topics === 0 ? 0 : Math.min(1, progress.coveredTopics / progress.topics);
}

/** Стан теми одним словом: пройдено повністю, частково («1 з 2 пар») чи ще ні (null — нічого не писати). */
export function coverageText(item: Pick<TopicItemDto, 'pairs' | 'coveredPairs'>): string | null {
  if (item.coveredPairs <= 0) return null;
  if (item.coveredPairs >= item.pairs) return 'пройдено';
  return `пройдено ${item.coveredPairs} з ${pairsLabel(item.pairs)}`;
}

/** Підпис теми: «Лекція · 4 години · 2 пари». */
export function topicCaption(item: Pick<TopicItemDto, 'kind' | 'hours' | 'pairs'>): string {
  const parts = [TOPIC_KIND_LABEL[item.kind], hoursLabel(item.hours)];
  if (item.pairs > 1) parts.push(pairsLabel(item.pairs));
  // «2 пари» не розривається між рядками на вузькому телефоні
  return parts.map((part) => part.replace(/^(\d+) /, '$1\u00a0')).join(' · ');
}

// ───────────────────────── Чернетка плану ─────────────────────────

/**
 * Тема чернетки: `id` — теми, яка вже є в плані (null — нова), `key` — сталий ключ для списку й перетягування,
 * `pairs`/`coveredPairs` — з останнього читання (у нової теми рахуємо пари самі, пройдено — 0).
 */
export interface DraftTopic {
  key: string;
  id: Uuid | null;
  section: string | null;
  title: string;
  kind: TopicKind;
  hours: number;
  pairs: number;
  coveredPairs: number;
}

export interface TopicFields {
  section: string | null;
  title: string;
  kind: TopicKind;
  hours: number;
}

/** Пари теми, як у core (`TopicSuggester.parts`): ceil(годин / годин у парі), щонайменше одна. */
export function pairsFor(hours: number, hoursPerPair: number): number {
  const perPair = Math.max(1, hoursPerPair);
  return Math.max(1, Math.ceil(hours / perPair));
}

export function draftOf(plan: Pick<TopicPlanDto, 'items'>): DraftTopic[] {
  return [...plan.items]
    .sort((a, b) => a.position - b.position)
    .map((item) => ({
      key: item.id,
      id: item.id,
      section: item.section,
      title: item.title,
      kind: item.kind,
      hours: item.hours,
      pairs: item.pairs,
      coveredPairs: item.coveredPairs,
    }));
}

let newKeySeq = 0;
/** Ключ нової теми (лише для списку; на сервер не йде). */
export function newTopicKey(): string {
  newKeySeq += 1;
  return `new-${newKeySeq}`;
}

const cleanSection = (section: string | null | undefined) => section?.trim() || null;

export function addTopic(draft: readonly DraftTopic[], fields: TopicFields, hoursPerPair: number, at = draft.length): DraftTopic[] {
  const topic: DraftTopic = {
    key: newTopicKey(),
    id: null,
    section: cleanSection(fields.section),
    title: fields.title.trim(),
    kind: fields.kind,
    hours: fields.hours,
    pairs: pairsFor(fields.hours, hoursPerPair),
    coveredPairs: 0,
  };
  const next = [...draft];
  next.splice(Math.max(0, Math.min(at, next.length)), 0, topic);
  return next;
}

export function updateTopic(draft: readonly DraftTopic[], key: string, fields: TopicFields, hoursPerPair: number): DraftTopic[] {
  return draft.map((topic) =>
    topic.key === key
      ? {
          ...topic,
          section: cleanSection(fields.section),
          title: fields.title.trim(),
          kind: fields.kind,
          hours: fields.hours,
          pairs: pairsFor(fields.hours, hoursPerPair),
          coveredPairs: Math.min(topic.coveredPairs, pairsFor(fields.hours, hoursPerPair)),
        }
      : topic,
  );
}

export function removeTopic(draft: readonly DraftTopic[], key: string): DraftTopic[] {
  return draft.filter((topic) => topic.key !== key);
}

/** Перемістити тему з `from` на `to` (індекси); поза межами — без змін. */
export function moveTopic<T>(draft: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= draft.length || to >= draft.length) return [...draft];
  const next = [...draft];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved as T);
  return next;
}

/** Тіло PUT: увесь план по порядку, з id наявних тем. */
export function planRequestItems(draft: readonly DraftTopic[]): TopicItemRequest[] {
  return draft.map((topic) => ({ id: topic.id, section: topic.section, title: topic.title, kind: topic.kind, hours: topic.hours }));
}

/** Чи чернетка відрізняється від збереженого плану (порядок, поля, додані й видалені теми). */
export function isDirty(draft: readonly DraftTopic[], plan: Pick<TopicPlanDto, 'items'>): boolean {
  const saved = draftOf(plan);
  if (saved.length !== draft.length) return true;
  return draft.some((topic, index) => {
    const other = saved[index];
    return (
      !other ||
      other.id !== topic.id ||
      other.section !== topic.section ||
      other.title !== topic.title ||
      other.kind !== topic.kind ||
      other.hours !== topic.hours
    );
  });
}

/** Що змінено в чернетці одним реченням для панелі збереження: «Не збережено: додано 2, змінено порядок чи теми.» */
export function draftSummary(draft: readonly DraftTopic[], plan: Pick<TopicPlanDto, 'items'>): string {
  const keptIds = new Set(draft.flatMap((topic) => (topic.id ? [topic.id] : [])));
  const added = draft.filter((topic) => topic.id === null).length;
  const removed = plan.items.filter((item) => !keptIds.has(item.id)).length;
  const kept = draft.filter((topic) => topic.id !== null);
  const changed = isDirty(kept, { items: plan.items.filter((item) => keptIds.has(item.id)) });
  const parts: string[] = [];
  if (added > 0) parts.push(`додано ${added}`);
  if (removed > 0) parts.push(`видалено ${removed}`);
  if (changed) parts.push('змінено порядок чи теми');
  return parts.length > 0 ? `Не збережено: ${parts.join(', ')}.` : 'Не збережено.';
}

/**
 * Розділи для показу: тема починає новий розділ, коли її розділ не такий, як у попередньої. Повертає назву
 * розділу перед темою або null (той самий розділ чи тема без розділу після теми без розділу).
 */
export function sectionBefore(draft: readonly Pick<DraftTopic, 'section'>[], index: number): string | null {
  const section = draft[index]?.section ?? null;
  if (!section) return null;
  const previous = index > 0 ? (draft[index - 1]?.section ?? null) : null;
  return previous === section ? null : section;
}

// ───────────────────────── Панель «Теми пар» ─────────────────────────

/** Пара в панелі: її стовпець, записана тема (може не бути) і підказка плану (може не бути). */
export interface LessonLogRow {
  column: GradebookColumnDto;
  topic: string | null;
  log: GradebookLessonLogDto | undefined;
  suggestion: TopicSuggestionDto | undefined;
}

export interface LessonLogGroups {
  /** Пари до сьогодні включно без теми, для яких план має тему (від найдавнішої). */
  due: LessonLogRow[];
  /** Майбутні пари з темою-привидом (найближчі спершу). */
  upcoming: LessonLogRow[];
  /** Пари з записаною темою (найновіші спершу). */
  written: LessonLogRow[];
  /** Пари до сьогодні без теми, для яких план уже не має теми. */
  bare: LessonLogRow[];
}

const byDatePair = (a: GradebookColumnDto, b: GradebookColumnDto) =>
  compareIsoDates(a.date, b.date) || (a.pair ?? 0) - (b.pair ?? 0) || a.subgroupNumber - b.subgroupNumber;

/**
 * Пари журналу для панелі: лише стовпці пар (LESSON), що відбулися чи відбудуться (без скасованих ORPHANED);
 * приховані — лише якщо мають тему. Тема з журналу важливіша за підказку (підказки для пар з темою не буває,
 * але кеш підказок може відставати від журналу на один запит).
 */
export function lessonLogGroups(
  columns: readonly GradebookColumnDto[],
  logs: readonly GradebookLessonLogDto[],
  suggestions: readonly TopicSuggestionDto[],
  today: IsoDate,
): LessonLogGroups {
  const logOf = new Map(logs.map((log) => [log.columnId, log]));
  const suggestionOf = new Map(suggestions.map((s) => [s.columnId, s]));
  const groups: LessonLogGroups = { due: [], upcoming: [], written: [], bare: [] };
  const lessons = columns.filter((c) => c.kind === 'LESSON' && c.state !== 'ORPHANED').sort(byDatePair);
  for (const column of lessons) {
    const log = logOf.get(column.id);
    const topic = log?.topic?.trim() || null;
    if (column.state === 'HIDDEN' && !topic) continue;
    const suggestion = topic ? undefined : suggestionOf.get(column.id);
    const row: LessonLogRow = { column, topic, log, suggestion };
    const past = compareIsoDates(column.date, today) <= 0;
    if (topic) groups.written.push(row);
    else if (suggestion) (past ? groups.due : groups.upcoming).push(row);
    else if (past) groups.bare.push(row);
  }
  groups.written.reverse();
  return groups;
}

/** Підгрупа пари словом: «уся група» не пишемо, «1 п/г» — так. */
export const subgroupShort = (subgroup: number) => (subgroup > 0 ? `${subgroup} п/г` : null);

/** Частина багатопарної теми: «ч. 1/2» (одна пара — нічого). */
export const partText = (suggestion: Pick<TopicSuggestionDto, 'part' | 'parts'>) =>
  suggestion.parts > 1 ? `ч. ${suggestion.part}/${suggestion.parts}` : null;
