package ua.vtc.rozklad.core.reports.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.Employment;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.catalog.TeacherInfo;
import ua.vtc.rozklad.core.reports.ReportChannel;
import ua.vtc.rozklad.core.reports.ReportTarget;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.security.CurrentUser;
import ua.vtc.rozklad.core.shared.security.Roles;

/** {@link ReportAccess}: admin everything, curator own groups only, teacher self, student own documents only. */
class ReportAccessTest {

    private static final UUID KI1 = UUID.fromString("0190f0a0-0000-7000-8000-0000000000a1");
    private static final UUID KI2 = UUID.fromString("0190f0a0-0000-7000-8000-0000000000a2");
    private static final UUID MISSING = UUID.fromString("0190f0a0-0000-7000-8000-0000000000ff");
    private static final UUID CURATOR = UUID.fromString("0190f0a0-0000-7000-8000-0000000000c1");
    private static final UUID OTHER_TEACHER = UUID.fromString("0190f0a0-0000-7000-8000-0000000000c2");
    private static final UUID STUDENT = UUID.fromString("0190f0a0-0000-7000-8000-0000000000d1");

    private static final CurrentUser ADMIN = new CurrentUser(UUID.randomUUID(), "admin", Set.of(Roles.ADMIN));
    private static final CurrentUser CURATOR_USER = new CurrentUser(UUID.randomUUID(), "curator", Set.of(Roles.TEACHER));
    private static final CurrentUser OTHER_USER = new CurrentUser(UUID.randomUUID(), "other", Set.of(Roles.TEACHER));
    private static final CurrentUser UNLINKED = new CurrentUser(UUID.randomUUID(), "unlinked", Set.of(Roles.TEACHER));
    private static final CurrentUser STUDENT_USER = new CurrentUser(UUID.randomUUID(), "student", Set.of(Roles.STUDENT));

    private final CatalogQueries catalog = mock(CatalogQueries.class);
    private ReportAccess access;

    @BeforeEach
    void catalog() {
        when(catalog.group(KI1)).thenReturn(Optional.of(group(KI1, "4КІ1", CURATOR)));
        when(catalog.group(KI2)).thenReturn(Optional.of(group(KI2, "4КІ2", OTHER_TEACHER)));
        when(catalog.group(MISSING)).thenReturn(Optional.empty());
        when(catalog.teacherByAccount(CURATOR_USER.id())).thenReturn(Optional.of(teacher(CURATOR)));
        when(catalog.teacherByAccount(OTHER_USER.id())).thenReturn(Optional.of(teacher(OTHER_TEACHER)));
        when(catalog.teacherByAccount(UNLINKED.id())).thenReturn(Optional.empty());
        access = withStudents(Map.of(STUDENT_USER.id(), STUDENT));
    }

    @Test
    void anAdminBuildsEveryReportInBothStaffChannels() {
        for (ReportChannel channel : List.of(ReportChannel.ADMIN, ReportChannel.STAFF)) {
            assertThatCode(() -> access.check(channel, ADMIN, null, ReportTarget.group(KI2))).doesNotThrowAnyException();
            assertThatCode(() -> access.check(channel, ADMIN, null, ReportTarget.college())).doesNotThrowAnyException();
            assertThatCode(() -> access.check(channel, ADMIN, null, ReportTarget.student(STUDENT)))
                    .doesNotThrowAnyException();
        }
    }

    @Test
    void theAdminChannelIsForAdminsOnly() {
        assertForbidden(() -> access.check(ReportChannel.ADMIN, CURATOR_USER, null, ReportTarget.group(KI1)));
    }

    @Test
    void aCuratorGetsReportsOfOwnGroupOnly() {
        assertThatCode(() -> access.check(ReportChannel.STAFF, CURATOR_USER, null, ReportTarget.group(KI1)))
                .doesNotThrowAnyException();
        assertForbidden(() -> access.check(ReportChannel.STAFF, CURATOR_USER, null, ReportTarget.group(KI2)));
        assertForbidden(() -> access.check(ReportChannel.STAFF, UNLINKED, null, ReportTarget.group(KI1)));
    }

    @Test
    void aGroupThatDoesNotExistIs404ForEveryone() {
        assertThatThrownBy(() -> access.check(ReportChannel.STAFF, CURATOR_USER, null, ReportTarget.group(MISSING)))
                .isInstanceOf(NotFoundException.class);
        assertThatThrownBy(() -> access.check(ReportChannel.ADMIN, ADMIN, null, ReportTarget.group(MISSING)))
                .isInstanceOf(NotFoundException.class);
    }

    @Test
    void readingABuiltJobSkipsTheExistenceCheckForAdminsOnly() {
        for (ReportChannel channel : List.of(ReportChannel.ADMIN, ReportChannel.STAFF)) {
            assertThatCode(() -> access.checkRead(channel, ADMIN, null, ReportTarget.group(MISSING)))
                    .doesNotThrowAnyException();
        }
        verify(catalog, never()).group(any());

        assertForbidden(() -> access.checkRead(ReportChannel.ADMIN, CURATOR_USER, null, ReportTarget.group(KI1)));
        assertForbidden(() -> access.checkRead(ReportChannel.STAFF, CURATOR_USER, null, ReportTarget.group(KI2)));
        assertThatThrownBy(() -> access.checkRead(ReportChannel.STAFF, CURATOR_USER, null,
                ReportTarget.group(MISSING))).isInstanceOf(NotFoundException.class);
    }

    @Test
    void aTeacherGetsReportsAboutThemselvesButNeverCollegeOrStudentReports() {
        assertThatCode(() -> access.check(ReportChannel.STAFF, OTHER_USER, null, ReportTarget.teacher(OTHER_TEACHER)))
                .doesNotThrowAnyException();
        assertForbidden(() -> access.check(ReportChannel.STAFF, OTHER_USER, null, ReportTarget.teacher(CURATOR)));
        assertForbidden(() -> access.check(ReportChannel.STAFF, CURATOR_USER, null, ReportTarget.college()));
        assertForbidden(() -> access.check(ReportChannel.STAFF, CURATOR_USER, null, ReportTarget.student(STUDENT)));
    }

    @Test
    void aStudentGetsOnlyDocumentsAboutThemselves() {
        UUID own = access.requireStudentId(STUDENT_USER);

        assertThat(own).isEqualTo(STUDENT);
        assertThatCode(() -> access.check(ReportChannel.STUDENT, STUDENT_USER, own, ReportTarget.student(STUDENT)))
                .doesNotThrowAnyException();
        assertForbidden(() -> access.check(ReportChannel.STUDENT, STUDENT_USER, own,
                ReportTarget.student(UUID.randomUUID())));
        assertForbidden(() -> access.check(ReportChannel.STUDENT, STUDENT_USER, own, ReportTarget.group(KI1)));
    }

    @Test
    void anUnlinkedStudentOrAMissingResolverIsRefused() {
        assertThatThrownBy(() -> access.requireStudentId(new CurrentUser(UUID.randomUUID(), "s", Set.of(Roles.STUDENT))))
                .isInstanceOfSatisfying(ErrorResponseException.class, e -> assertThat(code(e))
                        .isEqualTo(ReportProblems.NOT_LINKED));
        ReportAccess withoutResolver = new ReportAccess(catalog,
                new StaticListableBeanFactory().getBeanProvider(StudentSelf.class));
        assertThatThrownBy(() -> withoutResolver.requireStudentId(STUDENT_USER))
                .isInstanceOfSatisfying(ErrorResponseException.class, e -> {
                    assertThat(e.getStatusCode().value()).isEqualTo(403);
                    assertThat(code(e)).isEqualTo(ReportProblems.NOT_LINKED);
                });
    }

    private ReportAccess withStudents(Map<UUID, UUID> studentsByAccount) {
        StaticListableBeanFactory beans = new StaticListableBeanFactory();
        beans.addBean("studentSelf", (StudentSelf) account -> Optional.ofNullable(studentsByAccount.get(account)));
        return new ReportAccess(catalog, beans.getBeanProvider(StudentSelf.class));
    }

    private static void assertForbidden(org.assertj.core.api.ThrowableAssert.ThrowingCallable call) {
        assertThatThrownBy(call).isInstanceOfSatisfying(ErrorResponseException.class, e -> {
            assertThat(e.getStatusCode().value()).isEqualTo(403);
            assertThat(code(e)).isEqualTo(ReportProblems.FORBIDDEN);
        });
    }

    private static Object code(ErrorResponseException e) {
        return e.getBody().getProperties().get("code");
    }

    private static GroupInfo group(UUID id, String code, UUID curator) {
        return new GroupInfo(id, code, 4, null, 1, 25, 1, curator, null, true, List.of());
    }

    private static TeacherInfo teacher(UUID id) {
        return new TeacherInfo(id, "Тестенко", "Олег", "Петрович", "Тестенко О.П.", "Тестенко О.П.", null,
                Employment.STAFF, true, null);
    }
}
