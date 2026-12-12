package ua.vtc.rozklad.core.assist.internal.ask;

import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.DraftDto;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.DraftRequest;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.InterpretDto;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.ResultDto;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/** What the assist web layer calls for questions and drafts (the services stay package-private). */
@Component
public class AskApi {

    private final AskQueryService queries;
    private final AskDraftService drafts;

    AskApi(AskQueryService queries, AskDraftService drafts) {
        this.queries = queries;
        this.drafts = drafts;
    }

    public InterpretDto interpret(String question, CurrentUser user) {
        return queries.interpret(question, user);
    }

    public ResultDto run(QueryDsl dsl, CurrentUser user) {
        return queries.run(dsl, user);
    }

    public DraftDto draft(DraftRequest request, CurrentUser user) {
        return drafts.draft(request, user);
    }
}
