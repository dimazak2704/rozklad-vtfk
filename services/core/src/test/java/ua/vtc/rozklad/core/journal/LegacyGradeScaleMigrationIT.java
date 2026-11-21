package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.postgresql.PostgreSQLContainer;
import ua.vtc.rozklad.core.support.TestcontainersConfiguration;

/**
 * Gradebooks graded before the grade scales (D-F1) under the old code default 1..12 keep a scale their grades fit
 * ({@code V2_216}): {@code V2_211} made FIVE the college default, so a gradebook without its own scale and with a
 * grade above 5 gets TWELVE; one whose grades fit 1..5 and one without grades keep inheriting. The shared test
 * database is migrated empty, so this migrates a database of its own up to {@code V2_210}, inserts the gradebooks
 * and migrates the rest.
 */
class LegacyGradeScaleMigrationIT {

    @Test
    void aGradebookWithGradesAboveFiveKeepsTheTwelvePointScale() {
        try (PostgreSQLContainer postgres = new PostgreSQLContainer(TestcontainersConfiguration.POSTGRES)) {
            postgres.start();
            DriverManagerDataSource dataSource = new DriverManagerDataSource(postgres.getJdbcUrl(),
                    postgres.getUsername(), postgres.getPassword());
            JdbcTemplate jdbc = new JdbcTemplate(dataSource);
            migrate(dataSource, "2.210");

            UUID year = UUID.randomUUID();
            UUID semester = UUID.randomUUID();
            UUID specialty = UUID.randomUUID();
            UUID group = UUID.randomUUID();
            UUID student = UUID.randomUUID();
            jdbc.update("""
                    INSERT INTO academic_year (id, name, starts_on, ends_on, created_at, updated_at)
                    VALUES (?, '2026/2027', DATE '2026-09-01', DATE '2027-08-31', now(), now())""", year);
            jdbc.update("""
                    INSERT INTO semester (id, academic_year_id, number, name, starts_on, ends_on, created_at, updated_at)
                    VALUES (?, ?, 1, 'I семестр 2026/2027', DATE '2026-09-01', DATE '2026-12-30', now(), now())""",
                    semester, year);
            jdbc.update("""
                    INSERT INTO specialty (id, letters, name, created_at, updated_at)
                    VALUES (?, 'КІ', 'Комп’ютерна інженерія', now(), now())""", specialty);
            jdbc.update("""
                    INSERT INTO student_group (id, code, course, specialty_id, created_at, updated_at)
                    VALUES (?, '4КІ2', 4, ?, now(), now())""", group, specialty);
            jdbc.update("""
                    INSERT INTO student (id, last_name, first_name, created_at, updated_at)
                    VALUES (?, 'Тестенко', 'Олена', now(), now())""", student);

            Map<String, UUID> books = new HashMap<>();
            books.put("twelve-point grades", gradebook(jdbc, semester, group, student, "ДК", 9, 4));
            books.put("grades within five", gradebook(jdbc, semester, group, student, "СТП", 5, 2));
            books.put("no grades", gradebook(jdbc, semester, group, student, "КМ"));

            migrate(dataSource, "latest");

            Map<UUID, String> scales = new HashMap<>();
            jdbc.queryForList("SELECT id, grade_scale FROM gradebook")
                    .forEach(row -> scales.put((UUID) row.get("id"), (String) row.get("grade_scale")));
            assertThat(scales.get(books.get("twelve-point grades"))).isEqualTo("TWELVE");
            assertThat(scales.get(books.get("grades within five"))).as("fits the college default").isNull();
            assertThat(scales.get(books.get("no grades"))).isNull();
            assertThat(jdbc.queryForObject("SELECT revision FROM gradebook WHERE id = ?", Long.class,
                    books.get("twelve-point grades"))).as("cached reads of the pinned gradebook go stale").isEqualTo(1);
        }
    }

    private static UUID gradebook(JdbcTemplate jdbc, UUID semester, UUID group, UUID student, String discipline,
                                  int... grades) {
        UUID disciplineId = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO discipline (id, name, short_name, created_at, updated_at)
                VALUES (?, ?, ?, now(), now())""", disciplineId, discipline, discipline);
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO gradebook (id, semester_id, group_id, discipline_id, created_at, updated_at)
                VALUES (?, ?, ?, ?, now(), now())""", id, semester, group, disciplineId);
        for (int grade : grades) {
            UUID column = UUID.randomUUID();
            jdbc.update("""
                    INSERT INTO journal_column (id, gradebook_id, kind, title, anchor_date, created_at, updated_at)
                    VALUES (?, ?, 'CONTROL', 'Контрольна', DATE '2026-10-01', now(), now())""", column, id);
            jdbc.update("""
                    INSERT INTO journal_entry (id, gradebook_id, column_id, student_id, grade, updated_by, created_at,
                                               updated_at)
                    VALUES (?, ?, ?, ?, ?, 'Тест', now(), now())""", UUID.randomUUID(), id, column, student, grade);
        }
        return id;
    }

    private static void migrate(DriverManagerDataSource dataSource, String target) {
        Flyway.configure().dataSource(dataSource).locations("classpath:db/migration").outOfOrder(true).target(target)
                .load().migrate();
    }
}
