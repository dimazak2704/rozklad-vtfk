package ua.vtc.rozklad.core.journal.internal.now;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.MarkDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.StudentNameDto;

/**
 * DTOs of {@code GET /api/me/journal/now} and {@code GET /api/me/journal/today} (ROADMAP 1-2a, J-05): the caller's
 * pairs as the phone roll call sees them. A pair is one (date, pair number) of the caller; the columns the caller
 * teaches in that slot (a stream of several groups, several subgroups) are its targets, and the students of all
 * targets form one merged roster. Cells are written through the gradebook batch endpoint of each target.
 */
public final class NowDtos {

    private NowDtos() {
    }

    /** Where a pair stands against the request time (Kyiv). */
    public enum PairState {
        /** Ended (an earlier day, or today after its end). */
        PAST,
        /** Running now; a pair of today without bell times counts as running the whole day. */
        CURRENT,
        /** The first pair that has not started yet. */
        NEXT,
        /** A later pair after {@link #NEXT}. */
        LATER
    }

    /**
     * {@code GET /api/me/journal/now}: the current pair, otherwise the next one (today or within the look-ahead);
     * {@code pair} {@code null} when the caller has none (or is not a teacher).
     *
     * @param serverTime the request time, for the client's countdown against its own clock
     * @param date       today in Kyiv
     * @param marks      the marks the caller may put (the college's, then their own; inactive included, flagged)
     */
    public record JournalNowDto(Instant serverTime, LocalDate date, NowPairDto pair, List<MarkDto> marks) {
    }

    /**
     * One pair with its merged roster.
     *
     * @param startsAt {@code null} without a bell time for the slot (then writes open for the whole day)
     * @param targets  the caller's columns in the slot, by group code, subgroup
     * @param students every student of every target, by group code, then the roster order
     */
    public record NowPairDto(LocalDate date, int pair, LocalTime startsAt, LocalTime endsAt, PairState state,
                             List<PairTargetDto> targets, List<NowStudentDto> students) {
    }

    /**
     * One column of a pair: where its cells go.
     *
     * @param role           OWNER (the load or the scheduled pair) or SUBSTITUTE (a pair made by a change)
     * @param revision       the gradebook's revision when read (the SSE {@code journal.changed} compares it)
     * @param columnVersion  the column row's version
     * @param topic          the pair's topic from the lesson log, {@code null} when none
     * @param entryCount     cells the column holds
     * @param writable       the caller may write the column now
     * @param readOnlyReason a journal code ({@code PAIR_NOT_STARTED}, {@code SUBSTITUTE_EXPIRED}) when not writable
     */
    public record PairTargetDto(UUID gradebookId, UUID columnId, GroupRef group, DisciplineRef discipline,
                                int subgroupNumber, GradebookRole role, LessonKind lessonKind, boolean online,
                                String topic, long revision, long columnVersion, int entryCount, boolean writable,
                                String readOnlyReason) {
    }

    /**
     * A student of the merged roster and the cell of their target.
     *
     * @param number         the position in the student's group within this pair (1-based)
     * @param subgroupNumber the student's subgroup of the discipline on the date, {@code null} when none is assigned
     * @param entry          the cell, {@code null} when empty
     */
    public record NowStudentDto(StudentNameDto student, UUID gradebookId, UUID columnId, UUID groupId,
                                String groupCode, Integer subgroupNumber, int number, NowEntryDto entry) {
    }

    /**
     * A cell as the roll call needs it; {@code version} is the {@code baseVersion} of the next batch op.
     */
    public record NowEntryDto(UUID id, Integer grade, UUID markId, String markCode, String comment, UUID labelId,
                              long version, Instant updatedAt) {
    }

    /**
     * {@code GET /api/me/journal/today}: every pair of the caller today, by pair number.
     */
    public record JournalTodayDto(Instant serverTime, LocalDate date, List<TodayPairDto> pairs) {
    }

    /**
     * A pair of today.
     *
     * @param attendanceTaken every target holds at least one cell (the rule of {@code pendingAttendance})
     */
    public record TodayPairDto(LocalDate date, int pair, LocalTime startsAt, LocalTime endsAt, PairState state,
                               List<PairTargetDto> targets, boolean attendanceTaken) {
    }
}
