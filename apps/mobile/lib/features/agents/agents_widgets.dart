import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/nira_loading.dart';
import '../../widgets/page_frame.dart';
import '../kloter/demo_production.dart';
import '../pekerjaan/review_api.dart';

/// Selected rows and chips use a soft sage; attention uses cane gold.
const agentSage = Color(0xFFE3ECE4);
const agentGoldWash = Color(0xFFF8EED2);

const _reasonLabels = {
  'UNKNOWN_LAYOUT': 'Template nota belum dikenali',
  'OCR_UNAVAILABLE': 'Pembacaan OCR belum tersedia',
  'INVALID_IMAGE': 'Foto tidak dapat dibaca',
  'ROW_MATCH_REQUIRED': 'Baris nota perlu dicocokkan',
  'OUTPUT_ROW_VERIFICATION_REQUIRED': 'HASIL baris perlu diperiksa',
  'KLOTER_MATCH_AMBIGUOUS': 'Kloter belum pasti',
  'DOCUMENT_TYPE_MISMATCH': 'Jenis nota tidak cocok',
  'DOCUMENT_REFERENCE_REQUIRED': 'Rujukan nota diperlukan',
  'REVISION_FIELD_CHANGED': 'Isian berubah pada revisi',
  'REVISION_FIELD_ADDED': 'Isian baru pada revisi',
};

/// Same wording as the server assistant, so a chip and an answer name a reason identically.
String agentReasonLabel(String code) =>
    _reasonLabels[code] ?? code.toLowerCase().replaceAll('_', ' ');

const agentStatusLabels = {
  'HELD': 'Tertahan',
  'MANUAL_REVIEW_REQUIRED': 'Perlu tinjauan manual',
  'PENDING_VALIDATION': 'Menunggu pengesahan',
  'RETURNED_FOR_CORRECTION': 'Dikembalikan untuk koreksi',
  'VALIDATED': 'Sudah disahkan',
};

const agentOcrLabels = {
  'QUEUED': 'dalam antrean',
  'PROCESSING': 'sedang dibaca',
  'EXTRACTED': 'terbaca',
  'NEEDS_CLARIFICATION': 'perlu klarifikasi',
  'MANUAL_REVIEW_REQUIRED': 'perlu tinjauan manual',
  'FAILED_FINAL': 'gagal dibaca',
};

const agentOperatorLabels = {
  'NOT_REQUESTED': 'belum diminta',
  'PENDING': 'menunggu operator',
  'CONFIRMED': 'sudah dikonfirmasi',
};

Duration agentMotion(BuildContext context, int milliseconds) =>
    MediaQuery.disableAnimationsOf(context)
    ? Duration.zero
    : Duration(milliseconds: milliseconds);

enum AgentMascot {
  nota('pantau-nota.png'),
  trace('telusuri-produksi.png'),
  analysis('analisis-produksi.png'),
  report('laporan.png'),
  thinking('pose/berpikir.webp'),
  presenting('pose/presentasi.webp'),
  thumbsUp('pose/jempol.webp'),
  laptop('pose/laptop.webp'),
  waving('pose/melambai.webp'),
  sprout('pose/tunas.webp'),
  smiling('pose/tersenyum.webp'),
  cheerful('pose/ceria.webp');

  const AgentMascot(this.asset);
  final String asset;
  String get path => 'assets/sobatnira/agents/$asset';
}

/// A detail page of the Agents tab: the Agents tab stays active and a small mascot marks the page.
class AgentPageFrame extends StatelessWidget {
  const AgentPageFrame({
    required this.title,
    required this.mascot,
    required this.body,
    required this.onNavigate,
    super.key,
  });

  final String title;
  final AgentMascot mascot;
  final Widget body;
  final ValueChanged<NiraTab> onNavigate;

  @override
  Widget build(BuildContext context) => NiraPageScaffold(
    tab: NiraTab.agents,
    onNavigate: onNavigate,
    title: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Image.asset(
          mascot.path,
          width: 30,
          height: 30,
          excludeFromSemantics: true,
        ),
        const SizedBox(width: NiraSpace.sm),
        Flexible(child: Text(title, overflow: TextOverflow.ellipsis)),
      ],
    ),
    body: body,
  );
}

/// A period expressed in local (WIB) calendar days; `before` is exclusive.
class AgentPeriod {
  const AgentPeriod(this.from, this.before, this.label);

  final DateTime from, before;
  final String label;

  static DateTime _day(DateTime d) => DateTime(d.year, d.month, d.day);

  factory AgentPeriod.lastDays(int days, [DateTime? now]) {
    final end = _day(now ?? DateTime.now()).add(const Duration(days: 1));
    return AgentPeriod(
      end.subtract(Duration(days: days)),
      end,
      '$days hari terakhir',
    );
  }

  factory AgentPeriod.month(int offset, [DateTime? now]) {
    final today = now ?? DateTime.now();
    final from = DateTime(today.year, today.month + offset, 1);
    return AgentPeriod(
      from,
      DateTime(from.year, from.month + 1, 1),
      offset == 0 ? 'Bulan ini' : 'Bulan lalu',
    );
  }

  factory AgentPeriod.range(DateTimeRange range) => AgentPeriod(
    _day(range.start),
    _day(range.end).add(const Duration(days: 1)),
    '${formatDate(range.start, short: true)} – ${formatDate(range.end, short: true)}',
  );

  /// The same length immediately before this period.
  AgentPeriod get previous => AgentPeriod(
    from.subtract(before.difference(from)),
    from,
    'Periode sebelumnya',
  );

  String get dates =>
      '${formatDate(from, short: true)} – ${formatDate(before.subtract(const Duration(days: 1)), short: true)}';

  Json get json => {
    'from': from.toUtc().toIso8601String(),
    'before': before.toUtc().toIso8601String(),
  };

  @override
  bool operator ==(Object other) =>
      other is AgentPeriod && other.from == from && other.before == before;
  @override
  int get hashCode => Object.hash(from, before);
}

/// Single-choice chips; the selected chip changes fill, border and weight.
class AgentChips<T> extends StatelessWidget {
  const AgentChips({
    required this.options,
    required this.selected,
    required this.onSelected,
    this.semanticsLabel,
    super.key,
  });

  final List<(T, String)> options;
  final T selected;
  final ValueChanged<T> onSelected;
  final String? semanticsLabel;

  @override
  Widget build(BuildContext context) => Semantics(
    label: semanticsLabel,
    container: true,
    child: SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        children: [
          for (final (value, label) in options)
            Padding(
              padding: const EdgeInsets.only(right: NiraSpace.sm),
              child: _Chip(
                label: label,
                selected: value == selected,
                onTap: () => onSelected(value),
              ),
            ),
        ],
      ),
    ),
  );
}

class _Chip extends StatelessWidget {
  const _Chip({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    selected: selected,
    child: InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(18),
      child: AnimatedContainer(
        duration: agentMotion(context, 180),
        curve: Curves.easeOutCubic,
        constraints: const BoxConstraints(minHeight: 36),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
        decoration: BoxDecoration(
          color: selected ? agentSage : Colors.white,
          borderRadius: BorderRadius.circular(18),
          border: Border.all(
            color: selected ? niraGreen : niraLine,
            width: selected ? 1.4 : 1,
          ),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            AnimatedSize(
              duration: agentMotion(context, 180),
              child: selected
                  ? const Padding(
                      padding: EdgeInsets.only(right: 4),
                      child: Icon(
                        Icons.check_rounded,
                        size: 16,
                        color: niraGreen,
                      ),
                    )
                  : const SizedBox.shrink(),
            ),
            Text(
              label,
              style: niraText(
                NiraType.body,
                weight: selected ? FontWeight.w600 : FontWeight.w400,
              ),
            ),
          ],
        ),
      ),
    ),
  );
}

/// Period presets plus a custom range; the chosen dates stay visible under the chips.
class AgentPeriodBar extends StatelessWidget {
  const AgentPeriodBar({
    required this.value,
    required this.onChanged,
    super.key,
  });

  final AgentPeriod value;
  final ValueChanged<AgentPeriod> onChanged;

  @override
  Widget build(BuildContext context) {
    final presets = [
      AgentPeriod.lastDays(7),
      AgentPeriod.lastDays(30),
      AgentPeriod.month(0),
      AgentPeriod.month(-1),
    ];
    final preset = presets.where((p) => p == value).firstOrNull;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        AgentChips<AgentPeriod?>(
          semanticsLabel: 'Periode',
          options: [
            for (final p in presets) (p, p.label),
            (null, 'Pilih tanggal'),
          ],
          selected: preset,
          onSelected: (choice) async {
            if (choice != null) return onChanged(choice);
            final range = await showDateRangePicker(
              context: context,
              firstDate: DateTime(2024),
              lastDate: DateTime.now(),
              initialDateRange: DateTimeRange(
                start: value.from,
                end: value.before.subtract(const Duration(days: 1)),
              ),
            );
            if (range != null) onChanged(AgentPeriod.range(range));
          },
        ),
        const SizedBox(height: NiraSpace.xs),
        Text(value.dates, style: niraText(NiraType.caption, color: niraLeaf)),
      ],
    );
  }
}

/// Distinct states for loading, empty, partial, access denied and failure.
class AgentState extends StatelessWidget {
  const AgentState.loading({this.label = 'Memuat data…', super.key})
    : _kind = _Kind.loading,
      message = label,
      onRetry = null;
  const AgentState.empty(this.message, {super.key})
    : _kind = _Kind.empty,
      label = '',
      onRetry = null;
  const AgentState.error(this.message, {required this.onRetry, super.key})
    : _kind = _Kind.error,
      label = '';
  const AgentState.denied({super.key})
    : _kind = _Kind.denied,
      message = 'Halaman ini hanya untuk pemilik pabrik yang aktif.',
      label = '',
      onRetry = null;

  final _Kind _kind;
  final String label, message;
  final VoidCallback? onRetry;

  static Widget fromError(Object error, VoidCallback retry) =>
      error is ReviewApiError && error.status == 403
      ? const AgentState.denied()
      : AgentState.error(
          error is ReviewApiError
              ? error.message
              : 'Data belum dapat dimuat. Periksa koneksi lalu coba lagi.',
          onRetry: retry,
        );

  @override
  Widget build(BuildContext context) {
    if (_kind == _Kind.loading) {
      return NiraLoading(label: message, compact: true);
    }
    final (icon, color) = switch (_kind) {
      _Kind.denied => (Icons.lock_outline_rounded, niraGreen),
      _Kind.error => (Icons.cloud_off_rounded, niraOchre),
      _ => (Icons.inbox_outlined, niraLeaf),
    };
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: NiraSpace.lg),
      child: Column(
        children: [
          if (_kind == _Kind.empty)
            Image.asset(
              AgentMascot.smiling.path,
              width: 72,
              height: 80,
              fit: BoxFit.contain,
              excludeFromSemantics: true,
            )
          else
            Icon(icon, color: color, size: 32),
          const SizedBox(height: NiraSpace.sm),
          Text(
            message,
            textAlign: TextAlign.center,
            style: niraText(NiraType.body, color: niraLeaf),
          ),
          if (onRetry case final retry?) ...[
            const SizedBox(height: NiraSpace.sm),
            OutlinedButton(onPressed: retry, child: const Text('Coba lagi')),
          ],
        ],
      ),
    );
  }
}

enum _Kind { loading, empty, error, denied }

/// A quiet notice for partial data or limits that apply to what is shown.
class AgentNotice extends StatelessWidget {
  const AgentNotice(
    this.lines, {
    this.icon = Icons.info_outline_rounded,
    super.key,
  });

  final List<String> lines;
  final IconData icon;

  @override
  Widget build(BuildContext context) => lines.isEmpty
      ? const SizedBox.shrink()
      : Container(
          padding: const EdgeInsets.all(NiraSpace.md),
          decoration: BoxDecoration(
            color: agentGoldWash,
            borderRadius: BorderRadius.circular(niraRadius),
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(icon, size: 18, color: niraOchre),
              const SizedBox(width: NiraSpace.sm),
              Expanded(
                child: Text(
                  lines.join('\n'),
                  style: niraText(NiraType.caption, color: niraGreen),
                ),
              ),
            ],
          ),
        );
}

/// Sources and limits for what is on screen, as reported by the server.
Future<void> showAgentSources(
  BuildContext context, {
  required List sources,
  List limitations = const [],
  String title = 'Sumber data',
}) => showModalBottomSheet<void>(
  context: context,
  backgroundColor: niraPaper,
  showDragHandle: true,
  builder: (context) => SafeArea(
    child: ListView(
      shrinkWrap: true,
      padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
      children: [
        Text(title, style: niraText(NiraType.section, weight: FontWeight.w600)),
        const SizedBox(height: NiraSpace.sm),
        if (sources.isEmpty)
          Text(
            'Belum ada sumber tercatat untuk tampilan ini.',
            style: niraText(NiraType.body, color: niraLeaf),
          )
        else
          for (final source in sources.take(12))
            Padding(
              padding: const EdgeInsets.only(bottom: NiraSpace.xs),
              child: Text(
                _describe(source),
                style: niraText(NiraType.caption, color: niraLeaf),
              ),
            ),
        if (limitations.isNotEmpty) ...[
          const SizedBox(height: NiraSpace.md),
          AgentNotice([for (final l in limitations) '$l']),
        ],
      ],
    ),
  ),
);

String _describe(Object? source) {
  if (source is! Map) return '$source';
  final parts = [
    if (source['resource'] case final String resource)
      _resources[resource] ?? resource,
    if (source['snapshotId'] case final String id) 'Snapshot ${_short(id)}',
    if (source['lotId'] case final String id) 'Kloter ${_short(id)}',
    if (source['id'] case final String id) _short(id),
    if (source['batchIds'] case final List ids when ids.isNotEmpty)
      '${ids.length} batch',
  ];
  return parts.isEmpty ? 'Catatan resmi' : parts.join(', ');
}

String _short(String id) => id.length > 8 ? id.substring(0, 8) : id;

const _resources = {
  'admin_review_tasks': 'Antrean peninjauan',
  'document_revisions': 'Revisi nota',
  'juice_reservations': 'Debit nira',
  'production_batches': 'Batch produksi',
  'lots': 'Kloter',
  'source_documents': 'Dokumen nota',
};
