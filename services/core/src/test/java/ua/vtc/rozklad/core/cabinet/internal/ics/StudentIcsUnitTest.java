package ua.vtc.rozklad.core.cabinet.internal.ics;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.contracts.Parity;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleDtos.Day;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleDtos.Lesson;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleDtos.StudentGroupDto;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.TeacherRef;
import ua.vtc.rozklad.core.timetable.LessonViewKind;

/** Calendar tokens (format, entropy, hashing) and the student's calendar events. */
class StudentIcsUnitTest {

    @Test
    void tokensAre43UrlSafeCharactersAndNeverRepeat() {
        Set<String> seen = new HashSet<>();
        for (int i = 0; i < 200; i++) {
            String token = CalendarTokenService.newToken();
            assertThat(token).matches(CalendarTokenService.TOKEN);
            assertThat(seen.add(token)).isTrue();
        }
    }

    @Test
    void onlyTheHashIsKept() {
        String token = CalendarTokenService.newToken();
        assertThat(CalendarTokenService.hash(token)).matches("[0-9a-f]{64}").doesNotContain(token)
                .isEqualTo(CalendarTokenService.hash(token));
        assertThat(CalendarTokenService.hash(token)).isNotEqualTo(CalendarTokenService.hash(token + "x"));
    }

    @Test
    void anEventCarriesTheTimetableOnlyInKyivTime() {
        Day day = new Day(LocalDate.of(2026, 11, 20), 5, "П'ятниця", Parity.NUMERATOR, true, null,
                new StudentGroupDto(UUID.randomUUID(), "4КІ1"), List.of(), List.of());
        Lesson lesson = new Lesson(UUID.randomUUID(), 2, LocalTime.of(9, 50), LocalTime.of(10, 50),
                new DisciplineRef(UUID.randomUUID(), "СТП", "Сучасні технології проєктування", null),
                new TeacherRef(UUID.randomUUID(), "Тестенко О.П.", "Тестенко Олег"), null, 1, false, null,
                LessonViewKind.SUBSTITUTED, true, null, "Відп.", UUID.randomUUID(), true, true);

        IcsWriter.Event event = StudentIcsService.event(day, lesson, Instant.parse("2026-11-20T08:00:00Z"));

        assertThat(event.start()).isEqualTo(Instant.parse("2026-11-20T07:50:00Z"));
        assertThat(event.end()).isEqualTo(Instant.parse("2026-11-20T08:50:00Z"));
        assertThat(event.summary()).isEqualTo("Зміна: СТП (підгр. 1) — Тестенко О.П.");
        assertThat(event.description()).contains("Група: 4КІ1 (підгр. 1)", "Заміна (Відп.)", "Дистанційно");
        assertThat(event.location()).isEqualTo("Дистанційно");

        String calendar = IcsWriter.write("Мій розклад 4КІ1 — ВТФК", List.of(event));
        assertThat(calendar).startsWith("BEGIN:VCALENDAR\r\n").endsWith("END:VCALENDAR\r\n")
                .contains("DTSTART:20261120T075000Z", "UID:" + lesson.id() + "@cabinet.rozklad.vtfk");
    }

    @Test
    void freeTextCannotStartAPropertyOfItsOwn() {
        assertThat(IcsWriter.escape("a;b,c\nEND:VEVENT")).isEqualTo("a\\;b\\,c\\nEND:VEVENT");
    }
}
