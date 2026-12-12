package ua.vtc.rozklad.core;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.modulith.ApplicationModule;
import org.springframework.modulith.core.ApplicationModules;
import org.springframework.modulith.docs.Documenter;

/**
 * Module boundaries of core (ARCHITECTURE §4): no cycles, no access to other modules' internals, and the diploma
 * modules use only their declared {@code allowedDependencies} (19 modules: 12 existing + 6 diploma seams + {@code classroom}, lane 3-8a).
 */
class ModularityTests {

    private static final ApplicationModules MODULES = ApplicationModules.of(CoreApplication.class);

    @Test
    void modulesRespectTheirBoundaries() {
        MODULES.verify();
    }

    @Test
    void everyPlannedModuleIsDetected() {
        assertThat(MODULES.stream().map(module -> module.getIdentifier().toString()))
                .containsExactlyInAnyOrder("shared", "catalog", "calendar", "load", "timetable", "substitution",
                        "order", "accounting", "identity", "settings", "contingent", "journal",
                        "curator", "cabinet", "rating", "reports", "assist", "search", "classroom");
    }

    /** ROADMAP §5.1: a lane that needs another dependency changes the table first, not just the annotation. */
    private static final Map<String, List<String>> DIPLOMA_ALLOWED_DEPENDENCIES = Map.of(
            "curator", List.of("journal", "contingent", "assist", "catalog", "calendar", "identity", "settings",
                    "shared"),
            "rating", List.of("journal", "contingent", "curator", "catalog", "calendar", "identity", "shared"),
            "reports", List.of("journal", "contingent", "curator", "rating", "assist", "catalog", "calendar", "load",
                    "accounting", "timetable", "identity", "settings", "shared"),
            "cabinet", List.of("journal", "contingent", "curator", "rating", "catalog", "calendar", "timetable",
                    "substitution", "identity", "settings", "shared"),
            "assist", List.of("journal", "contingent", "catalog", "calendar", "identity", "settings", "shared"),
            "search", List.of("journal", "contingent", "catalog", "identity", "shared"),
            "classroom", List.of("journal", "contingent", "catalog", "calendar", "identity", "settings", "shared"));

    @Test
    void diplomaModulesDeclareTheAllowedDependenciesOfTheTable() throws ClassNotFoundException {
        for (Map.Entry<String, List<String>> module : DIPLOMA_ALLOWED_DEPENDENCIES.entrySet()) {
            ApplicationModule declared = Class.forName("ua.vtc.rozklad.core." + module.getKey() + ".package-info")
                    .getAnnotation(ApplicationModule.class);
            assertThat(declared).as(module.getKey()).isNotNull();
            assertThat(declared.allowedDependencies()).as(module.getKey())
                    .containsExactlyInAnyOrderElementsOf(module.getValue());
        }
    }

    @Test
    void writesModuleDocumentation() {
        String outputFolder = System.getProperty("modulith.docs.dir", "target/spring-modulith-docs");
        new Documenter(MODULES, Documenter.Options.defaults().withOutputFolder(outputFolder))
                .writeModulesAsPlantUml()
                .writeIndividualModulesAsPlantUml()
                .writeModuleCanvases();
    }
}
