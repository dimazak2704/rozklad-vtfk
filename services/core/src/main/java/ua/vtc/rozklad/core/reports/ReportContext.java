package ua.vtc.rozklad.core.reports;

import java.time.LocalDate;
import java.util.Objects;
import java.util.UUID;

/**
 * Who asked for a report, through which channel and on which day (Kyiv). A background job carries it to the
 * worker thread, where there is no security context.
 *
 * @param studentId the caller's own student record in the {@link ReportChannel#STUDENT} channel, otherwise
 *                  {@code null}
 */
public record ReportContext(ReportChannel channel, UUID accountId, String username, UUID studentId,
                            LocalDate today) {

    public ReportContext {
        Objects.requireNonNull(channel, "channel");
        Objects.requireNonNull(accountId, "accountId");
        Objects.requireNonNull(username, "username");
        Objects.requireNonNull(today, "today");
        if ((channel == ReportChannel.STUDENT) != (studentId != null)) {
            throw new IllegalArgumentException("Only the student channel carries the caller's student id");
        }
    }
}
