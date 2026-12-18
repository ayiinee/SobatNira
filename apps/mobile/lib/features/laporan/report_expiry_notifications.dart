import 'package:flutter/material.dart';
import '../../widgets/nira_loading.dart';

import '../pekerjaan/review_api.dart';
import '../kloter/demo_production.dart' show formatDate;
import 'connected_reports.dart';
import 'owner_report_export_page.dart';

Future<List<Json>> loadReportExpiryNotifications(
  ConnectedReports reports,
) async {
  final data = await reports.api.getProduction([
    ...reports.scope.basePath,
    'report-exports',
    'expiry-reminders',
  ]);
  return (data['items'] as List).cast<Json>();
}

Future<void> openReportExpiryNotifications(
  BuildContext context,
  ConnectedReports reports, {
  VoidCallback? openWork,
}) async {
  final future = loadReportExpiryNotifications(reports);
  final id = await showModalBottomSheet<String>(
    context: context,
    isScrollControlled: true,
    builder: (context) => SafeArea(
      child: SizedBox(
        height: MediaQuery.sizeOf(context).height * .7,
        child: FutureBuilder<List<Json>>(
          future: future,
          builder: (context, snapshot) => ListView(
            padding: const EdgeInsets.all(24),
            children: [
              Text('Notifikasi', style: Theme.of(context).textTheme.titleLarge),
              if (openWork != null)
                ListTile(
                  leading: const Icon(Icons.assignment_outlined),
                  title: const Text('Pekerjaan'),
                  subtitle: const Text('Buka nota yang perlu ditinjau'),
                  onTap: () => Navigator.pop(context, 'work'),
                ),
              if (snapshot.connectionState != ConnectionState.done)
                const NiraLoading(label: 'Memuat notifikasi…')
              else if (snapshot.hasError)
                const Text(
                  'Pengingat laporan belum bisa dimuat. Buka kembali untuk mencoba lagi.',
                )
              else if (snapshot.requireData.isEmpty)
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 16),
                  child: Text('Belum ada laporan yang mendekati batas unduh.'),
                )
              else
                for (final item in snapshot.requireData)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    leading: const Icon(Icons.schedule),
                    title: Text(
                      'Laporan bisa diunduh ${item['daysRemaining']} hari lagi',
                    ),
                    subtitle: Text(
                      'Sampai ${formatDate(DateTime.parse(item['expiresAt'] as String).toLocal())}'
                      '\n${_reportPeriod(item)}',
                    ),
                    isThreeLine: true,
                    onTap: () => Navigator.pop(context, item['id'] as String),
                  ),
            ],
          ),
        ),
      ),
    ),
  );
  if (!context.mounted || id == null) return;
  if (id == 'work') {
    openWork?.call();
    return;
  }
  await Navigator.of(context).push<void>(
    MaterialPageRoute(
      builder: (_) =>
          OwnerReportExportPage(reports: reports, initialReportId: id),
    ),
  );
}

String _reportPeriod(Json item) {
  final from = DateTime.tryParse(item['from']?.toString() ?? '');
  final before = DateTime.tryParse(item['before']?.toString() ?? '');
  if (from == null || before == null) {
    return 'Buka laporan untuk melihat rincian.';
  }
  return 'Periode ${formatDate(from.toLocal())} – '
      '${formatDate(before.toLocal().subtract(const Duration(days: 1)))}';
}

Future<void> showReportExpiryReminder(
  BuildContext context,
  ConnectedReports reports,
) async {
  final items = await loadReportExpiryNotifications(reports);
  final unseen = items.where((item) => item['unseen'] == true).toList();
  if (!context.mounted || unseen.isEmpty) return;
  final days = unseen.first['daysRemaining'];
  final date = formatDate(
    DateTime.parse(unseen.first['expiresAt'] as String).toLocal(),
  );
  final dialog = showDialog<bool>(
    context: context,
    builder: (context) => AlertDialog(
      title: Text('${unseen.length} laporan mendekati batas unduh'),
      content: Text(
        'Batas unduh terdekat tinggal $days hari, sampai $date. Unduh file PDF atau Excel jika masih diperlukan. '
        'Setelah masa unduh berakhir, kamu bisa membuat laporan baru dari data produksi yang tersedia.',
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context, false),
          child: const Text('Nanti'),
        ),
        FilledButton(
          onPressed: () => Navigator.pop(context, true),
          child: const Text('Lihat laporan'),
        ),
      ],
    ),
  );
  // Acknowledgment is scoped to each report, owner and reminder stage on the server.
  await reports.api
      .writeProduction(
        [
          ...reports.scope.basePath,
          'report-exports',
          'expiry-reminders',
          'seen',
        ],
        {
          'items': [
            for (final item in unseen)
              {'id': item['id'], 'stage': item['stage']},
          ],
        },
        expectedStatus: 200,
      )
      .catchError((_) => <String, dynamic>{});
  final open = await dialog;
  if (context.mounted && open == true) {
    await openReportExpiryNotifications(context, reports);
  }
}
