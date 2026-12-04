import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../kloter/demo_production.dart' show formatDate;
import 'production_recap.dart';
import 'report_paginated_list.dart';

class ProductionRecapSummary extends StatelessWidget {
  const ProductionRecapSummary({
    required this.recap,
    this.provisional = false,
    super.key,
  });
  final ProductionRecap recap;
  final bool provisional;

  @override
  Widget build(BuildContext context) {
    final lots = recap.kloter.length;
    final sugarCount = recap.sugarCount;
    final marginCount = recap.marginCount;
    final coverage = <String>[
      if (sugarCount < lots &&
          recap.kloter.every(
            (lot) =>
                (readRecapNumber(lot.sugar) != null) == (lot.margin != null),
          ))
        'Gula final dan margin tercatat pada $sugarCount dari $lots kloter.'
      else ...[
        if (sugarCount < lots)
          'Gula final tercatat pada $sugarCount dari $lots kloter.',
        if (marginCount < lots)
          'Margin tercatat pada $marginCount dari $lots kloter.',
      ],
    ];
    return _RecapCard(
      child: LayoutBuilder(
        builder: (context, constraints) {
          final margin = _RecapField('Margin tercatat', recap.marginTotal);
          final counts = [
            ('Jumlah kloter', '$lots'),
            ('Jumlah batch', '${recap.batchCount}'),
          ];
          final inline =
              constraints.maxWidth >=
              19 * MediaQuery.textScalerOf(context).scale(NiraType.section);
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            spacing: NiraSpace.xs,
            children: [
              const _RecapHeading('Ringkasan produksi', size: NiraType.section),
              if (inline)
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  spacing: NiraSpace.md,
                  children: [
                    Expanded(flex: 3, child: margin),
                    for (final (label, value) in counts)
                      Expanded(flex: 2, child: _RecapField(label, value)),
                  ],
                )
              else ...[
                margin,
                const Divider(height: 1, color: niraLine),
                _RecapFields(counts),
              ],
              if (coverage.isNotEmpty)
                const Divider(height: 1, color: niraLine),
              for (final message in [
                ...coverage,
                if (provisional) 'Margin kloter terbuka masih sementara.',
              ])
                Text(message, style: niraText(NiraType.body, color: niraLeaf)),
            ],
          );
        },
      ),
    );
  }
}

class ProductionRecapSection extends StatefulWidget {
  const ProductionRecapSection({required this.recap, super.key});
  final ProductionRecap recap;

  @override
  State<ProductionRecapSection> createState() => _ProductionRecapSectionState();
}

class _ProductionRecapSectionState extends State<ProductionRecapSection> {
  String? _expandedLot;

  @override
  Widget build(BuildContext context) {
    final lots = widget.recap.kloter;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: NiraSpace.md,
      children: [
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          spacing: NiraSpace.xs,
          children: [
            const _RecapHeading('Rincian per kloter'),
            Text(
              '${lots.length} kloter diterima',
              style: niraText(NiraType.body, color: niraLeaf),
            ),
          ],
        ),
        if (lots.isEmpty)
          const _RecapCard(
            child: _RecapEmpty('Tidak ada data pada periode ini.'),
          )
        else
          ReportPaginatedList<RecapKloter>(
            items: lots,
            resetToken: lots.map((lot) => lot.id ?? lot.code).join('|'),
            builder: (page) => Column(
              spacing: NiraSpace.sm,
              children: [
                for (final lot in page)
                  _KloterRecap(
                    key: ValueKey(lot.id ?? lot.code),
                    lot: lot,
                    expanded: _expandedLot == (lot.id ?? lot.code),
                    onToggle: () => setState(() {
                      final id = lot.id ?? lot.code;
                      _expandedLot = _expandedLot == id ? null : id;
                    }),
                  ),
              ],
            ),
          ),
      ],
    );
  }
}

class _KloterRecap extends StatelessWidget {
  const _KloterRecap({
    required this.lot,
    required this.expanded,
    required this.onToggle,
    super.key,
  });
  final RecapKloter lot;
  final bool expanded;
  final VoidCallback onToggle;

  @override
  Widget build(BuildContext context) {
    final action = expanded ? 'Tutup rincian kloter' : 'Lihat rincian kloter';
    return _RecapCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: NiraSpace.sm,
        children: [
          _RecapField('ID kloter', lot.code),
          _RecapFields([
            ('Pemasok', lot.supplier),
            ('Tanggal penerimaan', formatDate(lot.date)),
          ]),
          const Divider(height: 1, color: niraLine),
          _RecapFields([
            ('Gula final', lot.sugar),
            ('Margin kloter', lot.margin),
          ]),
          Semantics(
            container: true,
            button: true,
            expanded: expanded,
            label: '$action ${lot.code}',
            onTap: onToggle,
            excludeSemantics: true,
            child: TextButton.icon(
              style: TextButton.styleFrom(
                minimumSize: const Size(48, 48),
                visualDensity: VisualDensity.standard,
                backgroundColor: niraGreen.withValues(alpha: .06),
                foregroundColor: niraGreen,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(niraRadius),
                ),
              ),
              onPressed: onToggle,
              icon: Icon(expanded ? Icons.expand_less : Icons.expand_more),
              label: Text(action, textAlign: TextAlign.center),
            ),
          ),
          if (expanded) ...[
            const SizedBox(height: NiraSpace.xs),
            const _RecapHeading('Data produksi kloter', size: NiraType.section),
            _RecapFields([
              ('Tebu diterima', lot.cane),
              ('Nira dihasilkan', lot.juice),
              ('Rendemen', lot.rendemen),
              ('Jenis tebu', lot.caneType),
              if (_hasRecapValue(lot.vehicle)) ('Nomor kendaraan', lot.vehicle),
            ]),
            const Divider(height: 1, color: niraLine),
            _RecapHeading(
              lot.batches.isEmpty
                  ? 'Rincian batch'
                  : 'Rincian batch (${lot.batches.length})',
              size: NiraType.section,
            ),
            if (lot.batches.isEmpty)
              const _RecapEmpty('Rincian batch belum tersedia.')
            else
              ReportPaginatedList<RecapBatch>(
                items: lot.batches,
                resetToken: lot.id ?? lot.code,
                builder: (batches) => Column(
                  spacing: NiraSpace.sm,
                  children: [
                    for (final batch in batches) _BatchRecap(batch: batch),
                  ],
                ),
              ),
          ],
        ],
      ),
    );
  }
}

class _BatchRecap extends StatelessWidget {
  const _BatchRecap({required this.batch});
  final RecapBatch batch;

  @override
  Widget build(BuildContext context) => _RecapCard(
    color: niraPaper,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: NiraSpace.sm,
      children: [
        _RecapHeading(
          batch.code ?? 'Batch ${batch.number}',
          size: NiraType.section,
        ),
        Wrap(
          spacing: NiraSpace.xs,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Icon(
              batch.verified ? Icons.check_circle_outline : Icons.schedule,
              size: 18,
              color: niraGreen,
            ),
            Text(
              batch.verified ? 'Tervalidasi' : 'Perlu ditinjau',
              style: niraText(NiraType.body, weight: FontWeight.w600),
            ),
          ],
        ),
        const Divider(height: 1, color: niraLine),
        _RecapFields([
          ('Hasil timbang', batch.physical),
          ('Grade dan berat', batch.grade),
          ('Nira yang dimasak', batch.juice),
          ('Waktu batch', batch.time),
          if (_hasRecapValue(batch.brix)) ('Brix tebu acuan', batch.brix),
          if (_hasRecapValue(batch.lime)) ('Takaran gamping', batch.lime),
          if (_hasRecapValue(batch.shift)) ('Sesi masak', batch.shift),
        ]),
        if ([
          batch.brix,
          batch.lime,
          batch.shift,
        ].any((value) => !_hasRecapValue(value)))
          Text(
            'Sebagian data proses belum tersedia.',
            style: niraText(NiraType.body, color: niraLeaf),
          ),
      ],
    ),
  );
}

class _RecapFields extends StatelessWidget {
  const _RecapFields(this.fields);
  final List<(String, String?)> fields;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      final width = constraints.maxWidth;
      final columnWidth =
          width >= 15 * MediaQuery.textScalerOf(context).scale(NiraType.section)
          ? (width - NiraSpace.md) / 2
          : width;
      return Wrap(
        spacing: NiraSpace.md,
        runSpacing: NiraSpace.sm,
        children: [
          for (final (label, value) in fields)
            SizedBox(width: columnWidth, child: _RecapField(label, value)),
        ],
      );
    },
  );
}

class _RecapField extends StatelessWidget {
  const _RecapField(this.label, this.value);
  final String label;
  final String? value;

  @override
  Widget build(BuildContext context) {
    final text = value?.trim();
    final missing = !_hasRecapValue(text);
    return Semantics(
      container: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        spacing: NiraSpace.xs,
        children: [
          Text(label, style: niraText(NiraType.body, color: niraLeaf)),
          Text(
            missing ? 'Belum tersedia' : text!,
            style: niraText(
              missing ? NiraType.body : NiraType.section,
              weight: missing ? FontWeight.w400 : FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}

class _RecapCard extends StatelessWidget {
  const _RecapCard({required this.child, this.color = Colors.white});
  final Widget child;
  final Color color;

  @override
  Widget build(BuildContext context) => Material(
    color: color,
    shape: RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(niraRadius),
      side: const BorderSide(color: niraLine),
    ),
    child: Padding(padding: const EdgeInsets.all(NiraSpace.md), child: child),
  );
}

class _RecapHeading extends StatelessWidget {
  const _RecapHeading(this.text, {this.size = NiraType.title});
  final String text;
  final double size;

  @override
  Widget build(BuildContext context) => Semantics(
    container: true,
    header: true,
    child: Text(text, style: niraText(size, weight: FontWeight.w700)),
  );
}

class _RecapEmpty extends StatelessWidget {
  const _RecapEmpty(this.message);
  final String message;

  @override
  Widget build(BuildContext context) =>
      Text(message, style: niraText(NiraType.section));
}

bool _hasRecapValue(String? value) {
  final text = value?.trim();
  return text != null && text.isNotEmpty && text != '-' && text != '—';
}
