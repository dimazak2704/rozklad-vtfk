-- contingent (lane 1-3a): who switched a student's account off. Core keeps this so the lifecycle job (DEC-20: off
-- 30 days after the studies end, on again on return) never re-enables an account an admin disabled by hand.
-- NULL = core did not disable it; the account state itself lives in auth.

ALTER TABLE student
    ADD COLUMN account_disabled_by varchar(16),
    ADD COLUMN account_disabled_at timestamptz,
    ADD CONSTRAINT ck_student_account_disabled_by
        CHECK (account_disabled_by IS NULL OR account_disabled_by IN ('ADMIN', 'LIFECYCLE')),
    ADD CONSTRAINT ck_student_account_disabled
        CHECK ((account_disabled_by IS NULL) = (account_disabled_at IS NULL)),
    ADD CONSTRAINT ck_student_account_disabled_linked
        CHECK (account_disabled_by IS NULL OR account_id IS NOT NULL);
