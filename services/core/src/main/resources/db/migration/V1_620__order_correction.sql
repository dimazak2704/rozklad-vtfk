-- Correction of a published order under the same number (DOMAIN §8, owner 15.12.2026): the college does not issue
-- amendments with their own number, it corrects the published order and sends it again.

-- The working copy of a correction: a DRAFT of kind CORRECTION whose parent is the published main order. It never
-- becomes PUBLISHED itself: publishing it rewrites the main order and the draft is deleted.
ALTER TABLE order_document DROP CONSTRAINT ck_order_document_kind;
ALTER TABLE order_document
    ADD CONSTRAINT ck_order_document_kind CHECK (kind IN ('ORDER', 'AMENDMENT', 'CORRECTION'));
ALTER TABLE order_document
    ADD CONSTRAINT ck_order_document_correction_draft CHECK (kind <> 'CORRECTION' OR (status = 'DRAFT' AND number IS NULL));
-- one open correction per order
CREATE UNIQUE INDEX uq_order_document_correction ON order_document (parent_id) WHERE kind = 'CORRECTION';

-- revision 1 = the first publication; each published correction adds one and records who and when
ALTER TABLE order_document
    ADD COLUMN revision     integer NOT NULL DEFAULT 1,
    ADD COLUMN corrected_at timestamptz,
    ADD COLUMN corrected_by varchar(100),
    ADD CONSTRAINT ck_order_document_revision CHECK (revision >= 1),
    ADD CONSTRAINT ck_order_document_corrected CHECK ((revision = 1) = (corrected_at IS NULL));

-- Earlier versions of a corrected order as they were printed (the document of record of that time)
CREATE TABLE order_revision
(
    id                 uuid         NOT NULL,
    order_id           uuid         NOT NULL,
    revision           integer      NOT NULL,
    title              varchar(300) NOT NULL,
    signatory_position varchar(200),
    signatory_name     varchar(200),
    notes              jsonb        NOT NULL DEFAULT '[]'::jsonb,
    items              jsonb        NOT NULL DEFAULT '[]'::jsonb,
    room_changes       jsonb        NOT NULL DEFAULT '[]'::jsonb,
    published_at       timestamptz  NOT NULL,
    published_by       varchar(100),
    replaced_at        timestamptz  NOT NULL,
    replaced_by        varchar(100),
    CONSTRAINT pk_order_revision PRIMARY KEY (id),
    CONSTRAINT fk_order_revision_order FOREIGN KEY (order_id) REFERENCES order_document (id) ON DELETE CASCADE,
    CONSTRAINT uq_order_revision UNIQUE (order_id, revision),
    CONSTRAINT ck_order_revision_revision CHECK (revision >= 1),
    CONSTRAINT ck_order_revision_lists CHECK (jsonb_typeof(notes) = 'array' AND jsonb_typeof(items) = 'array'
        AND jsonb_typeof(room_changes) = 'array')
);
