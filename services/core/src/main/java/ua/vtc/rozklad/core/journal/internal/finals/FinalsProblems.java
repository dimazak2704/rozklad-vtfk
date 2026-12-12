package ua.vtc.rozklad.core.journal.internal.finals;

import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.journal.internal.GradebookAccess;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos;
import ua.vtc.rozklad.core.journal.internal.JournalProblems;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.ChecklistItemDto;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.FieldErrors;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.error.ProblemTypes;

/** Stable codes and Ukrainian details of the finals' errors (lane 3-1a). */
public final class FinalsProblems {

    /** 422: a blocker of the checklist (finals missing) stops the close; {@code checklist} carries it. */
    public static final String CLOSE_BLOCKED = "FINALS_CLOSE_BLOCKED";
    /** 422: the checklist has warnings and the request did not confirm them; {@code checklist} carries them. */
    public static final String CLOSE_NEEDS_CONFIRMATION = "FINALS_CLOSE_NEEDS_CONFIRMATION";
    /** 409: the statement is already closed. */
    public static final String ALREADY_CLOSED = "GRADEBOOK_ALREADY_CLOSED";
    /** 409: the statement is not closed (a reopen, a retake before the close). */
    public static final String NOT_CLOSED = "GRADEBOOK_NOT_CLOSED";
    /** 422: the debt is already liquidated. */
    public static final String DEBT_LIQUIDATED = "DEBT_LIQUIDATED";
    /** 422: a retake deadline before the day the debt was opened. */
    public static final String DEBT_DUE_BEFORE_OPENING = "DEBT_DUE_BEFORE_OPENING";
    /** 428: the reopen needs {@code If-Match} with the gradebook's version. */
    public static final String IF_MATCH_REQUIRED = "IF_MATCH_REQUIRED";
    /** 422 (batch op): only «на» (a mark counting as 0) or a grade with a reason goes into the final column. */
    public static final String FINAL_MARK_NOT_ALLOWED = "FINAL_MARK_NOT_ALLOWED";
    /** 422 (batch op): a grade in the final column is an override and needs a reason. */
    public static final String FINAL_REASON_REQUIRED = "FINAL_OVERRIDE_REASON_REQUIRED";

    static final String CLOSE_BLOCKED_DETAIL = "Відомість не закрити: не в усіх студентів є підсумкова.";
    static final String CLOSE_CONFIRM_DETAIL = "Перевірте попередження й підтвердіть закриття відомості.";
    static final String ALREADY_CLOSED_DETAIL = "Відомість уже закрито.";
    static final String NOT_CLOSED_DETAIL = "Відомість не закрита.";
    static final String RETAKE_NOT_CLOSED_DETAIL = "Перескладання вносять після закриття відомості.";
    static final String DEBT_LIQUIDATED_DETAIL = "Борг уже ліквідовано.";
    static final String DUE_BEFORE_OPENING_DETAIL = "Строк перескладання не може бути раніше дня, коли відкрито борг.";
    static final String REOPEN_REASON = "Вкажіть причину, з якої відомість відкривають.";
    public static final String FINAL_MARK_DETAIL =
            "У підсумковій можна поставити лише оцінку з причиною або «на» (не атестовано).";
    public static final String FINAL_REASON_DETAIL = "Підсумкову вручну виставляють лише з причиною.";

    private FinalsProblems() {
    }

    static BusinessRuleException closeBlocked(List<ChecklistItemDto> checklist) {
        return new BusinessRuleException(CLOSE_BLOCKED, CLOSE_BLOCKED_DETAIL, Map.of("checklist", checklist));
    }

    static BusinessRuleException closeNeedsConfirmation(List<ChecklistItemDto> checklist) {
        return new BusinessRuleException(CLOSE_NEEDS_CONFIRMATION, CLOSE_CONFIRM_DETAIL,
                Map.of("checklist", checklist));
    }

    static ErrorResponseException alreadyClosed() {
        return JournalProblems.conflict(ALREADY_CLOSED, ALREADY_CLOSED_DETAIL);
    }

    static ErrorResponseException notClosed(String detail) {
        return JournalProblems.conflict(NOT_CLOSED, detail);
    }

    /** ADMIN writes only with a reason (audited); the others' reason is kept when given. */
    static String reason(GradebookAccess access, String reason) {
        String stripped = reason == null || reason.isBlank() ? null : reason.strip();
        if (access.writeNeedsReason() && stripped == null) {
            new FieldErrors().add("reason", GradebookDtos.REASON_REQUIRED).throwIfAny();
        }
        return stripped;
    }

    /** The version in {@code If-Match} ({@code 3}, {@code "3"} or {@code W/"3"}). */
    static long version(String ifMatch) {
        if (ifMatch == null || ifMatch.isBlank()) {
            ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.PRECONDITION_REQUIRED,
                    "Не вказано версію запису (заголовок If-Match). Оновіть сторінку та повторіть дію.");
            body.setType(ProblemTypes.BAD_REQUEST);
            body.setTitle("Потрібна версія запису");
            body.setProperty("code", IF_MATCH_REQUIRED);
            throw new ErrorResponseException(HttpStatus.PRECONDITION_REQUIRED, body, null);
        }
        String tag = ifMatch.strip();
        if (tag.startsWith("W/")) {
            tag = tag.substring(2);
        }
        if (tag.length() >= 2 && tag.startsWith("\"") && tag.endsWith("\"")) {
            tag = tag.substring(1, tag.length() - 1);
        }
        try {
            return Long.parseLong(tag);
        } catch (NumberFormatException notAVersion) {
            throw FieldValidationException.of("If-Match", "Заголовок If-Match має містити версію запису.");
        }
    }
}
