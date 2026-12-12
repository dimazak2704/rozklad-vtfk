package ua.vtc.rozklad.core.assist.internal.sheets;

import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.assist.AssistFacade;
import ua.vtc.rozklad.core.journal.SheetsColumnAdvisor;

/** Builds the package-private advisor for tests in other packages. */
public final class SheetsAdvisorTestAccess {

    private SheetsAdvisorTestAccess() {
    }

    public static SheetsColumnAdvisor advisor(AssistFacade assist, JsonMapper json) {
        return new AssistSheetsColumnAdvisor(assist, json);
    }
}
