/**
 * Одна пара — один рядок сторінки «Заміни», скільки б разів її не виправляли (core: `CorrectedPairs`). Розпорядження
 * друкує кожен крок («СП → КМ», потім «КМ → СТП»), а сайт каже, що буде насправді: перше рішення називає пару за
 * розкладом, останнє — що з нею стало. Перестановка — крок двох пар: тієї, яку вона займає, і тієї, яку звільняє.
 * Блок, поділ і обʼєднання підгруп не згортаємо, але пари, які забрав пізніший блок, показує лише його рядок, а
 * обʼєднання, чию спільну пару потім скасували чи віддали іншому і не повернули, рядка не має.
 */
import type { ChangeDto, Uuid } from '@/api/types';
import { changePairNumbers } from '@/lib/change-pairs';
import { mockId } from '../../ids';

const OF_ONE_LESSON: ReadonlySet<ChangeDto['kind']> = new Set<ChangeDto['kind']>([
  'REPLACE_TEACHER',
  'REPLACE_DISCIPLINE',
  'DISCIPLINE_FINISHED',
  'CANCEL',
  'ADDITIONAL',
  'ROOM_CHANGE',
  'SWAP',
]);

const NOTHING: ChangeDto['new'] = { discipline: null, teacher: null, room: null };

/** Рішення про одну пару в порядку, в якому їх прийняли; `madeAt` — місце останнього серед змін дня. */
interface Chain {
  steps: ChangeDto[];
  madeAt: number;
}

function isAboutOneLesson(change: ChangeDto): boolean {
  return OF_ONE_LESSON.has(change.kind) && !change.joinLessonId && (change.pairTo ?? change.pairFrom) === change.pairFrom;
}

function isCancelled(change: ChangeDto): boolean {
  return change.kind === 'CANCEL' || (change.kind === 'DISCIPLINE_FINISHED' && !change.new.discipline);
}

/** Розпорядження друкує перестановку двома рядками: пара, яку вона займає, і «Пари не буде» там, звідки пару забрали. */
function printedSteps(change: ChangeDto): ChangeDto[] {
  if (change.kind !== 'SWAP' || !change.swapFromPair) return [change];
  const left: ChangeDto = {
    ...change,
    kind: 'CANCEL',
    pairFrom: change.swapFromPair,
    pairTo: change.swapFromPair,
    originalLessonId: change.swapLessonId,
    original: { ...change.new, room: null },
    new: NOTHING,
    printedReason: null,
  };
  return [change, left];
}

/** Останнє рішення про саме заняття, а не лише про аудиторію. */
function lessonStep(steps: readonly ChangeDto[]): ChangeDto | undefined {
  return steps.findLast((step) => step.kind !== 'ROOM_CHANGE') ?? steps.at(-1);
}

/** Кілька рішень про ту саму пару — як одне, проти розкладу; null — усе стало, як у розкладі. */
function lastState(steps: readonly ChangeDto[]): ChangeDto | null {
  const [first] = steps;
  const last = steps.at(-1);
  const content = lessonStep(steps);
  if (!first || !last || !content || first === last) return first ?? null;
  const additional = first.kind === 'ADDITIONAL';
  if (isCancelled(last)) return additional ? last : { ...last, original: first.original };
  const { original } = first;
  const after = {
    discipline: content.new.discipline ?? content.original.discipline ?? null,
    teacher: content.new.teacher ?? content.original.teacher ?? null,
    room: last.new.room ?? last.original.room ?? null,
  };
  const ofTheTimetable =
    !additional && !content.secondSubgroup && after.discipline?.id === original.discipline?.id && after.teacher?.id === original.teacher?.id;
  if (ofTheTimetable) {
    if (after.room?.id === original.room?.id) return null;
    // хто б не повернув пару її викладачу, від розкладу відрізняється лише аудиторія
    return { ...last, kind: 'ROOM_CHANGE', original, new: { ...NOTHING, room: after.room }, printedReason: null };
  }
  return {
    ...content,
    kind: additional ? 'ADDITIONAL' : content.kind,
    original,
    printedReason: additional ? first.printedReason : content.printedReason,
    new: { ...content.new, ...after },
  };
}

/** Пара, що стоїть у розкладі дня після всіх рішень. */
interface Standing {
  id: Uuid;
  groupId: Uuid;
  pair: number;
  subgroup: number;
  disciplineId: Uuid | undefined;
}

/** Пари, які поставили рішення й ніхто потім не забрав. Id — ті самі, що дає розклад (`change-effects`). */
function standingPairs(changes: readonly ChangeDto[]): Standing[] {
  let standing: Standing[] = [];
  for (const change of changes) {
    const pairs = changePairNumbers(change);
    const taken = new Set([change.originalLessonId, change.swapLessonId, change.joinLessonId]);
    const byBlock = (lesson: Standing) =>
      change.kind === 'BLOCK' &&
      lesson.groupId === change.group.id &&
      pairs.includes(lesson.pair) &&
      (change.subgroup === 0 || lesson.subgroup === 0 || lesson.subgroup === change.subgroup);
    standing = standing.filter((lesson) => !taken.has(lesson.id) && !byBlock(lesson));
    if (isCancelled(change)) continue;
    const key = `change:${change.id}`;
    const placed = { groupId: change.group.id, disciplineId: (change.new.discipline ?? change.original.discipline)?.id };
    if (change.secondSubgroup) {
      for (const subgroup of [1, 2]) standing.push({ ...placed, id: mockId('lesson', `${key}:${subgroup}`), pair: change.pairFrom, subgroup });
      continue;
    }
    const subgroup = change.kind === 'MERGE_SUBGROUPS' || change.joinLessonId ? 0 : change.subgroup;
    for (const pair of pairs) standing.push({ ...placed, id: mockId('lesson', pair === change.pairFrom ? key : `${key}:${pair}`), pair, subgroup });
  }
  return standing;
}

/** Пара дисципліни в певному місці: скасована чи додана рішенням, і для кого вона. */
interface Decided {
  state: ChangeDto;
  madeAt: number;
  disciplineId: Uuid | undefined;
}

const subgroupsOf = (change: ChangeDto): readonly number[] => (change.subgroup === 0 ? [1, 2] : [change.subgroup]);

/** Цю дисципліну рішення повернуло підгрупі, і пара відбудеться. */
function isBack({ state, disciplineId }: Decided, subgroup: number, standing: readonly Standing[]): boolean {
  return standing.some(
    (lesson) =>
      lesson.groupId === state.group.id &&
      lesson.pair === state.pairFrom &&
      lesson.disciplineId === disciplineId &&
      (lesson.subgroup === 0 || lesson.subgroup === subgroup),
  );
}

function isAbout(cancelled: Decided, other: Decided, subgroup: number): boolean {
  return isSameSlot(cancelled.state, other.state) && cancelled.disciplineId === other.disciplineId && subgroupsOf(cancelled.state).includes(subgroup);
}

/** Скасування, про які сторінка має сказати: решті дисципліну повернули або про неї каже пізніше скасування. */
function cancellationsInForce(cancelled: readonly Decided[], standing: readonly Standing[]): Decided[] {
  const kept: Decided[] = [];
  for (const one of [...cancelled].sort((a, b) => b.madeAt - a.madeAt)) {
    const isSaid = (subgroup: number) => isBack(one, subgroup, standing) || kept.some((later) => isAbout(later, one, subgroup));
    if (!subgroupsOf(one.state).every(isSaid)) kept.push(one);
  }
  return kept;
}

function isSameSlot(one: ChangeDto, other: ChangeDto): boolean {
  return one.group.id === other.group.id && one.pairFrom === other.pairFrom;
}

/** Рядок без пар, які забрав пізніший блок: той самий, жодного або по одному на кожен відрізок решти пар. */
function outsideLaterBlocks(change: ChangeDto, laterBlocks: readonly ChangeDto[]): ChangeDto[] {
  // скасована пара нічого в розклад не поставила — забирати нема чого
  if (isCancelled(change)) return [change];
  // обʼєднання підгруп ставить пару всієї групи, поділ — по парі кожній підгрупі
  const cohorts = change.secondSubgroup ? [1, 2] : [change.kind === 'MERGE_SUBGROUPS' ? 0 : change.subgroup];
  const isTaken = (pair: number) =>
    cohorts.every((cohort) =>
      laterBlocks.some(
        (block) =>
          block.group.id === change.group.id &&
          changePairNumbers(block).includes(pair) &&
          (block.subgroup === 0 || cohort === 0 || block.subgroup === cohort),
      ),
    );
  const pairs = changePairNumbers(change);
  const left = pairs.filter((pair) => !isTaken(pair));
  if (left.length === pairs.length) return [change];
  const runs: ChangeDto[] = [];
  for (const pair of left) {
    const run = runs.at(-1);
    if (run?.pairTo === pair - 1) run.pairTo = pair;
    else runs.push({ ...change, pairFrom: pair, pairTo: pair });
  }
  return runs;
}

/** Зміни дати в порядку створення → по одній на пару. */
export function lastStates(changes: readonly ChangeDto[]): ChangeDto[] {
  const placedBy = new Map<Uuid, Chain>();
  const chains: Chain[] = [];
  changes.forEach((change, madeAt) => {
    for (const step of printedSteps(change)) {
      const followed = isAboutOneLesson(step);
      let chain = followed && step.originalLessonId ? placedBy.get(step.originalLessonId) : undefined;
      if (!chain) {
        chain = { steps: [], madeAt };
        chains.push(chain);
      }
      chain.steps.push(step);
      chain.madeAt = madeAt;
      if (followed && !isCancelled(step)) placedBy.set(mockId('lesson', `change:${step.id}`), chain);
    }
  });
  const single = chains.filter((chain) => chain.steps.every(isAboutOneLesson));
  // спільна пара підгруп, про яку врешті вирішили інакше (нова аудиторія обʼєднання не скасовує, повернута пара — теж)
  const decidedAgain = new Set(
    single
      .filter((chain) => {
        const state = lastState(chain.steps);
        return state !== null && state.kind !== 'ROOM_CHANGE';
      })
      .map((chain) => chain.steps[0]?.originalLessonId),
  );
  const standing = standingPairs(changes);
  const decided = new Map<Chain, Decided>();
  for (const chain of single) {
    const state = lastState(chain.steps);
    if (!state || !(isCancelled(state) || state.kind === 'ADDITIONAL')) continue;
    const discipline = isCancelled(state) ? state.original.discipline : (state.new.discipline ?? state.original.discipline);
    decided.set(chain, { state, madeAt: chain.madeAt, disciplineId: discipline?.id });
  }
  const inForce = cancellationsInForce(
    [...decided.values()].filter(({ state }) => isCancelled(state)),
    standing,
  );
  // додана пара, якої вже ні в кого немає: про неї каже рядок скасування
  const isGone = (added: Decided) =>
    subgroupsOf(added.state).every((subgroup) => !isBack(added, subgroup, standing) && inForce.some((off) => isAbout(off, added, subgroup)));
  return chains.flatMap((chain) => {
    const state = lastState(chain.steps);
    if (!state) return [];
    if (state.kind === 'MERGE_SUBGROUPS' && decidedAgain.has(mockId('lesson', `change:${state.id}`))) return [];
    const known = decided.get(chain);
    if (known && (isCancelled(state) ? !inForce.includes(known) : isGone(known))) return [];
    return outsideLaterBlocks(
      state,
      changes.slice(chain.madeAt + 1).filter((change) => change.kind === 'BLOCK'),
    );
  });
}
