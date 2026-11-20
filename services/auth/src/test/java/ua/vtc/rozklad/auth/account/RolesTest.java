package ua.vtc.rozklad.auth.account;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

/** DEC-15: STUDENT never shares an account with a staff role; staff are ADMIN and TEACHER only. */
class RolesTest {

    @Test
    void staffAreAdminAndTeacherAndEveryRoleIsKnown() {
        assertThat(Roles.STAFF).containsExactlyInAnyOrder("ADMIN", "TEACHER");
        assertThat(Roles.ALL).containsExactlyInAnyOrder("ADMIN", "TEACHER", "STUDENT");
    }

    @Test
    void aStudentWithAStaffRoleIsNotCombinable() {
        assertThat(Roles.combinable(Set.of("STUDENT"))).isTrue();
        assertThat(Roles.combinable(Set.of("ADMIN", "TEACHER"))).isTrue();
        assertThat(Roles.combinable(Set.of("STUDENT", "TEACHER"))).isFalse();
        assertThat(Roles.combinable(Set.of("STUDENT", "ADMIN"))).isFalse();
        assertThat(Roles.combinable(Set.of())).isTrue();
    }

    @Test
    void anyStaffLooksForAdminOrTeacherOnly() {
        assertThat(Roles.anyStaff(List.of("TEACHER"))).isTrue();
        assertThat(Roles.anyStaff(List.of("STUDENT", "SERVICE"))).isFalse();
        assertThat(Roles.anyStaff(List.of())).isFalse();
    }
}
