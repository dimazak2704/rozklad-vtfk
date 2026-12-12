package ua.vtc.rozklad.core.contingent;

import java.time.LocalDate;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/**
 * AI help for the group-list import (S-10, ROADMAP §5.1): the contingent cannot use {@code assist} (assist depends on
 * it), so it declares this SPI and {@code assist.internal.roster} implements it with the masked
 * {@code STUDENT_LIST_LAYOUT} purpose. The contingent injects it as optional; without an implementation, with the
 * purpose switched off or with any failure the rules path runs («rules paths always complete», DEC-10).
 *
 * <p>The request holds cell <em>shapes</em> only: the contingent has already replaced every name, record book,
 * e-mail, phone and date by placeholders ({@code [S1]}, {@code [NAME]}, {@code [RECORD_BOOK]}, …); the
 * implementation masks again against the roster of {@link Request#groupIds()} before anything leaves core.
 */
public interface RosterLayoutAdvisor {

    /** How the advisor answers right now. */
    enum Mode {
        /** The real provider. */
        LIVE,
        /** Deterministic sample answers (no key on the stand, labelled «Демо-ШІ»). */
        DEMO,
        /** Switched off or no provider: do not call {@link #advise}. */
        OFF
    }

    /** What a column holds; the names are the importer's answer schema. */
    enum Role {
        FULL_NAME, LAST_NAME, FIRST_NAME, MIDDLE_NAME, RECORD_BOOK, EMAIL, PHONE, SUBGROUP, BIRTH_DATE, FUNDING,
        NOTE, ROW_NUMBER, IGNORE
    }

    /** Order of the name parts inside a {@link Role#FULL_NAME} cell. */
    enum NameOrder {
        LAST_FIRST_MIDDLE, FIRST_MIDDLE_LAST, FIRST_LAST, UNKNOWN
    }

    Mode mode();

    /**
     * Asks for the layout of the masked sheets. Never call it inside a database transaction: it waits for the AI.
     *
     * @throws AdviceFailedException when no answer could be used (the caller goes on with its rules)
     */
    Advice advise(Request request);

    /**
     * @param sheets   masked sheets in file order (names masked too), each with its first rows
     * @param groupIds groups whose current students are masked as well (the import targets)
     * @param on       the date of that roster
     */
    record Request(List<MaskedSheet> sheets, Set<UUID> groupIds, LocalDate on) {

        public Request {
            sheets = List.copyOf(sheets);
            groupIds = Set.copyOf(groupIds);
            Objects.requireNonNull(on, "on");
            if (sheets.isEmpty()) {
                throw new IllegalArgumentException("at least one sheet is required");
            }
        }
    }

    /** One sheet: its (masked) name and its first rows, every row as wide as the widest. */
    record MaskedSheet(String name, List<List<String>> rows) {

        public MaskedSheet {
            Objects.requireNonNull(name, "name");
            rows = rows.stream().map(List::copyOf).toList();
        }
    }

    /**
     * The advisor's layout, not yet checked against the file (the caller does that).
     *
     * @param demo         {@code true} for a sample answer of the demo provider
     * @param sheet        the masked sheet name, {@code null} for «the only sheet»
     * @param headerRow    1-based, {@code null} without a header
     * @param firstDataRow 1-based
     * @param lastDataRow  1-based, {@code null} when the students go to the end of the shown rows
     * @param columns      0-based column indexes with their roles
     * @param confidence   0..1
     * @param warnings     Ukrainian notes of the advisor
     */
    record Advice(boolean demo, String sheet, Integer headerRow, int firstDataRow, Integer lastDataRow,
                  List<Column> columns, NameOrder nameOrder, double confidence, List<String> warnings) {

        public Advice {
            columns = List.copyOf(columns);
            Objects.requireNonNull(nameOrder, "nameOrder");
            warnings = List.copyOf(warnings);
        }
    }

    record Column(int index, Role role) {

        public Column {
            Objects.requireNonNull(role, "role");
        }
    }

    /**
     * No usable answer. {@code code} is the assist problem code ({@code AI_DISABLED}, {@code AI_UNAVAILABLE},
     * {@code AI_BUDGET_EXCEEDED}, {@code AI_PAYLOAD_REJECTED}, {@code AI_ANSWER_INVALID}); the message is Ukrainian
     * and safe to show; {@code retryable} says whether the same request may succeed a little later (a cold or busy
     * provider, a malformed answer).
     */
    final class AdviceFailedException extends RuntimeException {

        private final String code;
        private final boolean retryable;

        public AdviceFailedException(String code, String message, boolean retryable, Throwable cause) {
            super(message, cause);
            this.code = Objects.requireNonNull(code, "code");
            this.retryable = retryable;
        }

        public String code() {
            return code;
        }

        public boolean retryable() {
            return retryable;
        }
    }
}
