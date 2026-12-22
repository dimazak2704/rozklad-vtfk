package ua.vtc.rozklad.notification.email;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;

/**
 * What a letter says, snapshot at the moment of the event and stored as JSON with the intent
 * ({@code email_notice.model}). Only data: wording is {@link MailTexts}, layout the templates. Each
 * {@link EmailKind} names its model type.
 */
public final class MailModels {

    private MailModels() {
    }

    public sealed interface MailModel permits SubstitutionMail, GenerationMail, AdminSubstitutionMail, AbsenceMail,
            UnreachableMail, OrderMail, RelinkedMail, TestMail {
    }

    /**
     * A teacher's substitution as he reads it (the Telegram details). {@code mode}: {@code NOTIFY} or
     * {@code CONFIRM}; {@code whatChanged}: the line of a changed letter («Нова аудиторія: 214 (була 6)»),
     * worked out anew when letters are folded ({@link EmailExpander});
     * {@code confirmed}: a CONFIRM request already confirmed (an update only informs); {@code reassigned}: the
     * change went to another teacher (the letter to the previous one); {@code pairTo}: the last pair of a change over
     * several pairs; {@code known}: the change was answered or confirmed before this event, so its later news go out
     * whether or not a letter about it reached the teacher. Both are null in letters stored before they existed.
     */
    public record SubstitutionMail(UUID changeId, String mode, LocalDate date, int pair, LocalTime startsAt,
                                   LocalTime endsAt, String groupCode, int subgroup, String disciplineName,
                                   String changeKind, String originalDisciplineName, String originalTeacherName,
                                   String reasonCode, String roomName, Instant deadline, String whatChanged,
                                   boolean confirmed, boolean reassigned, Integer pairTo, Boolean known)
            implements MailModel {

        public SubstitutionMail(UUID changeId, String mode, LocalDate date, int pair, LocalTime startsAt,
                                LocalTime endsAt, String groupCode, int subgroup, String disciplineName,
                                String changeKind, String originalDisciplineName, String originalTeacherName,
                                String reasonCode, String roomName, Instant deadline, String whatChanged,
                                boolean confirmed, boolean reassigned) {
            this(changeId, mode, date, pair, startsAt, endsAt, groupCode, subgroup, disciplineName, changeKind,
                    originalDisciplineName, originalTeacherName, reasonCode, roomName, deadline, whatChanged,
                    confirmed, reassigned, null, null);
        }

        /** The teacher knows about the change without any letter. */
        public boolean knownToTeacher() {
            return Boolean.TRUE.equals(known);
        }

        public boolean notice() {
            return "NOTIFY".equals(mode);
        }

        public SubstitutionMail asReassigned() {
            return new SubstitutionMail(changeId, mode, date, pair, startsAt, endsAt, groupCode, subgroup,
                    disciplineName, changeKind, originalDisciplineName, originalTeacherName, reasonCode, roomName,
                    deadline, null, confirmed, true, pairTo, known);
        }

        SubstitutionMail withWhatChanged(String changes) {
            return new SubstitutionMail(changeId, mode, date, pair, startsAt, endsAt, groupCode, subgroup,
                    disciplineName, changeKind, originalDisciplineName, originalTeacherName, reasonCode, roomName,
                    deadline, changes, confirmed, reassigned, pairTo, known);
        }
    }

    /**
     * {@code status}: SOLVED, FAILED or CANCELLED; scores as absolute values. {@code keptBest}: a CANCELLED job was
     * stopped by the dispatcher and its best timetable so far was kept (the event carried assignments; core saves
     * it like a solved one). {@code stopReason}: why a job with a timetable stopped
     * ({@code GenerationStopReason} name), null when unknown.
     */
    public record GenerationMail(UUID jobId, String status, long hardScore, long softScore, List<Penalty> penalties,
                                 String error, boolean keptBest, String stopReason) implements MailModel {

        public GenerationMail {
            penalties = penalties == null ? List.of() : List.copyOf(penalties);
        }
    }

    public record Penalty(String constraint, int count) {
    }

    /**
     * A refusal, an objection or an unanswered request, for the dispatchers. {@code pairTo}: the last pair of a change
     * over several pairs; {@code changeKind}: what the letter calls the change ({@code ChangeNoun}), null when it is
     * unknown. Both are null in letters stored before they existed.
     */
    public record AdminSubstitutionMail(UUID changeId, String teacherName, LocalDate date, Integer pair,
                                        String groupCode, String disciplineName, Instant deadline, Integer pairTo,
                                        String changeKind) implements MailModel {

        public AdminSubstitutionMail(UUID changeId, String teacherName, LocalDate date, Integer pair,
                                     String groupCode, String disciplineName, Instant deadline) {
            this(changeId, teacherName, date, pair, groupCode, disciplineName, deadline, null, null);
        }
    }

    /** Never the reason: it is private (it is not even in the event). {@code pairs}: «увесь день», «пари 1, 2». */
    public record AbsenceMail(UUID absenceId, String teacherName, LocalDate dateFrom, LocalDate dateTo, String pairs,
                              String source, Integer affectedLessons) implements MailModel {

        public AbsenceMail(UUID absenceId, String teacherName, LocalDate dateFrom, LocalDate dateTo, String pairs,
                           String source) {
            this(absenceId, teacherName, dateFrom, dateTo, pairs, source, null);
        }

        /** The absence touches no lesson; an unknown count (letters stored before it existed) does not say so. */
        public boolean withoutLessons() {
            return affectedLessons != null && affectedLessons == 0;
        }
    }

    /**
     * {@code lessons}: «2 пара · 4КІ1 · Дисципліна» of one date; {@code reason}: why no letter reaches the teacher
     * ({@code TEACHER_NO_EMAIL}, «немає e-mail»), null for the Telegram warning and in intents written before it
     * existed. {@code teachers}: several teachers of the date in one letter ({@link #ofSeveral}); then the fields of
     * a single teacher are empty. {@code changeKind}: what the letter calls the change ({@code ChangeNoun}) when it is
     * about one; null for several changes and in letters stored before it existed.
     */
    public record UnreachableMail(UUID teacherId, String teacherName, LocalDate date, boolean notice,
                                  List<String> lessons, String reason, List<UnreachableTeacher> teachers,
                                  String changeKind)
            implements MailModel {

        public UnreachableMail {
            lessons = lessons == null ? List.of() : List.copyOf(lessons);
            teachers = teachers == null ? List.of() : List.copyOf(teachers);
        }

        public UnreachableMail(UUID teacherId, String teacherName, LocalDate date, boolean notice,
                               List<String> lessons, String reason) {
            this(teacherId, teacherName, date, notice, lessons, reason, List.of(), null);
        }

        public UnreachableMail(UUID teacherId, String teacherName, LocalDate date, boolean notice,
                               List<String> lessons) {
            this(teacherId, teacherName, date, notice, lessons, null);
        }

        public static UnreachableMail ofSeveral(LocalDate date, boolean notice, List<UnreachableTeacher> teachers) {
            return new UnreachableMail(null, null, date, notice, List.of(), null, teachers, null);
        }
    }

    /** One of several teachers in an {@link UnreachableMail}: the same name, reason and lessons as of a single one. */
    public record UnreachableTeacher(String name, String reason, List<String> lessons) {

        public UnreachableTeacher {
            lessons = lessons == null ? List.of() : List.copyOf(lessons);
        }
    }

    /**
     * {@code rows}: the teacher's rows of the order, one plain line each. {@code corrected}: the order was corrected
     * under its number and {@code rows} are only the teacher's rows that are new, changed or no longer hold (letters
     * stored before corrections existed read as {@code false}). {@code whole}: all the teacher's rows of the order as
     * it stands, for a letter that takes the place of an unsent one ({@link EmailExpander}); null in letters stored
     * before it existed.
     */
    public record OrderMail(UUID orderId, Integer number, boolean amendment, LocalDate date, String parityLabel,
                            List<String> rows, boolean corrected, List<String> whole) implements MailModel {

        public OrderMail {
            rows = rows == null ? List.of() : List.copyOf(rows);
            whole = whole == null ? null : List.copyOf(whole);
        }

        public OrderMail(UUID orderId, Integer number, boolean amendment, LocalDate date, String parityLabel,
                         List<String> rows, boolean corrected) {
            this(orderId, number, amendment, date, parityLabel, rows, corrected, null);
        }

        public OrderMail(UUID orderId, Integer number, boolean amendment, LocalDate date, String parityLabel,
                         List<String> rows) {
            this(orderId, number, amendment, date, parityLabel, rows, false);
        }
    }

    /** {@code telegramAccount}: «Ім’я (@nick)» of who redeemed the newer code, when known. */
    public record RelinkedMail(String teacherName, String telegramAccount, Instant at) implements MailModel {
    }

    /** {@code dispatcher}: asked from the dispatcher's settings page, so the footer links back there. */
    public record TestMail(Instant requestedAt, boolean dispatcher) implements MailModel {
    }
}
