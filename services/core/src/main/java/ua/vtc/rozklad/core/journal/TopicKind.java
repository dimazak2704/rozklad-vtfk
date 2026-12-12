package ua.vtc.rozklad.core.journal;

import ua.vtc.rozklad.contracts.LessonKind;

/**
 * The kind of classes a topic of the topic plan is taught in (J-02). {@code OTHER}: the program does not say; such a
 * topic fits a pair of any kind.
 */
public enum TopicKind {
    LECTURE,
    PRACTICE,
    LAB,
    SEMINAR,
    OTHER;

    /** The topic kind a pair of {@code kind} asks for; {@code null} for a MIXED pair (or none), which takes any. */
    public static TopicKind of(LessonKind kind) {
        if (kind == null) {
            return null;
        }
        return switch (kind) {
            case LECTURE -> LECTURE;
            case PRACTICE -> PRACTICE;
            case LAB -> LAB;
            case SEMINAR -> SEMINAR;
            case MIXED -> null;
        };
    }
}
