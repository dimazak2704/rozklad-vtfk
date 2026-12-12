package ua.vtc.rozklad.core.search.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.identity.AvatarUrls;
import ua.vtc.rozklad.core.search.SearchHit;
import ua.vtc.rozklad.core.search.SearchHitType;
import ua.vtc.rozklad.core.search.internal.SearchService.Found;

class SearchAvatarsTest {

    private static final UUID WITH_PHOTO = UUID.fromString("a0000000-0000-4000-8000-0000000000a1");
    private static final UUID HIDDEN = UUID.fromString("a0000000-0000-4000-8000-0000000000a2");

    private static SearchHit hit(SearchHitType type, String label) {
        return new SearchHit(type, UUID.randomUUID(), label, null, null, "/t/x", null);
    }

    @Test
    void photosGoOnlyToPeopleWithAVisibleOne() {
        List<Collection<UUID>> asked = new ArrayList<>();
        AvatarUrls avatars = ids -> {
            asked.add(List.copyOf(ids));
            return Map.of(WITH_PHOTO, "/auth/avatars/" + WITH_PHOTO + "?v=1&sig=s");
        };
        List<SearchHit> hits = SearchService.withAvatars(List.of(
                new Found(hit(SearchHitType.GRADEBOOK, "СТП"), null),
                new Found(hit(SearchHitType.STUDENT, "Пробенко Олег"), HIDDEN),
                new Found(hit(SearchHitType.TEACHER, "Тестовий Т.Т."), WITH_PHOTO)), avatars);

        assertThat(asked).containsExactly(List.of(HIDDEN, WITH_PHOTO));
        assertThat(hits).extracting(SearchHit::avatarUrl)
                .containsExactly(null, null, "/auth/avatars/" + WITH_PHOTO + "?v=1&sig=s");
        assertThat(hits).extracting(SearchHit::label).containsExactly("СТП", "Пробенко Олег", "Тестовий Т.Т.");
    }

    @Test
    void withoutAccountsAuthIsNotAsked() {
        AvatarUrls avatars = ids -> {
            throw new AssertionError("no account to ask about");
        };
        assertThat(SearchService.withAvatars(List.of(new Found(hit(SearchHitType.GRADEBOOK, "СТП"), null)), avatars))
                .hasSize(1);
    }

    @Test
    void aHitUrlMustStayOnTheSite() {
        org.assertj.core.api.Assertions.assertThatIllegalArgumentException().isThrownBy(() -> new SearchHit(
                SearchHitType.TEACHER, UUID.randomUUID(), "x", null, null, "https://evil.example/t", null));
    }
}
