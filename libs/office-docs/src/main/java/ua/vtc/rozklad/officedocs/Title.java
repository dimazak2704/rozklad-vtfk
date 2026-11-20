package ua.vtc.rozklad.officedocs;

import java.util.List;
import java.util.Objects;

/** The centred bold heading of a report («СПИСОК ГРУПИ 4КІ1») with optional smaller lines under it. */
public record Title(String text, List<String> subtitles) implements Block {

    public Title {
        text = Texts.required(text, "A title");
        Objects.requireNonNull(subtitles, "subtitles");
        subtitles = subtitles.stream().map(Texts::optional).filter(line -> !line.isEmpty()).toList();
    }

    public static Title of(String text, String... subtitles) {
        return new Title(text, List.of(subtitles));
    }
}
