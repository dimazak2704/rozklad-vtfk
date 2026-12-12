package ua.vtc.rozklad.notification.bot.menu;

import java.util.Optional;
import java.util.Set;
import org.springframework.stereotype.Component;

/** «📊 Мої оцінки» of a student's private chat (diploma lane 2-4a); asked in a group, the bot only gives the hint. */
@Component
class MyGradesMenuItem implements BotMenuItem {

    private final StudentBotViews views;

    MyGradesMenuItem(StudentBotViews views) {
        this.views = views;
    }

    @Override
    public String label() {
        return "📊 Мої оцінки";
    }

    @Override
    public Set<String> aliases() {
        return Set.of("оцінки");
    }

    @Override
    public Optional<String> command() {
        return Optional.of("grades");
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
        return 10;
    }

    @Override
    public void open(long chatId, BotAudience audience) {
        views.grades(chatId);
    }
}
