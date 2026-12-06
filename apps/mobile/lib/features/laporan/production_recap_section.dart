import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/review_status_label.dart';
import '../kloter/demo_production.dart' show formatDate;
import 'production_recap.dart';
import 'report_paginated_list.dart';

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
            const _RecapHeading('Produksi per kloter'),
            Text(
              '${lots.length} kloter diterima',
              style: niraText(NiraType.body, color: niraLeaf),
            ),
          ],
        ),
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
              subtitle: Text(
                '${lot.supplier}\n${formatDate(lot.date)}',
                style: niraText(NiraType.caption, color: niraLeaf),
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
                    ('Tebu diterima', lot.cane),
                    ('Nira dihasilkan', lot.juice),
                    ('Gula final', lot.sugar),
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
          Text(label, style: niraText(NiraType.caption, color: niraLeaf)),
          Text(
            missing ? 'Belum tersedia' : text!,
            style: niraText(
              NiraType.body,
              weight: missing ? FontWeight.w400 : FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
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
