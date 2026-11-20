package ua.vtc.rozklad.core.identity.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalStateException;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.entry;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import ua.vtc.rozklad.core.identity.CurrentUserService;
import ua.vtc.rozklad.core.identity.ProfileContribution;
import ua.vtc.rozklad.core.identity.UserProfile;
import ua.vtc.rozklad.core.identity.UserProfileContributor;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/** Merge rules of {@link MeController}: unique keys, no {@code null} contributions, failures are not swallowed. */
class MeControllerMergeTest {

    private static final UUID ACCOUNT = UUID.fromString("a0000000-0000-4000-8000-000000000099");
    private static final CurrentUser USER = new CurrentUser(ACCOUNT, "teacher9", Set.of("TEACHER"));
    private static final UserProfile PROFILE = new UserProfile(ACCOUNT, "teacher9", List.of("TEACHER"), null);

    private final CurrentUserService currentUser = mock(CurrentUserService.class);

    @BeforeEach
    void caller() {
        given(currentUser.profile()).willReturn(PROFILE);
    }

    @Test
    void withoutContributorsTheProfileIsReturnedAsIsAndTheCallerIsNotResolvedAgain() {
        assertThat(controller().me()).isSameAs(PROFILE);
        verify(currentUser, never()).require();
    }

    @Test
    void theCallerIsPassedToEveryContributor() {
        given(currentUser.require()).willReturn(USER);

        UserProfile profile = controller(user -> new ProfileContribution("accountId", user.id().toString())).me();

        assertThat(profile.extensions()).containsExactly(entry("accountId", ACCOUNT.toString()));
        assertThat(profile.userId()).isEqualTo(ACCOUNT);
        assertThat(profile.roles()).containsExactly("TEACHER");
    }

    @Test
    void aKeyContributedTwiceFailsTheRequestEvenWhenOneIsAbsent() {
        given(currentUser.require()).willReturn(USER);
        MeController controller = controller(
                user -> new ProfileContribution("student", "first"),
                user -> ProfileContribution.absent("student"));

        assertThatIllegalStateException().isThrownBy(controller::me)
                .withMessageContaining("'student' is contributed by both");
    }

    @Test
    void aNullContributionFailsTheRequest() {
        given(currentUser.require()).willReturn(USER);
        MeController controller = controller(user -> null);

        assertThatIllegalStateException().isThrownBy(controller::me)
                .withMessageContaining("ProfileContribution.absent(key)");
    }

    @Test
    void aFailingContributorIsNotSwallowed() {
        given(currentUser.require()).willReturn(USER);
        IllegalArgumentException failure = new IllegalArgumentException("boom");
        MeController controller = controller(user -> {
            throw failure;
        });

        assertThatThrownBy(controller::me).isSameAs(failure);
    }

    @Test
    void onlyAbsentContributionsLeaveTheExtensionsEmpty() {
        given(currentUser.require()).willReturn(USER);

        assertThat(controller(user -> ProfileContribution.absent("student")).me().extensions()).isEmpty();
    }

    private MeController controller(UserProfileContributor... contributors) {
        StaticListableBeanFactory beans = new StaticListableBeanFactory();
        for (int i = 0; i < contributors.length; i++) {
            beans.addBean("contributor" + i, contributors[i]);
        }
        return new MeController(currentUser, beans.getBeanProvider(UserProfileContributor.class));
    }
}
