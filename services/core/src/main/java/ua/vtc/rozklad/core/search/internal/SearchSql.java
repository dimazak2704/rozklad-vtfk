package ua.vtc.rozklad.core.search.internal;

import java.util.List;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * The SQL of the search, read-only over the catalog, contingent, journal and calendar tables (the same way the
 * cabinet and curator modules read the contingent: none of these modules has a read API that filters by name, and
 * a per-keystroke search has to stay within a fixed number of statements). Scope is never decided here: the caller
 * passes the gradebook and group ids it resolved through {@code JournalQueries}, or asks for the admin form.
 *
 * <p>Words are matched by {@link SearchTerms} patterns, named {@code :<reading><word><kind>}: reading {@code t}
 * (typed), {@code l} (keyboard layout), {@code c} (group code); word 1 or 2; kind {@code p} (prefix) or {@code w}
 * (word start). Person names are compared through {@link #NAME_KEY}, which equals the expression of the
 * {@code V2_103} indexes.
 */
final class SearchSql {

    /** Lowercase without apostrophes; for {@code student} names it is the expression of the {@code V2_103} indexes. */
    static final String NAME_KEY = "lower(translate(%s, '''ʼ’‘`', ''))";

    static final List<String> NAME_READINGS = List.of("t", "l");
    static final List<String> GRADEBOOK_READINGS = List.of("t", "l", "c");

    /** The active semester: id and dates (the search reads it itself: {@code calendar} is not its dependency). */
    static final String ACTIVE_SEMESTER = "SELECT id, starts_on, ends_on FROM semester WHERE active";

    private SearchSql() {
    }

    private static String key(String column) {
        return NAME_KEY.formatted(column);
    }

    /** Both words of every reading: {@code (W(r,1) AND W(r,2)) OR …}. */
    private static String anyReading(List<String> readings, Function<String, String> word) {
        return readings.stream()
                .map(reading -> "(" + word.apply(reading + "1") + " AND " + word.apply(reading + "2") + ")")
                .collect(Collectors.joining(" OR ", "(", ")"));
    }

    private static String like(String expression, String parameter) {
        return expression + " LIKE :" + parameter + " ESCAPE '\\'";
    }

    private static String gradebookWord(String slot) {
        String name = key("d.name");
        return "(" + like("lower(sg.code)", slot + "p") + " OR " + like(name, slot + "p") + " OR "
                + like(name, slot + "w") + " OR " + like("lower(d.short_name)", slot + "p") + ")";
    }

    private static String disciplineWord(String slot) {
        String name = key("d.name");
        return "(" + like(name, slot + "p") + " OR " + like(name, slot + "w") + " OR "
                + like("lower(d.short_name)", slot + "p") + ")";
    }

    private static String studentWord(String slot) {
        return "(" + like(key("s.last_name"), slot + "p") + " OR " + like(key("s.first_name"), slot + "p") + " OR "
                + like(key("coalesce(s.middle_name, '')"), slot + "p") + ")";
    }

    private static String teacherWord(String slot) {
        return "(" + like(key("t.last_name"), slot + "p") + " OR " + like(key("coalesce(t.first_name, '')"),
                slot + "p") + " OR " + like(key("t.short_name"), slot + "p") + ")";
    }

    private static String gradebooks(String scope) {
        return """
                SELECT 'GRADEBOOK' AS kind, g.id AS id, d.name AS label, sg.code AS detail, g.group_id AS group_id,
                       CAST(NULL AS uuid) AS account_id,
                       row_number() OVER (ORDER BY sg.code COLLATE uk_ua_natural, d.name COLLATE uk_ua_natural, g.id)
                           AS pos
                FROM gradebook g
                         JOIN student_group sg ON sg.id = g.group_id
                         JOIN discipline d ON d.id = g.discipline_id
                WHERE %s AND %s
                ORDER BY pos LIMIT :limit""".formatted(scope, anyReading(GRADEBOOK_READINGS, SearchSql::gradebookWord));
    }

    private static String students(String membership) {
        return """
                SELECT 'STUDENT' AS kind, s.id AS id, concat_ws(' ', s.last_name, s.first_name, s.middle_name) AS label,
                       sm.code AS detail, sm.group_id AS group_id, s.account_id AS account_id,
                       row_number() OVER (ORDER BY s.last_name COLLATE uk_ua_natural, s.first_name COLLATE uk_ua_natural,
                           s.middle_name COLLATE uk_ua_natural, s.id) AS pos
                FROM student s
                         %s
                WHERE %s
                ORDER BY pos LIMIT :limit""".formatted(membership, anyReading(NAME_READINGS, SearchSql::studentWord));
    }

    private static final String TEACHERS = """
            SELECT 'TEACHER' AS kind, t.id AS id, t.short_name AS label,
                   CASE WHEN t.first_name IS NULL THEN NULL
                        ELSE concat_ws(' ', t.last_name, t.first_name, t.middle_name) END AS detail,
                   CAST(NULL AS uuid) AS group_id, t.account_id AS account_id,
                   row_number() OVER (ORDER BY t.short_name COLLATE uk_ua_natural, t.id) AS pos
            FROM teacher t
            WHERE t.active AND %s
            ORDER BY pos LIMIT :limit""".formatted(anyReading(NAME_READINGS, SearchSql::teacherWord));

    /** A teacher's scope: only the groups of their visible gradebooks, a membership sharing a day with the semester. */
    private static final String SCOPED_MEMBERSHIP = """
            JOIN LATERAL (SELECT m.group_id, sg.code
                          FROM student_membership m
                                   JOIN student_group sg ON sg.id = m.group_id
                          WHERE m.student_id = s.id AND m.group_id IN (:groupIds)
                            AND m.valid_from <= :endsOn AND (m.valid_to IS NULL OR m.valid_to >= :startsOn)
                          ORDER BY m.valid_from DESC
                          LIMIT 1) sm ON true""";

    /** The admin's scope: every student, with the latest group (none for a student never enrolled). */
    private static final String LATEST_MEMBERSHIP = """
            LEFT JOIN LATERAL (SELECT m.group_id, sg.code
                               FROM student_membership m
                                        JOIN student_group sg ON sg.id = m.group_id
                               WHERE m.student_id = s.id
                               ORDER BY m.valid_from DESC
                               LIMIT 1) sm ON true""";

    private static String union(String... parts) {
        return java.util.Arrays.stream(parts).map(part -> "(" + part + ")").collect(Collectors.joining(
                "\nUNION ALL\n"));
    }

    /** Teacher: gradebooks by id, students of the groups during the semester, teachers. */
    static final String TEACHER_SEARCH = union(gradebooks("g.id IN (:gradebookIds)"), students(SCOPED_MEMBERSHIP),
            TEACHERS);

    /** Admin: every gradebook of the active semester, every student, teachers. */
    static final String ADMIN_SEARCH = union(
            gradebooks("g.semester_id IN (SELECT id FROM semester WHERE active)"), students(LATEST_MEMBERSHIP),
            TEACHERS);

    /** Student: own gradebooks of the active semester (groups they belonged to during it), by discipline. */
    static final String STUDENT_DISCIPLINES = """
            SELECT g.id AS id, d.name AS label, sg.code AS detail
            FROM gradebook g
                     JOIN semester se ON se.id = g.semester_id AND se.active
                     JOIN student_group sg ON sg.id = g.group_id
                     JOIN discipline d ON d.id = g.discipline_id
            WHERE EXISTS (SELECT 1
                          FROM student_membership m
                          WHERE m.student_id = :studentId AND m.group_id = g.group_id
                            AND m.valid_from <= se.ends_on AND (m.valid_to IS NULL OR m.valid_to >= se.starts_on))
              AND %s
            ORDER BY d.name COLLATE uk_ua_natural, sg.code COLLATE uk_ua_natural, g.id
            LIMIT :limit""".formatted(anyReading(NAME_READINGS, SearchSql::disciplineWord));
}
