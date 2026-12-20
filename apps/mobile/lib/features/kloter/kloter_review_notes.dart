import 'package:flutter/material.dart';

import '../../widgets/review_status_label.dart';
import '../../widgets/settings_page_ui.dart';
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
  late final List<String> draftCodes = references
      .where((reference) => reference['lot_id'] == null)
      .map((reference) => reference['code'] as String)
      .toSet()
      .toList();

  static String _normalize(String value) =>
      value.toUpperCase().replaceAll(RegExp(r'[^A-Z0-9]'), '');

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

  final _byLot = <String, List<int>>{};
  final _byDraft = <String, List<int>>{};

  void _indexNotes() {
    _byLot.clear();
    _byDraft.clear();
    for (final (index, note) in notes.indexed) {
      for (final reference in note.references) {
        if (reference['lot_id'] case final String id) {
          (_byLot[id] ??= []).add(index);
        } else if (reference['code'] case final String code) {
          (_byDraft[KloterReviewNote._normalize(code)] ??= []).add(index);
        }
      }
    }
  }

  List<KloterReviewNote> forLot(DemoKloter lot) {
    // Indices preserve the newest-first ordering even if a note has both references.
    final indices = <int>{
      ...?_byLot[lot.id],
      ...?_byDraft[KloterReviewNote._normalize(lot.code)],
    }.toList()..sort();
    return [for (final index in indices) notes[index]];
  }

  List<KloterReviewNote> get unresolved =>
      notes.where((note) => note.unresolved).toList();

  Future<void> refreshAfterWrite() async {
    // An in-flight queue may have started before the revision was committed.
    if (_pending case final previous?) await previous;
    if (!_disposed) await refresh();
  }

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
        _indexNotes();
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
      if (_disposed || batch.length < ReviewApi.contextPageSize) return results;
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
  Widget build(BuildContext context) => SettingsRecordTile(
    title: title ?? documentType(note.type),
    detail: note.sender,
    status: SettingsStatus(
      reviewTaskStatus(note.status),
      active: note.status == 'VALIDATED',
    ),
    onTap: onTap,
  );
}

class NotaReviewStatus extends StatelessWidget {
  const NotaReviewStatus(this.status, {super.key});
  final String status;

  @override
  Widget build(BuildContext context) => ReviewStatusLabel(
    pending: status != 'VALIDATED',
    label: reviewTaskStatus(status),
  );
}
