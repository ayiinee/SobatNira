import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/nira_loading.dart';
import '../kloter/demo_production.dart' show formatDate;
import '../pekerjaan/review_api.dart';

class ReportExportHistory extends StatefulWidget {
  const ReportExportHistory({
    required this.api,
    required this.scope,
    required this.openReport,
    required this.download,
    this.busy = false,
    super.key,
  });
  final ReviewApi api;
  final FactoryScope scope;
  final ValueChanged<String> openReport;
  final void Function(Json, ReportFileFormat) download;
  final bool busy;

  @override
  State<ReportExportHistory> createState() => _ReportExportHistoryState();
}

class _ReportExportHistoryState extends State<ReportExportHistory> {
  Future<Json>? _page;
  final List<String> _cursors = [];

  void _load() {
    setState(() {
      _page = widget.api.getProduction(
        [...widget.scope.basePath, 'report-exports'],
        query: {if (_cursors.isNotEmpty) 'beforeId': _cursors.last},
      );
    });
  }

  String _period(Json job) {
    final from = DateTime.tryParse(job['from']?.toString() ?? '');
    final before = DateTime.tryParse(job['before']?.toString() ?? '');
    if (from == null || before == null) return 'Laporan produksi';
    return '${formatDate(from.toLocal())} – '
        '${formatDate(before.toLocal().subtract(const Duration(days: 1)))}';
  }

  String _availability(Json job) {
    final expiry = DateTime.tryParse(job['expiresAt']?.toString() ?? '');
    return switch (job['status']) {
      'READY' when expiry != null =>
        'Bisa diunduh ${job['daysRemaining']} hari lagi · sampai ${formatDate(expiry.toLocal())}',
      'READY' => 'Siap diunduh',
      'EXPIRED' => 'Masa unduh berakhir. Buat laporan baru jika diperlukan.',
      'FAILED' => 'Gagal dibuat. Buat laporan baru untuk mencoba lagi.',
      'PROCESSING' => 'Sedang dibuat',
      _ => 'Menunggu diproses',
    };
  }

  @override
  Widget build(BuildContext context) => ExpansionTile(
    tilePadding: EdgeInsets.zero,
    title: Text(
      'Laporan yang sudah dibuat',
      style: niraText(NiraType.section, weight: FontWeight.w700),
    ),
    onExpansionChanged: (open) {
      if (open) _load();
    },
    children: [
      if (_page != null)
        FutureBuilder<Json>(
          future: _page,
          builder: (context, snapshot) {
            if (snapshot.connectionState != ConnectionState.done) {
              return const NiraLoading(label: 'Memuat riwayat ekspor…');
            }
            if (snapshot.hasError) {
              return Column(
                children: [
                  const Text('Daftar laporan belum bisa dimuat.'),
                  TextButton(onPressed: _load, child: const Text('Coba lagi')),
                ],
              );
            }
            final items = (snapshot.requireData['items'] as List).cast<Json>();
            final next = snapshot.requireData['nextBeforeId'] as String?;
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (items.isEmpty)
                  const Text('Belum ada laporan yang dibuat oleh akun ini.'),
                for (final job in items) ...[
                  const Divider(),
                  Text(
                    _period(job),
                    style: niraText(NiraType.section, weight: FontWeight.w700),
                  ),
                  Text(
                    _availability(job),
                    style: niraText(NiraType.body, color: niraLeaf),
                  ),
                  if (job['synthetic'] == true) const Text('Data contoh'),
                  Wrap(
                    spacing: 8,
                    children: [
                      if (job['status'] == 'READY')
                        for (final format in ReportFileFormat.values)
                          if ((job['formats'] as List? ?? []).contains(
                            format.name,
                          ))
                            OutlinedButton(
                              onPressed: widget.busy
                                  ? null
                                  : () => widget.download(job, format),
                              child: Text(
                                'Unduh ${format == ReportFileFormat.xlsx ? 'Excel' : 'PDF'}',
                              ),
                            ),
                      TextButton(
                        onPressed: () => widget.openReport(job['id'] as String),
                        child: const Text('Buka laporan'),
                      ),
                    ],
                  ),
                ],
                Wrap(
                  children: [
                    if (_cursors.isNotEmpty)
                      TextButton(
                        onPressed: () {
                          _cursors.removeLast();
                          _load();
                        },
                        child: const Text('Sebelumnya'),
                      ),
                    if (next != null)
                      TextButton(
                        onPressed: () {
                          _cursors.add(next);
                          _load();
                        },
                        child: const Text('Berikutnya'),
                      ),
                    TextButton(
                      onPressed: _load,
                      child: const Text('Perbarui daftar'),
                    ),
                  ],
                ),
              ],
            );
          },
        ),
    ],
  );
}
