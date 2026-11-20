package ua.vtc.rozklad.notification.documents;

/** A PNG of a page the PDF does not have: 422 {@code PAGE_OUT_OF_RANGE} with {@code pageCount}. */
public class PageOutOfRangeException extends RuntimeException {

    public static final String CODE = "PAGE_OUT_OF_RANGE";

    private final int page;
    private final int pageCount;

    public PageOutOfRangeException(int page, int pageCount) {
        super("Сторінки " + page + " немає: у документі " + pageCount + " стор.");
        this.page = page;
        this.pageCount = pageCount;
    }

    public int page() {
        return page;
    }

    public int pageCount() {
        return pageCount;
    }
}
