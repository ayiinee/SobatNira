import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:printing/printing.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/page_header.dart';

class ReportExportButton extends StatelessWidget {
  const ReportExportButton({required this.onPressed, super.key});

  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) => OutlinedButton.icon(
    style: OutlinedButton.styleFrom(
      minimumSize: const Size(48, 48),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(niraRadius),
      ),
      visualDensity: VisualDensity.standard,
    ),
    onPressed: onPressed,
    icon: const Icon(Icons.ios_share_outlined, size: 20),
    label: const Text('Ekspor laporan'),
  );
}

Future<void> showReportExportSheet(
  BuildContext context, {
  required String title,
  required String period,
  required String filename,
  required Future<Uint8List> Function() buildPdf,
  ValueChanged<bool>? onBusyChanged,
}) async {
  final actionStyle = FilledButton.styleFrom(
    minimumSize: const Size(48, 48),
    visualDensity: VisualDensity.standard,
  );
  bool? saving;
  var failed = false;
  await showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    showDragHandle: true,
    constraints: const BoxConstraints(maxWidth: niraMaxContentWidth),
    backgroundColor: niraPaper,
    builder: (context) => SafeArea(
      top: false,
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(
          NiraSpace.lg,
          0,
          NiraSpace.lg,
          NiraSpace.lg,
        ),
        child: StatefulBuilder(
          builder: (context, update) {
            Future<void> run(bool save) async {
              if (saving != null) return;
              update(() {
                saving = save;
                failed = false;
              });
              var success = false;
              onBusyChanged?.call(true);
              try {
                final bytes = await buildPdf();
                if (!context.mounted) return;
                if (save) {
                  await Printing.sharePdf(bytes: bytes, filename: filename);
                } else {
                  await Printing.layoutPdf(
                    onLayout: (_) async => bytes,
                    name: filename,
                    dynamicLayout: false,
                  );
                }
                success = true;
              } catch (_) {
                success = false;
              } finally {
                onBusyChanged?.call(false);
              }
              if (context.mounted) {
                update(() {
                  saving = null;
                  failed = !success;
                });
              }
            }

            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: NiraSpace.sm,
              children: [
                const NiraPageHeader(
                  title: Text('Ekspor laporan'),
                  inset: 0,
                  leadingIcon: Icons.close_rounded,
                  leadingTooltip: 'Tutup ekspor',
                ),
                Padding(
                  padding: const EdgeInsets.only(bottom: NiraSpace.sm),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    spacing: NiraSpace.xs,
                    children: [
                      Text(
                        title,
                        style: niraText(
                          NiraType.section,
                          weight: FontWeight.w700,
                        ),
                      ),
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        spacing: NiraSpace.sm,
                        children: [
                          const Padding(
                            padding: EdgeInsets.only(top: NiraSpace.xs),
                            child: Icon(
                              Icons.calendar_month_outlined,
                              size: NiraType.section,
                              color: niraLeaf,
                            ),
                          ),
                          Expanded(
                            child: Text(
                              period,
                              semanticsLabel: 'Periode laporan: ${period}',
                              style: niraText(NiraType.body, color: niraLeaf),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
                if (failed)
                  Semantics(
                    liveRegion: true,
                    child: const Text(
                      'Laporan belum berhasil dibuka. Coba lagi.',
                    ),
                  ),
                FilledButton.icon(
                  style: actionStyle,
                  onPressed: saving == null ? () => run(false) : null,
                  icon: const Icon(Icons.print_outlined),
                  label: Text(
                    saving == false ? 'Menyiapkan cetak…' : 'Cetak laporan',
                  ),
                ),
                OutlinedButton.icon(
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(48, 48),
                    visualDensity: VisualDensity.standard,
                  ),
                  onPressed: saving == null ? () => run(true) : null,
                  icon: const Icon(Icons.file_download_outlined),
                  label: Text(
                    saving == true ? 'Menyiapkan PDF…' : 'Simpan PDF',
                  ),
                ),
              ],
            );
          },
        ),
      ),
    ),
  );
}
