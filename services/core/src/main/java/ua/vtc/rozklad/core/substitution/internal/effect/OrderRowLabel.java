package ua.vtc.rozklad.core.substitution.internal.effect;

import java.time.LocalDate;
import ua.vtc.rozklad.core.substitution.internal.support.SubstitutionCalendar;

/**
 * Names the pair a refusal is about when a whole order is published: «1КІ2, 2 пара 19.10.2026, Крисак Л.В.».
 * An order has many rows, and the dispatcher has to find the change to fix.
 */
final class OrderRowLabel {

    private OrderRowLabel() {
    }

    /** {@code teacher}: {@code null} when there is none or the message names him itself. */
    static String of(String group, int pair, LocalDate date, String teacher) {
        return of(group, pair, pair, date, teacher);
    }

    /** The same for a change over several pairs: «1ТК1, 1–4 пари 19.10.2026, Ємельяненко О.П.». */
    static String of(String group, int pairFrom, int pairTo, LocalDate date, String teacher) {
        String pairs = pairFrom == pairTo ? pairFrom + " пара" : "%d–%d пари".formatted(pairFrom, pairTo);
        return "%s, %s %s".formatted(group, pairs, date.format(SubstitutionCalendar.DATE))
                + (teacher == null ? "" : ", " + teacher);
    }
}
