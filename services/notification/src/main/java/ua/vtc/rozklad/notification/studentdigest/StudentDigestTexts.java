package ua.vtc.rozklad.notification.studentdigest;

import static ua.vtc.rozklad.notification.text.Html.b;
import static ua.vtc.rozklad.notification.text.Html.escape;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.DigestItem;
import ua.vtc.rozklad.notification.text.UaDates;

/**
 * Wording of the student digest: «Нові оцінки · 4КІ1», then one line per discipline («Бази даних — 5 (20.11),
 * пропуск (21.11)»). The same lines go to the inbox (plain text) and to the private chat (HTML, escaped).
 */
final class StudentDigestTexts {

    /** Lines kept in one digest; the rest is counted («… і ще 3»). */
    static final int MAX_LINES = 15;

    private StudentDigestTexts() {
    }

    static String title(String groupCode, List<DigestItem> items) {
        boolean grades = items.stream().anyMatch(item -> !item.absence());
        boolean absences = items.stream().anyMatch(DigestItem::absence);
        String head = grades && absences ? "Нові оцінки й пропуски" : grades ? "Нові оцінки" : "Нові пропуски";
        return groupCode == null || groupCode.isBlank() ? head : head + " · " + groupCode.strip();
    }

    /** Plain lines for the inbox. */
    static String plain(List<DigestItem> items) {
        List<String> lines = new ArrayList<>();
        lines(items).forEach((discipline, values) -> lines.add(discipline + " — " + String.join(", ", values)));
        return String.join("\n", capped(lines));
    }

    /** The private-chat message; {@code link} is a ready line from {@code WebLinks} (empty on a local host). */
    static String html(String groupCode, List<DigestItem> items, String link) {
        List<String> lines = new ArrayList<>();
        lines(items).forEach((discipline, values) ->
                lines.add(b(discipline) + " — " + escape(String.join(", ", values))));
        return "📊 " + b(title(groupCode, items)) + "\n\n" + String.join("\n", capped(lines)) + link;
    }

    /** Values per discipline, in the order of the lessons (undated columns last). */
    private static Map<String, List<String>> lines(List<DigestItem> items) {
        Map<String, List<String>> lines = new LinkedHashMap<>();
        items.stream()
                .sorted(Comparator.comparing(StudentDigestTexts::discipline)
                        .thenComparing(DigestItem::lessonDate, Comparator.nullsLast(Comparator.naturalOrder())))
                .forEach(item -> lines.computeIfAbsent(discipline(item), key -> new ArrayList<>()).add(value(item)));
        return lines;
    }

    private static String discipline(DigestItem item) {
        return item.disciplineName() == null || item.disciplineName().isBlank() ? "Дисципліна"
                : item.disciplineName().strip();
    }

    static String value(DigestItem item) {
        String value = item.value() == null ? "" : item.value().strip();
        if (item.absence()) {
            value = item.excused() ? "пропуск з поважної причини"
                    : switch (value.toLowerCase(java.util.Locale.ROOT)) {
                        case "", "н" -> "пропуск";
                        case "нп" -> "пропуск з поважної причини";
                        default -> "пропуск (" + value + ")";
                    };
        }
        if (item.lessonDate() != null) {
            return value + " (" + UaDates.shortDate(item.lessonDate()) + ")";
        }
        return item.columnTitle() == null || item.columnTitle().isBlank() ? value
                : value + " (" + item.columnTitle().strip() + ")";
    }

    private static List<String> capped(List<String> lines) {
        if (lines.size() <= MAX_LINES) {
            return lines;
        }
        List<String> kept = new ArrayList<>(lines.subList(0, MAX_LINES));
        kept.add("… і ще " + (lines.size() - MAX_LINES));
        return kept;
    }
}
