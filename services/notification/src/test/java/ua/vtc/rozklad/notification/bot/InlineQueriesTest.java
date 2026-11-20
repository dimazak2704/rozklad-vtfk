package ua.vtc.rozklad.notification.bot;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import ua.vtc.rozklad.notification.bot.BotUpdate.InlineRequest;
import ua.vtc.rozklad.notification.config.InfrastructureConfig;
import ua.vtc.rozklad.notification.core.CoreDtos.SearchHit;
import ua.vtc.rozklad.notification.core.CoreQueries;
import ua.vtc.rozklad.notification.core.CoreQueries.DaySchedule;
import ua.vtc.rozklad.notification.core.OwnerType;
import ua.vtc.rozklad.notification.support.CoreFixtures;
import ua.vtc.rozklad.notification.telegram.TelegramApi.InlineArticle;
import ua.vtc.rozklad.notification.text.TeacherLabels;

/**
 * Inline answers can be posted into any chat, so they never carry per-student data (diploma ROADMAP §5.6): only
 * groups, teachers and rooms are offered, whatever core's search returns.
 */
class InlineQueriesTest {

    private static final long USER = 5001;
    /** Synthetic student hit, the shape core's search may return once it finds students (lane 3-6a). */
    private static final SearchHit STUDENT = new SearchHit("STUDENT", UUID.randomUUID(), "Тестенко Олена",
            "4КІ1 · підгрупа 1", "/admin/students/1");
    private static final SearchHit GROUP = new SearchHit("GROUP", CoreFixtures.GROUP_4KI1, "4КІ1", null, "/g/4КІ1");

    private final ChatAccess access = mock(ChatAccess.class);
    private final CoreQueries queries = mock(CoreQueries.class);
    private final BotReplies replies = mock(BotReplies.class);
    private final Clock clock = Clock.fixed(Instant.parse("2026-11-19T08:00:00Z"), InfrastructureConfig.KYIV);
    private final InlineQueries inline = new InlineQueries(access, queries, replies, clock);

    @BeforeEach
    void allowed() {
        when(access.mayTalkTo(USER)).thenReturn(true);
        when(queries.teacherLabels()).thenReturn(TeacherLabels.SHORT_FORM);
        when(queries.day(eq(OwnerType.GROUP), eq(CoreFixtures.GROUP_4KI1), any(LocalDate.class)))
                .thenAnswer(call -> new DaySchedule(OwnerType.GROUP, CoreFixtures.GROUP_4KI1, "4КІ1",
                        CoreFixtures.day4ki1(call.getArgument(2))));
    }

    @Test
    void aStudentHitIsNeverOffered() {
        when(queries.search("Тестенко")).thenReturn(List.of(STUDENT));

        inline.onQuery(new InlineRequest(1, "q-1", USER, "Тестенко"));

        verify(replies).answerInline(eq("q-1"), eq(List.of()));
        verify(queries, never()).day(any(), any(), any(LocalDate.class));
    }

    @Test
    void studentHitsDoNotCrowdOutGroupsAndLeaveNoTraceInTheCards() {
        when(queries.search("4КІ1")).thenReturn(List.of(STUDENT, STUDENT, GROUP));

        inline.onQuery(new InlineRequest(2, "q-2", USER, "4КІ1"));

        @SuppressWarnings("unchecked")
        ArgumentCaptor<List<InlineArticle>> articles = ArgumentCaptor.forClass(List.class);
        verify(replies).answerInline(eq("q-2"), articles.capture());
        assertThat(articles.getValue()).hasSize(2)
                .allSatisfy(article -> {
                    assertThat(article.title()).startsWith("4КІ1 — ");
                    assertThat(article.html()).doesNotContain("Тестенко");
                });
        verify(queries, never()).day(eq(OwnerType.TEACHER), any(), any(LocalDate.class));
    }

    @Test
    void aChatOffTheAllowlistOrUnboundGetsNothing() {
        when(access.mayTalkTo(anyLong())).thenReturn(false);

        inline.onQuery(new InlineRequest(3, "q-3", USER, "4КІ1"));

        verify(replies).answerInlineUncached("q-3", List.of());
        verify(queries, never()).search(any());
    }

    @Test
    void onlyPublicScheduleOwnersAreShareable() {
        assertThat(InlineQueries.SHAREABLE).containsExactlyInAnyOrder(OwnerType.GROUP, OwnerType.TEACHER,
                OwnerType.ROOM);
        assertThat(STUDENT.ownerType()).isNull();
    }
}
