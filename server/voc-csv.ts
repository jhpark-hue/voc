import { parse } from 'csv-parse/sync';
import iconv from 'iconv-lite';

export function parseVocReplyCsv(buffer: Buffer, allowedDepartments: ReadonlySet<string>) {
  let text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  if (!text.split(/\r?\n/, 1)[0].includes('민원내용')) text = iconv.decode(buffer, 'euc-kr');
  const rows = parse(text, { columns: true, bom: true, skip_empty_lines: true, relax_column_count: true }) as Record<string,string>[];
  for (const column of ['민원제목명','민원담당부서','민원내용','회신내용']) {
    if (!rows.length || !(column in rows[0])) throw new Error(`필수 CSV 컬럼이 없습니다: ${column}`);
  }
  let rejected = 0;
  const records = rows.flatMap((row, index) => {
    const value = (key: string) => String(row[key] || '').trim();
    const originalDept = value('민원담당부서');
    const department = ['정보사업처','IT사업처'].includes(originalDept) ? '디지털혁신처' : originalDept;
    const content = value('민원내용'), response = value('회신내용');
    if (content.length < 10 || response.length < 10 || !allowedDepartments.has(department)) { rejected++; return []; }
    return [{ petition_number: `csv-row-${index+2}`, title: value('민원제목명'), department,
      category_main: value('민원유형대분류'), category_sub: value('민원유형중분류'), content, response }];
  });
  return { records, total: rows.length, rejected };
}
