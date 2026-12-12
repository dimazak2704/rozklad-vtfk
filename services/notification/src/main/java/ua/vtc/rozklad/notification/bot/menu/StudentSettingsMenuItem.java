package ua.vtc.rozklad.notification.bot.menu;

import java.util.Optional;
import java.util.Set;
import org.springframework.stereotype.Component;

/** «⚙️ Налаштування» of a student's private chat (diploma lane 2-4a); asked in a group, the bot only gives the hint. */
@Component
class StudentSettingsMenuItem implements BotMenuItem {

    private final StudentBotViews views;

    StudentSettingsMenuItem(StudentBotViews views) {
        this.views = views;
    }

    @Override
    public String label() {
        return "⚙️ Налаштування";
    }

    @Override
    public Set<String> aliases() {
        return Set.of("налаштування сповіщень");
    }

    @Override
    public Optional<String> command() {
        return Optional.of("settings");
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
        return 30;
    }

    @Override
    public void open(long chatId, BotAudience audience) {
        views.settings(chatId);
    }
}
