package ua.vtc.rozklad.core.shared.security;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class CurrentUserTest {

    private static CurrentUser with(String... roles) {
        return new CurrentUser(UUID.randomUUID(), "user", Set.of(roles));
    }

    @Test
    void dispatcherIsOfficeButNotAdmin() {
        CurrentUser user = with(Roles.DISPATCHER);

        assertThat(user.isDispatcher()).isTrue();
        assertThat(user.isOffice()).isTrue();
        assertThat(user.isAdmin()).isFalse();
        assertThat(user.isTeacher()).isFalse();
    }

    @Test
    void adminIsOfficeButNotDispatcher() {
        CurrentUser user = with(Roles.ADMIN);

        assertThat(user.isAdmin()).isTrue();
        assertThat(user.isOffice()).isTrue();
        assertThat(user.isDispatcher()).isFalse();
    }

    @Test
    void dispatcherWithTeacherRoleKeepsBoth() {
        CurrentUser user = with(Roles.DISPATCHER, Roles.TEACHER);

        assertThat(user.isOffice()).isTrue();
        assertThat(user.isTeacher()).isTrue();
        assertThat(user.isAdmin()).isFalse();
    }

    @Test
    void teacherServiceAndEmptyAreNotOffice() {
        assertThat(with(Roles.TEACHER).isOffice()).isFalse();
        assertThat(with(Roles.SERVICE, Roles.SERVICE_NOTIFICATION).isOffice()).isFalse();
        assertThat(new CurrentUser(null, "anon", null).isOffice()).isFalse();
        assertThat(new CurrentUser(null, "anon", null).isDispatcher()).isFalse();
    }
}
