package ua.vtc.rozklad.core.classroom.internal;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Course names and sections from the admin's templates (V2_901; default name {@code {discipline} · {group} ·
 * {years}}, section {@code {group}}). Placeholders: {@code {discipline}} (full name), {@code {disciplineShort}},
 * {@code {group}} (code), {@code {years}} (academic year, {@code 2026/27}) and {@code {semester}} (its name).
 * Google takes a name of 1–750 characters and a section of up to 2800 and refuses a URL in the title
 * ({@code CourseTitleCannotContainUrl}), so a template must not hold one.
 */
public final class ClassroomNames {

    public static final Set<String> PLACEHOLDERS = Set.of("discipline", "disciplineShort", "group", "years",
            "semester");
    static final int NAME_MAX = 750;
    static final int SECTION_MAX = 2800;

    private static final Pattern PLACEHOLDER = Pattern.compile("\\{([^{}]*)}");
    private static final Pattern URL = Pattern.compile("(?i)(https?://|www\\.)");
    private static final Pattern YEARS = Pattern.compile("(\\d{4})\\s*[/–—-]\\s*(\\d{2}|\\d{4})");
    private static final Pattern SPACES = Pattern.compile("\\s+");

    /** Example values of the settings page («живий приклад»). */
    public static final Values SAMPLE = new Values("Сучасні технології проєктування", "СТП", "4КІ1", "2026/27",
            "1 семестр");

    private ClassroomNames() {
    }

    /** What one gradebook fills in. */
    public record Values(String discipline, String disciplineShort, String group, String years, String semester) {

        Map<String, String> asMap() {
            return Map.of("discipline", nonNull(discipline), "disciplineShort", nonNull(disciplineShort),
                    "group", nonNull(group), "years", nonNull(years), "semester", nonNull(semester));
        }

        private static String nonNull(String value) {
            return value == null ? "" : value.strip();
        }
    }

    /**
     * Problems of a template, in Ukrainian; empty when it is fine.
     *
     * @param required a name template must render to something; a section may be empty
     */
    public static List<String> problems(String template, boolean required) {
        List<String> problems = new ArrayList<>();
        if (template == null || template.isBlank()) {
            if (required) {
                problems.add("Шаблон не може бути порожнім.");
            }
            return problems;
        }
        String withoutPlaceholders = PLACEHOLDER.matcher(template).replaceAll("");
        if (withoutPlaceholders.indexOf('{') >= 0 || withoutPlaceholders.indexOf('}') >= 0) {
            problems.add("Фігурні дужки — лише для підстановок, наприклад {group}.");
        }
        Matcher matcher = PLACEHOLDER.matcher(template);
        while (matcher.find()) {
            if (!PLACEHOLDERS.contains(matcher.group(1))) {
                problems.add("Невідома підстановка {" + matcher.group(1) + "}: доступні {discipline}, "
                        + "{disciplineShort}, {group}, {years}, {semester}.");
            }
        }
        if (URL.matcher(withoutPlaceholders).find()) {
            problems.add("Google не дозволяє посилання в назві класу.");
        }
        if (required && withoutPlaceholders.isBlank() && !matcher.reset().find()) {
            problems.add("Шаблон не може бути порожнім.");
        }
        return problems;
    }

    /** The course name: placeholders filled, spaces collapsed, at most 750 characters, never empty. */
    public static String name(String template, Values values, String fallback) {
        String name = render(template, values, NAME_MAX);
        return name.isEmpty() ? render(fallback, values, NAME_MAX) : name;
    }

    /** The section, at most 2800 characters; {@code null} when it renders empty. */
    public static String section(String template, Values values) {
        String section = render(template == null ? "" : template, values, SECTION_MAX);
        return section.isEmpty() ? null : section;
    }

    /**
     * The academic year for {@code {years}}: «2026/2027» or «2026-2027» become «2026/27»; without a usable name the
     * year is derived from the semester's start (September onwards starts a new year).
     */
    public static String years(String academicYearName, LocalDate semesterStart) {
        if (academicYearName != null) {
            Matcher matcher = YEARS.matcher(academicYearName);
            if (matcher.find()) {
                String second = matcher.group(2);
                return matcher.group(1) + "/" + second.substring(second.length() - 2);
            }
            if (!academicYearName.isBlank()) {
                return academicYearName.strip();
            }
        }
        if (semesterStart == null) {
            return "";
        }
        int first = semesterStart.getMonthValue() >= 8 ? semesterStart.getYear() : semesterStart.getYear() - 1;
        return first + "/" + String.format(Locale.ROOT, "%02d", (first + 1) % 100);
    }

    private static String render(String template, Values values, int max) {
        Map<String, String> map = values.asMap();
        Matcher matcher = PLACEHOLDER.matcher(template);
        StringBuilder out = new StringBuilder();
        while (matcher.find()) {
            matcher.appendReplacement(out, Matcher.quoteReplacement(map.getOrDefault(matcher.group(1), "")));
        }
        matcher.appendTail(out);
        String text = SPACES.matcher(out).replaceAll(" ").strip();
        // роздільник без значення по краях («· 4КІ1 ·») прибирається
        text = text.replaceAll("^[·•|/,;:–—-]+\\s*", "").replaceAll("\\s*[·•|/,;:–—-]+$", "").strip();
        return text.length() <= max ? text : text.substring(0, max).strip();
    }
}
