package ua.vtc.rozklad.core.journal;

import java.util.Collection;
import java.util.Map;
import java.util.UUID;

/**
 * Read API of the topic plan for other modules (J-02; the curator's and the reports' «відставання за програмою»).
 * Ids only, no access checks (callers do their own), a fixed number of statements whatever the number of gradebooks.
 */
public interface JournalTopicQueries {

    /**
     * Progress of each gradebook through its plan, by gradebook id, for every id given (a gradebook without a plan or
     * an unknown id: {@link TopicProgress#NONE}).
     */
    Map<UUID, TopicProgress> topicProgress(Collection<UUID> gradebookIds);
}
