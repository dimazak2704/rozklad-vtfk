package ua.vtc.rozklad.core.journal;

/** Where a gradebook's scale comes from: its own setting, its discipline's default, the college's default. */
public enum GradeScaleSource {
    GRADEBOOK,
    DISCIPLINE,
    COLLEGE
}
