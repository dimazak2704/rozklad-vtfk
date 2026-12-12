package ua.vtc.rozklad.auth.avatar;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.auth.support.PictureServer;
import ua.vtc.rozklad.auth.support.PropertiesFixture;

/** When a Google picture is fetched, what a refusal changes, and the optimistic lock of the hide switch. */
class AvatarServiceTest {

    private static final Instant NOW = Instant.parse("2026-12-12T09:00:00Z");
    private static final UUID ACCOUNT = UUID.fromString("a0000000-0000-4000-8000-000000000101");
    private static final String PICTURE = "https://lh3.googleusercontent.com/a/ACg8oc-synthetic=s96-c";

    private final AvatarStore store = mock(AvatarStore.class);
    private final AvatarFetcher fetcher = mock(AvatarFetcher.class);
    private final AvatarService service = new AvatarService(store, fetcher, new AvatarSigner("test-avatar-url-key", null),
            AvatarFetcherTest.properties(List.of(AvatarProperties.GOOGLE_HOST), true, Duration.ofSeconds(2)),
            PropertiesFixture.dev(), Clock.fixed(NOW, ZoneOffset.UTC));

    @Test
    void aNewPictureIsFetchedReencodedAndStored() {
        when(store.state(ACCOUNT)).thenReturn(Optional.empty());
        when(fetcher.fetch(PICTURE)).thenReturn(new AvatarFetcher.Fetched(PictureServer.jpeg(400, 300)));

        service.refreshFromGoogle(ACCOUNT, PICTURE);

        verify(store).storeImage(eq(ACCOUNT), any(), eq(AvatarService.sha256(PICTURE)), eq(NOW));
    }

    @Test
    void theSamePictureIsNotFetchedAgain() {
        when(store.state(ACCOUNT)).thenReturn(Optional.of(
                new AvatarStore.State(true, AvatarService.sha256(PICTURE), false, 2, NOW)));

        service.refreshFromGoogle(ACCOUNT, PICTURE);

        verifyNoInteractions(fetcher);
        verify(store, never()).storeImage(any(), any(), any(), any());
    }

    @Test
    void theSilhouetteOrAnUnreadablePictureRemovesThePhotoAndIsRemembered() {
        when(store.state(ACCOUNT)).thenReturn(Optional.empty());
        when(fetcher.fetch(PICTURE)).thenReturn(new AvatarFetcher.Silhouette());
        service.refreshFromGoogle(ACCOUNT, PICTURE);
        verify(store).clearImage(ACCOUNT, AvatarService.sha256(PICTURE), NOW);

        String other = PICTURE.replace("synthetic", "broken");
        when(fetcher.fetch(other)).thenReturn(new AvatarFetcher.Fetched("not an image".getBytes()));
        service.refreshFromGoogle(ACCOUNT, other);
        verify(store).clearImage(ACCOUNT, AvatarService.sha256(other), NOW);
    }

    @Test
    void aFailedOrRefusedFetchKeepsThePhotoAndNeverStopsTheSignIn() {
        when(store.state(ACCOUNT)).thenReturn(Optional.empty());
        when(fetcher.fetch(PICTURE)).thenReturn(new AvatarFetcher.Failed("timeout"));
        service.refreshFromGoogle(ACCOUNT, PICTURE);
        when(fetcher.fetch(PICTURE)).thenReturn(new AvatarFetcher.Refused());
        service.refreshFromGoogle(ACCOUNT, PICTURE);
        when(fetcher.fetch(PICTURE)).thenThrow(new IllegalStateException("boom"));
        service.refreshFromGoogle(ACCOUNT, PICTURE);
        service.refreshFromGoogle(ACCOUNT, null);
        service.refreshFromGoogle(ACCOUNT, " ");

        verify(store, never()).storeImage(any(), any(), any(), any());
        verify(store, never()).clearImage(any(), any(), any());
    }

    @Test
    void theHideSwitchNeedsTheCurrentVersion() {
        when(store.state(ACCOUNT)).thenReturn(Optional.of(new AvatarStore.State(true, null, false, 3, NOW)));

        assertThatThrownBy(() -> service.setHidden(ACCOUNT, true, 2L)).isInstanceOfSatisfying(AvatarRefusal.class,
                refused -> assertThat(refused.problem()).isEqualTo(AvatarRefusal.Problem.VERSION_CONFLICT));
        assertThatThrownBy(() -> service.setHidden(ACCOUNT, true, null)).isInstanceOfSatisfying(AvatarRefusal.class,
                refused -> assertThat(refused.problem()).isEqualTo(AvatarRefusal.Problem.VERSION_REQUIRED));
        assertThatThrownBy(() -> service.setHidden(ACCOUNT, null, 3L)).isInstanceOfSatisfying(AvatarRefusal.class,
                refused -> assertThat(refused.problem()).isEqualTo(AvatarRefusal.Problem.HIDDEN_REQUIRED));
        verify(store, never()).setHidden(any(), anyBoolean(), anyLong(), any());
    }

    @Test
    void aRaceLostAtTheUpdateIsAConflictToo() {
        when(store.state(ACCOUNT)).thenReturn(Optional.of(new AvatarStore.State(true, null, false, 3, NOW)));
        when(store.setHidden(ACCOUNT, true, 3, NOW)).thenReturn(false);

        assertThatThrownBy(() -> service.setHidden(ACCOUNT, true, 3L)).isInstanceOf(AvatarRefusal.class);
    }

    @Test
    void theOwnUrlIsSameOriginUnderTheIssuerPathAndAbsentWhenHidden() {
        when(store.state(ACCOUNT)).thenReturn(Optional.of(new AvatarStore.State(true, null, false, 3, NOW)));
        assertThat(service.own(ACCOUNT).url())
                .isEqualTo("/auth/avatars/" + ACCOUNT + "?v=3&sig=SfZKLUdaodRBEEvtw8cOSv4HhwvMaqxwDGzlGixcjno");

        when(store.state(ACCOUNT)).thenReturn(Optional.of(new AvatarStore.State(true, null, true, 4, NOW)));
        assertThat(service.own(ACCOUNT).url()).isNull();
        assertThat(AvatarService.urlPrefix("https://rozklad.example/auth")).isEqualTo("/auth/avatars/");
        assertThat(AvatarService.urlPrefix("https://rozklad.example")).isEqualTo("/avatars/");
    }
}
