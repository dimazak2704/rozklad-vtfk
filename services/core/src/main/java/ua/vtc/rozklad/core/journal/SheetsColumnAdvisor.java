package ua.vtc.rozklad.core.journal;

import java.time.LocalDate;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * AI help for the Sheets journal migration (A-01, ROADMAP §5.1): the journal cannot use {@code assist} (assist
 * depends on it), so it declares this SPI and {@code assist.internal.sheets} implements it with the masked
 * {@code SHEETS_COLUMN_ALIGN} purpose. The journal injects it as optional and asks only about the columns its rules
 * and the timetable could not place; without an implementation, with the purpose switched off or with any failure
 * those columns stay unresolved and the import still works («rules paths always complete», DEC-10).
 *
 * <p>The request never holds a student row: per column only its header, how many student cells are filled and a few
 * distinct values that look like grades or marks. The implementation masks the headers again against the students
 * of {@link Request#groupId()} before anything leaves core.
 */
public interface SheetsColumnAdvisor {

    /** How the advisor answers right now. */
    enum Mode {
        /** The real provider. */
        LIVE,
        /** Deterministic sample answers (no key on the stand, labelled «Демо-ШІ»). */
        DEMO,
        /** Switched off or no provider: do not call {@link #advise}. */
        OFF
    }

    /** What a column holds; the names are the importer's answer schema ({@code SheetsColumnAlignSpec}). */
    enum Kind {
        NAME, LESSON, CONTROL_PERIOD, SEMESTER, EXAM, AVERAGE, IGNORE
    }

    Mode mode();

    /**
     * Asks where the columns belong. Never call it inside a database transaction: it waits for the AI.
     *
     * @throws AdviceFailedException when no answer could be used (the caller keeps the columns unresolved)
     */
    Advice advise(Request request);

    /**
     * @param columns the columns to place (never empty)
     * @param lessons the lessons of the gradebook a column may go to
     * @param groupId the group whose students are masked
     * @param from    first day of the semester (masking range)
     * @param to      last day of the semester (masking range)
     */
    record Request(List<ColumnSample> columns, List<Lesson> lessons, UUID groupId, LocalDate from, LocalDate to) {

        public Request {
            columns = List.copyOf(columns);
            lessons = List.copyOf(lessons);
            Objects.requireNonNull(groupId, "groupId");
            Objects.requireNonNull(from, "from");
            Objects.requireNonNull(to, "to");
            if (columns.isEmpty()) {
                throw new IllegalArgumentException("at least one column is required");
            }
        }
    }

    /**
     * One column of the sheet.
     *
     * @param index  0-based column index in the sheet
     * @param header the header text as in the file (the implementation masks it)
     * @param filled how many student cells hold a value
     * @param values a few distinct values that look like grades or marks («5», «н», «зар.»)
     */
    record ColumnSample(int index, String header, int filled, List<String> values) {

        public ColumnSample {
            Objects.requireNonNull(header, "header");
            values = List.copyOf(values);
        }
    }

    /** A lesson of the gradebook: its date and pair number. */
    record Lesson(LocalDate date, int pair) {

        public Lesson {
            Objects.requireNonNull(date, "date");
        }
    }

    /**
     * The advisor's answer, not yet checked against the gradebook (the caller does that).
     *
     * @param demo     {@code true} for a sample answer of the demo provider
     * @param columns  one entry per answered column
     * @param warnings Ukrainian notes of the advisor
     */
    record Advice(boolean demo, List<ColumnAdvice> columns, List<String> warnings) {

        public Advice {
            columns = List.copyOf(columns);
            warnings = List.copyOf(warnings);
        }
    }

    /**
     * Where one column belongs.
     *
     * @param date       the lesson date for {@link Kind#LESSON}, otherwise {@code null}
     * @param pair       the lesson pair for {@link Kind#LESSON}, otherwise {@code null}
     * @param confidence 0..1
     */
    record ColumnAdvice(int index, Kind kind, LocalDate date, Integer pair, double confidence) {

        public ColumnAdvice {
            Objects.requireNonNull(kind, "kind");
        }
    }

    /**
     * No usable answer. {@code code} is the assist problem code ({@code AI_DISABLED}, {@code AI_UNAVAILABLE},
     * {@code AI_BUDGET_EXCEEDED}, {@code AI_PAYLOAD_REJECTED}, {@code AI_ANSWER_INVALID}); the message is Ukrainian
     * and safe to show.
     */
    final class AdviceFailedException extends RuntimeException {

        private final String code;

        public AdviceFailedException(String code, String message, Throwable cause) {
            super(message, cause);
            this.code = Objects.requireNonNull(code, "code");
        }

        public String code() {
            return code;
        }
    }
}
