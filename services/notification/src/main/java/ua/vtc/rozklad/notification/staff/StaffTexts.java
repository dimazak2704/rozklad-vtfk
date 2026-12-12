package ua.vtc.rozklad.notification.staff;

import static ua.vtc.rozklad.notification.text.Html.escape;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.YearMonth;
import java.util.List;
import java.util.function.Function;
import ua.vtc.rozklad.notification.config.InfrastructureConfig;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.CuratorAlert;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.GroupDigest;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.PendingPair;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.StudentDay;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.StudentGrades;
import ua.vtc.rozklad.notification.text.Html;
import ua.vtc.rozklad.notification.text.Plurals;
import ua.vtc.rozklad.notification.text.UaDates;

/** Ukrainian texts of the teachers' reminders and the curators' summaries (HTML for Telegram, plain for the inbox). */
final class StaffTexts {

    /** Rows per list in a summary; the rest is a «… і ще N» line (the web page has them all). */
    static final int MAX_ROWS = 10;

    private StaffTexts() {
    }

    // ------------------------------------------------------------------ roll-call reminder

    static String reminderTitle(List<PendingPair> columns) {
        PendingPair first = columns.getFirst();
        return "Позначте присутність: " + first.pair() + " пара, " + groups(columns);
    }

    static String reminderHtml(List<PendingPair> columns) {
        PendingPair first = columns.getFirst();
        return "📝 <b>Позначте присутність</b>\n"
                + escape(first.pair() + " пара, " + UaDates.weekdayDayMonth(first.date()) + ", " + times(first)) + "\n"
                + escape(lessons(columns)) + "\n\n"
                + "Пара минула, а відміток у журналі ще немає.";
    }

    static String reminderBody(List<PendingPair> columns) {
        PendingPair first = columns.getFirst();
        return "Пара " + UaDates.shortDate(first.date()) + " (" + times(first) + ") минула, а відміток у журналі ще "
                + "немає. " + lessons(columns) + ".";
    }

    static String pendingCountTitle(int pairs) {
        return "Чекають заповнення: " + pairs + " " + Plurals.of(pairs, "пара", "пари", "пар");
    }

    static String pendingCountHtml(int pairs, LocalDate oldest) {
        return "📝 <b>" + escape(pendingCountTitle(pairs)) + "</b>\n" + escape(pendingCountBody(pairs, oldest));
    }

    static String pendingCountBody(int pairs, LocalDate oldest) {
        return "За останній тиждень у журналі " + pairs + " " + Plurals.of(pairs, "пара", "пари", "пар")
                + " без відміток, найдавніша — " + UaDates.shortDate(oldest) + ".";
    }

    private static String groups(List<PendingPair> columns) {
        return String.join(", ", columns.stream().map(StaffTexts::groupLabel).distinct().toList());
    }

    private static String lessons(List<PendingPair> columns) {
        return String.join("; ", columns.stream()
                .map(column -> column.discipline().label() + ", " + groupLabel(column))
                .distinct().toList());
    }

    private static String groupLabel(PendingPair column) {
        return column.group().code() + (column.subgroupNumber() > 0 ? " (підгр. " + column.subgroupNumber() + ")" : "");
    }

    private static String times(PendingPair pair) {
        return UaDates.timeRange(local(pair.startsAt()), local(pair.endsAt()));
    }

    private static LocalTime local(Instant instant) {
        return instant == null ? null : instant.atZone(InfrastructureConfig.KYIV).toLocalTime();
    }

    // ------------------------------------------------------------------ curator daily summary

    static String dailyTitle(GroupDigest group) {
        int absent = group.absences().students();
        String what = absent > 0
                ? "пропустили " + absent + " " + Plurals.of(absent, "студент", "студенти", "студентів")
                : "без пропусків";
        return "Підсумок дня " + group.group().code() + ": " + what;
    }

    static String dailyHtml(LocalDate date, GroupDigest group) {
        StringBuilder text = new StringBuilder("📋 <b>").append(escape(group.group().code())).append(" — підсумок за ")
                .append(escape(UaDates.weekdayDayMonthAccusative(date))).append("</b>\n");
        var absences = group.absences();
        if (absences.students() > 0) {
            text.append("\n<b>Пропуски:</b> ").append(absences.students()).append(' ')
                    .append(Plurals.of(absences.students(), "студент", "студенти", "студентів")).append(", ")
                    .append(hours(absences.hours()));
            if (absences.unexcusedHours() != absences.hours()) {
                text.append(" (неповажних ").append(hours(absences.unexcusedHours())).append(')');
            }
            text.append('\n');
            appendRows(text, absences.rows(), StaffTexts::absenceRow);
        }
        var grades = group.grades();
        if (grades.count() > 0) {
            text.append("\n<b>Оцінки:</b> ").append(grades.count());
            if (grades.unsatisfactory() > 0) {
                text.append(", незадовільних ").append(grades.unsatisfactory());
            }
            text.append('\n');
            appendRows(text, grades.rows(), StaffTexts::gradeRow);
        }
        if (!group.alerts().isEmpty()) {
            text.append("\n<b>Поріг пропусків:</b>\n");
            appendRows(text, group.alerts(), StaffTexts::alertRow);
        }
        return text.toString().stripTrailing();
    }

    static String dailyBody(LocalDate date, GroupDigest group) {
        return Html.toPlain(dailyHtml(date, group));
    }

    // ------------------------------------------------------------------ threshold alert

    static String alertTitle(String groupCode, CuratorAlert alert) {
        return (alert.critical() ? "Критично багато пропусків: " : "Багато пропусків: ") + name(alert) + ", "
                + groupCode;
    }

    static String alertHtml(String groupCode, CuratorAlert alert) {
        return (alert.critical() ? "‼️" : "⚠️") + " <b>" + escape(alertTitle(groupCode, alert)) + "</b>\n"
                + escape(alertBody(alert));
    }

    static String alertBody(CuratorAlert alert) {
        return "Неповажних пропусків " + period(alert.period()) + ": " + hours(alert.measuredHours()) + " (поріг "
                + hours(alert.threshold()) + ").";
    }

    private static String absenceRow(StudentDay row) {
        return escape(name(row.student())) + " — " + row.pairs() + " " + Plurals.of(row.pairs(), "пара", "пари", "пар")
                + ", " + hours(row.hours()) + (row.unexcusedHours() == 0 ? " (поважна причина)" : "");
    }

    private static String gradeRow(StudentGrades row) {
        return escape(name(row.student())) + " — " + row.unsatisfactory() + " "
                + Plurals.of(row.unsatisfactory(), "незадовільна", "незадовільні", "незадовільних");
    }

    private static String alertRow(CuratorAlert alert) {
        return (alert.critical() ? "‼️ " : "⚠️ ") + escape(name(alert)) + " — " + hours(alert.measuredHours()) + " "
                + period(alert.period());
    }

    private static <T> void appendRows(StringBuilder text, List<T> rows, Function<T, String> row) {
        rows.stream().limit(MAX_ROWS).forEach(item -> text.append("• ").append(row.apply(item)).append('\n'));
        if (rows.size() > MAX_ROWS) {
            text.append("… і ще ").append(rows.size() - MAX_ROWS).append('\n');
        }
    }

    private static String name(CuratorAlert alert) {
        return name(alert.student());
    }

    private static String name(ua.vtc.rozklad.notification.core.StaffNotifyDtos.Student student) {
        return student == null || student.shortName() == null || student.shortName().isBlank()
                ? "Студент" : student.shortName();
    }

    static String period(String period) {
        if (period == null || "SEMESTER".equals(period)) {
            return "за семестр";
        }
        try {
            YearMonth month = YearMonth.parse(period);
            return "за " + UaDates.monthYear(month.getYear(), month.getMonthValue());
        } catch (java.time.format.DateTimeParseException e) {
            return "за семестр";
        }
    }

    private static String hours(int hours) {
        return hours + " год";
    }
}
