import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';

import '../../widgets/nira_loading.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/page_frame.dart';
import '../../widgets/note_photo_preview.dart';
import '../kloter/demo_production.dart' show formatDate;
import '../../widgets/settings_page_ui.dart';

import 'review_api.dart';
import 'manual_note_form.dart';
import 'intake_lot_dialog.dart';
import 'stock_reconciliation_dialog.dart';

class ReviewDetailPage extends StatefulWidget {
  const ReviewDetailPage({
    required this.api,
    required this.taskId,
    this.onChanged,
    this.onNavigate,
    this.tab = NiraTab.pengaturan,
    super.key,
  });

  /// True for official postings or a write whose outcome needs reconciliation.
  final ValueChanged<bool>? onChanged;
  final ValueChanged<NiraTab>? onNavigate;
  final NiraTab tab;
  final ReviewApi api;
  final String taskId;

  @override
  State<ReviewDetailPage> createState() => _ReviewDetailPageState();
}

class _ReviewDetailPageState extends State<ReviewDetailPage> {
  late String _taskId = widget.taskId;
  late Future<Json> _task = _load();
  final _scroll = ScrollController();
  String? _asset;
  String? _photoCaption;

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  void _showPhoto(
    String asset,
    String caption, [
    List<Json> evidence = const [],
  ]) {
    setState(() {
      _asset = asset;
      _photoCaption = caption;
      _evidence = evidence;
    });
    if (_scroll.hasClients) {
      unawaited(
        _scroll.animateTo(
          0,
          duration: const Duration(milliseconds: 240),
          curve: Curves.easeOut,
        ),
      );
    }
  }

  List<Json> _evidence = [];
  bool _saving = false;
  String? _retrySignature;
  String? _retryKey;
  final Set<String> _reviewOpened = {};

  Future<Json> _load() async {
    final taskId = _taskId;
    final task = await widget.api.detail(taskId);
    final revision = task['revision_id'];
    if (mounted && revision is String && _reviewOpened.add(revision)) {
      unawaited(_markNotificationRead(taskId, revision));
    }
    return task;
  }

  Future<void> _markNotificationRead(String taskId, String revision) async {
    try {
      await widget.api.markNotificationRead(taskId, revision);
    } catch (_) {
      _reviewOpened.remove(revision);
    }
  }

  void _loadLatest() {
    _asset = null;
    _photoCaption = null;
    _evidence = [];
    _task = _load();
  }

  Future<void> _change(Json task, String action, Json values) async {
    final signature = jsonEncode([task['revision_id'], action, values]);
    if (_retrySignature != signature) {
      _retrySignature = signature;
      _retryKey = ReviewApi.actionKey();
    }
    final notifyChange = widget.onChanged;
    var affectsProduction = true;
    setState(() => _saving = true);
    try {
      final outcome = await widget.api.change(
        task,
        action,
        values,
        key: _retryKey!,
      );
      affectsProduction = action == 'validate' || action == 'reconcile';
      if (!mounted) return;
      _retrySignature = null;
      setState(() {
        if (action == 'reconcile') {
          _taskId = outcome['task_id'] as String;
        }
        _loadLatest();
      });
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Perubahan tersimpan.')));
    } catch (error) {
      if (!mounted) return;
      if (error is ReviewApiError && error.status == 409) {
        setState(_loadLatest);
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(switch (error) {
            ReviewApiError(status: 409) =>
              'Data nota berubah. Periksa revisi terbaru sebelum melanjutkan.',
            ReviewApiError() => error.message,
            _ => 'Perubahan belum dapat dipastikan. Coba lagi.',
          }),
        ),
      );
    } finally {
      notifyChange?.call(affectsProduction);
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _edit(Json task, String path, Json value) async {
    final numeric = value['unit'] == 'kg' || path.endsWith('.brix');
    var input = '${value['normalized_value'] ?? value['raw_value'] ?? ''}';
    final result = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Koreksi nilai'),
        content: TextFormField(
          initialValue: input,
          onChanged: (text) => input = text,
          decoration: InputDecoration(labelText: _fieldLabel(path)),
          keyboardType: numeric
              ? const TextInputType.numberWithOptions(decimal: true)
              : TextInputType.text,
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Batal'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, input),
            child: const Text('Simpan'),
          ),
        ],
      ),
    );
    if (!mounted || result == null) return;
    final parsed = numeric
        ? num.tryParse(result.trim().replaceAll(',', '.'))
        : result.trim();
    if (parsed == null || parsed == '' || (parsed is num && !parsed.isFinite)) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Nilai koreksi belum valid.')),
      );
      return;
    }
    await _change(task, 'draft', {'field_path': path, 'value': parsed});
  }

  Future<void> _return(Json task) async {
    var reason = '';
    final result = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Kembalikan untuk koreksi'),
        content: TextField(
          onChanged: (value) => reason = value,
          maxLength: 1000,
          decoration: const InputDecoration(labelText: 'Alasan'),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Batal'),
          ),
          FilledButton(
            onPressed: () {
              if (reason.trim().isNotEmpty) {
                Navigator.pop(context, reason.trim());
              }
            },
            child: const Text('Kembalikan'),
          ),
        ],
      ),
    );
    if (!mounted || result == null) return;
    await _change(task, 'return', {
      'reason_code': 'NEEDS_CORRECTION',
      'comment': result,
      'request_operator_follow_up': true,
    });
  }

  Future<void> _validate(Json task) async {
    final values = <String, dynamic>{'decision': 'VALIDATED'};
    // Kloter whose written code matches the note, from the API's kloter_links.
    final links = (task['kloter_links'] as List? ?? []).cast<Json>();
    Json? linkedLot(Object? block, bool Function(Json lot) usable) {
      for (final link in links) {
        final lot = link['lot'];
        if (link['block'] == block &&
            link['status'] == 'MATCHED' &&
            lot is Json &&
            usable(lot)) {
          return lot;
        }
      }
      return null;
    }

    String? read(Json? field) =>
        field?['status'] == 'READ' ? '${field?['normalized_value']}' : null;
    final extraction = task['extraction'] as Json?;
    final header = (extraction?['header'] as Json?) ?? const {};
    if (task['document_type'] == 'TRUCK_ARRIVAL_NOTE') {
      // The identity made at KIRIM; older notes carry a written code and time.
      final kloter = task['kloter'] as Json?;
      final code =
          kloter?['code'] as String? ?? read(header['kloter_code'] as Json?);
      final day = read(header['arrival_date'] as Json?);
      final time = read(header['arrival_time'] as Json?) ?? '07:00';
      final arrived =
          DateTime.tryParse('${kloter?['arrived_at']}')?.toLocal() ??
          (day == null ? null : DateTime.tryParse('${day}T$time'));
      FactoryScope? scope;
      try {
        scope = (await widget.api.factories())
            .where((item) => item.factoryId == task['factory_id'])
            .firstOrNull;
      } on Object {
        scope = null;
      }
      if (!mounted) return;
      final selected = await showDialog<Json>(
        context: context,
        builder: (context) => IntakeLotDialog(
          api: widget.api,
          taskId: _taskId,
          suggestion: linkedLot(
            null,
            (lot) => lot['intake_document_id'] == null,
          ),
          noteCode: code,
          scope: scope,
          newLot: {
            'displayCode': code,
            'supplierName': read(header['supplier_name'] as Json?),
            if (arrived != null) 'receivedAt': arrived.toIso8601String(),
          },
        ),
      );
      if (!mounted || selected == null) return;
      values['lot_id'] = selected['id'];
      values['supplier_id'] = selected['supplierId'];
    } else if (task['document_type'] == 'PRODUCTION_NOTE') {
      final blocks = (extraction?['cane_blocks'] as List? ?? []).cast<Json>();
      final labels = [
        for (final block in blocks)
          if (block['cane_label'] case {
            'status': 'READ',
            'normalized_value': final String label,
          } when label.trim().isNotEmpty)
            label.trim(),
      ];
      if (labels.length != blocks.length ||
          labels.isEmpty ||
          labels.toSet().length != labels.length) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Lengkapi label tebu yang unik pada setiap blok.'),
          ),
        );
        return;
      }
      final booked = {
        for (final item in (task['milling'] as List? ?? []).cast<Json>())
          item['cane_label']: num.parse('${item['juice_produced_liters']}'),
      };
      final suggestions = task['juice_suggestions'] as Json? ?? const {};
      final mappings = <Json>[];
      final topUps = <Json>[];
      final selectedLots = <String>{};
      for (final (index, label) in labels.indexed) {
        final suggested = suggestions[label] as num?;
        if (booked[label] case final recorded?) {
          if (suggested == null || suggested <= recorded) continue;
          final added = await showDialog<String>(
            context: context,
            builder: (context) => JuiceTopUpDialog(
              label: label,
              recorded: recorded,
              added: suggested - recorded,
            ),
          );
          if (!mounted || added == null) return;
          if (added.isNotEmpty) {
            topUps.add({'cane_label': label, 'added_liters': added});
          }
          continue;
        }
        // A blank day continues the day of the section above it.
        final days = [
          header,
          for (final block in blocks.take(index + 1))
            block['section'] as Json? ?? const {},
        ].map((part) => read(part['production_date'] as Json?)).nonNulls;
        final produced = DateTime.tryParse(days.lastOrNull ?? '');
        final mapping = await showDialog<Json>(
          context: context,
          builder: (context) => IntakeLotDialog(
            api: widget.api,
            taskId: _taskId,
            millingLabel: label,
            excludedLots: selectedLots,
            noteCode: label,
            suggestedLiters: suggested,
            millingDay: produced,
            // A suggested lot must already have its receipt and no milling yet.
            suggestion: linkedLot(
              index,
              (lot) => lot['net_weight_kg'] != null && lot['milled'] != true,
            ),
          ),
        );
        if (!mounted || mapping == null) return;
        mappings.add(mapping);
        selectedLots.add(mapping['lot_id'] as String);
      }
      values['milling'] = mappings;
      if (topUps.isNotEmpty) values['juice_top_ups'] = topUps;
    }
    await _change(task, 'validate', values);
  }

  Future<void> _reconcile(Json task) async {
    final values = await showDialog<Json>(
      context: context,
      builder: (context) => StockReconciliationDialog(
        intake: task['intake'] as Json?,
        milling: (task['milling'] as List? ?? []).cast<Json>(),
      ),
    );
    if (mounted && values != null) await _change(task, 'reconcile', values);
  }

  @override
  Widget build(BuildContext context) => NiraPageScaffold(
    onNavigate: widget.onNavigate == null
        ? null
        : (tab) {
            if (!_saving) widget.onNavigate!(tab);
          },
    tab: widget.tab,
    title: const Text('Detail nota'),
    body: FutureBuilder<Json>(
      future: _task,
      builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return const NiraLoading(label: 'Memuat detail nota…');
        }
        if (!snapshot.hasData) {
          final error = snapshot.error;
          return Center(
            child: Padding(
              padding: EdgeInsets.symmetric(horizontal: niraPageInset(context)),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    error is ReviewApiError
                        ? error.message
                        : 'Gagal memuat nota.',
                    textAlign: TextAlign.center,
                  ),
                  TextButton(
                    onPressed: () => setState(_loadLatest),
                    child: const Text('Coba lagi'),
                  ),
                ],
              ),
            ),
          );
        }
        final task = snapshot.requireData;
        final currentAsset = task['media_asset_id'] as String;
        final asset = _asset ?? currentAsset;
        final actions = task['actions'] as List;
        final confirmation = task['operator_confirmation'] as Json?;
        final intake = task['intake'] as Json?;
        final milling = (task['milling'] as List? ?? []).cast<Json>();
        final reconciliations = (task['reconciliations'] as List? ?? [])
            .cast<Json>();
        final revisions = (task['revisions'] as List).cast<Json>();
        final fields = _fields(task['extraction']).toList();
        final groups = <String, List<(String, Json)>>{};
        for (final entry in fields) {
          groups.putIfAbsent(_fieldGroup(entry.$1), () => []).add(entry);
        }
        return ListView(
          controller: _scroll,
          padding: EdgeInsets.symmetric(
            horizontal: niraPageInset(context),
            vertical: NiraSpace.lg,
          ),
          children: [
            SettingsPanel(
              child: SettingsInfoRow(
                icon: Icons.description_outlined,
                title: documentType(task['document_type']),
                description:
                    '${task['sender_name']} · Revisi ${task['version']}',
                status: SettingsStatus(
                  reviewTaskStatus(task['status']),
                  active: task['status'] == 'VALIDATED',
                ),
              ),
            ),
            const SizedBox(height: NiraSpace.xl),
            _sectionTitle('Foto bukti'),
            Text(
              _photoCaption ?? 'Foto pada revisi ${task['version']}',
              style: niraText(NiraType.body, color: niraLeaf),
            ),
            if (_photoCaption != null)
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton(
                  onPressed: () => setState(() {
                    _asset = null;
                    _photoCaption = null;
                    _evidence = [];
                  }),
                  child: const Text('Kembali ke foto revisi ini'),
                ),
              ),
            const SizedBox(height: NiraSpace.sm),
            _Photo(
              key: ValueKey((_taskId, asset)),
              api: widget.api,
              taskId: _taskId,
              asset: asset,
              evidence: _evidence,
              alignment: task['document_type'] == 'TRUCK_ARRIVAL_NOTE'
                  ? NotePhotoPreview.intakeAlignment
                  : Alignment.center,
            ),
            if (intake != null ||
                milling.isNotEmpty ||
                confirmation != null ||
                reconciliations.isNotEmpty) ...[
              const SizedBox(height: NiraSpace.xl),
              _sectionTitle('Pencatatan dan konfirmasi'),
              NiraOutline(
                Padding(
                  padding: const EdgeInsets.all(NiraSpace.md),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    spacing: NiraSpace.sm,
                    children: [
                      if (intake != null)
                        Text(
                          'Stok tebu tercatat: ${intake['net_weight_kg']} kg',
                        ),
                      for (final item in milling)
                        Text(
                          '${item['cane_label']} · Nira tercatat ${item['juice_produced_liters']} L',
                        ),
                      if (confirmation != null)
                        Text(
                          'Dikonfirmasi ${confirmation['confirmed_by']} pada revisi ${confirmation['version']}',
                        ),
                      for (final entry in reconciliations)
                        ListTile(
                          contentPadding: EdgeInsets.zero,
                          title: Text(
                            'Revisi ${entry['revision_version']} · ${entry['quantity_before']} → ${entry['quantity_after']} ${entry['material'] == 'sugarcane' ? 'kg' : 'L'}',
                          ),
                          subtitle: Text('${entry['reason']}'),
                        ),
                    ],
                  ),
                ),
              ),
            ],
            const SizedBox(height: NiraSpace.xl),
            _sectionTitle('Hasil ekstraksi'),
            for (final issue in (task['issues'] as List).cast<Json>())
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.info_outline, color: niraLeaf),
                title: Text('${issue['message']}'),
              ),
            if (actions.contains('MANUAL_ENTRY'))
              ManualNoteForm(
                document: task['document_type'] as String,
                saving: _saving,
                onSave: (values) => _change(task, 'manual-draft', values),
              ),
            if (fields.isEmpty)
              const SettingsMessage(
                icon: Icons.inbox_outlined,
                message: 'Belum ada nilai yang terbaca pada revisi ini.',
              ),
            for (final group in groups.entries) ...[
              const SizedBox(height: NiraSpace.lg),
              SettingsGroup(
                title: group.key,
                rows: [
                  for (final (path, field) in group.value)
                    _resultField(
                      task,
                      path,
                      field,
                      actions.contains('CORRECT'),
                    ),
                ],
              ),
            ],
            if (_saving ||
                actions.any(
                  (action) =>
                      action == 'VALIDATE' ||
                      action == 'RECONCILE' ||
                      action == 'RETURN',
                )) ...[
              const SizedBox(height: NiraSpace.xl),
              _sectionTitle('Tindakan peninjauan'),
              if (_saving)
                const NiraLoading(label: 'Menyimpan nota…', compact: true),
              if (actions.contains('VALIDATE'))
                FilledButton(
                  onPressed: _saving ? null : () => _validate(task),
                  child: const Text('Validasi revisi ini'),
                ),
              if (actions.contains('RECONCILE'))
                OutlinedButton(
                  onPressed: _saving ? null : () => _reconcile(task),
                  child: const Text('Koreksi stok nota sah'),
                ),
              if (actions.contains('RETURN'))
                OutlinedButton(
                  onPressed: _saving ? null : () => _return(task),
                  child: const Text('Kembalikan'),
                ),
            ],
            const SizedBox(height: NiraSpace.xl),
            _sectionTitle('Riwayat revisi'),
            if (revisions.isEmpty) const Text('Belum ada riwayat revisi.'),
            for (final revision in revisions)
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.history, color: niraLeaf),
                title: Text('Revisi ${revision['version']}'),
                subtitle: Text(
                  revision['version'] == task['version']
                      ? 'Revisi yang sedang ditinjau'
                      : _revisionCaption(revision),
                ),
                trailing: const Icon(Icons.image_outlined),
                onTap: () => _showPhoto(
                  revision['media_asset_id'] as String,
                  'Foto pada revisi ${revision['version']}',
                ),
              ),
            if (fields.isNotEmpty || revisions.isNotEmpty)
              ExpansionTile(
                internalAddSemanticForOnTap: true,
                tilePadding: EdgeInsets.zero,
                title: const Text('Rincian teknis'),
                children: [
                  for (final (path, field) in fields)
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: SelectableText(path),
                      subtitle: SelectableText(
                        '${field['status']} · ${field['source']}'
                        '\nNilai asli: ${field['raw_value'] ?? '—'}'
                        '\nSatuan: ${field['unit'] ?? '—'}',
                      ),
                    ),
                  for (final revision in revisions)
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text('Revisi ${revision['version']}'),
                      subtitle: SelectableText(
                        '${revision['processing_status']} · ${revision['operator_status']}',
                      ),
                    ),
                ],
              ),
            if ((task['audit'] as List?)?.isNotEmpty ?? false)
              ExpansionTile(
                internalAddSemanticForOnTap: true,
                tilePadding: EdgeInsets.zero,
                title: const Text('Jejak audit'),
                children: [
                  for (final event in (task['audit'] as List).cast<Json>())
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text('${event['action']}'),
                      subtitle: Text('${event['created_at']}'),
                    ),
                ],
              ),
          ],
        );
      },
    ),
  );

  Widget _sectionTitle(String label) => Padding(
    padding: const EdgeInsets.only(bottom: NiraSpace.sm),
    child: SettingsHeading(label),
  );

  Widget _resultField(Json task, String path, Json field, bool canCorrect) {
    final name = _fieldLabel(path);
    final status = switch (field['status']) {
      'READ' => 'Terbaca',
      'AMBIGUOUS' => 'Perlu diperiksa',
      'BLANK' => 'Kosong',
      'NOT_YET_FILLED' => 'Belum diisi',
      'NOT_PRESENT' => 'Tidak ada di nota',
      'ILLEGIBLE' => 'Sulit dibaca',
      _ => 'Status belum diketahui',
    };
    final source = switch (field['source']) {
      'ADMIN_CORRECTION' => 'Koreksi admin',
      'OPERATOR_CORRECTION' => 'Koreksi operator',
      'PADDLE_OCR' => 'Pembacaan foto (OCR)',
      'GEMINI' => 'Pembacaan tambahan',
      _ => null,
    };
    final value = field['normalized_value'] ?? field['raw_value'];
    final unit = field['unit'] == 'CUSTOM_MEASURE' ? '' : field['unit'] ?? '';
    final display = value == null ? '—' : '$value $unit'.trim();
    final evidence = (field['evidence'] as List? ?? []).cast<Json>();
    return SettingsRecordTile(
      title: name,
      detail: '$display\n${[status, ?source].join(' · ')}',
      trailing: evidence.isEmpty && !canCorrect
          ? null
          : Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (evidence.isNotEmpty)
                  IconButton(
                    tooltip: 'Lihat bukti $name',
                    onPressed: () => _showPhoto(
                      evidence.first['asset_id'] as String,
                      'Bukti foto · $name',
                      evidence,
                    ),
                    icon: const Icon(Icons.crop_free),
                  ),
                if (canCorrect)
                  IconButton(
                    tooltip: 'Koreksi $name',
                    onPressed: _saving ? null : () => _edit(task, path, field),
                    icon: const Icon(Icons.edit_outlined),
                  ),
              ],
            ),
    );
  }
}

String _revisionCaption(Json revision) {
  final date = DateTime.tryParse('${revision['created_at']}')?.toLocal();
  final status = revision['confirmed_at'] != null
      ? 'Dikonfirmasi operator'
      : 'Belum dikonfirmasi operator';
  return [if (date != null) formatDate(date), status].join(' · ');
}

String _fieldLabel(String path) {
  final key = path.split('.').last;
  return switch (key) {
    'arrival_date' => 'Tanggal penerimaan',
    'arrival_time' => 'Jam penerimaan',
    'kloter_code' => 'Kode kloter',
    'receipt_date' => 'Tanggal nota tempel',
    'supplier_name' => 'Pemasok',
    'vehicle_number' => 'Nomor kendaraan',
    'brix' => 'Brix',
    'net_weight_kg' => 'Berat bersih',
    'cane_type' => 'Jenis tebu',
    'receiving_operator' => 'Petugas penerimaan',
    'production_date' => 'Tanggal produksi',
    'shift' => 'Shift kerja',
    'chef' => 'Operator masak',
    'cane_label' => 'Label tebu',
    'pan_number' => 'Nomor wajan',
    'isi_kg' => 'Berat isi',
    'isi_previous_kg' => 'Sisa isi kloter sebelumnya',
    'gamping' => 'Gamping',
    'jam_turun' => 'Jam turun',
    'grade' => 'Grade',
    'hasil_kg' => 'Berat hasil',
    'tambah_kg' => 'Tambah',
    _ => 'Data tambahan',
  };
}

String _fieldGroup(String path) {
  final parts = path.split('.');
  if (parts.length > 2 && parts.first == 'cane_blocks') {
    final block = int.tryParse(parts[1]);
    if (block != null) {
      final batch = parts.length > 4 && parts[2] == 'batches'
          ? int.tryParse(parts[3])
          : null;
      return 'Blok tebu ${block + 1}${batch == null ? '' : ' · Batch ${batch + 1}'}';
    }
  }
  return 'Data nota';
}

Iterable<(String, Json)> _fields(Object? data, [String base = '']) sync* {
  if (data is Json &&
      data.containsKey('normalized_value') &&
      data.containsKey('evidence')) {
    yield (base, data);
  } else if (data is Json) {
    for (final entry in data.entries) {
      yield* _fields(
        entry.value,
        base.isEmpty ? entry.key : '$base.${entry.key}',
      );
    }
  } else if (data is List) {
    for (final (index, value) in data.indexed) {
      yield* _fields(value, '$base.$index');
    }
  }
}

class _Photo extends StatefulWidget {
  const _Photo({
    required this.api,
    required this.taskId,
    required this.asset,
    required this.evidence,
    required this.alignment,
    super.key,
  });
  final ReviewApi api;
  final String taskId;
  final String asset;
  final List<Json> evidence;
  final Alignment alignment;

  @override
  State<_Photo> createState() => _PhotoState();
}

class _PhotoState extends State<_Photo> {
  late final Future<(Uint8List, double)> _image = _load();
  bool _openingOriginal = false;

  Future<void> _openOriginal() async {
    setState(() => _openingOriginal = true);
    try {
      final bytes = await widget.api.photo(widget.taskId, widget.asset);
      if (!mounted) return;
      unawaited(
        showDialog<void>(
          context: context,
          builder: (context) => Dialog(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Align(
                  alignment: Alignment.centerRight,
                  child: IconButton(
                    tooltip: 'Tutup foto asli',
                    icon: const Icon(Icons.close),
                    onPressed: () => Navigator.pop(context),
                  ),
                ),
                Flexible(
                  child: InteractiveViewer(
                    maxScale: 8,
                    child: Image.memory(
                      bytes,
                      fit: BoxFit.contain,
                      semanticLabel: 'Foto asli nota',
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      );
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Foto asli belum dapat dimuat. Coba lagi.'),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _openingOriginal = false);
    }
  }

  Future<(Uint8List, double)> _load() async {
    final bytes = await widget.api.photo(
      widget.taskId,
      widget.asset,
      variant: 'preview',
    );
    final codec = await ui.instantiateImageCodec(
      bytes,
      targetWidth: 640,
      allowUpscaling: false,
    );
    try {
      final frame = await codec.getNextFrame();
      try {
        return (bytes, frame.image.width / frame.image.height);
      } finally {
        frame.image.dispose();
      }
    } finally {
      codec.dispose();
    }
  }

  @override
  Widget build(BuildContext context) => NotePhotoPreview(
    opening: _openingOriginal,
    onOpen: _openingOriginal ? null : _openOriginal,
    thumbnail: _preview(),
  );

  Widget _preview() => FutureBuilder<(Uint8List, double)>(
    future: _image,
    builder: (context, snapshot) {
      if (snapshot.hasError) {
        return const Center(
          child: Padding(
            padding: EdgeInsets.fromLTRB(
              NiraSpace.sm,
              48,
              NiraSpace.sm,
              NiraSpace.sm,
            ),
            child: Text(
              'Pratinjau belum dapat dimuat. Ketuk ikon perbesar untuk membuka foto asli.',
              textAlign: TextAlign.center,
            ),
          ),
        );
      }
      if (!snapshot.hasData) {
        return const NiraLoading(label: 'Memuat foto nota…', compact: true);
      }
      final (bytes, ratio) = snapshot.requireData;
      final boxes = widget.evidence
          .where(
            (item) =>
                item['asset_id'] == widget.asset &&
                item['coordinate_space'] == 'ORIGINAL_IMAGE_NORMALIZED',
          )
          .map((item) => item['bbox'])
          .whereType<List>()
          .where((dims) => dims.length == 4 && dims.every((v) => v is num))
          .map(
            (dims) => Rect.fromLTWH(
              (dims[0] as num).toDouble(),
              (dims[1] as num).toDouble(),
              (dims[2] as num).toDouble(),
              (dims[3] as num).toDouble(),
            ),
          )
          .where((box) => box.isFinite && !box.isEmpty)
          .toList();
      final focus = boxes.firstOrNull?.center;
      final alignment = focus == null
          ? widget.alignment
          : Alignment(
              (2 * focus.dx - 1).clamp(-1.0, 1.0),
              (2 * focus.dy - 1).clamp(-1.0, 1.0),
            );
      return InkWell(
        excludeFromSemantics: true,
        canRequestFocus: false,
        onTap: _openingOriginal ? null : _openOriginal,
        child: LayoutBuilder(
          builder: (context, constraints) {
            final viewport = constraints.biggest;
            final height = viewport.aspectRatio > ratio
                ? viewport.width / ratio
                : viewport.height;
            // The photo and its evidence share the same scaled rectangle.
            final imageRect = alignment.inscribe(
              Size(height * ratio, height),
              Offset.zero & viewport,
            );
            return Stack(
              children: [
                Positioned.fromRect(
                  rect: imageRect,
                  child: Image.memory(
                    bytes,
                    fit: BoxFit.fill,
                    cacheWidth: 640,
                    semanticLabel: 'Pratinjau foto bukti nota',
                  ),
                ),
                for (final box in boxes)
                  Positioned(
                    left: imageRect.left + box.left * imageRect.width,
                    top: imageRect.top + box.top * imageRect.height,
                    width: box.width * imageRect.width,
                    height: box.height * imageRect.height,
                    child: const DecoratedBox(
                      decoration: BoxDecoration(
                        border: Border.fromBorderSide(
                          BorderSide(color: Colors.orange, width: 2),
                        ),
                      ),
                    ),
                  ),
              ],
            );
          },
        ),
      );
    },
  );
}
