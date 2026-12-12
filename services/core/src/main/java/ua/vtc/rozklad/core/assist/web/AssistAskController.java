package ua.vtc.rozklad.core.assist.web;

import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.assist.internal.ask.AskApi;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.DraftDto;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.DraftRequest;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.InterpretDto;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.ResultDto;
import ua.vtc.rozklad.core.assist.internal.ask.QueryDsl;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * {@code /api/assist/query} and {@code /api/assist/draft} (TEACHER, ADMIN; lane 3-7a): questions in plain Ukrainian
 * about the caller's own groups and drafts of comments and messages. Answers carry personal data the caller may
 * read, so they are never cached.
 */
@RestController
@RequestMapping("/api/assist")
class AssistAskController {

    private final AskApi ask;

    AssistAskController(AskApi ask) {
        this.ask = ask;
    }

    /** The question understood as a query: chips, whether it can run, what to clarify. */
    @GetMapping("/query")
    ResponseEntity<InterpretDto> interpret(@RequestParam(name = "q", required = false) String q, CurrentUser user) {
        return noStore(ask.interpret(q, user));
    }

    /** Runs a query (as interpreted or edited) over the caller's readable data. */
    @PostMapping("/query/run")
    ResponseEntity<ResultDto> run(@Valid @RequestBody QueryDsl dsl, CurrentUser user) {
        return noStore(ask.run(dsl, user));
    }

    /** A draft text with names put back; the author edits it before sending. */
    @PostMapping("/draft")
    ResponseEntity<DraftDto> draft(@Valid @RequestBody DraftRequest request, CurrentUser user) {
        return noStore(ask.draft(request, user));
    }

    private static <T> ResponseEntity<T> noStore(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }
}
