package ua.vtc.rozklad.core.reports;

import java.time.Instant;
import java.util.UUID;

/** A job without its bytes: what the status endpoint, ownership and access checks read. */
public record ReportJobView(UUID id, String kind, ReportFormat format, ReportChannel channel, ReportJobStatus status,
                            UUID requestedBy, ReportScope targetScope, UUID targetId, String dataRevision,
                            String fileName, String mediaType, Integer sizeBytes, Integer pageCount,
                            boolean hasSource, String errorCode, String errorMessage, Instant createdAt,
                            Instant startedAt, Instant finishedAt, Instant expiresAt) {

    public ReportTarget target() {
        return new ReportTarget(targetScope, targetId);
    }
}
