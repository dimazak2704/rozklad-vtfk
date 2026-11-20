package ua.vtc.rozklad.core.assist.internal;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.assist.AssistAnswer;
import ua.vtc.rozklad.core.assist.AssistException;
import ua.vtc.rozklad.core.assist.AssistFacade;
import ua.vtc.rozklad.core.assist.AssistMode;
import ua.vtc.rozklad.core.assist.AssistPurpose;
import ua.vtc.rozklad.core.assist.AssistRequest;
import ua.vtc.rozklad.core.assist.AssistSuggestion;
import ua.vtc.rozklad.core.assist.AssistSuggestionRepository;
import ua.vtc.rozklad.core.assist.MaskingScope;
import ua.vtc.rozklad.core.assist.RosterEntry;
import ua.vtc.rozklad.core.assist.StoredSuggestion;
import ua.vtc.rozklad.core.assist.internal.masking.Diminutives;
import ua.vtc.rozklad.core.assist.internal.masking.PseudonymMap;
import ua.vtc.rozklad.core.assist.internal.masking.RosterHashes;
import ua.vtc.rozklad.core.assist.internal.masking.RosterMasker;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.GroupMember;

/**
 * {@link AssistFacade}: switch → provider → roster → mask → own leak check → importer (with the hashed deny-list) →
 * answer check → keep (masked) → names back. No database transaction is open while the importer is asked. Logs carry
 * the purpose, sizes and outcome, never the input or the answer.
 */
@Service
class AssistService implements AssistFacade {

    private static final Logger log = LoggerFactory.getLogger(AssistService.class);

    private final PurposeSettingsService settings;
    private final ProviderStatus provider;
    private final AssistGateway gateway;
    private final ContingentQueries contingent;
    private final AssistSuggestionRepository suggestions;
    private final AssistProperties properties;
    private final JsonMapper json;
    private final Clock clock;

    AssistService(PurposeSettingsService settings, ProviderStatus provider, AssistGateway gateway,
                  ContingentQueries contingent, AssistSuggestionRepository suggestions, AssistProperties properties,
                  JsonMapper json, Clock clock) {
        this.settings = settings;
        this.provider = provider;
        this.gateway = gateway;
        this.contingent = contingent;
        this.suggestions = suggestions;
        this.properties = properties;
        this.json = json;
        this.clock = clock;
    }

    @Override
    public AssistMode mode(AssistPurpose purpose) {
        return settings.enabled(purpose) ? provider.current() : AssistMode.OFF;
    }

    @Override
    public Map<AssistPurpose, AssistMode> modes() {
        return modes(settings.snapshot());
    }

    /** Modes of a snapshot already read (the admin page shows both). */
    Map<AssistPurpose, AssistMode> modes(PurposeSettingsService.Snapshot snapshot) {
        AssistMode providerMode = provider.current();
        Map<AssistPurpose, AssistMode> modes = new EnumMap<>(AssistPurpose.class);
        for (AssistPurpose purpose : AssistPurpose.values()) {
            modes.put(purpose, snapshot.enabled(purpose) ? providerMode : AssistMode.OFF);
        }
        return modes;
    }

    /** The importer's provider mode alone. */
    AssistMode providerMode() {
        return provider.current();
    }

    @Override
    public AssistAnswer ask(AssistRequest request) {
        AssistPurpose purpose = request.purpose();
        if (!settings.enabled(purpose)) {
            throw AssistException.purposeDisabled(purpose);
        }
        if (provider.knownOff()) {
            throw AssistException.providerOff();
        }
        long started = System.nanoTime();
        RosterMasker masker = new RosterMasker(roster(request.scope()), Diminutives.builtIn());
        PseudonymMap pseudonyms = new PseudonymMap();
        JsonNode masked = masker.mask(request.input(), pseudonyms);
        String serialized = json.writeValueAsString(masked);
        if (serialized.length() > properties.maxInputChars()) {
            log.info("AI {} input of {} chars is over the limit", purpose, serialized.length());
            throw AssistException.payloadTooLarge(properties.maxInputChars());
        }
        Set<String> leaks = masker.leaks(serialized);
        if (!leaks.isEmpty()) {
            // правила маскування щось пропустили: запит не виходить з core
            log.warn("AI {} input still carries {} after masking; not sent", purpose, leaks);
            throw AssistException.payloadRejected();
        }

        String salt = RosterHashes.newSalt();
        List<String> allowlist = new ArrayList<>(RosterMasker.PLACEHOLDERS);
        allowlist.addAll(pseudonyms.tokens());
        AssistGateway.Answer answer = gateway.ask(purpose, masked,
                new AssistGateway.Guard(salt, RosterHashes.of(salt, masker.denyList()), allowlist));
        provider.observed(answer.mode());

        UUID suggestionId = null;
        if (request.keep() != null) {
            Instant now = clock.instant();
            suggestionId = suggestions.save(new AssistSuggestion(purpose, request.keep().ownerAccountId(),
                    request.keep().scopeKey(), answer.mode(), answer.output(), pseudonyms.ids(), now,
                    now.plus(properties.suggestionTtl()))).getId();
        }
        JsonNode output = unmask(answer.output(), pseudonyms);
        log.info("AI {} answered ({}): roster {}, pseudonyms {}, input {} chars, {} ms", purpose, answer.mode(),
                masker.rosterSize(), pseudonyms.tokens().size(), serialized.length(),
                (System.nanoTime() - started) / 1_000_000);
        return new AssistAnswer(suggestionId, purpose, answer.mode(), output, answer.output(), pseudonyms.ids());
    }

    @Override
    public Optional<StoredSuggestion> suggestion(UUID id, UUID ownerAccountId) {
        return suggestions.findByIdAndExpiresAtAfter(id, clock.instant())
                .filter(found -> found.getOwnerAccountId() != null && found.getOwnerAccountId().equals(ownerAccountId))
                .map(AssistSuggestion::view);
    }

    @Override
    public Optional<StoredSuggestion> latestSuggestion(AssistPurpose purpose, String scopeKey) {
        return suggestions.findFirstByPurposeAndScopeKeyAndExpiresAtAfterOrderByCreatedAtDesc(purpose, scopeKey,
                clock.instant()).map(AssistSuggestion::view);
    }

    /** Group members over the range plus explicit entries; an explicit entry (with record book, e-mail) wins. */
    List<RosterEntry> roster(MaskingScope scope) {
        Map<UUID, RosterEntry> byId = new LinkedHashMap<>();
        for (UUID groupId : scope.groupIds()) {
            for (GroupMember member : contingent.members(groupId, scope.from(), scope.to())) {
                byId.putIfAbsent(member.student().id(), RosterEntry.of(member.student()));
            }
        }
        scope.students().forEach(student -> byId.put(student.studentId(), student));
        return new ArrayList<>(byId.values());
    }

    /** Deep copy with every known pseudonym in text values and property names replaced by «Прізвище Ім'я». */
    static JsonNode unmask(JsonNode node, PseudonymMap pseudonyms) {
        if (pseudonyms.isEmpty() || node == null) {
            return node;
        }
        JsonNodeFactory nodes = JsonNodeFactory.instance;
        if (node.isString()) {
            return nodes.stringNode(pseudonyms.unmask(node.stringValue(), RosterEntry::displayName));
        }
        if (node.isArray()) {
            ArrayNode copy = nodes.arrayNode(node.size());
            node.forEach(item -> copy.add(unmask(item, pseudonyms)));
            return copy;
        }
        if (node.isObject()) {
            ObjectNode copy = nodes.objectNode();
            for (Map.Entry<String, JsonNode> property : node.properties()) {
                copy.set(pseudonyms.unmask(property.getKey(), RosterEntry::displayName),
                        unmask(property.getValue(), pseudonyms));
            }
            return copy;
        }
        return node;
    }
}
