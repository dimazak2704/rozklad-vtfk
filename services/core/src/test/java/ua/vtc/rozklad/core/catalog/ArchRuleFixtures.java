package ua.vtc.rozklad.core.catalog;

import ua.vtc.rozklad.core.curator.CuratorQueries;

/** Test-only coursework class for {@code ArchitectureRulesViolationTest}; never part of the real rules' import. */
final class ArchRuleFixtures {

    private ArchRuleFixtures() {
    }

    /** Violates {@code courseworkDoesNotDependOnDiplomaModules}. */
    static final class KnowsCurator {
        CuratorQueries curator;
    }
}
