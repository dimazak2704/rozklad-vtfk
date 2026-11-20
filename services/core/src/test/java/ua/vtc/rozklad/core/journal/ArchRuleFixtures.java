package ua.vtc.rozklad.core.journal;

import ua.vtc.rozklad.core.assist.AssistFacade;
import ua.vtc.rozklad.core.curator.CuratorQueries;
import ua.vtc.rozklad.core.rating.RatingQueries;

/** Test-only journal classes for {@code ArchitectureRulesViolationTest}; never part of the real rules' import. */
final class ArchRuleFixtures {

    private ArchRuleFixtures() {
    }

    /** Violates {@code curatorIsNotUsedByJournalContingentOrAssist}. */
    static final class KnowsCurator {
        CuratorQueries curator;
    }

    /** Violates {@code ratingIsNotUsedByCuratorOrJournal}. */
    static final class KnowsRating {
        RatingQueries rating;
    }

    /** Violates {@code assistIsNotUsedByJournalOrContingent}. */
    static final class KnowsAssist {
        AssistFacade assist;
    }
}
