import 'package:flutter/services.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;

import '../kloter/demo_production.dart';
import 'printable_report.dart';
import 'production_recap_pdf.dart';

typedef LotReportPdfRow = ({
  String supplier,
  String code,
  String date,
  List<String> amounts,
});

Future<pw.Font> _reportFont(String weight) async => pw.Font.ttf(
  await rootBundle.load('assets/sobatnira/fonts/Inter-$weight.ttf'),
);

Future<Uint8List> buildReportPdf(
  PrintableReport report, {
  PdfPageFormat? format,
}) async {
  if (!report.isProfit) {
    return buildProductionRecapPdf(
      report,
      regular: await _reportFont('Regular'),
      bold: await _reportFont('Bold'),
      format: format,
    );
  }
  return buildLotReportPdf(
    title: report.title,
    factory: report.factory,
    period: report.period,
    synthetic: report.synthetic,
    totalLabel: report.totalLabel,
    totalDisplay: report.totalDisplay,
    amountLabels: [report.valueLabel],
    rows: [
      for (final row in report.rows)
        (
          supplier: row.supplier,
          code: row.code,
          date: formatDate(row.occurredDate, short: true),
          amounts: [row.value],
        ),
    ],
    format: format,
  );
}

Future<Uint8List> buildLotReportPdf({
  required String title,
  required String factory,
  required String period,
  required bool synthetic,
  required String totalLabel,
  required String totalDisplay,
  required List<String> amountLabels,
  required List<LotReportPdfRow> rows,
  PdfPageFormat? format,
}) async {
  final regular = await _reportFont('Regular');
  final bold = await _reportFont('Bold');
  const green = PdfColor.fromInt(0xFF174B35);
  const line = PdfColor.fromInt(0xFFD8DEDB);
  const muted = PdfColor.fromInt(0xFF68736E);
  final cane = await rootBundle.load('assets/sobatnira/art/hero-cane.png');
  final caneMotif = pw.MemoryImage(
    cane.buffer.asUint8List(cane.offsetInBytes, cane.lengthInBytes),
  );
  final document = pw.Document(title: title, author: 'SobatNira');
  document.addPage(
    pw.MultiPage(
      pageFormat: format ?? PdfPageFormat.a4,
      margin: const pw.EdgeInsets.all(32),
      theme: pw.ThemeData.withFont(base: regular, bold: bold),
      header: (context) => pw.Padding(
        padding: const pw.EdgeInsets.only(bottom: 18),
        child: pw.Column(
          crossAxisAlignment: pw.CrossAxisAlignment.start,
          children: [
            pw.Text(
              'SobatNira',
              style: pw.TextStyle(
                fontSize: 10,
                color: green,
                fontWeight: pw.FontWeight.bold,
              ),
            ),
            pw.SizedBox(height: 8),
            pw.Text(
              title,
              style: pw.TextStyle(
                fontSize: 22,
                color: green,
                fontWeight: pw.FontWeight.bold,
              ),
            ),
            pw.SizedBox(height: 6),
            pw.Text(
              '${factory} · ${period}',
              style: const pw.TextStyle(fontSize: 10, color: muted),
            ),
          ],
        ),
      ),
      footer: (context) => pw.Container(
        padding: const pw.EdgeInsets.only(top: 10),
        decoration: const pw.BoxDecoration(
          border: pw.Border(top: pw.BorderSide(color: line)),
        ),
        child: pw.Row(
          mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
          children: [
            pw.Text(
              '${synthetic ? 'Data sintetis' : 'Data disahkan'} · SobatNira',
              style: const pw.TextStyle(fontSize: 9, color: muted),
            ),
            pw.Text(
              '${context.pageNumber} / ${context.pagesCount}',
              style: const pw.TextStyle(fontSize: 9, color: muted),
            ),
          ],
        ),
      ),
      build: (context) => [
        pw.ClipRRect(
          horizontalRadius: 8,
          verticalRadius: 8,
          child: pw.Container(
            width: double.infinity,
            decoration: const pw.BoxDecoration(
              gradient: pw.LinearGradient(
                colors: [
                  PdfColor.fromInt(0xFF0B231A),
                  PdfColor.fromInt(0xFF205D42),
                  green,
                ],
                stops: [0, .6, 1],
              ),
            ),
            child: pw.Stack(
              children: [
                pw.Positioned(
                  right: 0,
                  bottom: 0,
                  top: 0,
                  child: pw.Opacity(
                    opacity: .24,
                    child: pw.Image(
                      caneMotif,
                      width: 144,
                      alignment: pw.Alignment.bottomRight,
                    ),
                  ),
                ),
                pw.Padding(
                  padding: const pw.EdgeInsets.all(16),
                  child: pw.Column(
                    crossAxisAlignment: pw.CrossAxisAlignment.start,
                    children: [
                      pw.Text(
                        totalLabel,
                        style: const pw.TextStyle(
                          color: PdfColors.white,
                          fontSize: 11,
                        ),
                      ),
                      pw.SizedBox(height: 5),
                      pw.Text(
                        totalDisplay,
                        style: pw.TextStyle(
                          color: const PdfColor.fromInt(0xFFFACA4D),
                          fontSize: 24,
                          fontWeight: pw.FontWeight.bold,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
        pw.SizedBox(height: 18),
        pw.Text(
          '${rows.length} kloter',
          style: const pw.TextStyle(fontSize: 10, color: muted),
        ),
        pw.SizedBox(height: 8),
        pw.Table(
          columnWidths: {
            0: const pw.FlexColumnWidth(3.5),
            1: const pw.FlexColumnWidth(2),
            for (var index = 0; index < amountLabels.length; index++)
              index + 2: const pw.FlexColumnWidth(2),
          },
          children: [
            pw.TableRow(
              repeat: true,
              decoration: const pw.BoxDecoration(
                border: pw.Border(bottom: pw.BorderSide(color: line)),
              ),
              children: [
                for (final (index, title) in [
                  'Kloter / Pemasok',
                  'Tanggal',
                  ...amountLabels,
                ].indexed)
                  pw.Padding(
                    padding: const pw.EdgeInsets.symmetric(
                      vertical: 8,
                      horizontal: 4,
                    ),
                    child: pw.Text(
                      title,
                      textAlign: switch (index) {
                        0 => pw.TextAlign.left,
                        1 => pw.TextAlign.center,
                        _ => pw.TextAlign.right,
                      },
                      style: pw.TextStyle(
                        fontSize: 10,
                        color: green,
                        fontWeight: pw.FontWeight.bold,
                      ),
                    ),
                  ),
              ],
            ),
            for (final row in rows)
              pw.TableRow(
                decoration: const pw.BoxDecoration(
                  border: pw.Border(
                    bottom: pw.BorderSide(color: line, width: .5),
                  ),
                ),
                children: [
                  pw.Padding(
                    padding: const pw.EdgeInsets.symmetric(
                      vertical: 7,
                      horizontal: 4,
                    ),
                    child: pw.Column(
                      crossAxisAlignment: pw.CrossAxisAlignment.start,
                      children: [
                        pw.Text(
                          row.supplier,
                          style: const pw.TextStyle(fontSize: 10, color: green),
                        ),
                        pw.SizedBox(height: 3),
                        pw.Text(
                          row.code,
                          style: const pw.TextStyle(fontSize: 8, color: muted),
                        ),
                      ],
                    ),
                  ),
                  for (final (index, value) in [
                    row.date,
                    ...row.amounts,
                  ].indexed)
                    pw.Padding(
                      padding: const pw.EdgeInsets.symmetric(
                        vertical: 7,
                        horizontal: 4,
                      ),
                      child: pw.Text(
                        value,
                        textAlign: index > 0
                            ? pw.TextAlign.right
                            : pw.TextAlign.center,
                        style: const pw.TextStyle(fontSize: 10, color: green),
                      ),
                    ),
                ],
              ),
          ],
        ),
        if (rows.isEmpty)
          pw.Padding(
            padding: const pw.EdgeInsets.symmetric(vertical: 24),
            child: pw.Text('Tidak ada data pada periode ini.'),
          ),
        pw.SizedBox(height: 12),
        pw.Row(
          mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
          children: [
            pw.Text(
              totalLabel,
              style: pw.TextStyle(
                fontSize: 11,
                color: green,
                fontWeight: pw.FontWeight.bold,
              ),
            ),
            pw.Text(
              totalDisplay,
              style: pw.TextStyle(
                fontSize: 11,
                color: green,
                fontWeight: pw.FontWeight.bold,
              ),
            ),
          ],
        ),
      ],
    ),
  );
  return document.save();
}
