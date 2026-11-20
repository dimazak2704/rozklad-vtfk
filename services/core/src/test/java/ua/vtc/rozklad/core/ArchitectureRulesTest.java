package ua.vtc.rozklad.core;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.classes;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;

import com.tngtech.archunit.base.DescribedPredicate;
import com.tngtech.archunit.core.domain.JavaClass;
import com.tngtech.archunit.core.domain.JavaMethodCall;
import com.tngtech.archunit.core.importer.ImportOption;
import com.tngtech.archunit.junit.AnalyzeClasses;
import com.tngtech.archunit.junit.ArchTest;
import com.tngtech.archunit.lang.ArchRule;
import com.tngtech.archunit.library.GeneralCodingRules;
import jakarta.persistence.Entity;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZonedDateTime;
import org.springframework.data.repository.Repository;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.RestClient;

/** Code conventions every module must keep (ARCHITECTURE §8, §13). */
@AnalyzeClasses(packages = "ua.vtc.rozklad.core", importOptions = ImportOption.DoNotIncludeTests.class)
class ArchitectureRulesTest {

    private static final String[] MODULE_BASE_PACKAGES = {
            "ua.vtc.rozklad.core.catalog", "ua.vtc.rozklad.core.calendar", "ua.vtc.rozklad.core.load",
            "ua.vtc.rozklad.core.timetable", "ua.vtc.rozklad.core.substitution", "ua.vtc.rozklad.core.order",
            "ua.vtc.rozklad.core.accounting", "ua.vtc.rozklad.core.identity", "ua.vtc.rozklad.core.settings",
            "ua.vtc.rozklad.core.contingent", "ua.vtc.rozklad.core.journal", "ua.vtc.rozklad.core.curator",
            "ua.vtc.rozklad.core.cabinet", "ua.vtc.rozklad.core.rating", "ua.vtc.rozklad.core.reports",
            "ua.vtc.rozklad.core.assist", "ua.vtc.rozklad.core.search", "ua.vtc.rozklad.core.shared.."};

    /** Modules of the coursework (branch before the diploma); the diploma's modules build on them, never back. */
    private static final String[] COURSEWORK_PACKAGES = {
            "ua.vtc.rozklad.core.catalog..", "ua.vtc.rozklad.core.calendar..", "ua.vtc.rozklad.core.load..",
            "ua.vtc.rozklad.core.timetable..", "ua.vtc.rozklad.core.substitution..", "ua.vtc.rozklad.core.order..",
            "ua.vtc.rozklad.core.accounting..", "ua.vtc.rozklad.core.identity..", "ua.vtc.rozklad.core.settings..",
            "ua.vtc.rozklad.core.shared.."};

    /** The diploma's modules: student registry, e-journal and the six seams of ROADMAP §5.1. */
    static final String[] DIPLOMA_PACKAGES = {
            "ua.vtc.rozklad.core.contingent..", "ua.vtc.rozklad.core.journal..", "ua.vtc.rozklad.core.curator..",
            "ua.vtc.rozklad.core.cabinet..", "ua.vtc.rozklad.core.rating..", "ua.vtc.rozklad.core.reports..",
            "ua.vtc.rozklad.core.assist..", "ua.vtc.rozklad.core.search.."};

    /** The six diploma modules built on top of the journal and the contingent (ROADMAP §5.1). */
    static final String[] DIPLOMA_SEAM_PACKAGES = {
            "ua.vtc.rozklad.core.curator..", "ua.vtc.rozklad.core.cabinet..", "ua.vtc.rozklad.core.rating..",
            "ua.vtc.rozklad.core.reports..", "ua.vtc.rozklad.core.assist..", "ua.vtc.rozklad.core.search.."};

    static final String SHARED_HTTP = "ua.vtc.rozklad.core.shared.http..";

    /**
     * Builds its own client for the accounts API of auth until lane 0a-4 moves {@code AccountsApiConfig} onto
     * {@code shared.http.ServiceRestClients}; Integration 0a removes this exemption after merging 0a-4.
     */
    static final String OUTBOUND_HTTP_EXEMPTION = "ua.vtc.rozklad.core.identity.internal..";

    /** Adds the request id to every client the application builds (a {@code RestClientCustomizer}); builds none. */
    static final String REQUEST_ID_CUSTOMIZER = "ua.vtc.rozklad.core.shared.web.RequestIdPropagationConfig";

    /** HTTP client types whose use means «this class builds its own outbound client». */
    static final DescribedPredicate<JavaClass> OUTBOUND_HTTP_CLIENTS = DescribedPredicate.describe(
            "HTTP clients (RestClient.Builder, RestTemplate, WebClient, HTTP interface proxies, request factories, "
                    + "java.net.http, URLConnection)",
            type -> type.getName().equals("org.springframework.web.client.RestClient$Builder")
                    || type.getName().startsWith("org.springframework.web.client.RestTemplate")
                    || type.getName().startsWith("org.springframework.boot.restclient.RestTemplateBuilder")
                    || type.getPackageName().startsWith("org.springframework.web.reactive.function.client")
                    || type.getPackageName().startsWith("org.springframework.web.service.invoker")
                    || type.getPackageName().startsWith("java.net.http")
                    || type.isAssignableTo("org.springframework.http.client.ClientHttpRequestFactory")
                    || type.isAssignableTo("java.net.URLConnection"));

    /** {@code RestClient.create(..)} and {@code RestClient.builder(..)}. */
    static final DescribedPredicate<JavaMethodCall> BUILDS_REST_CLIENT = DescribedPredicate.describe(
            "RestClient.create or RestClient.builder",
            call -> call.getTargetOwner().isEquivalentTo(RestClient.class)
                    && (call.getName().equals("create") || call.getName().equals("builder")));

    @ArchTest
    static final ArchRule entitiesLiveInModuleBasePackages = classes().that().areAnnotatedWith(Entity.class)
            .should().resideInAnyPackage(MODULE_BASE_PACKAGES)
            .because("other modules read entities through the module API (base package)");

    @ArchTest
    static final ArchRule repositoriesLiveInModuleBasePackages = classes().that().areInterfaces()
            .and().areAssignableTo(Repository.class)
            .should().resideInAnyPackage(MODULE_BASE_PACKAGES);

    @ArchTest
    static final ArchRule controllersAreModuleInternals = classes().that().areAnnotatedWith(RestController.class)
            .should().resideOutsideOfPackages("ua.vtc.rozklad.core.catalog", "ua.vtc.rozklad.core.calendar",
                    "ua.vtc.rozklad.core.load", "ua.vtc.rozklad.core.timetable", "ua.vtc.rozklad.core.substitution",
                    "ua.vtc.rozklad.core.order", "ua.vtc.rozklad.core.accounting", "ua.vtc.rozklad.core.identity",
                    "ua.vtc.rozklad.core.settings", "ua.vtc.rozklad.core.contingent", "ua.vtc.rozklad.core.journal",
                    "ua.vtc.rozklad.core.curator", "ua.vtc.rozklad.core.cabinet", "ua.vtc.rozklad.core.rating",
                    "ua.vtc.rozklad.core.reports", "ua.vtc.rozklad.core.assist", "ua.vtc.rozklad.core.search")
            .because("controllers are internals of a module (sub-packages), not its API");

    /**
     * The diploma's modules sit on top of the coursework (phase 1 design §2, §11.12, ROADMAP §5.1): the coursework
     * must keep working without any of them.
     */
    @ArchTest
    static final ArchRule courseworkDoesNotDependOnDiplomaModules = noClasses()
            .that().resideInAnyPackage(COURSEWORK_PACKAGES)
            .should().dependOnClassesThat().resideInAnyPackage(DIPLOMA_PACKAGES)
            .because("the coursework modules must not know about the diploma's modules");

    /**
     * Journal and contingent keep their entities and repositories in the base package for JPA, but the six diploma
     * modules read them only through {@code JournalQueries}, {@code ContingentQueries}, {@code CurrentStudent},
     * named facades, records and events (ROADMAP §5.1).
     */
    @ArchTest
    static final ArchRule diplomaModulesUseJournalAndContingentThroughApi = noClasses()
            .that().resideInAnyPackage(DIPLOMA_SEAM_PACKAGES)
            .should().dependOnClassesThat(persistenceTypesOf("ua.vtc.rozklad.core.journal..",
                    "ua.vtc.rozklad.core.contingent.."))
            .because("entities and repositories of journal and contingent are not their API; use JournalQueries, "
                    + "ContingentQueries, CurrentStudent, facades, records and events");

    /** ROADMAP §5.1 «must not be used by»: {@code curator} is read by rating, reports and cabinet only. */
    @ArchTest
    static final ArchRule curatorIsNotUsedByJournalContingentOrAssist = noClasses()
            .that().resideInAnyPackage("ua.vtc.rozklad.core.journal..", "ua.vtc.rozklad.core.contingent..",
                    "ua.vtc.rozklad.core.assist..")
            .should().dependOnClassesThat().resideInAPackage("ua.vtc.rozklad.core.curator..")
            .because("curator builds on journal, contingent and assist (ROADMAP §5.1)");

    /** ROADMAP §5.1 «must not be used by»: {@code rating} is read by reports and cabinet only. */
    @ArchTest
    static final ArchRule ratingIsNotUsedByCuratorOrJournal = noClasses()
            .that().resideInAnyPackage("ua.vtc.rozklad.core.curator..", "ua.vtc.rozklad.core.journal..")
            .should().dependOnClassesThat().resideInAPackage("ua.vtc.rozklad.core.rating..")
            .because("rating builds on journal and curator (ROADMAP §5.1)");

    /** ROADMAP §5.1: journal and contingent declare SPIs that {@code assist.internal} implements, never the reverse. */
    @ArchTest
    static final ArchRule assistIsNotUsedByJournalOrContingent = noClasses()
            .that().resideInAnyPackage("ua.vtc.rozklad.core.journal..", "ua.vtc.rozklad.core.contingent..")
            .should().dependOnClassesThat().resideInAPackage("ua.vtc.rozklad.core.assist..")
            .because("assist depends on journal and contingent; they declare an SPI instead (ROADMAP §5.1)");

    @ArchTest
    static final ArchRule reportsIsALeaf = leaf("reports");

    @ArchTest
    static final ArchRule cabinetIsALeaf = leaf("cabinet");

    @ArchTest
    static final ArchRule searchIsALeaf = leaf("search");

    /**
     * Calls to other services go through one place that adds the service token, timeouts and the request id:
     * {@code shared.http.ServiceRestClients} (ROADMAP §5.4). Injecting a ready {@link RestClient} is fine; building
     * one, or using another HTTP client, is not.
     */
    @ArchTest
    static final ArchRule outboundHttpOnlyThroughSharedHttp = noClasses()
            .that().resideOutsideOfPackages(SHARED_HTTP, OUTBOUND_HTTP_EXEMPTION)
            .and().doNotHaveFullyQualifiedName(REQUEST_ID_CUSTOMIZER)
            .should().dependOnClassesThat(OUTBOUND_HTTP_CLIENTS)
            .orShould().callMethodWhere(BUILDS_REST_CLIENT)
            .because("outbound HTTP goes through shared.http.ServiceRestClients (ROADMAP §5.4)");

    @ArchTest
    static final ArchRule noJackson2 = noClasses().should().dependOnClassesThat()
            .resideInAPackage("com.fasterxml.jackson.databind..")
            .because("Spring Boot 4 uses Jackson 3 (tools.jackson.*); only annotations stay in com.fasterxml");

    @ArchTest
    static final ArchRule timeComesFromClock = noClasses().should()
            .callMethod(LocalDate.class, "now")
            .orShould().callMethod(LocalDateTime.class, "now")
            .orShould().callMethod(LocalTime.class, "now")
            .orShould().callMethod(ZonedDateTime.class, "now")
            .orShould().callMethod(Instant.class, "now")
            .because("inject java.time.Clock (Europe/Kyiv) so tests can fix the time");

    @ArchTest
    static final ArchRule noStandardStreams = GeneralCodingRules.NO_CLASSES_SHOULD_ACCESS_STANDARD_STREAMS;

    @ArchTest
    static final ArchRule noJavaUtilLogging = GeneralCodingRules.NO_CLASSES_SHOULD_USE_JAVA_UTIL_LOGGING;

    @ArchTest
    static final ArchRule noFieldInjection = GeneralCodingRules.NO_CLASSES_SHOULD_USE_FIELD_INJECTION;

    static ArchRule leaf(String module) {
        String modulePackage = "ua.vtc.rozklad.core." + module + "..";
        return noClasses().that().resideOutsideOfPackage(modulePackage)
                .should().dependOnClassesThat().resideInAPackage(modulePackage)
                .because(module + " is a leaf module: nothing else in core may depend on it (ROADMAP §5.1)");
    }

    static DescribedPredicate<JavaClass> persistenceTypesOf(String... packages) {
        return DescribedPredicate.describe("entities or repositories of " + String.join(", ", packages),
                type -> JavaClass.Predicates.resideInAnyPackage(packages).test(type)
                        && (type.isAnnotatedWith(Entity.class) || type.isAssignableTo(Repository.class)));
    }
}
