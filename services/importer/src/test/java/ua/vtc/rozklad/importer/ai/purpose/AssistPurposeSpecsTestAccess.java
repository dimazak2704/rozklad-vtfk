package ua.vtc.rozklad.importer.ai.purpose;

import java.util.List;

/** The real registry of every spec, for tests outside this package. */
public final class AssistPurposeSpecsTestAccess {

    private AssistPurposeSpecsTestAccess() {
    }

    public static AssistPurposeSpecs registry() {
        return new AssistPurposeSpecs(List.of(new StudentListLayoutSpec(), new ProgramTopicsSpec(),
                new SheetsColumnAlignSpec(), new NlQuerySpec(), new ReportIntentSpec(), new GroupSummarySpec(),
                new TextDraftSpec(), new PedCouncilNarrativeSpec()));
    }
}
