package ua.vtc.rozklad.core.journal;

/**
 * How far a gradebook is through its topic plan (J-02, {@link JournalTopicQueries}).
 *
 * @param topics        topics of the plan
 * @param coveredTopics topics whose pairs were all held with them (the subgroup or the whole group that covered most)
 * @param plannedHours  hours of the plan
 * @param coveredHours  hours of the plan covered by pairs
 * @param lagPairs      pairs before today held without a topic while the plan still had one for them
 */
public record TopicProgress(int topics, int coveredTopics, int plannedHours, int coveredHours, int lagPairs) {

    public static final TopicProgress NONE = new TopicProgress(0, 0, 0, 0, 0);
}
