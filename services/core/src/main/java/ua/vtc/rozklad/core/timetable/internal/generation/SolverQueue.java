package ua.vtc.rozklad.core.timetable.internal.generation;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Tuple;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.timetable.GenerationJob;

/**
 * The scheduler's queue as core sees it. Semesters may generate at the same time, but the scheduler solves one job
 * at a time ({@code app.scheduler.parallel-solver-count}, 1 by default) in the order of the requests, and sends
 * nothing for the ones that wait. A job is therefore behind every job requested before it and behind one that
 * already reports progress.
 * <p>
 * The clock of a stand can be moved back ({@code StandClock}), and its jobs then have times that are still to come.
 * A job whose last news is later than now is not counted: otherwise a dead scheduler would stay unnoticed until then.
 */
@Component
class SolverQueue {

    // лише дві колонки: план і аналіз задачі — сотні кілобайтів JSON
    private static final String AHEAD = """
            select other.status as status, other.finishedAt as finishedAt from GenerationJob other
            where other.id <> :id and (other.createdAt < :createdAt or other.startedAt is not null)
              and (other.status in :active or other.finishedAt > :createdAt)
              and coalesce(other.finishedAt, other.lastProgressAt, other.createdAt) <= :now
            """;

    private final EntityManager entityManager;
    private final Clock clock;

    SolverQueue(EntityManager entityManager, Clock clock) {
        this.entityManager = entityManager;
        this.clock = clock;
    }

    /**
     * Since when the solver has been free for {@code job}, which has sent no progress yet: its creation or, when
     * other jobs ran meanwhile, the end of the last of them. Empty while a job ahead of it is still active.
     */
    Optional<Instant> freeSince(GenerationJob job) {
        List<Tuple> ahead = entityManager.createQuery(AHEAD, Tuple.class)
                .setParameter("id", job.getId())
                .setParameter("createdAt", job.getCreatedAt())
                .setParameter("active", GenerationService.ACTIVE)
                .setParameter("now", clock.instant())
                .getResultList();
        Instant free = job.getCreatedAt();
        for (Tuple other : ahead) {
            Instant finishedAt = other.get("finishedAt", Instant.class);
            if (finishedAt == null) {
                return Optional.empty();
            }
            free = finishedAt.isAfter(free) ? finishedAt : free;
        }
        return Optional.of(free);
    }
}
