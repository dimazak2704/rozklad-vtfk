package ua.vtc.rozklad.core.reports;

/**
 * SPI of one report (ROADMAP §4.1.6): a new report is one new {@code @Component} implementing it, usually in
 * {@code reports.internal}; the catalogue, access check, jobs, storage, PDF conversion and preview come for free.
 * <p>
 * Order of calls: parameters are parsed against {@link ReportDefinition#params()}, {@link #normalize} fills the
 * defaults (the stored job keeps the normalised values, so a repeat builds the same document),
 * {@link #target} names what the report is about for the access check, then {@link #build} runs, in the request
 * thread or in a background job ({@link ReportDefinition#async()}). Builders read other modules only through their
 * read APIs and never write.
 * <p>
 * Errors: a parameter that names nothing → {@link ua.vtc.rozklad.core.shared.error.NotFoundException} (404) or
 * {@link ua.vtc.rozklad.core.shared.error.FieldValidationException} (400); a domain rule →
 * {@link ua.vtc.rozklad.core.shared.error.BusinessRuleException} (422).
 */
public interface ReportBuilder {

    ReportDefinition definition();

    /** Fills defaults of optional parameters; the result is what the job stores. */
    default ReportParams normalize(ReportParams params, ReportContext context) {
        return params;
    }

    /** What the report is about; called before {@link #build}, which runs only when access is granted. */
    ReportTarget target(ReportParams params, ReportContext context);

    BuiltReport build(ReportParams params, ReportContext context);
}
