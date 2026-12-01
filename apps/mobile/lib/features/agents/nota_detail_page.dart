import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../kloter/demo_production.dart';
import '../pekerjaan/review_api.dart';
import 'agents_backend.dart';
import 'agents_widgets.dart';
import 'tanya_panel.dart';

/// One OCR field of the active revision with its evidence box when the evidence is valid.
class NotaField {
  const NotaField(this.path, this.label, this.value, this.status, this.box);

  final String path, label, status;
  final Object? value;

  /// Normalized [x, y, w, h] on the shown photo, or null when it cannot be drawn safely.
  final Rect? box;

  bool get problem => status != 'READ';
}

const _fieldNames = {
  'hasil_kg': 'HASIL (kg)',
  'isi_kg': 'ISI (kg)',
  'grade': 'Grade',
  'pan_number': 'Nomor wajan',
  'cane_label': 'Label tebu',
  'net_weight_kg': 'Berat bersih (kg)',
  'gross_weight_kg': 'Berat kotor (kg)',
  'brix': 'Brix',
  'vehicle_number': 'Nomor kendaraan',
  'supplier_name': 'Pengirim',
  'date': 'Tanggal',
};

/// Walks an extraction draft and returns its fields in reading order. Evidence is kept only
/// when it belongs to [assetId], uses the original normalized image space and fits in 0..1.
List<NotaField> notaFields(Object? extraction, String? assetId) {
  final fields = <NotaField>[];
  void walk(Object? node, String path, String row) {
    if (node is Map) {
      if (node.containsKey('status') && node.containsKey('normalized_value')) {
        final key = path.split('.').last.replaceAll(RegExp(r'\[\d+\]$'), '');
        Rect? box;
        for (final e in (node['evidence'] as List? ?? const [])) {
          final bbox = e is Map ? e['bbox'] : null;
          if (e is Map &&
              e['asset_id'] == assetId &&
              e['coordinate_space'] == 'ORIGINAL_IMAGE_NORMALIZED' &&
              bbox is List &&
              bbox.length == 4 &&
              bbox.every((v) => v is num && v >= 0 && v <= 1)) {
            final [x, y, w, h] = [for (final v in bbox) (v as num).toDouble()];
            if (w > 0 && h > 0 && x + w <= 1 && y + h <= 1) {
              box = Rect.fromLTWH(x, y, w, h);
              break;
            }
          }
        }
        fields.add(
          NotaField(
            path,
            '${_fieldNames[key] ?? key.replaceAll('_', ' ')}${row.isEmpty ? '' : ', $row'}',
            node['normalized_value'],
            node['status'] as String? ?? 'READ',
            box,
          ),
        );
        return;
      }
      for (final entry in node.entries) {
        walk(
          entry.value,
          path.isEmpty ? '${entry.key}' : '$path.${entry.key}',
          row,
        );
      }
    } else if (node is List) {
      for (final (i, child) in node.indexed) {
        final rowLabel = path.endsWith('batches') ? 'baris ${i + 1}' : row;
        walk(child, '$path[$i]', rowLabel);
      }
    }
  }

  walk(extraction, '', '');
  return fields;
}

class NotaDetailPage extends StatefulWidget {
  const NotaDetailPage({
    required this.backend,
    required this.item,
    required this.period,
    required this.onNavigate,
    this.onOpenReview,
    super.key,
  });

  final AgentsBackend backend;
  final Json item;
  final AgentPeriod period;
  final ValueChanged<NiraTab> onNavigate;
  final ValueChanged<String>? onOpenReview;

  @override
  State<NotaDetailPage> createState() => _NotaDetailPageState();
}

class _NotaDetailPageState extends State<NotaDetailPage> {
  late Future<(Json, Uint8List?)> _load = _fetch();
  int _tab = 0;
  String? _focus;

  Future<(Json, Uint8List?)> _fetch() async {
    final task = widget.item['task_id'] as String;
    final detail = await widget.backend.reviewDetail(task);
    Uint8List? photo;
    try {
      photo = await widget.backend.photo(
        task,
        widget.item['media_asset_id'] as String,
      );
    } catch (_) {
      photo = null; // the text still names the field to check
    }
    return (detail, photo);
  }

  void _show(String path) => setState(() {
    _focus = path;
    _tab = 1;
  });

  @override
  Widget build(BuildContext context) {
    final inset = niraPageInset(context);
    return AgentPageFrame(
      title: 'Detail nota',
      mascot: AgentMascot.nota,
      onNavigate: widget.onNavigate,
      body: FutureBuilder<(Json, Uint8List?)>(
        future: _load,
        builder: (context, snapshot) {
          if (snapshot.hasError) {
            return Padding(
              padding: EdgeInsets.symmetric(horizontal: inset),
              child: AgentState.fromError(
                snapshot.error!,
                () => setState(() {
                  _load = _fetch();
                }),
              ),
            );
          }
          if (!snapshot.hasData) {
            return const AgentState.loading(label: 'Memuat nota…');
          }
          final (detail, photo) = snapshot.data!;
          final asset = widget.item['media_asset_id'] as String?;
          final fields = notaFields(detail['extraction'], asset);
          final reasons =
              (detail['issues'] as List? ??
                      widget.item['reasons'] as List? ??
                      const [])
                  .cast<Json>();
          final focus =
              fields.where((f) => f.path == _focus).firstOrNull ??
              fields
                  .where((f) => reasons.any((r) => r['field_path'] == f.path))
                  .firstOrNull;
          return ListView(
            padding: EdgeInsets.fromLTRB(
              inset,
              NiraSpace.sm,
              inset,
              NiraSpace.xl,
            ),
            children: [
              _StatusTrio(item: widget.item),
              const SizedBox(height: NiraSpace.md),
              for (final reason in reasons)
                _ReasonTile(
                  reason: reason,
                  onShow: fields.any((f) => f.path == reason['field_path'])
                      ? () => _show(reason['field_path'] as String)
                      : null,
                ),
              const SizedBox(height: NiraSpace.md),
              NiraTabs(
                labels: const ['Draf OCR', 'Foto & revisi'],
                selected: _tab,
                onSelected: (i) => setState(() => _tab = i),
              ),
              const SizedBox(height: NiraSpace.md),
              AnimatedSwitcher(
                duration: agentMotion(context, 220),
                child: _tab == 0
                    ? _Draft(
                        key: const ValueKey('draft'),
                        fields: fields,
                        focus: focus?.path,
                        onShow: _show,
                      )
                    : _Evidence(
                        key: ValueKey('photo-${focus?.path}'),
                        photo: photo,
                        field: focus,
                        revisions: (detail['revisions'] as List? ?? const [])
                            .cast<Json>(),
                      ),
              ),
              if (widget.onOpenReview case final open?) ...[
                const SizedBox(height: NiraSpace.lg),
                OutlinedButton.icon(
                  onPressed: () => open(widget.item['task_id'] as String),
                  icon: const Icon(Icons.assignment_outlined),
                  label: const Text('Buka di Pekerjaan'),
                ),
              ],
              const SizedBox(height: NiraSpace.lg),
              TanyaPanel(
                backend: widget.backend,
                page: 'nota',
                requestContext: () => {
                  'period': widget.period.json,
                  'selection': {'documentId': widget.item['document_id']},
                },
                resolveAction: (action) {
                  final args = (action['args'] as Json?) ?? const {};
                  final open = widget.onOpenReview;
                  final task = args['taskId'];
                  if (action['type'] == 'open_review' &&
                      open != null &&
                      task is String) {
                    return () => open(task);
                  }
                  return null;
                },
              ),
            ],
          );
        },
      ),
    );
  }
}

class _StatusTrio extends StatelessWidget {
  const _StatusTrio({required this.item});

  final Json item;

  String _plain(Object? value) =>
      '${value ?? 'belum tercatat'}'.toLowerCase().replaceAll('_', ' ');

  @override
  Widget build(BuildContext context) {
    final received = DateTime.tryParse(
      item['received_at'] as String? ?? '',
    )?.toLocal();
    final rows = [
      (
        'Status OCR',
        agentOcrLabels[item['processing_status']] ??
            _plain(item['processing_status']),
      ),
      (
        'Konfirmasi operator',
        agentOperatorLabels[item['operator_status']] ??
            _plain(item['operator_status']),
      ),
      (
        'Pengesahan',
        (agentStatusLabels[item['status']] ?? _plain(item['status']))
            .toLowerCase(),
      ),
    ];
    return NiraOutline(
      Padding(
        padding: const EdgeInsets.all(NiraSpace.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              received == null
                  ? 'Nota tanpa waktu masuk'
                  : 'Masuk ${formatDateTime(received)}',
              style: niraText(NiraType.section, weight: FontWeight.w700),
            ),
            const SizedBox(height: NiraSpace.sm),
            for (final (label, value) in rows)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        label,
                        style: niraText(NiraType.caption, color: niraLeaf),
                      ),
                    ),
                    Text(
                      value,
                      style: niraText(
                        NiraType.caption,
                        weight: FontWeight.w600,
                      ),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _ReasonTile extends StatelessWidget {
  const _ReasonTile({required this.reason, this.onShow});

  final Json reason;
  final VoidCallback? onShow;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: NiraSpace.sm),
    child: Container(
      padding: const EdgeInsets.all(NiraSpace.md),
      decoration: BoxDecoration(
        color: agentGoldWash,
        borderRadius: BorderRadius.circular(niraRadius),
      ),
      child: Row(
        children: [
          const Icon(Icons.flag_outlined, color: niraOchre, size: 20),
          const SizedBox(width: NiraSpace.sm),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  agentReasonLabel(reason['code'] as String),
                  style: niraText(NiraType.body, weight: FontWeight.w600),
                ),
                if (reason['message'] case final String message)
                  Text(
                    message,
                    style: niraText(NiraType.caption, color: niraLeaf),
                  ),
              ],
            ),
          ),
          if (onShow != null)
            TextButton(onPressed: onShow, child: const Text('Lihat bukti')),
        ],
      ),
    ),
  );
}

class _Draft extends StatelessWidget {
  const _Draft({
    required this.fields,
    required this.focus,
    required this.onShow,
    super.key,
  });

  final List<NotaField> fields;
  final String? focus;
  final ValueChanged<String> onShow;

  @override
  Widget build(BuildContext context) => fields.isEmpty
      ? const AgentState.empty('Draf OCR belum berisi isian untuk nota ini.')
      : Column(
          children: [
            for (final field in fields)
              Material(
                color: field.path == focus ? agentSage : Colors.transparent,
                borderRadius: BorderRadius.circular(niraRadius),
                child: InkWell(
                  borderRadius: BorderRadius.circular(niraRadius),
                  onTap: () => onShow(field.path),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: NiraSpace.sm,
                      vertical: 10,
                    ),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            field.label,
                            style: niraText(NiraType.body),
                          ),
                        ),
                        Text(
                          field.problem ? 'Belum terbaca' : '${field.value}',
                          style: niraText(
                            NiraType.body,
                            weight: FontWeight.w600,
                            color: field.problem ? niraOchre : niraGreen,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
          ],
        );
}

class _Evidence extends StatelessWidget {
  const _Evidence({
    required this.photo,
    required this.field,
    required this.revisions,
    super.key,
  });

  final Uint8List? photo;
  final NotaField? field;
  final List<Json> revisions;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      if (photo case final bytes?)
        _Photo(bytes: bytes, box: field?.box)
      else
        Container(
          height: 180,
          alignment: Alignment.center,
          padding: const EdgeInsets.all(NiraSpace.lg),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(niraRadius),
            border: Border.all(color: niraLine),
          ),
          child: Text(
            'Foto asli hanya dibuka melalui akses pabrik yang berwenang.',
            textAlign: TextAlign.center,
            style: niraText(NiraType.body, color: niraLeaf),
          ),
        ),
      const SizedBox(height: NiraSpace.sm),
      Text(
        field == null
            ? 'Pilih isian pada Draf OCR untuk melihat letaknya.'
            : field!.box == null
            ? 'Letak ${field!.label} pada foto tidak tersedia. Periksa isian itu langsung di foto.'
            : 'Kotak menandai ${field!.label}.',
        style: niraText(NiraType.caption, color: niraLeaf),
      ),
      const SizedBox(height: NiraSpace.md),
      for (final revision in revisions.take(5))
        Padding(
          padding: const EdgeInsets.only(bottom: 4),
          child: Text(
            'Revisi ${revision['version']}${switch (DateTime.tryParse('${revision['created_at']}')) {
              final time? => ', ${formatDateTime(time.toLocal())}',
              null => '',
            }}',
            style: niraText(NiraType.caption, color: niraLeaf),
          ),
        ),
    ],
  );
}

/// The photo with an outline that draws in once the image is decoded.
class _Photo extends StatefulWidget {
  const _Photo({required this.bytes, required this.box});

  final Uint8List bytes;
  final Rect? box;

  @override
  State<_Photo> createState() => _PhotoState();
}

class _PhotoState extends State<_Photo> {
  ui.Image? _image;

  @override
  void initState() {
    super.initState();
    decodeImageFromList(widget.bytes).then((image) {
      if (mounted) setState(() => _image = image);
    });
  }

  @override
  Widget build(BuildContext context) {
    final image = _image;
    if (image == null) return const AgentState.loading(label: 'Membuka foto…');
    return ClipRRect(
      borderRadius: BorderRadius.circular(niraRadius),
      child: AspectRatio(
        aspectRatio: image.width / image.height,
        child: TweenAnimationBuilder<double>(
          tween: Tween(begin: 0, end: 1),
          duration: agentMotion(context, 650),
          curve: Curves.easeOutCubic,
          builder: (context, progress, _) => CustomPaint(
            painter: _EvidencePainter(image, widget.box, progress),
          ),
        ),
      ),
    );
  }
}

class _EvidencePainter extends CustomPainter {
  _EvidencePainter(this.image, this.box, this.progress);

  final ui.Image image;
  final Rect? box;
  final double progress;

  @override
  void paint(Canvas canvas, Size size) {
    paintImage(
      canvas: canvas,
      rect: Offset.zero & size,
      image: image,
      fit: BoxFit.fill,
    );
    final normalized = box;
    if (normalized == null) return;
    // Normalized coordinates map onto the whole original image, which fills this box exactly.
    final rect = Rect.fromLTWH(
      normalized.left * size.width,
      normalized.top * size.height,
      normalized.width * size.width,
      normalized.height * size.height,
    ).inflate(4);
    canvas.drawRect(
      Offset.zero & size,
      Paint()..color = Color.fromRGBO(0, 0, 0, .28 * progress),
    );
    canvas.save();
    canvas.clipRect(rect);
    paintImage(
      canvas: canvas,
      rect: Offset.zero & size,
      image: image,
      fit: BoxFit.fill,
    );
    canvas.restore();
    final outline = Path()
      ..addRRect(RRect.fromRectAndRadius(rect, const Radius.circular(6)));
    for (final metric in outline.computeMetrics()) {
      canvas.drawPath(
        metric.extractPath(0, metric.length * progress),
        Paint()
          ..color = niraGold
          ..style = PaintingStyle.stroke
          ..strokeWidth = 3,
      );
    }
  }

  @override
  bool shouldRepaint(_EvidencePainter old) =>
      old.progress != progress || old.box != box || old.image != image;
}
