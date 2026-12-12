package ua.vtc.rozklad.core.curator.internal;

import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.error.ProblemTypes;

/**
 * Curator error codes (ProblemDetail {@code code}, ROADMAP §4.3 rule 1). A group, a student or an excuse the caller
 * may not see is a plain 404, the same as an unknown id (existence is never leaked).
 */
public final class CuratorProblems {

    /** 422: no {@code semesterId} and no active semester. */
    public static final String NO_SEMESTER = "CURATOR_NO_SEMESTER";
    /** 422: the student was not in the group on any day of the excuse. */
    public static final String STUDENT_NOT_IN_GROUP = "EXCUSE_STUDENT_NOT_IN_GROUP";
    /** 422: the student already has an excuse sharing a day with this one ({@code overlapping} attached). */
    public static final String EXCUSE_OVERLAP = "EXCUSE_OVERLAP";
    /** 409: {@code If-Match} names an older version of the excuse. */
    public static final String EXCUSE_CHANGED = "EXCUSE_CHANGED";
    /** 428: a change of an excuse without {@code If-Match}. */
    public static final String IF_MATCH_REQUIRED = "IF_MATCH_REQUIRED";
    /** 409: the rule set PUT carries an older {@code version}. */
    public static final String RULES_CHANGED = "CURATOR_RULES_CHANGED";
    /** 403: a teacher of the group (not its curator) asks for the curator's notes (DEC-22). */
    public static final String NOTES_FORBIDDEN = "CURATOR_NOTES_FORBIDDEN";
    /** 409: {@code If-Match} names an older version of the note. */
    public static final String NOTE_CHANGED = "CURATOR_NOTE_CHANGED";
    /** 409: {@code If-Match} names an older version of the group label. */
    public static final String LABEL_CHANGED = "CURATOR_LABEL_CHANGED";

    private CuratorProblems() {
    }

    static NotFoundException groupNotFound() {
        return new NotFoundException("Групу не знайдено або ви не є її куратором.");
    }

    static NotFoundException studentNotFound() {
        return new NotFoundException("Студента не знайдено серед ваших груп у цьому семестрі.");
    }

    static NotFoundException excuseNotFound() {
        return new NotFoundException("Довідку не знайдено.");
    }

    static NotFoundException noteNotFound() {
        return new NotFoundException("Нотатку не знайдено.");
    }

    static ErrorResponseException notesForbidden() {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.FORBIDDEN,
                "Нотатки куратора бачать лише куратор групи та адміністратор.");
        body.setType(ProblemTypes.FORBIDDEN);
        body.setTitle("Доступ заборонено");
        body.setProperty("code", NOTES_FORBIDDEN);
        return new ErrorResponseException(HttpStatus.FORBIDDEN, body, null);
    }

    static ErrorResponseException noteChanged() {
        return conflict(NOTE_CHANGED, "Нотатку щойно змінив інший користувач. Оновіть сторінку та повторіть дію.");
    }

    static ErrorResponseException labelChanged() {
        return conflict(LABEL_CHANGED, "Мітку щойно змінив інший користувач. Оновіть сторінку та повторіть дію.");
    }

    static BusinessRuleException noSemester() {
        return new BusinessRuleException(NO_SEMESTER, "Немає активного семестру: оберіть семестр.");
    }

    static BusinessRuleException studentNotInGroup() {
        return new BusinessRuleException(STUDENT_NOT_IN_GROUP,
                "Студент не навчався в цій групі в жоден день довідки.");
    }

    static BusinessRuleException overlap(Map<String, Object> overlapping) {
        return new BusinessRuleException(EXCUSE_OVERLAP,
                "Для студента вже є довідка на ці дні: змініть її або оберіть інші дати.",
                Map.of("overlapping", overlapping));
    }

    static ErrorResponseException excuseChanged() {
        return conflict(EXCUSE_CHANGED,
                "Довідку щойно змінив інший користувач. Оновіть сторінку та повторіть дію.");
    }

    static ErrorResponseException rulesChanged() {
        return conflict(RULES_CHANGED,
                "Правила куратора щойно змінив інший адміністратор. Оновіть сторінку та повторіть дію.");
    }

    static ErrorResponseException ifMatchRequired() {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.PRECONDITION_REQUIRED,
                "Не вказано версію запису (заголовок If-Match). Оновіть сторінку та повторіть дію.");
        body.setType(ProblemTypes.BAD_REQUEST);
        body.setTitle("Потрібна версія запису");
        body.setProperty("code", IF_MATCH_REQUIRED);
        return new ErrorResponseException(HttpStatus.PRECONDITION_REQUIRED, body, null);
    }

    private static ErrorResponseException conflict(String code, String detail) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, detail);
        body.setType(ProblemTypes.STALE_DATA);
        body.setTitle("Дані змінилися");
        body.setProperty("code", code);
        return new ErrorResponseException(HttpStatus.CONFLICT, body, null);
    }
}
