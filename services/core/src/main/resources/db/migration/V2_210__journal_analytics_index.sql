-- journal: читання за датою без журналу (JournalQueries.pendingAttendanceOn — «які пари ще не заповнені сьогодні»,
-- fillStats по коледжу чи групі за період) не мають індексу: uq_journal_column_slot починається з gradebook_id.
-- Частковий індекс лише для пар (LESSON), бо власні стовпці стоять за anchor_date і в цих запитах не беруть участі.
CREATE INDEX idx_journal_column_lesson_date ON journal_column (slot_date, slot_pair) WHERE kind = 'LESSON';
