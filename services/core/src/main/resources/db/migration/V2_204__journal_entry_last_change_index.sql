-- journal: список журналів читає max(updated_at) клітинок кожного журналу; індекс (gradebook_id, updated_at) дає
-- це значення одним кроком індексу замість читання всіх клітинок. Він же покриває пошук за gradebook_id, тому
-- старий індекс лише за gradebook_id більше не потрібен.
CREATE INDEX idx_journal_entry_gradebook_updated ON journal_entry (gradebook_id, updated_at);
DROP INDEX idx_journal_entry_gradebook;
