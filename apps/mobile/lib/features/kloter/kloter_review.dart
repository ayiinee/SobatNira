import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/page_frame.dart';
import '../pekerjaan/review_api.dart';
import '../pekerjaan/review_detail_page.dart';
import 'demo_production.dart';

/// Kloter waiting for approval. A kloter appears once its receipt is sent
/// with KIRIM and moves to "Tuntas" once the admin approves every note.
class KloterReviews extends ChangeNotifier {
  KloterReviews(this._load);

  final Future<List<Json>> Function() _load;
  List<Json> items = const [];
  bool loading = false;
  Object? error;

  Future<void> refresh() async {
    loading = true;
    notifyListeners();
    try {
      items = await _load();
      error = null;
    } on Object catch (failure) {
      error = failure;
    }
    loading = false;
    notifyListeners();
  }
}

String _kg(Object? value) => value is num
    ? '${value.toStringAsFixed(value % 1 == 0 ? 0 : 1).replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => '.')} kg'
    : '–';

String kloterReviewTitle(Json item) =>
    item['code'] as String? ?? 'Kloter belum dikenali';

String kloterReviewDetail(Json item) {
  final batches = (item['batches'] as List).length;
  return [
    ?item['supplier'] as String?,
    if (item['net_weight_kg'] != null) _kg(item['net_weight_kg']),
    batches == 0 ? 'Batch belum ada' : '$batches batch',
  ].join(' · ');
}

class KloterReviewCard extends StatelessWidget {
  const KloterReviewCard({required this.item, required this.onTap, super.key});

  final Json item;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final notes = (item['notes'] as List).length;
    return Padding(
      padding: const EdgeInsets.only(bottom: NiraSpace.md),
      child: Semantics(
        button: true,
        label: '${kloterReviewTitle(item)}, perlu ditinjau',
        child: Material(
          color: const Color(0xFFCFA331),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(niraRadius),
            side: const BorderSide(color: niraOchre),
          ),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: onTap,
            child: Padding(
              padding: const EdgeInsets.all(NiraSpace.md),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                spacing: NiraSpace.xs,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          kloterReviewTitle(item),
                          style: niraText(
                            NiraType.section,
                            color: Colors.white,
                          ),
                        ),
                      ),
                      Text(
                        '$notes nota menunggu',
                        style: niraText(
                          NiraType.caption,
                          color: Colors.white,
                          weight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                  Text(
                    kloterReviewDetail(item),
                    style: niraText(NiraType.body, color: Colors.white),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// One kloter: what the receipt says, the batches the production notes add,
/// and each note to approve.
class KloterReviewPage extends StatefulWidget {
  const KloterReviewPage({
    required this.api,
    required this.reviews,
    required this.code,
    required this.initial,
    this.onNavigate,
    super.key,
  });

  final ReviewApi api;
  final KloterReviews reviews;
  final String? code;
  final Json initial;
  final ValueChanged<NiraTab>? onNavigate;

  @override
  State<KloterReviewPage> createState() => _KloterReviewPageState();
}

class _KloterReviewPageState extends State<KloterReviewPage> {
  late Json _item = widget.initial;

  Future<void> _open(Json note) async {
    await Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (_) => ReviewDetailPage(
          api: widget.api,
          taskId: note['task_id'] as String,
          onNavigate: widget.onNavigate,
        ),
      ),
    );
    await widget.reviews.refresh();
    if (!mounted) return;
    final current = widget.code == null
        ? null
        : widget.reviews.items
              .where((item) => item['code'] == widget.code)
              .firstOrNull;
    if (current == null) {
      // Every note of this kloter is approved: it is in "Tuntas" now.
      Navigator.of(context).pop();
    } else {
      setState(() => _item = current);
    }
  }

  @override
  Widget build(BuildContext context) {
    final inset = niraPageInset(context);
    final batches = (_item['batches'] as List).cast<Json>();
    final notes = (_item['notes'] as List).cast<Json>();
    final received = DateTime.tryParse('${_item['received_at']}')?.toLocal();
    return NiraPageScaffold(
      title: Text(kloterReviewTitle(_item)),
      onNavigate: widget.onNavigate,
      body: SafeArea(
        child: ListView(
          padding: EdgeInsets.fromLTRB(
            inset,
            NiraSpace.md,
            inset,
            NiraSpace.xl,
          ),
          children: [
            _section('Nota penerimaan', [
              _row('Pengirim', _item['supplier'] as String? ?? '–'),
              _row(
                'Tanggal masuk',
                received == null ? '–' : formatDate(received),
              ),
              _row('Berat bersih', _kg(_item['net_weight_kg'])),
              _row('Jenis tebu', _item['cane_type'] as String? ?? '–'),
              _row('Brix', '${_item['brix'] ?? '–'}'),
            ]),
            _section('Batch', [
              if (batches.isEmpty)
                Text(
                  'Belum ada nota produksi untuk kloter ini.',
                  style: niraText(NiraType.body),
                )
              else
                for (final batch in batches)
                  _row(
                    'Wajan ${batch['pan'] ?? '–'}',
                    [
                      'turun ${batch['jam_turun'] ?? '–'}',
                      '${batch['grade'] ?? '–'} ${_kg(batch['hasil_kg'])}',
                    ].join(' · '),
                  ),
            ]),
            _section('Nota yang perlu disahkan', [
              for (final note in notes)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(documentType(note['document_type'])),
                  subtitle: Text(
                    'Revisi ${note['version']} · ${reviewTaskStatus(note['status'])}',
                  ),
                  trailing: FilledButton(
                    onPressed: () => _open(note),
                    child: const Text('Tinjau & sahkan'),
                  ),
                ),
            ]),
          ],
        ),
      ),
    );
  }

  Widget _section(String title, List<Widget> children) => Padding(
    padding: const EdgeInsets.only(bottom: NiraSpace.lg),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: NiraSpace.sm,
      children: [
        Text(title, style: niraText(NiraType.section)),
        ...children,
      ],
    ),
  );

  Widget _row(String label, String value) => Row(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Expanded(child: Text(label, style: niraText(NiraType.body))),
      Expanded(
        child: Text(
          value,
          textAlign: TextAlign.end,
          style: niraText(NiraType.body, weight: FontWeight.w600),
        ),
      ),
    ],
  );
}
