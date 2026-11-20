package ua.vtc.rozklad.core.contingent.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.contingent.StudentRepository;
import ua.vtc.rozklad.core.contingent.internal.StudentProfileContributor.StudentProfile;
import ua.vtc.rozklad.core.contingent.internal.StudentProfileContributor.StudentSubgroup;
import ua.vtc.rozklad.core.identity.ProfileContribution;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

class StudentProfileContributorTest {

    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-11-20T08:00:00Z"), ZoneId.of("Europe/Kyiv"));
    private final StudentRepository students = mock(StudentRepository.class);
    private final StudentProfileContributor contributor = new StudentProfileContributor(students, CLOCK);

    @Test
    void staffAndServicesCostNoQuery() {
        ProfileContribution teacher = contributor.contribute(new CurrentUser(UUID.randomUUID(), "krentsin",
                Set.of("TEACHER")));
        ProfileContribution service = contributor.contribute(new CurrentUser(null, "svc", Set.of("STUDENT")));

        assertThat(teacher.isPresent()).isFalse();
        assertThat(teacher.key()).isEqualTo("student");
        assertThat(service.isPresent()).isFalse();
        verifyNoInteractions(students);
    }

    @Test
    void anUnlinkedStudentAccountHasNoKey() {
        given(students.findProfileRowsByAccountId(any(), any())).willReturn(List.of());

        assertThat(contributor.contribute(student(UUID.randomUUID())).isPresent()).isFalse();
    }

    @Test
    void rowsBecomeOneProfileWithTheDefaultSubgroupFirst() {
        UUID account = UUID.randomUUID();
        UUID studentId = UUID.randomUUID();
        UUID group = UUID.randomUUID();
        UUID discipline = UUID.randomUUID();
        given(students.findProfileRowsByAccountId(account, LocalDate.of(2026, 11, 20))).willReturn(List.of(
                new Object[] {studentId, group, "4КІ1", discipline, 2},
                new Object[] {studentId, group, "4КІ1", null, 1}));

        ProfileContribution contribution = contributor.contribute(student(account));

        assertThat(contribution.value()).isEqualTo(new StudentProfile(studentId, group, "4КІ1",
                List.of(new StudentSubgroup(null, 1), new StudentSubgroup(discipline, 2))));
    }

    @Test
    void aStudentWithoutGroupOrSubgroupsKeepsTheId() {
        UUID studentId = UUID.randomUUID();

        StudentProfile profile = StudentProfileContributor.profile(List.<Object[]>of(
                new Object[] {studentId, null, null, null, null}));

        assertThat(profile).isEqualTo(new StudentProfile(studentId, null, null, List.of()));
    }

    private static CurrentUser student(UUID account) {
        return new CurrentUser(account, "student1", Set.of("STUDENT"));
    }
}
