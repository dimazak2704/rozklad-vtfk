package ua.vtc.rozklad.notification.bot;

import java.util.UUID;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.contracts.ConfirmationDecision;
import ua.vtc.rozklad.notification.bot.BotUpdate.CallbackAction;
import ua.vtc.rozklad.notification.substitution.SubstitutionReplies;
import ua.vtc.rozklad.notification.substitution.SubstitutionReplies.ReplyOutcome;
import ua.vtc.rozklad.notification.substitution.SubstitutionTexts;

/**
 * [✅ Підтверджую] / [❌ Не можу] under a request and [👍 Добре] / [❌ Не можу] under a notice of an assigned
 * change: answer core, edit the message to the state core reports.
 */
@Component
public class SubstitutionReplyFlow {

    private final SubstitutionReplies substitutions;
    private final BotReplies replies;

    public SubstitutionReplyFlow(SubstitutionReplies substitutions, BotReplies replies) {
        this.substitutions = substitutions;
        this.replies = replies;
    }

    public void onCallback(CallbackAction action) {
        String data = action.data();
        ConfirmationDecision decision = data.startsWith(SubstitutionTexts.CONFIRM_PREFIX)
                ? ConfirmationDecision.CONFIRM
                : ConfirmationDecision.DECLINE;
        UUID changeId;
        try {
            changeId = UUID.fromString(data.substring(SubstitutionTexts.CONFIRM_PREFIX.length()));
        } catch (IllegalArgumentException e) {
            replies.alert(action.callbackId(), BotTexts.STALE_BUTTON);
            return;
        }
        long chatId = action.chat().id();
        long messageId = action.messageId();
        ReplyOutcome outcome = substitutions.reply(changeId, chatId, messageId, decision);
        switch (outcome) {
            case ReplyOutcome.Done done when done.notice() -> {
                // повідомлення NOTIFY: «Добре» лишає заміну, «Не можу» відхиляє її або (після розпорядження)
                // повідомляє диспетчера; кнопки зникають, бо відповідь уже записана
                String text = SubstitutionTexts.noticeState(done.request(), done.status(), decision);
                replies.edit(chatId, messageId, text != null ? text
                        : SubstitutionTexts.outdated(done.request()), null);
                replies.answer(action.callbackId(), SubstitutionTexts.noticeToast(done.status(), decision));
            }
            case ReplyOutcome.Done done -> {
                replies.edit(chatId, messageId, SubstitutionTexts.finalState(done.request(), done.status()), null);
                replies.answer(action.callbackId(), decision == ConfirmationDecision.CONFIRM
                        ? "Дякуємо! " + SubstitutionTexts.noun(done.request()).accusativeTitle() + " підтверджено ✅"
                        : "Відмову передано диспетчеру");
            }
            case ReplyOutcome.NotPending notPending -> {
                // натиснута відповідь не діє: вікном, щоб «Не можу» після «Підтверджую» не здалося прийнятим
                replies.edit(chatId, messageId, SubstitutionTexts.decided(notPending.request(), notPending.reason()),
                        null);
                replies.alert(action.callbackId(), notPending.reason());
            }
            case ReplyOutcome.NotFound notFound -> {
                replies.edit(chatId, messageId, SubstitutionTexts.outdated(notFound.request()), null);
                replies.answer(action.callbackId(), "Заміну не знайдено — можливо, її скасовано");
            }
            case ReplyOutcome.WrongTeacher ignored ->
                    replies.alert(action.callbackId(), "Цей запит адресовано іншому викладачу.");
            case ReplyOutcome.NotTeacher ignored -> replies.alert(action.callbackId(),
                    "Щоб відповідати на запити, підключіть Telegram у кабінеті викладача.");
            case ReplyOutcome.Unavailable ignored -> replies.alert(action.callbackId(),
                    "Сервер розкладу зараз недоступний. Спробуйте ще раз за хвилину.");
            case ReplyOutcome.Rejected rejected -> replies.alert(action.callbackId(),
                    rejected.detail() == null || rejected.detail().isBlank()
                            ? "Сервер розкладу відхилив відповідь."
                            : rejected.detail());
        }
    }
}
