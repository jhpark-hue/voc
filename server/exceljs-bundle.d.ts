// The bundled reader avoids transitive CommonJS/ESM condition differences in Node/tsx.
// Only in-memory XLSX operations are used; no browser or filesystem APIs are needed.
declare module 'exceljs/dist/exceljs.js' {
  const ExcelJS: typeof import('exceljs');
  export default ExcelJS;
}
