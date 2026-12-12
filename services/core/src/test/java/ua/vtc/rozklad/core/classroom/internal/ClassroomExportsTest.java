package ua.vtc.rozklad.core.classroom.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.classroom.ClassroomProvider;
import ua.vtc.rozklad.core.classroom.CourseState;
import ua.vtc.rozklad.core.classroom.CuratorState;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDirectory.GroupCard;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDirectory.Semester;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.DisciplineDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.GroupDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.LinkDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.RowDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.RowRole;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.TeacherDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomService.GroupRows;
import ua.vtc.rozklad.officedocs.Paragraph;
import ua.vtc.rozklad.officedocs.ReportDocument;
import ua.vtc.rozklad.officedocs.Table;
import ua.vtc.rozklad.officedocs.Title;
import ua.vtc.rozklad.officedocs.XlsxReportWriter;

/** The curator's list: one row per gradebook, «не створено» for missing classes, demo classes marked. */
class ClassroomExportsTest {

    private static final UUID GROUP = UUID.randomUUID();

    @Test
    void theListHasOneRowPerGradebookAndMarksDemoClasses() {
        RowDto linked = row("Сучасні технології проєктування", link(ClassroomProvider.FAKE, "abc2def",
                CourseState.ACTIVE));
        RowDto provisioned = row("Веб-програмування", link(ClassroomProvider.DOMAIN, null, CourseState.PROVISIONED));
        RowDto missing = row("Налагодження комп'ютерних систем", null);
        ReportDocument document = ClassroomExports.document(new GroupRows(
                new Semester(UUID.randomUUID(), "I семестр 2026/2027", LocalDate.of(2026, 9, 1), "2026/27"),
                new GroupCard(GROUP, "4КІ1", UUID.randomUUID(), "Кренцін М.Д.", "curator@college.test", null),
                List.of(linked, provisioned, missing)));

        Title title = (Title) document.sections().getFirst().blocks().getFirst();
        assertThat(title.text()).isEqualTo("КЛАСИ GOOGLE CLASSROOM ГРУПИ 4КІ1");
        assertThat(title.subtitles()).containsExactly("I семестр 2026/2027, 2026/27 навчальний рік");
        Table table = document.sections().getFirst().blocks().stream().filter(Table.class::isInstance)
                .map(Table.class::cast).findFirst().orElseThrow();
        assertThat(table.rows()).hasSize(3);
        assertThat(table.rows().get(0).cells().get(4).value()).isEqualTo("abc2def");
        assertThat(table.rows().get(1).cells().get(4).value()).isEqualTo("клас ще не активний");
        assertThat(table.rows().get(2).cells().get(3).value()).isEqualTo(ClassroomExports.NOT_CREATED);
        assertThat(document.sections().getFirst().blocks()).anySatisfy(block -> assertThat(block)
                .isInstanceOfSatisfying(Paragraph.class, p -> assertThat(p.text()).startsWith("Демо-Classroom")));
        assertThat(new XlsxReportWriter().toBytes(document)).startsWith(0x50, 0x4b);
    }

    @Test
    void aGroupWithoutGradebooksSaysSo() {
        ReportDocument document = ClassroomExports.document(new GroupRows(
                new Semester(UUID.randomUUID(), "I семестр", LocalDate.of(2026, 9, 1), "2026/27"),
                new GroupCard(GROUP, "3КІ1", null, null, null, null), List.of()));
        assertThat(document.sections().getFirst().blocks()).anySatisfy(block -> assertThat(block)
                .isInstanceOfSatisfying(Paragraph.class, p -> assertThat(p.text()).contains("немає журналів")));
    }

    private static RowDto row(String discipline, LinkDto link) {
        return new RowDto(UUID.randomUUID(), new GroupDto(GROUP, "4КІ1"),
                new DisciplineDto(UUID.randomUUID(), discipline, "Д"), RowRole.CURATOR, false, discipline, link);
    }

    private static LinkDto link(ClassroomProvider provider, String code, CourseState state) {
        return new LinkDto("123456789012", "Клас", code, "https://classroom.google.com/c/MTIz", state, provider,
                provider == ClassroomProvider.FAKE, true, CuratorState.ADDED,
                new TeacherDto(UUID.randomUUID(), "Непийвода М.В."), "nepyivoda", Instant.EPOCH, 0);
    }
}
