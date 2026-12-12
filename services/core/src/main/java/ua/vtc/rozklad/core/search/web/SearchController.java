package ua.vtc.rozklad.core.search.web;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.search.SearchHit;
import ua.vtc.rozklad.core.search.SearchQueries;

/**
 * The private search of the command palette (P-06): {@code GET /api/me/search} for staff (matcher 6, TEACHER and
 * ADMIN) and {@code GET /api/student/search} for students (matcher 7). Answers are personal, so never cached
 * ({@code Cache-Control: no-store}). A query under two characters gives an empty list; over 100 characters, 400.
 */
@RestController
class SearchController {

    private final SearchQueries search;

    SearchController(SearchQueries search) {
        this.search = search;
    }

    /** Gradebooks, students in scope and teachers, at most {@code limit} of each type. */
    @GetMapping("/api/me/search")
    ResponseEntity<List<SearchHit>> staff(
            @RequestParam(defaultValue = "") @Size(max = SearchQueries.MAX_QUERY_LENGTH) String q,
            @RequestParam(defaultValue = "" + SearchQueries.DEFAULT_LIMIT) @Min(1) @Max(SearchQueries.MAX_LIMIT)
            int limit) {
        return noStore(search.staffSearch(q, limit));
    }

    /** The signed-in student's own disciplines of the active semester. */
    @GetMapping("/api/student/search")
    ResponseEntity<List<SearchHit>> student(
            @RequestParam(defaultValue = "") @Size(max = SearchQueries.MAX_QUERY_LENGTH) String q,
            @RequestParam(defaultValue = "" + SearchQueries.DEFAULT_LIMIT) @Min(1) @Max(SearchQueries.MAX_LIMIT)
            int limit) {
        return noStore(search.studentSearch(q, limit));
    }

    private static ResponseEntity<List<SearchHit>> noStore(List<SearchHit> hits) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(hits);
    }
}
