package ua.vtc.rozklad.core.journal;

import java.util.Objects;
import java.util.UUID;

/**
 * In-process event (ROADMAP §5.9, lane 3-1a): the statement of the gradebook was closed and its debts opened.
 * Published inside the closing transaction, so module listeners see it only after the commit.
 */
public record JournalSemesterClosed(UUID gradebookId, UUID semesterId) {

    public JournalSemesterClosed {
        Objects.requireNonNull(gradebookId, "gradebookId");
        Objects.requireNonNull(semesterId, "semesterId");
    }
}
