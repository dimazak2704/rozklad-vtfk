package ua.vtc.rozklad.notification.core;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDate;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import ua.vtc.rozklad.notification.core.CoreDtos.PublicGroup;
import ua.vtc.rozklad.notification.core.CoreDtos.PublicTeacher;
import ua.vtc.rozklad.notification.support.CoreFixtures;
import ua.vtc.rozklad.notification.support.IntegrationTest;
import ua.vtc.rozklad.notification.text.TeacherLabels;

/** The catalog cache (1 h) must not hide a teacher or group the dispatcher has just created. */
class CoreQueriesIT extends IntegrationTest {

    private static final UUID NEW_TEACHER = UUID.fromString("0b7c1d2e-3f40-4a51-8b62-7c83d94ea5f6");
    private static final UUID NEW_GROUP = UUID.fromString("1c8d2e3f-4051-4b62-9c73-8d94ea5fb607");

    @Autowired
    private CoreQueries queries;
    @Autowired
    private StringRedisTemplate redis;

    @Test
    void teacherCreatedAfterTheCatalogWasCachedIsFound() {
        assertThat(queries.teacher(CoreFixtures.TEACHER_KRENTSIN)).isPresent();
        core.addTeacher(new PublicTeacher(NEW_TEACHER, "Сумісник О.П.", "Сумісник"));

        assertThat(queries.teacher(NEW_TEACHER)).get().extracting(PublicTeacher::label).isEqualTo("Сумісник О.П.");
        int calls = core.teacherCalls();
        assertThat(queries.teacher(NEW_TEACHER)).isPresent();
        assertThat(queries.teacher(CoreFixtures.TEACHER_NEPYIVODA)).isPresent();
        assertThat(core.teacherCalls()).as("known ids are served from the cache").isEqualTo(calls);
    }

    @Test
    void groupCreatedAfterTheCatalogWasCachedIsFound() {
        assertThat(queries.group(CoreFixtures.GROUP_4KI1)).isPresent();
        core.addGroup(new PublicGroup(NEW_GROUP, "1КІ9", 1, 1));

        assertThat(queries.group(NEW_GROUP)).get().extracting(PublicGroup::code).isEqualTo("1КІ9");
        assertThat(queries.groups()).extracting(PublicGroup::code).contains("1КІ9");
    }

    @Test
    void teacherLabelsCompleteInitialsFromThePublicFullName() {
        core.addTeacher(new PublicTeacher(NEW_TEACHER, "Сумісник", "Сумісник", "Сумісник Олег Петрович", "Олег"));

        TeacherLabels labels = queries.teacherLabels();
        assertThat(labels.label(NEW_TEACHER, "Сумісник")).isEqualTo("Сумісник О. П.");
        assertThat(labels.label(CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.")).isEqualTo("Кренцін М. Д.");
        assertThat(labels.label(null, "Гість")).isEqualTo("Гість");
    }

    @Test
    void teacherLabelsFallBackToTheShortFormWhileCoreIsDown() {
        core.setUnavailable(true);

        assertThat(queries.teacherLabels().label(CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.")).isEqualTo("Кренцін М. Д.");
    }

    @Test
    void unknownIdIsStillEmptyAfterOneReload() {
        assertThat(queries.teacher(NEW_TEACHER)).isEmpty();
        assertThat(queries.group(NEW_GROUP)).isEmpty();
    }

    @Test
    void missingIdWhileCoreIsDownKeepsTheCachedCatalog() {
        assertThat(queries.groups()).isNotEmpty();
        assertThat(queries.teachers()).isNotEmpty();
        core.setUnavailable(true);

        assertThatThrownBy(() -> queries.group(NEW_GROUP)).isInstanceOf(UpstreamUnavailableException.class);
        assertThatThrownBy(() -> queries.teacher(NEW_TEACHER)).isInstanceOf(UpstreamUnavailableException.class);

        assertThat(queries.groups()).extracting(PublicGroup::id).contains(CoreFixtures.GROUP_4KI1);
        assertThat(queries.group(CoreFixtures.GROUP_4KI1)).isPresent();
        assertThat(queries.teacher(CoreFixtures.TEACHER_KRENTSIN)).isPresent();
    }

    /** core announces no edit of a bell profile, so only the short life of the copy brings the new times. */
    @Test
    void bellTimesAreCachedOnlyForMinutes() {
        queries.bells(LocalDate.of(2026, 10, 19));
        assertThat(redis.getExpire("rozklad:notification:cache:bells:2026-10-19")).isBetween(1L, 300L);
    }

    @Test
    void repeatedMissesReloadTheCatalogAtMostOncePerMinute() {
        assertThat(queries.teachers()).isNotEmpty();
        int calls = core.teacherCalls();

        for (int i = 0; i < 5; i++) {
            assertThat(queries.teacher(NEW_TEACHER)).isEmpty();
        }

        assertThat(core.teacherCalls()).as("one forced reload, the rest served from the cache").isEqualTo(calls + 1);
    }
}
