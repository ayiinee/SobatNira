import 'dart:convert';

import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/adaptive_value.dart';
import '../../widgets/entity_card.dart';
import '../../widgets/nira_loading.dart';
import '../../widgets/page_frame.dart';
import '../laporan/connected_reports.dart';
import '../pekerjaan/review_api.dart';
import '../pengaturan/settings_widgets.dart';
import 'demo_production.dart';
import 'juice_volume.dart';
import 'lot_history_page.dart' show productionActor;

class BatchTracePage extends StatefulWidget {
  const BatchTracePage({
    required this.api,
    required this.scope,
    required this.batchId,
    this.batchCode,
    super.key,
  });

  final ReviewApi api;
  final FactoryScope scope;
  final String batchId;
  final String? batchCode;

  @override
  State<BatchTracePage> createState() => _TraceState();
}

class _TraceState extends State<BatchTracePage> {
  late Future<Json> _data = _load();

  Future<Json> _load() => widget.api.batchTrace(widget.scope, widget.batchId);

  @override
  Widget build(BuildContext context) => NiraPageScaffold(
    detailHeader: true,
    title: const Text('Penelusuran batch'),
    body: FutureBuilder<Json>(
      future: _data,
      builder: (context, snapshot) {
        if (snapshot.hasError) {
          final error = snapshot.error;
          return Center(
            child: Padding(
              padding: const EdgeInsets.all(NiraSpace.lg),
              child: SettingsLoadError.fromError(
                error,
                message: error is ReviewApiError
                    ? error.detail ?? error.message
                    : 'Penelusuran batch belum dapat dimuat.',
                onRetry: () => setState(() => _data = _load()),
              ),
            ),
          );
        }
        if (!snapshot.hasData) {
          return const Center(child: NiraLoading(label: 'Memuat penelusuran…'));
        }
        return _details(context, snapshot.requireData);
      },
    ),
  );

  Widget _details(BuildContext context, Json row) {
    List<Json> rows(String key) => (row[key] as List? ?? const []).cast<Json>();
    final juice = rows('juice');
    final lotCodes = {
      for (final entry in juice)
        if (entry['lotCode'] case final String code) entry['originLotId']: code,
    };
    final source = row['source'] as Json?;
    final references = row['masterReferences'] as Json?;
    final inputs = rows('inputs');
    final recipients = rows('recipients');
    final inset = niraPageInset(context);
    return ListView(
      padding: EdgeInsets.fromLTRB(inset, NiraSpace.md, inset, NiraSpace.xl),
      children: [
        NiraEntityCard(
          title: widget.batchCode ?? 'Batch produksi',
          subtitle:
              '${_kindLabel(row['kind'])} · ${_statusLabel(row['status'])}',
        ),
        _TraceGroup(
          title: 'Hasil batch',
          sections: [
            Padding(
              padding: const EdgeInsets.all(NiraSpace.lg),
              child: Row(
                spacing: NiraSpace.md,
                children: [
                  Expanded(
                    child: Text(
                      'Tambahan bersih',
                      style: niraText(NiraType.body, weight: FontWeight.w700),
                    ),
                  ),
                  Expanded(
                    child: NiraValue(
                      _kg(row['netAdditionalKg']),
                      label: 'Tambahan bersih',
                      alignment: Alignment.centerRight,
                      style: niraText(NiraType.metric, weight: FontWeight.w700),
                    ),
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.all(NiraSpace.lg),
              child: Row(
                spacing: NiraSpace.md,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (final (label, value) in [
                    ('Hasil bruto', row['grossWeightKg']),
                    ('Gula terpakai', row['reusedWeightKg']),
                  ])
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        spacing: NiraSpace.xs,
                        children: [
                          Text(
                            label,
                            style: niraText(NiraType.caption, color: niraLeaf),
                          ),
                          NiraValue(
                            _kg(value),
                            label: label,
                            style: niraText(
                              NiraType.section,
                              weight: FontWeight.w700,
                            ),
                          ),
                        ],
                      ),
                    ),
                ],
              ),
            ),
          ],
        ),
        if (row['financialStatus'] == 'REWORK_FINANCIALS_PENDING') ...[
          const SizedBox(height: NiraSpace.md),
          const SettingsMessage(
            icon: Icons.info_outline,
            message: 'Nilai dan margin menunggu perhitungan rework.',
            pending: true,
          ),
        ],
        _TraceGroup(
          title: 'Asal nira',
          sections: [
            _TraceSection(
              empty: 'Belum ada asal nira tercatat.',
              rows: [
                for (final entry in juice)
                  _JuiceOrigin(
                    code:
                        entry['lotCode'] as String? ??
                        entry['originLotId'] as String,
                    volume:
                        '${reportNumber(millilitersToLiters(entry['quantityMl'] as String))} L',
                    status: _statusLabel(entry['state']),
                  ),
              ],
            ),
          ],
        ),
        _TraceGroup(
          title: 'Alur rework',
          sections: [
            if (inputs.isEmpty && recipients.isEmpty)
              const _TraceSection(
                empty: 'Belum ada gula sumber atau batch penerima tercatat.',
                rows: [],
              )
            else ...[
              _TraceSection(
                title: 'Gula sumber',
                empty: 'Belum ada gula sumber tercatat.',
                rows: [
                  for (final entry in inputs)
                    _linkedBatch(
                      context,
                      id: entry['sourceBatchId'] as String?,
                      title: 'Grade ${entry['gradeCode']}',
                      linkLabel: 'Lihat batch sumber',
                      detail:
                          '${_kg(entry['weightKg'])} · ${_statusLabel(entry['state'])}',
                      unidentified: 'Saldo awal tanpa asal batch',
                    ),
                ],
              ),
              _TraceSection(
                title: 'Batch penerima',
                empty: 'Belum ada batch penerima tercatat.',
                rows: [
                  for (final entry in recipients)
                    _linkedBatch(
                      context,
                      id: entry['batchId'] as String,
                      title: 'Batch penerima rework',
                      linkLabel: 'Lihat batch penerima',
                      detail:
                          '${_kg(entry['weightKg'])} · ${_statusLabel(entry['state'])}',
                    ),
                ],
              ),
            ],
          ],
        ),
        _TraceGroup(
          title: 'Riwayat batch',
          sections: [
            _TraceSection(
              title: 'Aktivitas batch',
              empty: 'Belum ada aktivitas tercatat.',
              rows: [
                for (final entry in rows('events'))
                  _TraceRow(
                    title: switch (entry['action']) {
                      'created' => 'Batch dibuat',
                      'approved' => 'Batch disahkan',
                      'cancelled' => 'Draf batch dibatalkan',
                      _ => 'Data batch diperbarui',
                    },
                    detail:
                        '${_localDate(entry['occurredAt'])}\n'
                        '${productionActor(entry['actorId'], widget.api)}',
                  ),
              ],
            ),
            _TraceSection(
              title: 'Koreksi hasil',
              empty: 'Belum ada koreksi hasil tercatat.',
              rows: [
                for (final entry in rows('corrections'))
                  ExpansionTile(
                    internalAddSemanticForOnTap: true,
                    title: Text(entry['reason'] as String),
                    subtitle: Text(
                      '${_statusLabel(entry['status'])} · ${_localDate(entry['updatedAt'])}\n'
                      '${productionActor(entry['updatedBy'], widget.api)}',
                    ),
                    childrenPadding: const EdgeInsets.fromLTRB(
                      NiraSpace.lg,
                      0,
                      NiraSpace.lg,
                      NiraSpace.lg,
                    ),
                    expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      _TraceReference(
                        'Sebelum koreksi',
                        _correctionValues(entry['before']),
                      ),
                      _TraceReference(
                        'Usulan koreksi',
                        _correctionValues(entry['after']),
                      ),
                    ],
                  ),
              ],
            ),
            _TraceSection(
              title: 'Alokasi hasil',
              empty: 'Belum ada alokasi hasil tercatat.',
              rows: [
                for (final entry in rows('allocations'))
                  _TraceRow(
                    title:
                        'Grade ${entry['gradeCode']} · ${_kg(entry['weightKg'])}',
                    detail:
                        'Versi ${entry['version']} · Kloter ${lotCodes[entry['originLotId']] ?? entry['originLotId']}',
                  ),
              ],
            ),
          ],
        ),
        const SizedBox(height: NiraSpace.xl),
        SettingsPanel(
          padding: EdgeInsets.zero,
          child: ExpansionTile(
            internalAddSemanticForOnTap: true,
            title: const Text('Identitas dan referensi'),
            childrenPadding: const EdgeInsets.fromLTRB(
              NiraSpace.lg,
              0,
              NiraSpace.lg,
              NiraSpace.lg,
            ),
            expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _TraceReference('ID batch', row['batchId'] as String),
              for (final entry in inputs)
                if (entry['sourceBatchId'] case final String id)
                  _TraceReference(
                    'ID batch sumber · Grade ${entry['gradeCode']}',
                    id,
                  ),
              for (final entry in recipients)
                _TraceReference(
                  'ID batch penerima',
                  entry['batchId'] as String,
                ),
              if (source != null)
                for (final (key, label) in const [
                  ('documentId', 'ID nota sumber'),
                  ('revisionId', 'ID revisi nota'),
                  ('block', 'Bagian nota'),
                  ('rowReference', 'Baris nota'),
                ])
                  if (source[key] case final Object value)
                    _TraceReference(label, value.toString()),
              if (references?['wok'] case final Json wok)
                _TraceReference(
                  'Master wajan',
                  '${wok['code']} · Versi ${wok['version']}',
                ),
              for (final grade
                  in (references?['grades'] as List? ?? const []).cast<Json>())
                _TraceReference(
                  'Master grade ${grade['code']}',
                  'Versi ${grade['version']}',
                ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _linkedBatch(
    BuildContext context, {
    required String? id,
    required String title,
    required String detail,
    required String linkLabel,
    String? unidentified,
  }) => _TraceRow(
    title: title,
    detail: '$detail\n${id == null ? unidentified : linkLabel}',
    onTap: id == null
        ? null
        : () => Navigator.of(context).push<void>(
            MaterialPageRoute(
              builder: (_) => BatchTracePage(
                api: widget.api,
                scope: widget.scope,
                batchId: id,
              ),
            ),
          ),
  );
}

String _kg(Object? value) => value == null ? '—' : '${reportNumber(value)} kg';

String _kindLabel(Object? kind) => switch (kind) {
  'normal' => 'Batch biasa',
  'rework' => 'Masak ulang',
  _ => kind?.toString() ?? '—',
};

String _statusLabel(Object? status) => switch (status) {
  'approved' => 'Tervalidasi',
  'draft' => 'Draf',
  'cancelled' || 'discarded' => 'Dibatalkan',
  'reserved' => 'Direservasi',
  'consumed' => 'Terpakai',
  'released' => 'Reservasi dilepas',
  _ => status?.toString() ?? '—',
};

String _localDate(Object? value) {
  final date = DateTime.tryParse(value?.toString() ?? '')?.toLocal();
  if (date == null) return 'Waktu belum tersedia';
  return formatDateTime(date);
}

String _correctionValues(Object? value) {
  if (value is Json && value['grades'] is List) {
    return [
      'Hasil timbang ${_kg(value['physicalWeightKg'])}',
      for (final grade in (value['grades'] as List).cast<Json>())
        'Grade ${grade['code']} · ${_kg(grade['weightKg'])} · ${reportMoney(grade['pricePerKgRupiah'])}/kg',
    ].join('\n');
  }
  return value == null
      ? '—'
      : const JsonEncoder.withIndent('  ').convert(value);
}

class _TraceGroup extends StatelessWidget {
  const _TraceGroup({required this.title, required this.sections});
  final String title;
  final List<Widget> sections;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: NiraSpace.xl),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: NiraSpace.sm,
      children: [
        Semantics(
          container: true,
          headingLevel: 2,
          child: Text(
            title,
            style: niraText(NiraType.section, weight: FontWeight.w700),
          ),
        ),
        SettingsPanel(
          padding: EdgeInsets.zero,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final (index, section) in sections.indexed) ...[
                if (index > 0) const Divider(height: 1, color: niraLine),
                section,
              ],
            ],
          ),
        ),
      ],
    ),
  );
}

class _TraceSection extends StatelessWidget {
  const _TraceSection({required this.empty, required this.rows, this.title});
  final String? title;
  final String empty;
  final List<Widget> rows;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      if (title case final heading?)
        Padding(
          padding: const EdgeInsets.fromLTRB(
            NiraSpace.lg,
            NiraSpace.md,
            NiraSpace.lg,
            0,
          ),
          child: Semantics(
            container: true,
            headingLevel: 3,
            child: Text(
              heading,
              style: niraText(NiraType.body, weight: FontWeight.w700),
            ),
          ),
        ),
      if (rows.isEmpty)
        Padding(
          padding: EdgeInsets.fromLTRB(
            NiraSpace.lg,
            title == null ? NiraSpace.lg : NiraSpace.xs,
            NiraSpace.lg,
            NiraSpace.lg,
          ),
          child: Text(empty, style: niraText(NiraType.body, color: niraLeaf)),
        ),
      for (final (index, row) in rows.indexed) ...[
        if (index > 0) const Divider(height: 1, color: niraLine),
        row,
      ],
    ],
  );
}

class _JuiceOrigin extends StatelessWidget {
  const _JuiceOrigin({
    required this.code,
    required this.volume,
    required this.status,
  });
  final String code;
  final String volume;
  final String status;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.all(NiraSpace.lg),
    child: Row(
      spacing: NiraSpace.md,
      children: [
        Expanded(
          flex: 2,
          child: SettingsInfoRow(
            icon: Icons.water_drop_outlined,
            title: code,
            description: status,
          ),
        ),
        Expanded(
          child: NiraValue(
            volume,
            label: 'Volume nira',
            alignment: Alignment.centerRight,
            style: niraText(NiraType.section, weight: FontWeight.w700),
          ),
        ),
      ],
    ),
  );
}

class _TraceRow extends StatelessWidget {
  const _TraceRow({required this.title, required this.detail, this.onTap});

  final String title;
  final String detail;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => ListTile(
    title: Text(title, style: niraText(NiraType.body, weight: FontWeight.w700)),
    subtitle: Text(detail, style: niraText(NiraType.body, color: niraLeaf)),
    trailing: onTap == null
        ? null
        : const Icon(Icons.chevron_right, color: niraGreen),
    internalAddSemanticForOnTap: true,
    onTap: onTap,
  );
}

class _TraceReference extends StatelessWidget {
  const _TraceReference(this.label, this.value);

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: NiraSpace.md),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      spacing: NiraSpace.xs,
      children: [
        Text(label, style: niraText(NiraType.body, weight: FontWeight.w700)),
        SelectableText(value, style: niraText(NiraType.body, color: niraLeaf)),
      ],
    ),
  );
}
