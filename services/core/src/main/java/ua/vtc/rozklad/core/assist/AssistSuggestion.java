package ua.vtc.rozklad.core.assist;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.shared.domain.IdentifiableEntity;

/**
 * A kept AI answer ({@code assist_suggestion}, V2_700): the masked output exactly as the provider gave it and the
 * pseudonym → student id map; never a name. Immutable; removed 7 days after creation.
 */
@Entity
@Table(name = "assist_suggestion")
public class AssistSuggestion extends IdentifiableEntity {

    @Enumerated(EnumType.STRING)
    @Column(name = "purpose", nullable = false, length = 40, updatable = false)
    private AssistPurpose purpose;

    @Column(name = "owner_account_id", updatable = false)
    private UUID ownerAccountId;

    @Column(name = "scope_key", length = 200, updatable = false)
    private String scopeKey;

    @Enumerated(EnumType.STRING)
    @Column(name = "source", nullable = false, length = 8, updatable = false)
    private AssistMode source;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "output", nullable = false, columnDefinition = "jsonb", updatable = false)
    private JsonNode output;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "pseudonyms", nullable = false, columnDefinition = "jsonb", updatable = false)
    private JsonNode pseudonyms;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "expires_at", nullable = false, updatable = false)
    private Instant expiresAt;

    protected AssistSuggestion() {
    }

    public AssistSuggestion(AssistPurpose purpose, UUID ownerAccountId, String scopeKey, AssistMode source,
                            JsonNode maskedOutput, Map<String, UUID> pseudonyms, Instant createdAt,
                            Instant expiresAt) {
        if (source == AssistMode.OFF) {
            throw new IllegalArgumentException("an answer comes from LIVE or DEMO");
        }
        if (!expiresAt.isAfter(createdAt)) {
            throw new IllegalArgumentException("expiresAt must be after createdAt");
        }
        this.purpose = Objects.requireNonNull(purpose, "purpose");
        this.ownerAccountId = ownerAccountId;
        this.scopeKey = scopeKey;
        this.source = Objects.requireNonNull(source, "source");
        this.output = Objects.requireNonNull(maskedOutput, "maskedOutput");
        ObjectNode ids = JsonNodeFactory.instance.objectNode();
        pseudonyms.forEach((token, studentId) -> ids.put(token, studentId.toString()));
        this.pseudonyms = ids;
        this.createdAt = Objects.requireNonNull(createdAt, "createdAt");
        this.expiresAt = expiresAt;
    }

    public StoredSuggestion view() {
        Map<String, UUID> ids = new LinkedHashMap<>();
        for (Map.Entry<String, JsonNode> entry : pseudonyms.properties()) {
            ids.put(entry.getKey(), UUID.fromString(entry.getValue().asString()));
        }
        return new StoredSuggestion(getId(), purpose, ownerAccountId, scopeKey, source, output.deepCopy(), ids,
                createdAt, expiresAt);
    }

    public AssistPurpose getPurpose() {
        return purpose;
    }

    public UUID getOwnerAccountId() {
        return ownerAccountId;
    }

    public Instant getExpiresAt() {
        return expiresAt;
    }
}
