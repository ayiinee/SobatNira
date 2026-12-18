import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/nira_loading.dart';
import '../../widgets/page_frame.dart';
import '../pekerjaan/review_api.dart';
import 'demo_production.dart' show formatDateTime;

String productionActor(Object? id, ReviewApi api) => switch (id) {
  String value when value == api.accountId => 'Anda',
  String value => 'ID akun $value',
  _ => 'Pelaku belum tercatat',
};

class LotHistoryPage extends StatefulWidget {
  const LotHistoryPage({
    super.key,
    required this.api,
    required this.scope,
    required this.lotId,
    required this.lotCode,
  });

  final ReviewApi api;
  final FactoryScope scope;
  final String lotId;
  final String lotCode;

  @override
  State<LotHistoryPage> createState() => _LotHistoryPageState();
}

class _LotHistoryPageState extends State<LotHistoryPage> {
  int _offset = 0;
  late Future<Json> _page = _load();

  Future<Json> _load() =>
      widget.api.lotHistory(widget.scope, widget.lotId, offset: _offset);

  void _go(int offset) => setState(() {
    _offset = offset;
    _page = _load();
  });

  @override
  Widget build(BuildContext context) => NiraPageScaffold(
    detailHeader: true,
    title: const Text('Riwayat perubahan kloter'),
    body: FutureBuilder<Json>(
      future: _page,
      builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return const Center(child: NiraLoading(label: 'Memuat riwayat…'));
        }
        if (!snapshot.hasData) {
          return Center(
            child: TextButton(
              onPressed: () => _go(_offset),
              child: const Text('Riwayat gagal dimuat. Coba lagi'),
            ),
          );
        }
        final page = snapshot.requireData;
        final items = (page['items'] as List).cast<Json>();
        final limit = page['limit'] as int;
        return ListView(
          padding: EdgeInsets.all(niraPageInset(context)),
          children: [
            Text(widget.lotCode, style: niraText(NiraType.section)),
            const SizedBox(height: NiraSpace.md),
            if (items.isEmpty) const Text('Belum ada perubahan tercatat.'),
            for (final entry in items)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(switch (entry['action']) {
                  'created' => 'Kloter dibuat',
                  'updated' => 'Identitas kloter diubah',
                  _ => 'Data kloter diperbarui',
                }),
                subtitle: SelectableText(
                  '${formatDateTime(DateTime.parse(entry['occurredAt'] as String).toLocal())}\n'
                  '${productionActor(entry['actorId'], widget.api)}',
                ),
              ),
            if (_offset > 0 || _offset + limit < (page['total'] as int))
              Wrap(
                children: [
                  TextButton(
                    onPressed: _offset == 0 ? null : () => _go(_offset - limit),
                    child: const Text('Sebelumnya'),
                  ),
                  TextButton(
                    onPressed: _offset + limit >= (page['total'] as int)
                        ? null
                        : () => _go(_offset + limit),
                    child: const Text('Berikutnya'),
                  ),
                ],
              ),
          ],
        );
      },
    ),
  );
}
