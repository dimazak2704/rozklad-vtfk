import { describe, expect, it } from 'vitest';
import { columnName, crc32, sheetName, toCsv, toXlsx, zipStore } from './table-files';

/** Читає ZIP без стиснення: імена й вміст записів через центральний каталог. */
function readZip(bytes: Uint8Array): Map<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const decoder = new TextDecoder();
  const out = new Map<string, string>();
  for (let i = 0; i < count; i += 1) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const offset = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    expect(view.getUint32(offset, true)).toBe(0x04034b50);
    const localName = view.getUint16(offset + 26, true);
    const data = bytes.subarray(offset + 30 + localName, offset + 30 + localName + size);
    expect(crc32(data)).toBe(crc);
    out.set(name, decoder.decode(data));
    at += 46 + nameLength;
  }
  return out;
}

describe('CSV результату', () => {
  it('BOM, «;», кома в числах, лапки й рядки в лапках, порожнє — порожньо', () => {
    const csv = toCsv({
      header: ['Студент', 'Пропуски, год'],
      rows: [
        ['Студент01 Ім\'я', 26],
        ['З "лапками"; і крапкою з комою', 3.5],
        [null, null],
      ],
    });
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1).split('\r\n')).toEqual(['Студент;Пропуски, год', "Студент01 Ім'я;26", '"З ""лапками""; і крапкою з комою";3,5', ';', '']);
  });

  it('текст, що почався з «=», «+», «-», «@», не стає формулою; від’ємне число лишається числом', () => {
    const csv = toCsv({ header: ['a', 'b'], rows: [['=HYPERLINK("x")', -2], ['+380', '@x']] });
    const lines = csv.slice(1).split('\r\n');
    expect(lines[1]).toBe('"\'=HYPERLINK(""x"")";-2');
    expect(lines[2]).toBe("'+380;'@x");
  });
});

describe('XLSX результату', () => {
  it('CRC-32 стандартний; назви стовпців A…Z, AA; назва аркуша чиста й до 31 символу', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    expect([0, 25, 26, 27, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA']);
    expect(sheetName('Питання 4КІ1: [жовтень]/2026 дуже довга назва')).toBe('Питання 4КІ1   жовтень  2026 ду');
    expect(sheetName('???')).toBe('Аркуш1');
  });

  it('книга: шість частин пакета, жирна закріплена шапка, текст inline з екрануванням, числа числами', () => {
    const files = readZip(
      toXlsx({ header: ['Студент', 'Пропуски, год'], rows: [['Тест <&> "О\'Ніл"', 26], [null, 3.5]] }, 'Питання 4КІ1'),
    );
    expect([...files.keys()]).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/worksheets/sheet1.xml',
    ]);
    expect(files.get('xl/workbook.xml')).toContain('<sheet name="Питання 4КІ1" sheetId="1" r:id="rId1"/>');
    const sheet = files.get('xl/worksheets/sheet1.xml') ?? '';
    expect(sheet).toContain('state="frozen"');
    expect(sheet).toContain('<c r="A1" t="inlineStr" s="1"><is><t xml:space="preserve">Студент</t></is></c>');
    expect(sheet).toContain('<t xml:space="preserve">Тест &lt;&amp;&gt; &quot;О\'Ніл&quot;</t>');
    expect(sheet).toContain('<c r="B2"><v>26</v></c>');
    expect(sheet).toContain('<row r="3"><c r="B3"><v>3.5</v></c></row>');
  });

  it('ZIP: імена UTF-8, порожній архів коректний', () => {
    const empty = zipStore([]);
    expect(empty).toHaveLength(22);
    const one = readZip(zipStore([{ name: 'тест.txt', data: new TextEncoder().encode('привіт') }]));
    expect(one.get('тест.txt')).toBe('привіт');
  });
});
