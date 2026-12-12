package ua.vtc.rozklad.core.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.mock;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.catalog.TeacherRepository;
import ua.vtc.rozklad.core.identity.internal.AccessDtos.AccessDto;
import ua.vtc.rozklad.core.identity.internal.AccessDtos.UpdateRequest;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.security.Roles;

/** «Доступи» and student accounts: never listed (auth is asked without them), never turned into staff. */
class AccessServiceTest {

    private final List<String> excludedRoles = new ArrayList<>();
    private final FakeIdentityProvider auth = new FakeIdentityProvider() {
        @Override
        public List<Account> listUsers(String excludeRole) {
            excludedRoles.add(excludeRole);
            return super.listUsers(excludeRole);
        }
    };
    private final TeacherRepository teachers = mock(TeacherRepository.class);
    private final AccessService access = new AccessService(auth, teachers, mock(InviteService.class),
            mock(AccountLinkLocks.class), new AccountEmails(auth),
            Clock.fixed(Instant.parse("2026-11-20T08:00:00Z"), ZoneId.of("Europe/Kyiv")));

    @Test
    void theListAsksAuthWithoutStudentsAndShowsOnlyStaff() {
        given(teachers.findAllByAccountIdIn(any())).willReturn(List.of());
        UUID admin = auth.usableAdmin("admin");
        auth.grantedByEmail("student1@demo.rozklad.local", Set.of(Roles.STUDENT));

        List<AccessDto> listed = access.list(null, null, null);

        assertThat(excludedRoles).containsExactly(Roles.STUDENT);
        assertThat(listed).extracting(AccessDto::id).containsExactly(admin);
    }

    @Test
    void aStudentAccountCannotBeEditedIntoStaff() {
        UUID student = auth.grantedByEmail("student2@demo.rozklad.local", Set.of(Roles.STUDENT));

        assertThatThrownBy(() -> access.update(student, new UpdateRequest(Set.of(Roles.ADMIN), null, null), "admin"))
                .isInstanceOfSatisfying(BusinessRuleException.class, error -> {
                    assertThat(error.getCode()).isEqualTo("STUDENT_ACCOUNT");
                    assertThat(error.getMessage()).contains("картці студента");
                });
        assertThat(auth.user(student)).hasValueSatisfying(user ->
                assertThat(user.roles()).containsExactly(Roles.STUDENT));
    }
}
