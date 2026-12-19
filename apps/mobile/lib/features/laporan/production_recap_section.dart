import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/adaptive_value.dart';
import '../../widgets/review_status_label.dart';
import '../kloter/demo_production.dart' show formatDate;
import 'production_recap.dart';
import 'report_paginated_list.dart';

String? recapCoverage(int recorded, int total) =>
    recorded < total ? 'Tercatat pada $recorded dari $total kloter.' : null;

final _quantityUnit = RegExp(r'(\d)[ \u00a0]*(kg|Kg|L|ml|mL)(?=, |$)');

String recapQuantity(String value, {String space = ' '}) =>
    value.replaceAllMapped(_quantityUnit, (match) {
      final unit = match[2] == 'Kg' ? 'kg' : match[2];
      return '${match[1]}$space$unit';
    });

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
    return _RecapCard(
      child: LayoutBuilder(
        builder: (context, constraints) {
          final margin = _RecapField(
            'Margin tercatat',
            recap.marginTotal,
            caption: recap.marginInScope
                ? recapCoverage(recap.marginCount, lots)
                : null,
            abbreviate: true,
          );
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
              const _RecapHeading('Ringkasan produksi'),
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
              if (provisional)
                Text(
                  'Margin kloter terbuka masih sementara.',
                  style: niraText(NiraType.body, color: niraLeaf),
                ),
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
        const _RecapHeading('Produksi per kloter'),
        if (lots.isEmpty)
          const _RecapEmpty('Tidak ada data pada periode ini.')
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
    return Material(
      color: Colors.white,
      clipBehavior: Clip.antiAlias,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(niraRadius),
        side: BorderSide(color: expanded ? niraGreen : niraLine),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: NiraSpace.sm,
        children: [
          Semantics(
            container: true,
            button: true,
            expanded: expanded,
            label: '$action ${lot.code}',
            onTap: onToggle,
            excludeSemantics: true,
            child: ListTile(
              tileColor: expanded ? const Color(0xFFF1F6F2) : Colors.white,
              contentPadding: const EdgeInsets.symmetric(
                horizontal: NiraSpace.md,
                vertical: NiraSpace.xs,
              ),
              title: Text(
                lot.code,
                style: niraText(NiraType.section, weight: FontWeight.w700),
              ),
              subtitle: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                spacing: NiraSpace.sm,
                children: [
                  Expanded(
                    child: Text(
                      lot.supplier,
                      style: niraText(NiraType.caption, color: niraLeaf),
                    ),
                  ),
                  Expanded(
                    flex: 2,
                    child: Text(
                      formatDate(lot.date),
                      textAlign: TextAlign.center,
                      style: niraText(NiraType.caption, color: niraLeaf),
                    ),
                  ),
                ],
              ),
              trailing: Icon(
                expanded ? Icons.expand_less : Icons.expand_more,
                color: niraGreen,
              ),
              onTap: onToggle,
            ),
          ),
          if (expanded)
            Padding(
              padding: const EdgeInsets.fromLTRB(
                NiraSpace.md,
                NiraSpace.xs,
                NiraSpace.md,
                NiraSpace.md,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                spacing: NiraSpace.md,
                children: [
                  const _RecapHeading('Data produksi kloter'),
                  _RecapFields([
                    ('Tebu diterima', recapQuantity(lot.cane ?? '')),
                    ('Nira dihasilkan', recapQuantity(lot.juice ?? '')),
                    ('Gula final', recapQuantity(lot.sugar)),
                    ('Rendemen', lot.rendemen),
                    ('Margin kloter', lot.margin),
                    ('Jenis tebu', lot.caneType),
                    if (_hasRecapValue(lot.vehicle))
                      ('Nomor kendaraan', lot.vehicle),
                  ]),
                  const Divider(height: 1, color: niraLine),
                  _RecapHeading(
                    lot.batches.isEmpty
                        ? 'Rincian batch'
                        : 'Rincian batch (${lot.batches.length})',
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
                          for (final batch in batches)
                            _BatchRecap(batch: batch),
                        ],
                      ),
                    ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class _BatchRecap extends StatelessWidget {
  const _BatchRecap({required this.batch});
  final RecapBatch batch;

  @override
  Widget build(BuildContext context) => Material(
    color: niraPaper,
    clipBehavior: Clip.antiAlias,
    shape: RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(niraRadius),
      side: const BorderSide(color: niraLine),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ColoredBox(
          color: niraGreen,
          child: Padding(
            padding: const EdgeInsets.all(NiraSpace.sm),
            child: Wrap(
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: NiraSpace.sm,
              runSpacing: NiraSpace.xs,
              children: [
                Semantics(
                  header: true,
                  child: Text(
                    batch.code ?? 'Batch ${batch.number}',
                    style: niraText(
                      NiraType.body,
                      color: Colors.white,
                      weight: FontWeight.w700,
                    ),
                  ),
                ),
                ReviewStatusLabel(pending: !batch.verified),
              ],
            ),
          ),
        ),
        Padding(
          padding: const EdgeInsets.all(NiraSpace.md),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            spacing: NiraSpace.md,
            children: [
              _RecapFields([
                ('Hasil timbang', recapQuantity(batch.physical ?? '')),
                (
                  'Grade dan berat',
                  recapQuantity(batch.grade, space: '\u00a0'),
                ),
                ('Nira yang dimasak', recapQuantity(batch.juice ?? '')),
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
        runSpacing: NiraSpace.md,
        children: [
          for (final (label, value) in fields)
            SizedBox(width: columnWidth, child: _RecapField(label, value)),
        ],
      );
    },
  );
}

class _RecapField extends StatelessWidget {
  const _RecapField(
    this.label,
    this.value, {
    this.caption,
    this.abbreviate = false,
  });
  final String label;
  final String? value;
  final String? caption;
  final bool abbreviate;

  @override
  Widget build(BuildContext context) {
    final text = value?.trim() ?? '';
    final missing = !_hasRecapValue(text);
    final style = niraText(
      missing ? NiraType.body : NiraType.section,
      weight: missing ? FontWeight.w400 : FontWeight.w600,
    );
    return Semantics(
      container: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        spacing: NiraSpace.xs,
        children: [
          Text(label, style: niraText(NiraType.body, color: niraLeaf)),
          if (isDisplayNumber(text))
            NiraValue(text, style: style, label: label, abbreviate: abbreviate)
          else
            Text(missing ? 'Belum tersedia' : text, style: style),
          if (caption case final caption?)
            Text(caption, style: niraText(NiraType.caption, color: niraLeaf)),
        ],
      ),
    );
  }
}

class _RecapCard extends StatelessWidget {
  const _RecapCard({required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) => Material(
    color: Colors.white,
    shape: RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(niraRadius),
      side: const BorderSide(color: niraLine),
    ),
    child: Padding(padding: const EdgeInsets.all(NiraSpace.md), child: child),
  );
}

class _RecapHeading extends StatelessWidget {
  const _RecapHeading(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Semantics(
    container: true,
    header: true,
    child: Text(
      text,
      style: niraText(NiraType.section, weight: FontWeight.w700),
    ),
  );
}

class _RecapEmpty extends StatelessWidget {
  const _RecapEmpty(this.message);
  final String message;

  @override
  Widget build(BuildContext context) =>
      Text(message, style: niraText(NiraType.body));
}

bool _hasRecapValue(String? value) {
  final text = value?.trim();
  return text != null && text.isNotEmpty && text != '-' && text != '—';
}
