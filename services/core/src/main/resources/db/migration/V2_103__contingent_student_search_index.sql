-- contingent (lane 3-6a, P-06): prefix search over student names for the private command palette
-- (GET /api/me/search). Plain btree indexes with text_pattern_ops, no pg_trgm: the search matches the start of the
-- surname or the first name («ко» → «Коваленко»), which a pattern btree serves under the en_US.utf8 collation.
-- The expression must stay identical to the one in search.internal.SearchSql (lowercase, apostrophes removed),
-- otherwise the planner cannot use the index.

CREATE INDEX idx_student_last_name_prefix
    ON student (lower(translate(last_name, '''ʼ’‘`', '')) text_pattern_ops);

CREATE INDEX idx_student_first_name_prefix
    ON student (lower(translate(first_name, '''ʼ’‘`', '')) text_pattern_ops);
