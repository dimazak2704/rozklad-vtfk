package ua.vtc.rozklad.notification.binding;

import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import ua.vtc.rozklad.notification.core.CoreClient;
import ua.vtc.rozklad.notification.core.CoreDtos.CurrentUser;
import ua.vtc.rozklad.notification.core.CoreDtos.PublicGroup;
import ua.vtc.rozklad.notification.core.CoreDtos.PublicTeacher;
import ua.vtc.rozklad.notification.core.CoreQueries;
import ua.vtc.rozklad.notification.web.BusinessRuleException;
import ua.vtc.rozklad.notification.web.FieldValidationException;
import ua.vtc.rozklad.notification.web.ForbiddenOperationException;
import ua.vtc.rozklad.notification.web.NotFoundException;

/**
 * {@code POST /api/notify/bindings/codes}: validates the target against core and the caller's
 * rights, then issues a code. ADMIN: any type. TEACHER and DISPATCHER: only a TEACHER code for himself — the
 * teacher is resolved from his own token ({@code GET /api/me} on core), never trusted from the body. A dispatcher
 * may read the Telegram admin but not change it, so he cannot bind group or admin chats. The roles come from the
 * token, so right before a code is issued the account itself is checked ({@link CodeCreators}).
 */
@Service
public class BindingCodeRequests {

    private final BindingCodes codes;
    private final CoreQueries queries;
    private final CoreClient core;
    private final CodeCreators creators;

    public BindingCodeRequests(BindingCodes codes, CoreQueries queries, CoreClient core, CodeCreators creators) {
        this.codes = codes;
        this.queries = queries;
        this.core = core;
        this.creators = creators;
    }

    public BindingCodes.IssuedCode create(BindingType type, UUID groupId, UUID teacherId, Caller caller) {
        BindingTarget target = caller.isAdmin() ? adminTarget(type, groupId, teacherId) : teacherSelf(type, teacherId,
                caller);
        if (caller.accountId() == null || !creators.hasAccess(caller.accountId(), caller.isAdmin())) {
            throw new ForbiddenOperationException("Ваш доступ змінено, увійдіть ще раз.");
        }
        return codes.issue(target, caller.accountId());
    }

    private BindingTarget adminTarget(BindingType type, UUID groupId, UUID teacherId) {
        return switch (type) {
            case GROUP_CHAT, SUBSCRIBER -> {
                if (groupId == null) {
                    throw new FieldValidationException("groupId", "Оберіть групу.");
                }
                PublicGroup group = queries.group(groupId)
                        .orElseThrow(() -> new NotFoundException("Групу не знайдено."));
                yield BindingTarget.group(type, group.id(), group.code());
            }
            case TEACHER -> {
                if (teacherId == null) {
                    throw new FieldValidationException("teacherId", "Оберіть викладача.");
                }
                PublicTeacher teacher = queries.teacher(teacherId)
                        .orElseThrow(() -> new NotFoundException("Викладача не знайдено."));
                yield BindingTarget.teacher(teacher.id(), teacher.label());
            }
            case ADMIN_CHAT -> BindingTarget.adminChat();
        };
    }

    private BindingTarget teacherSelf(BindingType type, UUID requestedTeacherId, Caller caller) {
        if (type != BindingType.TEACHER) {
            throw new ForbiddenOperationException("Викладач може створити код лише для власного Telegram.");
        }
        CurrentUser me = core.currentUser(caller.bearerToken());
        if (me == null || me.teacher() == null || me.teacher().id() == null) {
            throw new BusinessRuleException("teacher-not-linked",
                    "Ваш обліковий запис не пов’язаний з викладачем. Зверніться до адміністратора.");
        }
        if (requestedTeacherId != null && !requestedTeacherId.equals(me.teacher().id())) {
            throw new ForbiddenOperationException("Можна створити код лише для власного Telegram.");
        }
        return BindingTarget.teacher(me.teacher().id(), me.teacher().label());
    }

    /** Authenticated caller of the web API; {@code accountId} is the token's {@code sub}. */
    public record Caller(UUID accountId, Set<String> roles, String bearerToken) {

        /** ADMIN only: a DISPATCHER takes the teacher's own path. */
        public boolean isAdmin() {
            return roles.contains("ADMIN");
        }
    }
}
