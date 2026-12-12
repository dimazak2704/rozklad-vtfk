package ua.vtc.rozklad.core.contingent.internal.roster;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.List;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.DataValidation;
import org.apache.poi.ss.usermodel.DataValidationHelper;
import org.apache.poi.ss.usermodel.Font;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.util.CellRangeAddressList;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.stereotype.Component;

/**
 * The empty group-list template ({@code GET /api/admin/students/import/template.xlsx}): the header the rules
 * recognise for sure, drop-down lists for funding and subgroup, and a sheet with short instructions. No example
 * person is written into it.
 */
@Component
public class RosterTemplate {

    static final List<String> HEADER = List.of("№", "Прізвище", "Ім'я", "По батькові", "Номер залікової книжки",
            "E-mail", "Фінансування", "Підгрупа");
    private static final int[] WIDTHS = {5, 22, 18, 22, 24, 30, 16, 11};
    private static final int ROWS = 200;
    private static final List<String> HELP = List.of(
            "Як заповнити список групи",
            "1. На аркуші «Список групи» один рядок — один студент; рядок заголовка не змінюйте.",
            "2. Прізвище та ім'я обов'язкові; по батькові, номер залікової книжки й e-mail — за наявності.",
            "3. Фінансування: «бюджет», «контракт» або «інше». Підгрупа: 1 або 2.",
            "4. Номер залікової книжки й e-mail допомагають знайти студента, якого вже внесено.",
            "5. Збережіть файл і завантажте його на сторінці «Студенти → Імпорт списку».");

    public byte[] xlsx() {
        try (XSSFWorkbook workbook = new XSSFWorkbook(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            Font bold = workbook.createFont();
            bold.setBold(true);
            CellStyle headerStyle = workbook.createCellStyle();
            headerStyle.setFont(bold);
            CellStyle text = workbook.createCellStyle();
            text.setDataFormat(workbook.createDataFormat().getFormat("@"));

            Sheet list = workbook.createSheet("Список групи");
            Row header = list.createRow(0);
            for (int c = 0; c < HEADER.size(); c++) {
                header.createCell(c).setCellValue(HEADER.get(c));
                header.getCell(c).setCellStyle(headerStyle);
                list.setColumnWidth(c, WIDTHS[c] * 256);
            }
            // номер залікової книжки як текст: Excel не з'їсть нулі на початку
            list.setDefaultColumnStyle(4, text);
            list.createFreezePane(0, 1);
            DataValidationHelper validations = list.getDataValidationHelper();
            addList(list, validations, 6, "бюджет", "контракт", "інше");
            addList(list, validations, 7, "1", "2");

            Sheet help = workbook.createSheet("Як заповнити");
            help.setColumnWidth(0, 100 * 256);
            for (int r = 0; r < HELP.size(); r++) {
                help.createRow(r).createCell(0).setCellValue(HELP.get(r));
            }
            help.getRow(0).getCell(0).setCellStyle(headerStyle);
            workbook.write(out);
            return out.toByteArray();
        } catch (IOException e) {
            throw new UncheckedIOException("cannot build the roster template", e);
        }
    }

    private static void addList(Sheet sheet, DataValidationHelper helper, int column, String... values) {
        DataValidation validation = helper.createValidation(helper.createExplicitListConstraint(values),
                new CellRangeAddressList(1, ROWS, column, column));
        validation.setShowErrorBox(true);
        validation.createErrorBox("Недопустиме значення", "Оберіть значення зі списку.");
        sheet.addValidationData(validation);
    }
}
