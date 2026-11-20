package ua.vtc.rozklad.core.curator;

import java.util.List;
import org.springframework.web.client.RestClient;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.Student;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.journal.Gradebook;
import ua.vtc.rozklad.core.journal.GradebookRepository;
import ua.vtc.rozklad.core.reports.ReportCatalog;

/**
 * Test-only classes inside a diploma module for {@code ArchitectureRulesViolationTest}. Test classes are excluded
 * from {@code ArchitectureRulesTest} and {@code ModularityTests}, so these never break the real rules.
 */
final class ArchRuleFixtures {

    private ArchRuleFixtures() {
    }

    /** Violates {@code diplomaModulesUseJournalAndContingentThroughApi}: a journal entity. */
    static final class ReadsJournalEntity {
        Gradebook gradebook;
    }

    /** Violates {@code diplomaModulesUseJournalAndContingentThroughApi}: a journal repository. */
    static final class ReadsJournalRepository {
        GradebookRepository gradebooks;
    }

    /** Violates {@code diplomaModulesUseJournalAndContingentThroughApi}: a contingent entity. */
    static final class ReadsContingentEntity {
        List<Student> students() {
            return List.of();
        }
    }

    /** Allowed: the contingent's read API and its records. */
    static final class ReadsContingentApi {
        ContingentQueries contingent;
        StudentRef ref;
    }

    /** Violates {@code reportsIsALeaf}. */
    static final class UsesReports {
        ReportCatalog catalog;
    }

    /** Violates {@code outboundHttpOnlyThroughSharedHttp}: builds its own client. */
    static final class BuildsRestClient {
        RestClient client() {
            return RestClient.create("http://notification:8080");
        }
    }

    /** Allowed: uses a client someone else built (shared.http). */
    static final class UsesInjectedRestClient {
        RestClient client;
    }
}
