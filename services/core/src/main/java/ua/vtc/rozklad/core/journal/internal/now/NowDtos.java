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
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookEntryDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.StudentNameDto;

/**
 * DTOs of {@code GET /api/me/journal/now} and {@code GET /api/me/journal/today} (ROADMAP 1-2a, J-05): the caller's
 * pairs as the phone roll call sees them. A pair is one (date, pair number) of the caller; the columns the caller
 * teaches in that slot (a stream of several groups, several subgroups) are its lessons, and the students of all
 * lessons form one merged roster. Cells are written through the gradebook batch endpoint of each lesson
 * ({@code POST /api/me/journal/gradebooks/{gradebookId}/entries/batch}, {@code baseVersion} = the entry's version).
 */
public final class NowDtos {

    private NowDtos() {
    }

    /** What {@code now} found. */
    public enum NowState {
        /** The pair has started (a pair opened by {@code columnId} that already ended counts too). */
        CURRENT,
        /** The pair has not started yet. */
        NEXT,
        /** No pair ahead within the look-ahead ({@code pair} is {@code null}). */
        NONE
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
     * {@code GET /api/me/journal/now[?columnId]}: the current pair, otherwise the next one (today or within the
     * look-ahead); with {@code columnId} the pair of that column.
     *
     * @param serverTime the request time, for the client's countdown against its own clock
     * @param date       today in Kyiv
     * @param pair       {@code null} when {@code state} is {@link NowState#NONE}
     */
    public record JournalNowDto(NowState state, Instant serverTime, LocalDate date, NowPairDto pair) {
    }

    /**
     * One pair with its merged roster.
     *
     * @param startsAt   {@code null} without a bell time for the slot (then writes open for the whole day)
     * @param state      the pair against the request time (finer than {@link JournalNowDto#state})
     * @param discipline the first lesson's (a stream shares one discipline in practice)
     * @param lessonKind the first lesson's
     * @param lessons    the caller's columns in the slot, by group code, subgroup
     * @param students   every student of every lesson, by group code, then the position in the group's gradebook
     * @param marks      the marks the caller may put (the college's, then their own), then another teacher's mark a
     *                   cell of the roster holds, flagged {@code foreign} (shown, never offered)
     */
    public record NowPairDto(LocalDate date, int number, LocalTime startsAt, LocalTime endsAt, PairState state,
                             DisciplineRef discipline, LessonKind lessonKind, List<NowLessonDto> lessons,
                             List<NowStudentDto> students, List<MarkDto> marks) {
    }

    /**
     * One column of a pair: where its cells go.
     *
     * @param role           OWNER (the load or the scheduled pair) or SUBSTITUTE (a pair made by a change)
     * @param topic          the pair's topic from the lesson log, {@code null} when none
     * @param writable       the caller may write the column now
     * @param readOnlyReason a journal code ({@code PAIR_NOT_STARTED}, {@code SUBSTITUTE_EXPIRED},
     *                       {@code OTHER_SUBGROUP}) when not writable
     * @param revision       the gradebook's revision when read (the SSE {@code journal.changed} compares it)
     * @param columnVersion  the column row's version
     * @param entryCount     cells the column holds
     */
    public record NowLessonDto(UUID gradebookId, UUID columnId, GroupRef group, DisciplineRef discipline,
                               int subgroupNumber, GradebookRole role, LessonKind lessonKind, boolean online,
                               String topic, boolean writable, String readOnlyReason, long revision,
                               long columnVersion, int entryCount) {
    }

    /**
     * A student of the merged roster and the cell of their lesson.
     *
     * @param subgroupNumber the student's subgroup of the discipline on the date, {@code null} when none is assigned
     * @param position       the number in the group's gradebook (as {@code GradebookStudentDto.position})
     * @param entry          the cell, {@code null} when empty
     */
    public record NowStudentDto(StudentNameDto student, UUID gradebookId, UUID columnId, GroupRef group,
                                Integer subgroupNumber, int position, GradebookEntryDto entry) {
    }

    /** {@code GET /api/me/journal/today}: every pair of the caller today, by pair number. */
    public record JournalTodayDto(Instant serverTime, LocalDate date, List<TodayPairDto> pairs) {
    }

    /**
     * A pair of today.
     *
     * @param studentCount    students on the pair's roster
     * @param absentCount     of them, those whose cell holds an absence mark
     * @param attendanceTaken every lesson holds at least one cell (the rule of {@code pendingAttendance})
     */
    public record TodayPairDto(LocalDate date, int number, LocalTime startsAt, LocalTime endsAt, PairState state,
                               DisciplineRef discipline, LessonKind lessonKind, List<NowLessonDto> lessons,
                               int studentCount, int absentCount, boolean attendanceTaken) {
    }
}
