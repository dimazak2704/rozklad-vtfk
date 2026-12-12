package ua.vtc.rozklad.notification.bot.menu;

import java.util.Optional;
import java.util.Set;
import org.springframework.stereotype.Component;

/** «🚫 Мої пропуски» of a student's private chat (diploma lane 2-4a); asked in a group, the bot only gives the hint. */
@Component
class MyAbsencesMenuItem implements BotMenuItem {

    private final StudentBotViews views;

    MyAbsencesMenuItem(StudentBotViews views) {
        this.views = views;
    }

    @Override
    public String label() {
        return "🚫 Мої пропуски";
    }

    @Override
    public Set<String> aliases() {
        return Set.of("пропуски");
    }

    @Override
    public Optional<String> command() {
        return Optional.of("absences");
    }

    @Override
    public Set<BotAudience> audiences() {
        return Set.of(BotAudience.STUDENT);
    }

    @Override
    public boolean personal() {
        return true;
    }

    @Override
    public int order() {
        return 20;
    }

    @Override
    public void open(long chatId, BotAudience audience) {
        views.absences(chatId);
    }
}
