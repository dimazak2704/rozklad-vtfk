package ua.vtc.rozklad.core.assist.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.assist.AssistAnswer;
import ua.vtc.rozklad.core.assist.AssistException;
import ua.vtc.rozklad.core.assist.AssistMode;
import ua.vtc.rozklad.core.assist.AssistPurpose;
import ua.vtc.rozklad.core.assist.AssistRequest;
import ua.vtc.rozklad.core.assist.AssistSuggestion;
import ua.vtc.rozklad.core.assist.AssistSuggestionRepository;
import ua.vtc.rozklad.core.assist.MaskingScope;
import ua.vtc.rozklad.core.assist.RosterEntry;
import ua.vtc.rozklad.core.assist.StoredSuggestion;
import ua.vtc.rozklad.core.assist.internal.masking.RosterHashes;
import ua.vtc.rozklad.core.assist.internal.masking.RosterMasker;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.GroupMember;
import ua.vtc.rozklad.core.contingent.StudentRef;

/** {@link AssistService} with a fake importer: switches, provider, masking on the wire, keeping and names back. */
class AssistServiceTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final Instant NOW = Instant.parse("2026-11-20T08:00:00Z");
    private static final UUID GROUP = UUID.fromString("0b000000-0000-4000-8000-000000000001");
    private static final LocalDate DAY = LocalDate.of(2026, 11, 20);
    private static final StudentRef OLEH = new StudentRef(UUID.fromString("0c000000-0000-4000-8000-000000000001"),
            "Коваленко", "Олег", "Петрович");
    private static final StudentRef YANA = new StudentRef(UUID.fromString("0c000000-0000-4000-8000-000000000002"),
            "Мельник", "Яна", null);

    private final PurposeSettingsService settings = mock(PurposeSettingsService.class);
    private final ContingentQueries contingent = mock(ContingentQueries.class);
    private final AssistSuggestionRepository suggestions = mock(AssistSuggestionRepository.class);
    private final FakeGateway gateway = new FakeGateway();
    private final Clock clock = Clock.fixed(NOW, ZoneId.of("Europe/Kyiv"));
    private final AssistProperties properties = new AssistProperties(Duration.ofDays(7), Duration.ofSeconds(10),
            Duration.ofSeconds(60), Duration.ofSeconds(15), 2000);
    private AssistService service;

    @BeforeEach
    void setUp() {
        service = new AssistService(settings, new ProviderStatus(gateway, properties, clock), gateway, contingent,
                suggestions, properties, JSON, clock);
        given(settings.enabled(any())).willReturn(true);
        given(contingent.members(GROUP, DAY, DAY))
                .willReturn(List.of(new GroupMember(OLEH, DAY.minusMonths(2), null),
                        new GroupMember(YANA, DAY.minusMonths(2), null)));
    }

    @Test
    void namesNeverReachTheImporterAndComeBackInTheAnswer() {
        gateway.output = JSON.readTree("{\"draft\":\"Шановний [S1], [S2] передала конспект.\"}");
        AssistAnswer answer = service.ask(AssistRequest.text(AssistPurpose.TEXT_DRAFT, MaskingScope.group(GROUP, DAY),
                "Напиши Коваленку Олегу, що Мельник передала конспект на koval@demo.rozklad.local"));

        String sent = gateway.inputs.getFirst().toString();
        assertThat(sent).isEqualTo("\"Напиши [S1], що [S2] передала конспект на [EMAIL]\"");
        assertThat(sent).doesNotContain("Коваленк", "Мельник", "Олег", "koval");
        AssistGateway.Guard guard = gateway.guards.getFirst();
        assertThat(guard.allowlist()).contains("[S1]", "[S2]", "[NAME]", "[EMAIL]");
        assertThat(guard.hashes()).contains(RosterHashes.hash(guard.salt(), "коваленкові"),
                RosterHashes.hash(guard.salt(), "мельник"), RosterHashes.hash(guard.salt(), "яна"));

        assertThat(answer.source()).isEqualTo(AssistMode.DEMO);
        assertThat(answer.output().get("draft").asString())
                .isEqualTo("Шановний Коваленко Олег, Мельник Яна передала конспект.");
        assertThat(answer.maskedOutput()).isEqualTo(gateway.output);
        assertThat(answer.pseudonyms()).containsExactlyInAnyOrderEntriesOf(Map.of("[S1]", OLEH.id(), "[S2]", YANA.id()));
        assertThat(answer.suggestionId()).isNull();
        verify(suggestions, never()).save(any());
    }

    @Test
    void aKeptAnswerIsStoredMaskedWithIdsOnlyForSevenDays() {
        given(suggestions.save(any())).willAnswer(call -> call.getArgument(0));
        gateway.output = JSON.readTree("{\"summary\":\"[S1] має 3 пропуски\"}");
        UUID owner = UUID.randomUUID();
        AssistAnswer answer = service.ask(AssistRequest.text(AssistPurpose.GROUP_SUMMARY,
                MaskingScope.group(GROUP, DAY), "Коваленко пропустив 3 пари").keep(owner, "group:4KI1:2026-W47"));

        ArgumentCaptor<AssistSuggestion> saved = ArgumentCaptor.forClass(AssistSuggestion.class);
        verify(suggestions).save(saved.capture());
        StoredSuggestion view = saved.getValue().view();
        assertThat(answer.suggestionId()).isEqualTo(view.id());
        assertThat(view.maskedOutput().toString()).isEqualTo("{\"summary\":\"[S1] має 3 пропуски\"}");
        assertThat(view.pseudonyms()).containsExactly(Map.entry("[S1]", OLEH.id()));
        assertThat(view.ownerAccountId()).isEqualTo(owner);
        assertThat(view.scopeKey()).isEqualTo("group:4KI1:2026-W47");
        assertThat(view.expiresAt()).isEqualTo(NOW.plus(Duration.ofDays(7)));
        assertThat(answer.output().get("summary").asString()).isEqualTo("Коваленко Олег має 3 пропуски");
    }

    @Test
    void aSwitchedOffPurposeNeverCallsTheImporter() {
        given(settings.enabled(AssistPurpose.NL_QUERY)).willReturn(false);
        assertThatThrownBy(() -> service.ask(AssistRequest.text(AssistPurpose.NL_QUERY, MaskingScope.none(), "x")))
                .isInstanceOfSatisfying(AssistException.class, e -> {
                    assertThat(e.code()).isEqualTo(AssistException.AI_DISABLED);
                    assertThat(e.getStatusCode().value()).isEqualTo(503);
                });
        assertThat(gateway.inputs).isEmpty();
        assertThat(gateway.statusCalls).isZero();
        assertThat(service.mode(AssistPurpose.NL_QUERY)).isEqualTo(AssistMode.OFF);
    }

    @Test
    void aProviderKnownToBeOffIsRefusedWithoutAPaidCall() {
        gateway.status = AssistMode.OFF;
        assertThatThrownBy(() -> service.ask(AssistRequest.text(AssistPurpose.PROGRAM_TOPICS, MaskingScope.none(),
                "Тема 1"))).isInstanceOfSatisfying(AssistException.class,
                e -> assertThat(e.code()).isEqualTo(AssistException.AI_DISABLED));
        assertThat(gateway.inputs).isEmpty();
    }

    @Test
    void anUnreachableStatusStillLetsTheCallTryAndAnAnswerMakesTheModeKnown() {
        gateway.statusFailure = AssistException.unavailable(null);
        assertThat(service.mode(AssistPurpose.PROGRAM_TOPICS)).isEqualTo(AssistMode.OFF);
        gateway.output = JSON.readTree("[\"Тема 1\"]");
        assertThat(service.ask(AssistRequest.text(AssistPurpose.PROGRAM_TOPICS, MaskingScope.none(), "Тема 1"))
                .source()).isEqualTo(AssistMode.DEMO);
        assertThat(service.mode(AssistPurpose.PROGRAM_TOPICS)).isEqualTo(AssistMode.DEMO);
    }

    @Test
    void importerFailuresPassThroughAndNothingIsKept() {
        gateway.failure = AssistException.budgetExceeded();
        assertThatThrownBy(() -> service.ask(AssistRequest.text(AssistPurpose.TEXT_DRAFT, MaskingScope.none(), "x")
                .keep(UUID.randomUUID(), null))).isInstanceOfSatisfying(AssistException.class,
                e -> assertThat(e.code()).isEqualTo(AssistException.AI_BUDGET_EXCEEDED));
        verify(suggestions, never()).save(any());
    }

    @Test
    void anInputOverTheLimitIsRejectedBeforeTheCall() {
        assertThatThrownBy(() -> service.ask(AssistRequest.text(AssistPurpose.TEXT_DRAFT, MaskingScope.none(),
                "слово ".repeat(500)))).isInstanceOfSatisfying(AssistException.class, e -> {
                    assertThat(e.code()).isEqualTo(AssistException.AI_PAYLOAD_REJECTED);
                    assertThat(e.getBody().getDetail()).contains("2000");
                });
        assertThat(gateway.inputs).isEmpty();
    }

    @Test
    void explicitEntriesWinOverGroupMembersAndAddRecordBooks() {
        RosterEntry withBook = new RosterEntry(OLEH.id(), OLEH.lastName(), OLEH.firstName(), OLEH.middleName(),
                "КІ-0777", "oleh@demo.rozklad.local");
        List<RosterEntry> roster = service.roster(MaskingScope.group(GROUP, DAY).with(List.of(withBook)));
        assertThat(roster).hasSize(2).contains(withBook);

        gateway.output = JSON.readTree("\"ok\"");
        service.ask(AssistRequest.text(AssistPurpose.TEXT_DRAFT, MaskingScope.group(GROUP, DAY).with(List.of(withBook)),
                "Залікова КІ-0777"));
        assertThat(gateway.inputs.getFirst().asString()).isEqualTo("Залікова [RECORD_BOOK]");
    }

    @Test
    void modesFollowTheSwitchesAndTheProvider() {
        gateway.status = AssistMode.LIVE;
        given(settings.snapshot()).willReturn(new PurposeSettingsService.Snapshot(8, List.of()));
        Map<AssistPurpose, AssistMode> modes = service.modes();
        // без рядків діють значення DEC-10
        assertThat(modes).containsEntry(AssistPurpose.PROGRAM_TOPICS, AssistMode.LIVE)
                .containsEntry(AssistPurpose.GROUP_SUMMARY, AssistMode.OFF);
    }

    @Test
    void suggestionsAreOnlyTheOwnersAndUnexpired() {
        UUID owner = UUID.randomUUID();
        AssistSuggestion kept = new AssistSuggestion(AssistPurpose.TEXT_DRAFT, owner, null, AssistMode.LIVE,
                JSON.readTree("\"[S1]\""), Map.of("[S1]", OLEH.id()), NOW.minusSeconds(60), NOW.plusSeconds(60));
        given(suggestions.findByIdAndExpiresAtAfter(kept.getId(), NOW)).willReturn(Optional.of(kept));
        assertThat(service.suggestion(kept.getId(), owner)).get().extracting(StoredSuggestion::pseudonyms)
                .isEqualTo(Map.of("[S1]", OLEH.id()));
        assertThat(service.suggestion(kept.getId(), UUID.randomUUID())).isEmpty();
        assertThat(service.suggestion(UUID.randomUUID(), owner)).isEmpty();
    }

    /** The importer: records what reached it. */
    private static final class FakeGateway implements AssistGateway {
        final List<JsonNode> inputs = new ArrayList<>();
        final List<Guard> guards = new ArrayList<>();
        JsonNode output = JSON.readTree("{}");
        AssistMode status = AssistMode.DEMO;
        AssistException failure;
        AssistException statusFailure;
        int statusCalls;

        @Override
        public Answer ask(AssistPurpose purpose, JsonNode maskedInput, Guard guard) {
            inputs.add(maskedInput);
            guards.add(guard);
            if (failure != null) {
                throw failure;
            }
            return new Answer(output, AssistMode.DEMO);
        }

        @Override
        public AssistMode status() {
            statusCalls++;
            if (statusFailure != null) {
                throw statusFailure;
            }
            return status;
        }
    }

    @Test
    void theSetOfPlaceholdersIsStable() {
        assertThat(Set.copyOf(RosterMasker.PLACEHOLDERS))
                .containsExactlyInAnyOrder("[EMAIL]", "[PHONE]", "[NUMBER]", "[RECORD_BOOK]", "[NAME]", "[PERSON]",
                        "[INITIALS]");
    }
}
