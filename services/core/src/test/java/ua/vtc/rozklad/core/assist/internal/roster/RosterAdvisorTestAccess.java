package ua.vtc.rozklad.core.assist.internal.roster;

import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.assist.AssistFacade;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor;

/** Builds the package-private advisor over a facade the test wired itself (a stub importer). */
public final class RosterAdvisorTestAccess {

    private RosterAdvisorTestAccess() {
    }

    public static RosterLayoutAdvisor advisor(AssistFacade assist, JsonMapper json) {
        return new AssistRosterLayoutAdvisor(assist, json);
    }
}
