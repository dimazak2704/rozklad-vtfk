package ua.vtc.rozklad.core.timetable.internal.schedule;

import java.time.LocalTime;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.Parity;
import ua.vtc.rozklad.core.calendar.BellTimes;
import ua.vtc.rozklad.core.shared.domain.ReasonCode;
import ua.vtc.rozklad.core.timetable.LessonOrigin;
import ua.vtc.rozklad.core.timetable.LessonView;
import ua.vtc.rozklad.core.timetable.LessonViewKind;

/**
 * Turns joined lesson rows into {@link LessonView}s: the kind comes from the origin and the kind of
 * the change, {@code original} from the change row, {@code reasonText} is the public short reason
 * of the order. A lesson that corrections changed again is compared with the lesson the chain began with: that is
 * what the reader knows from the timetable, and a lesson that got everything back is an ordinary one. A correction of
 * the room alone keeps what the lesson was before it: a substitution with its reason, a moved pair, an additional one
 * or a block.
 *
 * <p>A cancelled lesson whose replacement (the lesson its change created) is in the same view is hidden: the
 * replacement already shows it as the original, and when a correction later cancelled the replacement, the cancelled
 * replacement stands for the pair (one row per pair). A cancelled lesson that is given back later is hidden next to
 * the one that takes place, and a pair cancelled several times is one row, the last. A block of pairs hides the
 * cancelled lessons of its cohort in its pairs the same way; it is one lesson per pair, each with the bell times of
 * its own pair.
 */
final class LessonViewAssembler {

    private LessonViewAssembler() {
    }

    /** Views of one date's rows in pair order; {@code hideReplaced} removes replaced cancelled originals. */
    static List<LessonView> assemble(List<LessonRow> rows, BellTimes bells, boolean hideReplaced) {
        Set<UUID> takingPlace = rows.stream()
                .filter(LessonRow::scheduled)
                .flatMap(row -> Stream.of(row.changeId(), row.createdBy(),
                        row.decision() == null ? null : row.decision().id()))
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        List<LessonRow> shown = rows.stream()
                .filter(row -> !hideReplaced || row.scheduled()
                        || !(replaced(row, takingPlace, rows) || givenBack(row, rows) || underBlock(row, rows)))
                .toList();
        return shown.stream()
                .filter(row -> !hideReplaced || row.scheduled() || !cancelledLater(row, shown))
                .map(row -> view(row, bells))
                .toList();
    }

    /**
     * A block of pairs takes the whole pair of its cohort: a lesson cancelled in that pair (by the
     * block or by another change of the same order) is not shown next to it.
     */
    private static boolean underBlock(LessonRow row, List<LessonRow> rows) {
        return rows.stream().anyMatch(block -> block.scheduled() && ofBlock(block)
                && samePair(block, row)
                && (block.subgroup() == 0 || row.subgroup() == 0 || block.subgroup() == row.subgroup()));
    }

    private static boolean ofBlock(LessonRow row) {
        return row.origin() == LessonOrigin.BLOCK
                || row.start() != null && row.start().origin() == LessonOrigin.BLOCK;
    }

    /**
     * The same discipline takes place in the same pair for the same students after all: the pair came back as an
     * additional one, or later corrections returned it to the teacher whose day this is. A pair of the whole group also
     * gives way to the later ones of each subgroup, whatever became of them. A teacher who did not get any of it back
     * still sees that the pair is off.
     */
    private static boolean givenBack(LessonRow row, List<LessonRow> rows) {
        List<LessonRow> others = rows.stream()
                .filter(other -> samePair(other, row) && other.discipline().id().equals(row.discipline().id()))
                .toList();
        return others.stream().anyMatch(other -> other.scheduled()
                        && (other.subgroup() == 0 || other.subgroup() == row.subgroup()))
                || row.laterInSubgroups() && others.stream().anyMatch(other -> other.subgroup() != 0
                        && (other.scheduled() || other.id().compareTo(row.id()) > 0));
    }

    /**
     * The same pair was cancelled once more: it came back in between, but its lesson was cancelled too, or belongs to
     * another teacher and is not in this view. The later lesson has the greater id ({@code Ids}: time-ordered): it
     * could be created only when the earlier one was off.
     */
    private static boolean cancelledLater(LessonRow row, List<LessonRow> rows) {
        return rows.stream().anyMatch(other -> !other.scheduled() && samePair(other, row)
                && other.discipline().id().equals(row.discipline().id()) && other.subgroup() == row.subgroup()
                && other.id().compareTo(row.id()) > 0);
    }

    /**
     * The change that cancelled the row put another lesson into the view: one that takes place, or one cancelled
     * later that stands for the pair (a lesson moved from its own pair keeps its row there).
     */
    private static boolean replaced(LessonRow row, Set<UUID> takingPlace, List<LessonRow> rows) {
        UUID cancelledBy = row.changeId();
        return cancelledBy != null && (takingPlace.contains(cancelledBy)
                || (!cancelledBy.equals(row.createdBy()) && rows.stream()
                        .anyMatch(other -> cancelledBy.equals(other.createdBy()) && other.pair() == row.pair())));
    }

    private static boolean samePair(LessonRow row, LessonRow other) {
        return row.pair() == other.pair() && row.group().id().equals(other.group().id());
    }

    static LessonView view(LessonRow row, BellTimes bells) {
        LessonViewKind kind = kind(row);
        int weekday = row.date().getDayOfWeek().getValue();
        Optional<BellTimes.Slot> slot = bells.slot(weekday, row.pair());
        LocalTime startsAt = slot.map(BellTimes.Slot::startsAt).orElse(null);
        LocalTime endsAt = slot.map(BellTimes.Slot::endsAt).orElse(null);
        return new LessonView(row.id(), row.pair(), startsAt, endsAt, row.discipline(), row.teacher(), row.room(),
                row.group(), row.subgroup(), parity(row), kind, row.online(), original(row, kind),
                reason(row, kind), row.changeId(), mergedSubgroups(row, kind));
    }

    /**
     * One lesson for both subgroups; its kind says only that it is a substitution. It stays theirs with another teacher
     * or room, but not with another discipline.
     */
    private static Boolean mergedSubgroups(LessonRow row, LessonViewKind kind) {
        boolean merged = kind == LessonViewKind.SUBSTITUTED && row.decision() != null
                && ("MERGE_SUBGROUPS".equals(row.decision().kind())
                        || row.start() != null && row.start().merged() && row.subgroup() == 0
                                && Objects.equals(row.discipline(), row.start().discipline()));
        return merged ? true : null;
    }

    /**
     * Parity of the template row behind a base-timetable lesson (cancelled ones included); a lesson a
     * change, an additional pair or a block created happens once and has none.
     */
    private static Parity parity(LessonRow row) {
        return row.origin() == LessonOrigin.TEMPLATE ? row.templateParity() : null;
    }

    static LessonViewKind kind(LessonRow row) {
        if (!row.scheduled()) {
            return LessonViewKind.CANCELLED;
        }
        if (row.origin() == LessonOrigin.ADDITIONAL) {
            return LessonViewKind.ADDITIONAL;
        }
        if (row.origin() == LessonOrigin.BLOCK) {
            return LessonViewKind.BLOCK;
        }
        if (row.change() == null) {
            return row.origin() == LessonOrigin.CHANGE ? LessonViewKind.SUBSTITUTED : LessonViewKind.REGULAR;
        }
        String decision = row.decision().kind();
        if (row.start() != null && !"SWAP".equals(decision)) {
            return corrected(row, row.start());
        }
        return switch (decision) {
            case "REPLACE_TEACHER", "REPLACE_DISCIPLINE", "DISCIPLINE_FINISHED", "MERGE_SUBGROUPS" ->
                    LessonViewKind.SUBSTITUTED;
            case "SWAP" -> LessonViewKind.MOVED;
            case "ROOM_CHANGE" -> LessonViewKind.ROOM_CHANGED;
            case "ADDITIONAL" -> LessonViewKind.ADDITIONAL;
            case "BLOCK" -> LessonViewKind.BLOCK;
            default -> row.origin() == LessonOrigin.CHANGE ? LessonViewKind.SUBSTITUTED : LessonViewKind.REGULAR;
        };
    }

    /**
     * What a lesson with several changes is for the reader. The last change does not tell: it may have moved a
     * substitution to another room, or returned the lesson to its teacher.
     */
    private static LessonViewKind corrected(LessonRow row, LessonRow.Start start) {
        boolean sameLesson = row.subgroup() == start.subgroup()
                && Objects.equals(row.discipline(), start.discipline())
                && Objects.equals(row.teacher(), start.teacher());
        if (!sameLesson) {
            return LessonViewKind.SUBSTITUTED;
        }
        return switch (start.origin()) {
            case ADDITIONAL -> LessonViewKind.ADDITIONAL;
            case BLOCK -> LessonViewKind.BLOCK;
            case TEMPLATE, CHANGE -> Objects.equals(row.room(), start.room())
                    ? LessonViewKind.REGULAR : LessonViewKind.ROOM_CHANGED;
        };
    }

    /** The printed reason; an ordinary, additional or block lesson and one in another room have none, as in orders. */
    private static String reason(LessonRow row, LessonViewKind kind) {
        LessonRow.Change change = row.decision();
        if (change == null || (kind != LessonViewKind.SUBSTITUTED && kind != LessonViewKind.MOVED
                && kind != LessonViewKind.CANCELLED)) {
            return null;
        }
        return ReasonCode.printed(ChangeKind.valueOf(change.kind()),
                change.reasonCode() == null ? null : ReasonCode.valueOf(change.reasonCode()), change.reasonText());
    }

    private static LessonView.Original original(LessonRow row, LessonViewKind kind) {
        if (row.change() == null || (kind != LessonViewKind.SUBSTITUTED && kind != LessonViewKind.MOVED
                && kind != LessonViewKind.ROOM_CHANGED)) {
            return null;
        }
        Integer pair = movedFrom(row);
        LessonRow.Start start = row.start();
        if (start != null) {
            return new LessonView.Original(start.discipline(), start.teacher(), start.room(), pair);
        }
        LessonRow.Change change = row.change();
        if (change.originalDiscipline() == null && change.originalTeacher() == null && change.originalRoom() == null
                && pair == null) {
            return null;
        }
        return new LessonView.Original(change.originalDiscipline(), change.originalTeacher(), change.originalRoom(),
                pair);
    }

    /**
     * Pair the lesson came from: for a SWAP the pair of the moved lesson, else the original lesson's
     * pair, else the other end of the change's pair range.
     */
    private static Integer movedFrom(LessonRow row) {
        LessonRow.Change change = row.decision();
        if (change.swapPair() != null) {
            return change.swapPair() != row.pair() ? change.swapPair() : null;
        }
        if (change.originalPair() != null) {
            return change.originalPair() != row.pair() ? change.originalPair() : null;
        }
        if (change.pairFrom() != row.pair()) {
            return change.pairFrom();
        }
        return change.pairTo() != row.pair() ? change.pairTo() : null;
    }
}
