import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/adaptive_value.dart';
import '../../widgets/nira_loading.dart';
import '../../widgets/page_frame.dart';
import '../../widgets/summary_card.dart';
import '../beranda/quick_action_icon.dart';
import '../laporan/connected_reports.dart';
import '../pekerjaan/review_api.dart';
import '../pengaturan/settings_widgets.dart';
import 'batch_draft_page.dart';
import 'batch_trace_page.dart';
import 'demo_production.dart';
import 'juice_volume.dart';

export 'batch_trace_page.dart' show BatchTracePage;

String stockErrorText(Object error) => error is ReviewApiError
    ? error.detail ?? error.message
    : 'Hasil belum terkonfirmasi. Coba lagi permintaan yang sama.';

class SugarStockCard extends StatefulWidget {
  const SugarStockCard({
    super.key,
    required this.api,
    required this.scope,
    this.synthetic = false,
    required this.lot,
    this.refreshKey,
  });
  final ReviewApi api;
  final FactoryScope scope;
  final bool synthetic;
  final ({String id, String code}) lot;
  final Object? refreshKey;
  @override
  State<SugarStockCard> createState() => _StockCardState();
}

class _StockCardState extends State<SugarStockCard> {
  late Future<Json> _data = _loadSugar();
  late Future<List<Json>> _materials = _loadMaterials();

  Future<Json> _loadSugar() => widget.api.sugarStock(
    widget.scope,
    synthetic: widget.synthetic,
    lotId: widget.lot.id,
  );

  Future<List<Json>> _loadMaterials() => Future.wait([
    widget.api.caneStock(
      widget.scope,
      widget.lot.id,
      synthetic: widget.synthetic,
    ),
    widget.api.juice(widget.scope, widget.lot.id, synthetic: widget.synthetic),
  ]);

  void _reload() {
    _data = _loadSugar();
    _materials = _loadMaterials();
  }

  @override
  void didUpdateWidget(covariant SugarStockCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.synthetic != widget.synthetic ||
        oldWidget.scope.factoryId != widget.scope.factoryId ||
        oldWidget.scope.tenantId != widget.scope.tenantId ||
        oldWidget.lot.id != widget.lot.id ||
        oldWidget.api != widget.api ||
        oldWidget.refreshKey != widget.refreshKey) {
      _reload();
    }
  }

  Future<void> _openStock() async {
    await Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (_) => SugarStockPage(
          api: widget.api,
          scope: widget.scope,
          synthetic: widget.synthetic,
          lot: widget.lot,
        ),
      ),
    );
    if (mounted) setState(_reload);
  }

  @override
  Widget build(BuildContext context) {
    final contents = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: NiraSpace.md,
      children: [
        FutureBuilder<List<Json>>(
          future: _materials,
          builder: (context, snapshot) {
            if (snapshot.connectionState == ConnectionState.waiting) {
              return const NiraLoading(
                label: 'Memuat stok tebu dan nira…',
                compact: true,
              );
            }
            if (snapshot.hasError) {
              return SettingsLoadError(
                message: 'Stok tebu dan nira belum bisa dimuat.',
                accessDenied: false,
                onRetry: () => setState(_reload),
              );
            }
            final [cane, juice] = snapshot.requireData;
            return _materialStock(
              cane['quantityKg'],
              juice['availableMl'],
              juiceLabel: 'Nira tersedia',
            );
          },
        ),
        FutureBuilder<Json>(
          future: _data,
          builder: (context, snapshot) {
            if (snapshot.connectionState == ConnectionState.waiting ||
                !snapshot.hasData) {
              return snapshot.hasError
                  ? SettingsMessage(
                      icon: Icons.info_outline,
                      message:
                          'Saldo gula belum bisa dimuat. Coba buka rincian stok.',
                    )
                  : const NiraLoading(label: 'Memuat saldo…', compact: true);
            }
            final stock = snapshot.requireData;
            final sources = (stock['sources'] as List).cast<Json>().where(
              (r) => r['originLotId'] == widget.lot.id,
            );
            BigInt total(String quality) => sources
                .where((r) => r['quality'] == quality)
                .fold(
                  BigInt.zero,
                  (a, r) => a + productionWeightUnits(r['onHandKg'] as String)!,
                );
            final active = stock['active'] == true;
            final limitation = Text(
              'Saldo gula belum mencakup pengiriman.',
              style: niraText(NiraType.body, color: niraLeaf),
            );
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: NiraSpace.md,
              children: [
                if (active)
                  Row(
                    spacing: NiraSpace.sm,
                    children: [
                      Expanded(
                        child: _StockMetric(
                          'Gula baik',
                          _kg(productionWeight(total('good'))),
                        ),
                      ),
                      Expanded(
                        child: _StockMetric(
                          'Gula gagal',
                          _kg(productionWeight(total('failed'))),
                        ),
                      ),
                    ],
                  )
                else
                  Container(
                    padding: const EdgeInsetsDirectional.fromSTEB(
                      NiraSpace.md,
                      NiraSpace.xs,
                      0,
                      NiraSpace.xs,
                    ),
                    decoration: BoxDecoration(
                      border: BorderDirectional(
                        start: BorderSide(
                          color: niraLeaf.withValues(alpha: .55),
                          width: 3,
                        ),
                      ),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      spacing: NiraSpace.xs,
                      children: [
                        Text(
                          'Saldo awal gula pabrik belum dicatat',
                          style: niraText(
                            NiraType.section,
                            weight: FontWeight.w700,
                          ),
                        ),
                        limitation,
                      ],
                    ),
                  ),
                if (active) limitation,
              ],
            );
          },
        ),
        OutlinedButton(
          onPressed: _openStock,
          style: OutlinedButton.styleFrom(
            minimumSize: const Size(48, 48),
            foregroundColor: niraGreen,
            backgroundColor: niraGreen.withValues(alpha: .06),
            side: const BorderSide(color: niraGreen),
            padding: const EdgeInsets.all(NiraSpace.md),
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(niraRadius),
            ),
          ),
          child: Row(
            spacing: NiraSpace.sm,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  spacing: NiraSpace.xs,
                  children: [
                    Text(
                      'Lihat stok dan riwayat',
                      style: niraText(NiraType.body, weight: FontWeight.w700),
                    ),
                    Text(
                      'Riwayat gula kloter',
                      style: niraText(NiraType.body, color: niraLeaf),
                    ),
                  ],
                ),
              ),
              const Icon(Icons.arrow_forward_rounded, size: 20),
            ],
          ),
        ),
      ],
    );
    return SettingsPanel(
      padding: EdgeInsets.zero,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          DecoratedBox(
            decoration: const BoxDecoration(gradient: niraSummaryGradient),
            child: Padding(
              padding: const EdgeInsets.all(NiraSpace.lg),
              child: Row(
                spacing: NiraSpace.md,
                children: [
                  const DecoratedBox(
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: BorderRadius.all(
                        Radius.circular(niraRadius),
                      ),
                    ),
                    child: Padding(
                      padding: EdgeInsets.all(6),
                      child: QuickActionIcon(QuickActionKind.stock, size: 32),
                    ),
                  ),
                  Expanded(
                    child: Semantics(
                      container: true,
                      headingLevel: 2,
                      child: Text(
                        'Stok kloter',
                        style: niraText(
                          23,
                          color: Colors.white,
                          weight: FontWeight.w700,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
          Padding(padding: const EdgeInsets.all(NiraSpace.lg), child: contents),
        ],
      ),
    );
  }
}

String _kg(Object? value) => value == null ? '—' : '${reportNumber(value)} kg';

Widget _materialStock(
  Object? caneKg,
  Object? juiceMl, {
  required String juiceLabel,
}) => NiraSummaryPair(
  first: NiraSummaryCard('Stok tebu', _kg(caneKg), cane: true),
  second: NiraSummaryCard(
    juiceLabel,
    juiceMl is String ? '${reportNumber(millilitersToLiters(juiceMl))} L' : '—',
    watermarkIcon: Icons.water_drop_outlined,
  ),
);

class _StockMetric extends StatelessWidget {
  const _StockMetric(this.label, this.value);

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: BoxDecoration(
      color: niraGreen.withValues(alpha: .06),
      borderRadius: BorderRadius.circular(niraRadius),
    ),
    child: Padding(
      padding: const EdgeInsets.all(NiraSpace.md),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        spacing: NiraSpace.xs,
        children: [
          Text(label, style: niraText(NiraType.caption, color: niraLeaf)),
          NiraValue(
            value,
            label: label,
            style: niraText(NiraType.title, weight: FontWeight.w700),
          ),
        ],
      ),
    ),
  );
}

class _StockHeading extends StatelessWidget {
  const _StockHeading(this.title);

  final String title;

  @override
  Widget build(BuildContext context) => Semantics(
    container: true,
    headingLevel: 2,
    child: Text(
      title,
      style: niraText(NiraType.section, weight: FontWeight.w700),
    ),
  );
}

class _StockAmount extends StatelessWidget {
  const _StockAmount(this.label, this.value);

  final String label;
  final Object? value;

  @override
  Widget build(BuildContext context) => Row(
    spacing: NiraSpace.md,
    children: [
      Expanded(flex: 2, child: Text(label, style: niraText(NiraType.body))),
      Expanded(
        child: NiraValue(
          _kg(value),
          label: label,
          alignment: Alignment.centerRight,
          style: niraText(NiraType.body, weight: FontWeight.w700),
        ),
      ),
    ],
  );
}

String _stockDate(Object? value) {
  final date = value is String ? DateTime.tryParse(value)?.toLocal() : null;
  if (date == null) return 'Waktu tidak tersedia';
  return formatDateTime(date);
}

String _movementLabel(Object? kind) => switch (kind) {
  'opening' => 'Saldo awal',
  'production' => 'Hasil produksi',
  'correction' => 'Koreksi produksi',
  'adjustment' => 'Penyesuaian stok',
  'quality' => 'Perubahan kualitas',
  'rework' => 'Masak ulang',
  _ => 'Mutasi stok',
};

class SugarStockPage extends StatefulWidget {
  const SugarStockPage({
    super.key,
    required this.api,
    required this.scope,
    this.synthetic = false,
    this.lot,
    this.reworkBatchId,
  });
  final ReviewApi api;
  final FactoryScope scope;
  final bool synthetic;
  final ({String id, String code})? lot;
  final String? reworkBatchId;
  @override
  State<SugarStockPage> createState() => _SugarStockState();
}

class _SugarStockState extends State<SugarStockPage> {
  late Future<List<Json>> _data = _load();
  int _offset = 0;
  bool _busy = false;
  String? _error;
  List<String> get _base => [...widget.scope.basePath, 'production', 'sugar'];
  bool get _manage => widget.scope.role == 'admin' && !widget.synthetic;
  String get _openingLabel => 'Catat saldo awal pabrik';
  Future<List<Json>> _load() => Future.wait([
    widget.api.sugarStock(
      widget.scope,
      synthetic: widget.synthetic,
      lotId: widget.lot?.id,
    ),
    widget.api.getProduction(
      [..._base, 'history'],
      query: {
        'synthetic': '${widget.synthetic}',
        'limit': '20',
        'offset': '$_offset',
        if (widget.lot case final lot?) 'lotId': lot.id,
      },
    ),
  ]);

  Future<void> _send(List<String> path, Json body) async {
    setState(() => _busy = true);
    try {
      await widget.api.inventoryCommand(widget.scope, path, body);
      _error = null;
    } catch (error) {
      _error = _errorText(error);
    } finally {
      if (mounted) {
        setState(() {
          _busy = false;
          _data = _load();
        });
      }
    }
  }

  String _errorText(Object error) => stockErrorText(error);

  Future<void> _opening(Json state) async {
    final rows = <List<TextEditingController>>[
      List.generate(2, (_) => TextEditingController()),
    ];
    final qualities = <String>['good'];
    final reason = TextEditingController();
    final accepted = await showDialog<bool>(
      context: context,
      builder: (dialog) => StatefulBuilder(
        builder: (dialog, update) => AlertDialog(
          title: const Text('Saldo awal hasil hitung fisik'),
          content: SizedBox(
            width: 420,
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const Text(
                    'Catat stok yang ada sekarang. Riwayat lama tidak dijumlahkan ulang. Asal batch yang belum diketahui akan ditandai.',
                  ),
                  for (final (index, row) in rows.indexed) ...[
                    TextField(
                      controller: row[0],
                      decoration: InputDecoration(
                        labelText: 'Kode grade ${index + 1}',
                      ),
                    ),
                    TextField(
                      controller: row[1],
                      keyboardType: const TextInputType.numberWithOptions(
                        decimal: true,
                      ),
                      decoration: const InputDecoration(
                        labelText: 'Berat fisik (kg)',
                      ),
                    ),
                    DropdownButtonFormField<String>(
                      initialValue: qualities[index],
                      items: const [
                        DropdownMenuItem(
                          value: 'good',
                          child: Text('Gula baik'),
                        ),
                        DropdownMenuItem(
                          value: 'failed',
                          child: Text('Gula gagal'),
                        ),
                      ],
                      onChanged: (v) => qualities[index] = v!,
                    ),
                  ],
                  TextButton(
                    onPressed: rows.length >= 100
                        ? null
                        : () => update(() {
                            rows.add(
                              List.generate(2, (_) => TextEditingController()),
                            );
                            qualities.add('good');
                          }),
                    child: const Text('Tambah sumber stok'),
                  ),
                  TextField(
                    controller: reason,
                    decoration: const InputDecoration(
                      labelText: 'Alasan / catatan hitung fisik',
                    ),
                  ),
                ],
              ),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialog, false),
              child: const Text('Batal'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(dialog, true),
              child: Text(_openingLabel),
            ),
          ],
        ),
      ),
    );
    if (accepted == true && mounted) {
      await _send(
        [..._base, 'opening'],
        {
          'version': state['version'],
          'synthetic': widget.synthetic,
          'reason': reason.text,
          'items': [
            for (final (index, row) in rows.indexed)
              {
                'gradeCode': row[0].text,
                'quality': qualities[index],
                'weightKg': row[1].text.replaceAll(',', '.'),
              },
          ],
        },
      );
    }
    for (final c in [...rows.expand((r) => r), reason]) {
      c.dispose();
    }
  }

  Future<void> _change(Json state, Json source, String action) async {
    final amount = TextEditingController(), reason = TextEditingController();
    var direction = 'add';
    final accepted = await showDialog<bool>(
      context: context,
      builder: (dialog) => StatefulBuilder(
        builder: (dialog, update) => AlertDialog(
          title: Text(
            action == 'rework'
                ? 'Pesan gula untuk rework'
                : action == 'quality'
                ? 'Ubah kualitas stok'
                : 'Penyesuaian stok',
          ),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                '${source['gradeCode']} · ${source['quality']} · Tersedia ${source['availableKg']} kg',
              ),
              TextField(
                controller: amount,
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                decoration: const InputDecoration(labelText: 'Berat (kg)'),
              ),
              if (action == 'adjustments')
                DropdownButtonFormField<String>(
                  initialValue: direction,
                  items: const [
                    DropdownMenuItem(value: 'add', child: Text('Tambah')),
                    DropdownMenuItem(value: 'subtract', child: Text('Kurangi')),
                  ],
                  onChanged: (v) => update(() => direction = v!),
                ),
              if (action == 'quality')
                Text(
                  source['quality'] == 'good'
                      ? 'Pindahkan ke gula gagal'
                      : 'Pindahkan ke gula baik',
                ),
              TextField(
                controller: reason,
                decoration: const InputDecoration(labelText: 'Alasan'),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialog, false),
              child: const Text('Batal'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(dialog, true),
              child: const Text('Simpan'),
            ),
          ],
        ),
      ),
    );
    if (accepted == true && mounted) {
      await _send(
        action == 'rework'
            ? [
                ...widget.scope.basePath,
                'production',
                'batches',
                widget.reworkBatchId!,
                'rework-inputs',
              ]
            : [..._base, action],
        {
          'version': state['version'],
          'synthetic': widget.synthetic,
          'reason': reason.text,
          'sourceId': source['id'],
          'weightKg': amount.text.replaceAll(',', '.'),
          if (action == 'adjustments') 'direction': direction,
          if (action == 'quality')
            'quality': source['quality'] == 'good' ? 'failed' : 'good',
        },
      );
    }
    amount.dispose();
    reason.dispose();
  }

  @override
  Widget build(BuildContext context) => NiraPageScaffold(
    title: Text(
      widget.reworkBatchId != null
          ? 'Gula sumber rework'
          : widget.lot == null
          ? 'Stok pabrik'
          : 'Stok gula dan riwayat',
    ),
    body: FutureBuilder<List<Json>>(
      future: _data,
      builder: (context, snapshot) {
        if (!snapshot.hasData) {
          return Center(
            child: snapshot.hasError
                ? Padding(
                    padding: EdgeInsets.symmetric(
                      horizontal: niraPageInset(context),
                    ),
                    child: SettingsLoadError(
                      accessDenied: switch (snapshot.error) {
                        ReviewApiError(status: 403) => true,
                        _ => false,
                      },
                      message: _errorText(snapshot.error!),
                      onRetry: () => setState(() => _data = _load()),
                    ),
                  )
                : const NiraLoading(label: 'Memuat stok gula…'),
          );
        }
        final [state, history] = snapshot.requireData;
        final pending = widget.api.pendingInventory(widget.scope);
        final canEdit = _manage && !_busy && pending == null;
        final active = state['active'] == true;
        final totals = state['totals'] as Json?;
        final movements = (history['items'] as List).cast<Json>();
        final hasMore = history['hasMore'] as bool? ?? movements.length >= 20;
        final loading = snapshot.connectionState == ConnectionState.waiting;
        final lot = widget.lot;
        final sources = (state['sources'] as List).cast<Json>().where(
          (s) => lot == null || s['originLotId'] == lot.id,
        );
        return ListView(
          padding: EdgeInsets.fromLTRB(
            niraPageInset(context),
            NiraSpace.md,
            niraPageInset(context),
            NiraSpace.xl,
          ),
          children: [
            SettingsPanel(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                spacing: NiraSpace.md,
                children: [
                  SettingsInfoRow(
                    icon: Icons.factory_outlined,
                    title: widget.scope.factoryName,
                    description: active
                        ? 'Stok aktif sejak ${_stockDate(state['activatedAt'])}'
                        : 'Saldo awal gula belum dicatat.',
                  ),
                  if (lot != null || widget.synthetic)
                    Text(
                      [
                        if (lot != null) 'Kloter ${lot.code}',
                        if (widget.synthetic) 'Data sintetis',
                      ].join(' · '),
                      style: niraText(NiraType.body, weight: FontWeight.w600),
                    ),
                  const Divider(height: 1, color: niraLine),
                  Text(
                    state['limitation'] as String,
                    style: niraText(NiraType.body, color: niraLeaf),
                  ),
                ],
              ),
            ),
            if (lot == null && totals != null) ...[
              const SizedBox(height: NiraSpace.lg),
              if (widget.reworkBatchId == null) ...[
                _materialStock(
                  totals['caneKg'],
                  totals['juiceOnHandMl'],
                  juiceLabel: 'Stok fisik nira',
                ),
                const SizedBox(height: NiraSpace.lg),
              ],
              const _StockHeading('Ringkasan seluruh pabrik'),
              const SizedBox(height: NiraSpace.sm),
              SettingsPanel(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  spacing: NiraSpace.md,
                  children: [
                    if (active)
                      Text(
                        'Sejak aktivasi stok gula',
                        style: niraText(NiraType.body, color: niraLeaf),
                      ),
                    _StockAmount(
                      'Hasil produksi bruto',
                      totals['grossWeightKg'],
                    ),
                    _StockAmount(
                      'Gula lama terpakai',
                      totals['reusedWeightKg'],
                    ),
                    const Divider(height: 1, color: niraLine),
                    _StockAmount('Tambahan bersih', totals['netAdditionalKg']),
                    Align(
                      alignment: Alignment.centerLeft,
                      child: Text(
                        'Tambahan bersih berasal dari produksi dan rework.',
                        style: niraText(NiraType.caption, color: niraLeaf),
                      ),
                    ),
                  ],
                ),
              ),
            ],
            if (_error != null) ...[
              const SizedBox(height: NiraSpace.lg),
              SettingsMessage(
                icon: Icons.info_outline,
                message: _error!,
                pending: true,
              ),
            ],
            if (pending != null && lot == null) ...[
              const SizedBox(height: NiraSpace.lg),
              SettingsMessage(
                icon: Icons.schedule_outlined,
                title: 'Permintaan belum terkonfirmasi',
                message:
                    '${(pending['body'] as Json)['reason']}\nID permintaan ${(pending['body'] as Json)['requestId']}',
                pending: true,
              ),
              const SizedBox(height: NiraSpace.md),
              FilledButton(
                onPressed: _busy
                    ? null
                    : () => _send(
                        (pending['path'] as List).cast<String>(),
                        pending['body'] as Json,
                      ),
                child: const Text('Coba lagi permintaan yang sama'),
              ),
            ],
            if (pending != null && lot != null) ...[
              const SizedBox(height: NiraSpace.lg),
              const SettingsMessage(
                icon: Icons.schedule_outlined,
                message: 'Perubahan stok menunggu konfirmasi di Stok pabrik.',
              ),
            ],
            if (!active && canEdit && lot == null) ...[
              const SizedBox(height: NiraSpace.lg),
              FilledButton.icon(
                onPressed: () => _opening(state),
                icon: const Icon(Icons.add),
                label: Text(_openingLabel),
              ),
            ],
            if (lot != null || active || sources.isNotEmpty) ...[
              const SizedBox(height: NiraSpace.xl),
              _StockHeading(
                lot == null ? 'Sumber gula' : 'Sumber gula kloter ${lot.code}',
              ),
              const SizedBox(height: NiraSpace.sm),
              if (sources.isEmpty)
                SettingsMessage(
                  icon: Icons.inventory_2_outlined,
                  message: lot == null
                      ? 'Belum ada sumber gula untuk ditampilkan.'
                      : 'Belum ada sumber gula tercatat untuk kloter ini.',
                ),
              for (final source in sources) ...[
                SettingsPanel(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    spacing: NiraSpace.md,
                    children: [
                      SettingsInfoRow(
                        icon: Icons.inventory_2_outlined,
                        title:
                            '${source['gradeCode']} · ${source['quality'] == 'good' ? 'Gula baik' : 'Gula gagal'}',
                        description:
                            'Asal: ${source['lotCode'] ?? source['originLotId'] ?? 'Belum diketahui (saldo awal)'}',
                      ),
                      const Divider(height: 1, color: niraLine),
                      _StockAmount('Tersedia', source['availableKg']),
                      _StockAmount('Saldo', source['onHandKg']),
                      _StockAmount('Dipesan', source['reservedKg']),
                      if (source['batchId'] != null)
                        TextButton(
                          onPressed: () => Navigator.of(context).push<void>(
                            MaterialPageRoute(
                              builder: (_) => BatchTracePage(
                                api: widget.api,
                                scope: widget.scope,
                                batchId: source['batchId'] as String,
                              ),
                            ),
                          ),
                          child: const Text('Telusuri batch sumber'),
                        ),
                      if (canEdit)
                        Wrap(
                          spacing: NiraSpace.sm,
                          runSpacing: NiraSpace.sm,
                          children: [
                            if (widget.reworkBatchId != null)
                              TextButton(
                                onPressed: () =>
                                    _change(state, source, 'rework'),
                                child: const Text('Pesan untuk rework'),
                              )
                            else ...[
                              TextButton(
                                onPressed: () =>
                                    _change(state, source, 'adjustments'),
                                child: const Text('Sesuaikan stok'),
                              ),
                              TextButton(
                                onPressed: () =>
                                    _change(state, source, 'quality'),
                                child: const Text('Ubah kualitas'),
                              ),
                            ],
                          ],
                        ),
                    ],
                  ),
                ),
                const SizedBox(height: NiraSpace.md),
              ],
            ],
            const SizedBox(height: NiraSpace.xl),
            _StockHeading(
              lot == null ? 'Riwayat seluruh pabrik' : 'Riwayat gula kloter',
            ),
            const SizedBox(height: NiraSpace.sm),
            if (movements.isEmpty)
              SettingsMessage(
                icon: Icons.history,
                message: lot == null
                    ? 'Belum ada mutasi stok untuk ditampilkan.'
                    : 'Belum ada mutasi gula untuk kloter ini.',
              ),
            for (final row in movements) ...[
              SettingsPanel(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  spacing: NiraSpace.sm,
                  children: [
                    _StockAmount(
                      _movementLabel(row['kind']),
                      row['quantityDeltaKg'],
                    ),
                    Text(
                      'Grade ${row['gradeCode']} · ${_stockDate(row['createdAt'])}',
                      style: niraText(NiraType.body, color: niraLeaf),
                    ),
                    Text(
                      row['reason'] as String,
                      style: niraText(NiraType.body),
                    ),
                    Text(
                      'ID akun ${row['actorId']}',
                      style: niraText(NiraType.caption, color: niraLeaf),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: NiraSpace.sm),
            ],
            if (_offset > 0 || hasMore)
              Wrap(
                spacing: NiraSpace.sm,
                runSpacing: NiraSpace.sm,
                children: [
                  TextButton(
                    onPressed: _offset == 0 || loading
                        ? null
                        : () => setState(() {
                            _offset -= 20;
                            _data = _load();
                          }),
                    child: const Text('Sebelumnya'),
                  ),
                  TextButton(
                    onPressed: !hasMore || loading
                        ? null
                        : () => setState(() {
                            _offset += 20;
                            _data = _load();
                          }),
                    child: const Text('Berikutnya'),
                  ),
                ],
              ),
            if (_busy || loading) const LinearProgressIndicator(),
          ],
        );
      },
    ),
  );
}
