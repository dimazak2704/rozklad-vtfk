package ua.vtc.rozklad.notification.studentdigest;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Workers of the student notifications: due digests and pending substitution pushes every
 * {@code app.student-digest.poll-interval}, finished pushes cleaned up at night. A failing round is logged and
 * runs again on the next tick.
 */
@Component
public class StudentDigestJobs {

    private static final Logger log = LoggerFactory.getLogger(StudentDigestJobs.class);

    private final StudentDigests digests;
    private final StudentSubstitutions substitutions;
    private final StudentDigestRedaction redaction;

    StudentDigestJobs(StudentDigests digests, StudentSubstitutions substitutions, StudentDigestRedaction redaction) {
        this.digests = digests;
        this.substitutions = substitutions;
        this.redaction = redaction;
    }

    @Scheduled(fixedDelayString = "${app.student-digest.poll-interval:1m}", initialDelayString = "PT30S")
    public void tick() {
        runSafely("student digests", digests::sendDue);
        runSafely("student substitutions", substitutions::pushDue);
    }

    @Scheduled(cron = "0 55 3 * * *", zone = "Europe/Kyiv")
    public void nightly() {
        runSafely("student digest redaction", redaction::redact);
        runSafely("student substitution cleanup", substitutions::purgeFinished);
    }

    private static void runSafely(String job, Runnable task) {
        try {
            task.run();
        } catch (RuntimeException e) {
            log.error("Scheduled job «{}» failed; it runs again on the next tick", job, e);
        }
    }
}
