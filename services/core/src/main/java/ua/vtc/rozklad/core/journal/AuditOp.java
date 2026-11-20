package ua.vtc.rozklad.core.journal;

/**
 * What an audit row records (design §11.9): a cell created, changed or cleared; a LESSON column that moved with its
 * data to another slot; a column deleted together with its entries; a configuration change (own columns, student
 * labels).
 */
public enum AuditOp {
    CREATE,
    UPDATE,
    DELETE,
    MOVE,
    DELETE_COLUMN,
    CONFIG
}
