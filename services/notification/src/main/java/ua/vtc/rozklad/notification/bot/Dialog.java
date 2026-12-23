package ua.vtc.rozklad.notification.bot;

import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.Objects;
import ua.vtc.rozklad.contracts.AbsenceReasonCategory;

/**
 * Unfinished conversation of one private chat, kept in Redis for {@code app.bot.dialog-ttl}:
 * waiting for a search query, or the absence wizard with what is chosen so far and the message that shows it
 * ({@code messageId}; {@code null} only in a dialog saved before the id was kept). Buttons under any other message
 * belong to an older draft. After the absence is sent only its message stays ({@link Mode#ABSENCE_SENT}): a button
 * pressed twice still arrives, and the bot must not answer that nothing was sent.
 */
public record Dialog(Mode mode, AbsenceDraft absence, Long messageId) {

    public enum Mode {
        SEARCH,
        ABSENCE,
        ABSENCE_SENT
    }

    public Dialog {
        Objects.requireNonNull(mode, "mode");
        if (mode == Mode.ABSENCE) {
            Objects.requireNonNull(absence, "absence");
        }
    }

    public static Dialog search() {
        return new Dialog(Mode.SEARCH, null, null);
    }

    public static Dialog absence(AbsenceDraft draft, Long messageId) {
        return new Dialog(Mode.ABSENCE, draft, messageId);
    }

    public static Dialog absenceSent(long messageId) {
        return new Dialog(Mode.ABSENCE_SENT, null, messageId);
    }

    /** The next text of the chat belongs to this dialog. */
    boolean waitsForText() {
        return mode != Mode.ABSENCE_SENT;
    }

    /** A button under {@code pressed} acts on this dialog. */
    boolean isShownIn(long pressed) {
        return messageId == null || messageId == pressed;
    }

    /**
     * Absence wizard state. {@code pairs == null} after the PAIRS step means the whole day;
     * {@code comment} keeps the teacher's own text when the draft came from AI parsing, as long as the draft says
     * what the text says: other dates, pairs or another reason drop it.
     */
    public record AbsenceDraft(Step step, LocalDate dateFrom, LocalDate dateTo, List<Integer> pairs,
                               AbsenceReasonCategory reason, YearMonth month, String comment) {

        public enum Step {
            DATE_FROM,
            RANGE,
            DATE_TO,
            PAIRS,
            PAIR_PICK,
            REASON,
            CONFIRM
        }

        public AbsenceDraft {
            Objects.requireNonNull(step, "step");
            pairs = pairs == null ? null : List.copyOf(pairs);
        }

        public static AbsenceDraft start(YearMonth month) {
            return new AbsenceDraft(Step.DATE_FROM, null, null, null, null, month, null);
        }

        public AbsenceDraft at(Step value) {
            return new AbsenceDraft(value, dateFrom, dateTo, pairs, reason, month, comment);
        }

        public AbsenceDraft from(LocalDate value) {
            return new AbsenceDraft(step, value, null, null, reason, YearMonth.from(value), null);
        }

        public AbsenceDraft to(LocalDate value) {
            return new AbsenceDraft(step, dateFrom, value, pairs, reason, month,
                    value.equals(lastDay()) ? comment : null);
        }

        public AbsenceDraft withPairs(List<Integer> value) {
            return new AbsenceDraft(step, dateFrom, dateTo, value, reason, month,
                    Objects.equals(value, pairs) ? comment : null);
        }

        public AbsenceDraft withReason(AbsenceReasonCategory value) {
            return new AbsenceDraft(step, dateFrom, dateTo, pairs, value, month,
                    reason == null || reason == value ? comment : null);
        }

        public AbsenceDraft showing(YearMonth value) {
            return new AbsenceDraft(step, dateFrom, dateTo, pairs, reason, value, comment);
        }

        public AbsenceDraft withComment(String value) {
            return new AbsenceDraft(step, dateFrom, dateTo, pairs, reason, month, value);
        }

        public LocalDate lastDay() {
            return dateTo == null ? dateFrom : dateTo;
        }
    }
}
