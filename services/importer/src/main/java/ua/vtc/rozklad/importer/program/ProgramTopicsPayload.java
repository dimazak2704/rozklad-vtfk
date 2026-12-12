package ua.vtc.rozklad.importer.program;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;

/** Body of core's {@code POST /api/admin/import/journal/disciplines/{id}/topic-plan} (J-02). */
record ProgramTopicsPayload(List<Topic> topics) {

    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Topic(String section, String title, String kind, int hours) {
    }
}
