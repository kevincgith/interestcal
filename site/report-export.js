// PDF and Excel downloads for a simple report: a title, the inputs, the results, some sentences and an optional table.
// Used by the calculator (TVM) and the Inflation tab. Libraries are passed in (browser vendor builds or npm packages in
// tests), as in the other export modules.
//
// report = {
//   title: 'Time value of money',                      // after "HK Interest Calc: "
//   inputs: [[label, value], ...], results: [[label, value], ...], lines: ['...'],
//   table?: { head: ['Year', ...], rows: [[cell, ...], ...] },
// }
// A value or cell is text, or { v: number, text: '1,234.50', z: '#,##0.00' }: the PDF prints text, Excel keeps the number
// with that format.

import { pdfDisclaimer, DISCLAIMER_WITH_TERMS } from './disclaimer.js?v=__BUILD__';

const MARGIN = 40;
const MUTED = [90, 90, 90];
const BORDER = [200, 200, 200];
const pdfText = (s) => String(s).replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[−–]/g, '-').replace(/→/g, '->');
const shown = (x) => (x && typeof x === 'object' ? x.text : String(x ?? ''));
const isNum = (x) => x && typeof x === 'object' && Number.isFinite(x.v);

/** @param {{jsPDF: Function, autoTable: Function}} lib  @param {{generatedOn: string}} ctx */
export function buildReportPdf({ jsPDF, autoTable }, report, ctx) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  let y = MARGIN;
  const table = (opts) => {
    autoTable(doc, {
      startY: y,
      margin: { left: MARGIN, right: MARGIN, bottom: 50 },
      styles: { font: 'helvetica', fontSize: 9, cellPadding: 4, textColor: 20, lineColor: BORDER },
      headStyles: { fillColor: false, textColor: MUTED, fontStyle: 'bold', lineWidth: { bottom: 0.75 } },
      bodyStyles: { lineWidth: { bottom: 0.5 } },
      theme: 'plain',
      ...opts,
    });
    y = doc.lastAutoTable.finalY + 14;
  };
  const pairs = (list, bold) => table({
    body: list.map(([k, v]) => [pdfText(k), pdfText(shown(v))]),
    bodyStyles: { lineWidth: 0, ...(bold && { fontStyle: 'bold' }) },
    styles: { font: 'helvetica', fontSize: bold ? 10 : 9, cellPadding: { top: 2, bottom: 2, left: 0, right: 8 }, textColor: 20 },
    columnStyles: { 0: { textColor: MUTED, cellWidth: 170, fontStyle: 'normal' } },
  });

  doc.setFont('helvetica', 'bold').setFontSize(18).setTextColor(20);
  doc.text(pdfText(`HK Interest Calc: ${report.title}`), MARGIN, y + 18);
  y += 32;
  pairs(report.inputs, false);
  pairs(report.results, true);
  for (const line of report.lines ?? []) {
    doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(20);
    const lines = doc.splitTextToSize(pdfText(line), width - MARGIN * 2);
    doc.text(lines, MARGIN, y + 9, { lineHeightFactor: 1.3 });
    y += 9 * 1.3 * lines.length + 6;
  }
  if (report.table) {
    y += 4;
    const numeric = report.table.head.map((_, i) => report.table.rows.some((r) => isNum(r[i])));
    table({
      head: [report.table.head.map(pdfText)],
      body: report.table.rows.map((r) => r.map((c) => pdfText(shown(c)))),
      columnStyles: Object.fromEntries(numeric.map((n, i) => [i, n ? { halign: 'right' } : {}])),
      showHead: 'everyPage',
    });
  }
  pdfDisclaimer(doc, y, { margin: MARGIN, color: MUTED, clean: pdfText });
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(...MUTED);
    doc.text(pdfText(`HK Interest Calc · generated ${ctx.generatedOn}`), MARGIN, height - 24);
    doc.text(`Page ${i} of ${pages}`, width - MARGIN, height - 24, { align: 'right' });
  }
  return doc;
}

/** One sheet named after the report: inputs, results, sentences and the table, numbers kept as numbers */
export function buildReportWorkbook(XLSX, report) {
  const cell = (x) => (isNum(x) ? { t: 'n', v: x.v, ...(x.z && { z: x.z }) } : { t: 's', v: shown(x) });
  const rows = [[`HK Interest Calc: ${report.title}`], [DISCLAIMER_WITH_TERMS], [], ...report.inputs, [], ...report.results];
  if (report.lines?.length) rows.push([], ...report.lines.map((l) => [l]));
  if (report.table) rows.push([], report.table.head, ...report.table.rows);
  const ws = {};
  let maxCol = 0;
  rows.forEach((r, ri) => r.forEach((v, ci) => {
    ws[XLSX.utils.encode_cell({ r: ri, c: ci })] = cell(v);
    maxCol = Math.max(maxCol, ci);
  }));
  ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: maxCol } });
  ws['!cols'] = [34, 30, 18, 18].map((wch) => ({ wch }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, report.title.slice(0, 31));
  return wb;
}
