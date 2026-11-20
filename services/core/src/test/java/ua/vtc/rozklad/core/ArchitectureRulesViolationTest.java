package ua.vtc.rozklad.core;

import static org.assertj.core.api.Assertions.assertThat;

import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.lang.ArchRule;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.Student;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.curator.CuratorQueries;
import ua.vtc.rozklad.core.journal.Gradebook;
import ua.vtc.rozklad.core.journal.GradebookRepository;
import ua.vtc.rozklad.core.reports.ReportCatalog;

/**
 * The diploma rules of {@link ArchitectureRulesTest} catch what they promise: each runs against test-only fixtures
 * ({@code ArchRuleFixtures} in the module packages of the test sources) that break it on purpose, and lets the
 * allowed shapes pass. Without this a rule with a wrong package pattern would stay green forever.
 */
class ArchitectureRulesViolationTest {

    private static final JavaClasses FIXTURES = new ClassFileImporter().importClasses(Stream.concat(
            Stream.of("curator.ArchRuleFixtures$ReadsJournalEntity", "curator.ArchRuleFixtures$ReadsJournalRepository",
                            "curator.ArchRuleFixtures$ReadsContingentEntity",
                            "curator.ArchRuleFixtures$ReadsContingentApi", "curator.ArchRuleFixtures$UsesReports",
                            "curator.ArchRuleFixtures$BuildsRestClient",
                            "curator.ArchRuleFixtures$UsesInjectedRestClient", "catalog.ArchRuleFixtures$KnowsCurator",
                            "journal.ArchRuleFixtures$KnowsCurator", "journal.ArchRuleFixtures$KnowsRating",
                            "journal.ArchRuleFixtures$KnowsAssist", "shared.http.ArchRuleFixtures$BuildsClients")
                    .map(ArchitectureRulesViolationTest::fixture),
            Stream.of(Gradebook.class, GradebookRepository.class, Student.class, ContingentQueries.class,
                    StudentRef.class, CuratorQueries.class, ReportCatalog.class)).toList());

    @Test
    void diplomaModulesMayNotTouchJournalOrContingentEntitiesAndRepositories() {
        assertThat(violators(ArchitectureRulesTest.diplomaModulesUseJournalAndContingentThroughApi))
                .containsExactlyInAnyOrder("curator.ArchRuleFixtures$ReadsJournalEntity",
                        "curator.ArchRuleFixtures$ReadsJournalRepository",
                        "curator.ArchRuleFixtures$ReadsContingentEntity");
    }

    @Test
    void courseworkMayNotKnowANewDiplomaModule() {
        assertThat(violators(ArchitectureRulesTest.courseworkDoesNotDependOnDiplomaModules))
                .containsExactly("catalog.ArchRuleFixtures$KnowsCurator");
    }

    @Test
    void journalMayNotUseCuratorRatingOrAssist() {
        assertThat(violators(ArchitectureRulesTest.curatorIsNotUsedByJournalContingentOrAssist))
                .containsExactly("journal.ArchRuleFixtures$KnowsCurator");
        assertThat(violators(ArchitectureRulesTest.ratingIsNotUsedByCuratorOrJournal))
                .containsExactly("journal.ArchRuleFixtures$KnowsRating");
        assertThat(violators(ArchitectureRulesTest.assistIsNotUsedByJournalOrContingent))
                .containsExactly("journal.ArchRuleFixtures$KnowsAssist");
    }

    @Test
    void nothingMayDependOnALeafModule() {
        assertThat(violators(ArchitectureRulesTest.reportsIsALeaf))
                .containsExactly("curator.ArchRuleFixtures$UsesReports");
        assertThat(violators(ArchitectureRulesTest.cabinetIsALeaf)).isEmpty();
    }

    @Test
    void onlySharedHttpBuildsOutboundClients() {
        assertThat(violators(ArchitectureRulesTest.outboundHttpOnlyThroughSharedHttp))
                .containsExactly("curator.ArchRuleFixtures$BuildsRestClient");
    }

    /** Fixture names (relative to {@code ua.vtc.rozklad.core.}) named in the rule's failure report. */
    private static List<String> violators(ArchRule rule) {
        List<String> details = rule.allowEmptyShould(true).evaluate(FIXTURES).getFailureReport().getDetails();
        return FIXTURES.stream()
                .map(type -> type.getName().substring("ua.vtc.rozklad.core.".length()))
                .filter(name -> name.contains("ArchRuleFixtures$"))
                .filter(name -> details.stream().anyMatch(line -> line.contains("ua.vtc.rozklad.core." + name + ".")
                        || line.contains("ua.vtc.rozklad.core." + name + ">")
                        || line.contains("<ua.vtc.rozklad.core." + name + ">")))
                .toList();
    }

    private static Class<?> fixture(String name) {
        try {
            return Class.forName("ua.vtc.rozklad.core." + name);
        } catch (ClassNotFoundException missing) {
            throw new IllegalStateException("fixture " + name + " is missing", missing);
        }
    }
}
