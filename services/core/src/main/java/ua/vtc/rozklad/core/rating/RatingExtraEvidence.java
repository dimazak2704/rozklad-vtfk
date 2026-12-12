package ua.vtc.rozklad.core.rating;

import jakarta.persistence.Basic;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.Id;
import jakarta.persistence.PostLoad;
import jakarta.persistence.PostPersist;
import jakarta.persistence.Table;
import jakarta.persistence.Transient;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;
import org.springframework.data.domain.Persistable;

/**
 * The evidence file of a claim ({@code rating_extra_evidence}, V2_303): a picture redrawn without metadata or a PDF,
 * at most 5 MB. Kept apart from the claim so lists never load the bytes.
 */
@Entity
@Table(name = "rating_extra_evidence")
public class RatingExtraEvidence implements Persistable<UUID> {

    /** The largest stored file. */
    public static final int MAX_BYTES = 5 * 1024 * 1024;

    @Id
    @Column(name = "claim_id", nullable = false, updatable = false)
    private UUID claimId;

    @Column(name = "content_type", nullable = false, updatable = false, length = 64)
    private String contentType;

    @Column(name = "file_name", nullable = false, updatable = false, length = 200)
    private String fileName;

    @Column(name = "size_bytes", nullable = false, updatable = false)
    private int sizeBytes;

    @Basic(fetch = FetchType.LAZY)
    @Column(name = "content", nullable = false, updatable = false)
    private byte[] content;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Transient
    private boolean persisted;

    protected RatingExtraEvidence() {
    }

    public RatingExtraEvidence(UUID claimId, String contentType, String fileName, byte[] content, Instant now) {
        this.claimId = Objects.requireNonNull(claimId, "claimId");
        this.contentType = Objects.requireNonNull(contentType, "contentType");
        this.fileName = Objects.requireNonNull(fileName, "fileName");
        this.content = Objects.requireNonNull(content, "content");
        if (content.length == 0 || content.length > MAX_BYTES) {
            throw new IllegalArgumentException("evidence must have 1.." + MAX_BYTES + " bytes: " + content.length);
        }
        this.sizeBytes = content.length;
        this.createdAt = Objects.requireNonNull(now, "now");
    }

    @Override
    public UUID getId() {
        return claimId;
    }

    @Override
    public boolean isNew() {
        return !persisted;
    }

    @PostLoad
    @PostPersist
    void markPersisted() {
        persisted = true;
    }

    public String getContentType() {
        return contentType;
    }

    public String getFileName() {
        return fileName;
    }

    public int getSizeBytes() {
        return sizeBytes;
    }

    public byte[] getContent() {
        return content;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }
}
