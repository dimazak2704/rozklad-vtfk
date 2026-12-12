-- rating: коефіцієнти дисциплін для рейтингу на семестр × спеціальність × курс (у прикладах коледжу 0,4 і 0,6).
-- Дисципліна без рядка має коефіцієнт 1,0. Кожен рядок має свій version (оптимістичне блокування на рядок).
CREATE TABLE rating_coefficient
(
    id            uuid          NOT NULL,
    semester_id   uuid          NOT NULL,
    specialty_id  uuid          NOT NULL,
    course        integer       NOT NULL,
    discipline_id uuid          NOT NULL,
    coefficient   numeric(6, 3) NOT NULL,
    updated_by    varchar(100),
    created_at    timestamptz   NOT NULL,
    updated_at    timestamptz   NOT NULL,
    version       bigint        NOT NULL DEFAULT 0,
    CONSTRAINT pk_rating_coefficient PRIMARY KEY (id),
    CONSTRAINT fk_rating_coefficient_semester FOREIGN KEY (semester_id) REFERENCES semester (id) ON DELETE CASCADE,
    CONSTRAINT fk_rating_coefficient_specialty FOREIGN KEY (specialty_id) REFERENCES specialty (id)
        ON DELETE CASCADE,
    CONSTRAINT fk_rating_coefficient_discipline FOREIGN KEY (discipline_id) REFERENCES discipline (id)
        ON DELETE CASCADE,
    CONSTRAINT uq_rating_coefficient UNIQUE (semester_id, specialty_id, course, discipline_id),
    CONSTRAINT ck_rating_coefficient_course CHECK (course BETWEEN 1 AND 6),
    CONSTRAINT ck_rating_coefficient_value CHECK (coefficient > 0 AND coefficient <= 10)
);

-- «скопіювати з попереднього семестру»: семестри з коефіцієнтами тієї ж спеціальності й курсу
CREATE INDEX idx_rating_coefficient_cohort ON rating_coefficient (specialty_id, course, semester_id);
