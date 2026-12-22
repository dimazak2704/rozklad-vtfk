package ua.vtc.rozklad.core.substitution.internal.stats;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.core.accounting.TeacherActivity;
import ua.vtc.rozklad.core.accounting.TeacherActivityProvider;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.substitution.ChangeRepository;
import ua.vtc.rozklad.core.substitution.internal.support.ChangeLineage;
import ua.vtc.rozklad.core.substitution.internal.support.ReplacedLessons;
import ua.vtc.rozklad.core.timetable.Lesson;
import ua.vtc.rozklad.core.timetable.LessonRepository;

/**
 * Teacher statistics from confirmed and applied changes (DOMAIN §9). A substitution is a change in
 * which the teacher takes a colleague's pair (same or another discipline); a missed pair is an own
 * pair that was given to someone else, moved away or cancelled, also by a block of pairs (each own
 * lesson the block replaces is one missed pair). Moving one's own lesson (SWAP), extra pairs and
 * blocks are not substitutions; «Вичит.» without a replacement is not a miss. Merging subgroups
 * (MERGE_SUBGROUPS) is a missed pair of the absent teacher; the teacher who takes both subgroups
 * teaches one pair, his own, and it is not counted as a substitution. A whole-group pair split into subgroups
 * (REPLACE_DISCIPLINE with a second teacher) is a substitution of each of its two teachers and one missed pair of
 * the original teacher. The reverse, a subgroup pair joined with the other subgroup's pair into one whole-group pair of
 * another discipline (REPLACE_DISCIPLINE with a joined lesson), is a missed pair of both subgroups' teachers and a
 * substitution of the new teacher.
 * <p>
 * A later change may decide about a lesson an earlier change created (an amendment cancels or
 * re-assigns a substitute's pair). Then the earlier substitution did not happen, and the later
 * change takes no own pair from the substitute (the pair belongs to the absent teacher, who is
 * already counted once). A block that takes the substitute's pair does the same. A room change or a
 * move in between keeps the substitute and is looked through; an own pair in another room or pair stays an own pair.
 */
@Service
@Transactional(readOnly = true)
class SubstitutionTeacherActivity implements TeacherActivityProvider {

    private static final Set<ChangeStatus> DONE = EnumSet.of(ChangeStatus.CONFIRMED, ChangeStatus.APPLIED);
    private static final Set<ChangeKind> LOSES_PAIR = EnumSet.of(ChangeKind.REPLACE_TEACHER,
            ChangeKind.REPLACE_DISCIPLINE, ChangeKind.CANCEL, ChangeKind.SWAP, ChangeKind.MERGE_SUBGROUPS);
    private static final Set<ChangeKind> EXTRA_PAIR = EnumSet.of(ChangeKind.ADDITIONAL, ChangeKind.BLOCK);

    private final ChangeRepository changes;
    private final LessonRepository lessons;
    private final ReplacedLessons replacedLessons;

    SubstitutionTeacherActivity(ChangeRepository changes, LessonRepository lessons, ReplacedLessons replacedLessons) {
        this.changes = changes;
        this.lessons = lessons;
        this.replacedLessons = replacedLessons;
    }

    @Override
    public List<TeacherActivity> activityBetween(LocalDate from, LocalDate to) {
        List<Change> done = changes.findAllByDateBetweenAndStatusIn(from, to, DONE);
        ChangeLineage lineage = ChangeLineage.of(done, lessons);
        Set<ChangeLineage.Cover> undone = new HashSet<>();
        Set<UUID> notOwnPair = new HashSet<>();
        Set<UUID> joinedNotOwnPair = new HashSet<>();
        for (Change change : done) {
            if (notOwnPair(change, lineage.sourceOf(change), change.getOrigTeacherId(), undone)) {
                notOwnPair.add(change.getId());
            }
            // a pair joined from both subgroups also takes the other subgroup's lesson
            if (notOwnPair(change, lineage.joinedSourceOf(change), lineage.joinedTeacherOf(change), undone)) {
                joinedNotOwnPair.add(change.getId());
            }
        }

        // before counting: a block may take a substitute's pair, which undoes his substitution
        List<Lesson> taken = ownLessonsTakenByBlocks(done, lineage, undone);

        Map<UUID, Counter> counters = new LinkedHashMap<>();
        for (Change change : done) {
            UUID original = change.getOrigTeacherId();
            // a split into subgroups is one substitution of each of its two teachers
            for (UUID substitute : ChangeLineage.takingOver(change)) {
                if (!undone.contains(new ChangeLineage.Cover(change.getId(), substitute))) {
                    Counter counter = counters.computeIfAbsent(substitute, id -> new Counter());
                    counter.substitutions++;
                    counter.substitutedPairs += change.pairCount();
                }
            }
            // the original teacher keeps the pair when the change gives it (or one of its subgroups) back to him
            if (LOSES_PAIR.contains(change.getKind()) && original != null && !change.assigns(original)
                    && !notOwnPair.contains(change.getId())) {
                counters.computeIfAbsent(original, id -> new Counter()).missedPairs += change.pairCount();
            }
            UUID joined = lineage.joinedTeacherOf(change);
            if (joined != null && !joined.equals(original) && !change.assigns(joined)
                    && !joinedNotOwnPair.contains(change.getId())) {
                counters.computeIfAbsent(joined, id -> new Counter()).missedPairs += change.pairCount();
            }
        }
        for (Lesson lesson : taken) {
            counters.computeIfAbsent(lesson.getTeacherId(), id -> new Counter()).missedPairs++;
        }
        return counters.entrySet().stream()
                .map(entry -> new TeacherActivity(entry.getKey(), entry.getValue().substitutions,
                        entry.getValue().substitutedPairs, entry.getValue().missedPairs))
                .toList();
    }

    /**
     * The lesson a change takes from {@code teacher} came from an earlier change ({@code source}): a substitute's
     * cover, which the change undoes (recorded in {@code undone}), or an extra pair. Then it is not his own pair.
     */
    private static boolean notOwnPair(Change change, Change source, UUID teacher, Set<ChangeLineage.Cover> undone) {
        if (source == null) {
            return false;
        }
        boolean substitute = teacher != null && ChangeLineage.takingOver(source).contains(teacher);
        if (substitute && change.getKind() != ChangeKind.ROOM_CHANGE) {
            undone.add(new ChangeLineage.Cover(source.getId(), teacher));
        }
        return substitute || EXTRA_PAIR.contains(source.getKind());
    }

    /**
     * Own pairs (timetable lessons, also in another room; see {@link #notOwnPair}) that blocks replace, taught by
     * someone else than the block's teacher: the lessons a published block cancelled, or for a confirmed block the
     * lessons of its cohort in its pairs that it will cancel. A lesson another change decides about is
     * counted with that change. A replaced lesson that is a substitute's cover is not his own: the block undoes
     * the substitution (recorded in {@code undone}).
     */
    private List<Lesson> ownLessonsTakenByBlocks(List<Change> done, ChangeLineage lineage,
                                                 Set<ChangeLineage.Cover> undone) {
        List<Change> blocks = done.stream().filter(change -> change.getKind() == ChangeKind.BLOCK).toList();
        if (blocks.isEmpty()) {
            return List.of();
        }
        Map<UUID, List<UUID>> applied = replacedLessons.of(blocks.stream()
                .filter(block -> block.getStatus() == ChangeStatus.APPLIED).map(Change::getId).toList());
        // пару, про яку є окреме рішення (скасування в тому ж розпорядженні), уже враховано
        Set<UUID> decidedElsewhere = done.stream().filter(change -> change.getKind() != ChangeKind.BLOCK)
                .flatMap(change -> Stream.of(change.getOriginalLessonId(), change.getSwapLessonId()))
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        List<Lesson> taken = new ArrayList<>();
        for (Change block : blocks) {
            List<Lesson> replaced = block.getStatus() == ChangeStatus.APPLIED
                    ? lessons.findAllById(applied.getOrDefault(block.getId(), List.of()))
                    : lessons.findAllByGroupIdAndDateBetweenOrderByDateAscPairNumberAsc(block.getGroupId(),
                                    block.getDate(), block.getDate()).stream()
                            .filter(Lesson::isScheduled)
                            .filter(lesson -> block.coversPair(lesson.getPairNumber()))
                            .filter(lesson -> block.getSubgroupNumber() == 0 || lesson.getSubgroupNumber() == 0
                                    || block.getSubgroupNumber() == lesson.getSubgroupNumber())
                            .toList();
            for (Lesson lesson : replaced) {
                // питаємо про кожну пару: пара замінника ще й скасовує його заміну
                boolean own = !notOwnPair(block, lineage.sourceOf(lesson), lesson.getTeacherId(), undone);
                if (own && lesson.getTeacherId() != null && !decidedElsewhere.contains(lesson.getId())
                        && !lesson.getTeacherId().equals(block.getNewTeacherId())) {
                    taken.add(lesson);
                }
            }
        }
        return taken;
    }

    private static final class Counter {
        private int substitutions;
        private int substitutedPairs;
        private int missedPairs;
    }
}
