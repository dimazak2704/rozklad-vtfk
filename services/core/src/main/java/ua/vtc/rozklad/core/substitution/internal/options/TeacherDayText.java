package ua.vtc.rozklad.core.substitution.internal.options;

import java.time.LocalDate;
import java.util.List;

/**
 * A teacher's pairs on a date in words, shared by the options' info chip and the manual
 * «Інший викладач…» list: «Сьогодні пар немає», «Цього дня має 2-гу пару», «Сьогодні має 2, 4 і 8 пари».
 * «Сьогодні» only when the date is the dispatcher's today, otherwise «Цього дня».
 */
final class TeacherDayText {

    private TeacherDayText() {
    }

    /** «Сьогодні» for today, «Цього дня» for any other date. */
    static String when(LocalDate date, LocalDate today) {
        return date.equals(today) ? "Сьогодні" : "Цього дня";
    }

    /** {@code pairs} sorted ascending, without the pair being decided. */
    static String pairs(List<Integer> pairs, LocalDate date, LocalDate today) {
        String when = when(date, today);
        if (pairs.isEmpty()) {
            return when + " пар немає";
        }
        if (pairs.size() == 1) {
            return when + " має " + accusative(pairs.getFirst()) + " пару";
        }
        List<String> numbers = pairs.stream().map(String::valueOf).toList();
        return when + " має " + String.join(", ", numbers.subList(0, numbers.size() - 1)) + " і "
                + numbers.getLast() + " пари";
    }

    /** Pair number as an accusative ordinal: «1-шу», «2-гу», «3-тю», «4-ту», «7-му», «8-му». */
    static String accusative(int pair) {
        return pair + switch (pair) {
            case 1 -> "-шу";
            case 2 -> "-гу";
            case 3 -> "-тю";
            case 7, 8 -> "-му";
            default -> "-ту";
        };
    }
}
