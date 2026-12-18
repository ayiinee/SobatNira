import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/nira_loading.dart';
import '../pekerjaan/review_api.dart';
import 'demo_production.dart';

class KloterReviewNote {
  KloterReviewNote(this.task, this.references, {required this.unresolved});

  final Json task;
  final List<Json> references;
  final bool unresolved;

  String get id => task['id'] as String;
  String get status => task['status'] as String;
  String get type => task['document_type'] as String;
  DateTime? get received =>
      DateTime.tryParse('${task['received_at']}')?.toLocal();
  String get sender => '${task['sender_name'] ?? 'Operator'}';
  List<String> get draftCodes => references
      .where((reference) => reference['lot_id'] == null)
      .map((reference) => reference['code'] as String)
      .toSet()
      .toList();

  String _normalize(String value) =>
      value.toUpperCase().replaceAll(RegExp(r'[^A-Z0-9]'), '');

  bool matches(DemoKloter lot) => references.any(
    (reference) =>
        (reference['lot_id'] != null && reference['lot_id'] == lot.id) ||
        (reference['lot_id'] == null &&
            _normalize(reference['code'] as String) == _normalize(lot.code)),
  );

  factory KloterReviewNote.fromTask(Json task) {
    final context = task['lot_context'] as Json?;
    return KloterReviewNote(
      task,
      (context?['references'] as List? ?? []).cast<Json>(),
      unresolved: context?['unresolved'] != false,
    );
  }
}

class KloterReviewNotes extends ChangeNotifier {
  KloterReviewNotes(this.api, this.scope);

  final ReviewApi api;
  final FactoryScope scope;
  List<KloterReviewNote> notes = const [];
  bool loading = false;
  bool initialized = false;
  Object? error;
  bool _disposed = false;
  Future<void>? _pending;

  List<KloterReviewNote> forLot(DemoKloter lot) =>
      notes.where((note) => note.matches(lot)).toList();

  List<KloterReviewNote> get unresolved =>
      notes.where((note) => note.unresolved).toList();

  Future<void> refresh() => _pending ??= _refresh().whenComplete(() {
    _pending = null;
  });

  Future<void> _refresh() async {
    if (_disposed) return;
    initialized = loading = true;
    error = null;
    notifyListeners();
    try {
      final pages = await Future.wait([
        for (final status in [
          'PENDING_VALIDATION',
          'RETURNED_FOR_CORRECTION',
          'MANUAL_REVIEW_REQUIRED',
        ])
          _read(status),
      ]);
      final byDocument = <String, Json>{};
      for (final task in pages.expand((page) => page)) {
        final key = task['document_id'] as String? ?? task['id'] as String;
        final previous = byDocument[key];
        if (previous == null ||
            (task['version'] as num? ?? 0) >
                (previous['version'] as num? ?? 0)) {
          byDocument[key] = task;
        }
      }
      if (!_disposed) {
        notes = byDocument.values.map(KloterReviewNote.fromTask).toList()
          ..sort(
            (a, b) => (b.received ?? DateTime(1970)).compareTo(
              a.received ?? DateTime(1970),
            ),
          );
      }
    } catch (failure) {
      if (!_disposed) error = failure;
    } finally {
      if (!_disposed) {
        loading = false;
        notifyListeners();
      }
    }
  }

  Future<List<Json>> _read(String status) async {
    final results = <Json>[];
    for (var page = 1; ; page++) {
      final batch = await api.list(
        status,
        page,
        factoryId: scope.factoryId,
        lotContext: true,
      );
      results.addAll(batch);
      if (batch.length < 20) return results;
    }
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }
}

class NotaReviewTile extends StatelessWidget {
  const NotaReviewTile({
    required this.note,
    required this.onTap,
    this.title,
    super.key,
  });

  final KloterReviewNote note;
  final VoidCallback onTap;
  final String? title;

  @override
  Widget build(BuildContext context) => Card(
    color: Colors.white,
    margin: const EdgeInsets.only(bottom: NiraSpace.sm),
    child: ListTile(
      leading: Icon(
        note.type == 'TRUCK_ARRIVAL_NOTE'
            ? Icons.local_shipping_outlined
            : Icons.description_outlined,
        color: niraGreen,
      ),
      title: Text(title ?? documentType(note.type)),
      subtitle: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(note.sender),
          const SizedBox(height: NiraSpace.xs),
          NotaReviewStatus(note.status),
        ],
      ),
      trailing: const Icon(Icons.chevron_right),
      onTap: onTap,
    ),
  );
}

class NotaReviewStatus extends StatelessWidget {
  const NotaReviewStatus(this.status, {super.key});
  final String status;

  @override
  Widget build(BuildContext context) {
    final (background, foreground) = switch (status) {
      'RETURNED_FOR_CORRECTION' => (
        const Color(0xFFFDE8E5),
        const Color(0xFF9D2828),
      ),
      'MANUAL_REVIEW_REQUIRED' => (
        const Color(0xFFFFECD8),
        const Color(0xFF924500),
      ),
      'VALIDATED' => (const Color(0xFFE0F0E5), niraGreen),
      _ => (const Color(0xFFF1E5C8), const Color(0xFF715310)),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: background,
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        reviewTaskStatus(status),
        style: niraText(
          NiraType.caption,
          color: foreground,
          weight: FontWeight.w600,
        ),
      ),
    );
  }
}

class UnresolvedNotesPage extends StatelessWidget {
  const UnresolvedNotesPage({
    required this.reviews,
    required this.onOpen,
    super.key,
  });

  final KloterReviewNotes reviews;
  final ValueChanged<KloterReviewNote> onOpen;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: reviews,
    builder: (context, _) => RefreshIndicator(
      onRefresh: reviews.refresh,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: EdgeInsets.all(niraPageInset(context)),
        children: [
          Text(
            'Periksa nota yang belum terbaca jelas atau belum dapat terhubung ke kloter.',
            style: niraText(NiraType.body, color: niraLeaf),
          ),
          const SizedBox(height: NiraSpace.lg),
          if (reviews.loading || !reviews.initialized)
            const NiraLoading(label: 'Memuat nota…')
          else if (reviews.error != null) ...[
            Text(
              reviews.error is ReviewApiError
                  ? (reviews.error as ReviewApiError).message
                  : 'Gagal memuat nota.',
            ),
            TextButton(
              onPressed: reviews.refresh,
              child: const Text('Coba lagi'),
            ),
          ] else if (reviews.unresolved.isEmpty)
            const Center(child: Text('Semua nota sudah terhubung.'))
          else
            for (final note in reviews.unresolved)
              NotaReviewTile(note: note, onTap: () => onOpen(note)),
        ],
      ),
    ),
  );
}
