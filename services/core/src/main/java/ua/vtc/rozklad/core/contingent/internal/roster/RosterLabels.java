package ua.vtc.rozklad.core.contingent.internal.roster;

/** Ukrainian names of the column roles (messages; the web has its own labels for the chips). */
final class RosterLabels {

    private RosterLabels() {
    }

    static String role(ColumnRole role) {
        return switch (role) {
            case FULL_NAME -> "ПІБ";
            case LAST_NAME -> "Прізвище";
            case FIRST_NAME -> "Ім'я";
            case MIDDLE_NAME -> "По батькові";
            case RECORD_BOOK -> "Номер залікової книжки";
            case EMAIL -> "E-mail";
            case PHONE -> "Телефон";
            case SUBGROUP -> "Підгрупа";
            case BIRTH_DATE -> "Дата народження";
            case FUNDING -> "Фінансування";
            case NOTE -> "Примітка";
            case ROW_NUMBER -> "№";
            case GROUP -> "Група";
            case IGNORE -> "Не імпортувати";
        };
    }
}
