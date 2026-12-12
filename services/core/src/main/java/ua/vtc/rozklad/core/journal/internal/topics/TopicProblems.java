package ua.vtc.rozklad.core.journal.internal.topics;

/** Stable {@code code}s of the topic plan's ProblemDetails (J-02); the Ukrainian {@code detail} goes with each. */
public final class TopicProblems {

    /** 422: a paste found no topic to apply. */
    public static final String PASTE_EMPTY = "TOPIC_PASTE_EMPTY";
    /** 422: the plan would hold more than 300 topics. */
    public static final String PLAN_TOO_LARGE = "TOPIC_PLAN_TOO_LARGE";
    /** 422: the discipline has no program topics to copy. */
    public static final String PROGRAM_TOPICS_MISSING = "PROGRAM_TOPICS_MISSING";
    /** 422: a lesson log names a topic that is not in the gradebook's plan. */
    public static final String TOPIC_NOT_IN_PLAN = "TOPIC_NOT_IN_PLAN";

    private TopicProblems() {
    }
}
