/**
 * Report documents for the college: a format-neutral model ({@link ua.vtc.rozklad.officedocs.ReportDocument}
 * made of sections and blocks) and two writers, {@link ua.vtc.rozklad.officedocs.DocxReportWriter} and
 * {@link ua.vtc.rozklad.officedocs.XlsxReportWriter}. Plain Java on Apache POI, no Spring; every document uses
 * Times New Roman (Liberation Serif is its metric alias in the containers). PDF is not produced here: it comes
 * from the DOCX through the notification service's converter.
 */
package ua.vtc.rozklad.officedocs;
