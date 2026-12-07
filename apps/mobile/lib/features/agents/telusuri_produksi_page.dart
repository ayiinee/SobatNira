import 'dart:async';

import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../kloter/demo_production.dart';
import '../kloter/juice_volume.dart';
import '../laporan/connected_reports.dart';
import '../pekerjaan/review_api.dart';
import 'agents_backend.dart';
import 'agents_look.dart';
import 'agents_widgets.dart';
import 'tanya_panel.dart';

/// Telusuri Produksi: from cane receipt to batch result for one batch or one kloter.
class TelusuriProduksiPage extends StatefulWidget {
  const TelusuriProduksiPage({
    required this.backend,
    required this.onNavigate,
    this.onOpenBatch,
    this.initialSearch,
    super.key,
  });

  final AgentsBackend backend;
  final ValueChanged<NiraTab> onNavigate;
  final void Function(String batchId, String? code)? onOpenBatch;

  /// A kloter code to look up on open, e.g. from a finding.
  final String? initialSearch;

  @override
  State<TelusuriProduksiPage> createState() => _TelusuriProduksiPageState();
}

class _TelusuriProduksiPageState extends State<TelusuriProduksiPage> {
  final _period = AgentPeriod.lastDays(30);
  bool _batchMode = true;
  final _search = TextEditingController();
  Timer? _debounce;
  Future<List<Json>>? _results;
  List<Json>? _batchRows;

  String? _batchId, _lotId;
  Json? _trace, _lot, _lotUse;
  Object? _error;
  bool _loading = false;
  int _token = 0;

  String? _highlight;
  Set<String> _open = {'contribution', 'result'};
  final _origins = <String, Future<Json>>{};
  final _history = <(String?, Set<String>)>[];

  @override
  void initState() {
    super.initState();
    if (widget.initialSearch case final code? when code.isNotEmpty) {
      _batchMode = false;
      _search.text = code;
    }
    _results = _find(_search.text.trim());
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  Future<List<Json>> _find(String term) async {
    if (_batchMode) {
      // shortcut: batch codes are filtered on the newest page of batches; a server-side batch search would cover older ones.
      _batchRows ??= ((await widget.backend.batches(0))['items'] as List)
          .cast<Json>();
      final q = term.toLowerCase();
      return [
        for (final row in _batchRows!)
          if ('${row['code']}'.toLowerCase().contains(q)) row,
      ];
    }
    return ((await widget.backend.lots(term))['items'] as List).cast<Json>();
  }

  void _searchChanged(String term) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 300), () {
      if (mounted) {
        setState(() {
          _results = _find(term.trim());
        });
      }
    });
  }

  Future<void> _selectBatch(String id) async {
    final token = ++_token;
    setState(() {
      _batchMode = true;
      _batchId = id;
      _lotId = null;
      _loading = true;
      _error = null;
      _highlight = null;
      _history.clear();
      _open = {'contribution', 'result'};
    });
    try {
      final trace = await widget.backend.batchTrace(id);
      if (mounted && token == _token) setState(() => _trace = trace);
    } catch (error) {
      if (mounted && token == _token) setState(() => _error = error);
    } finally {
      if (mounted && token == _token) setState(() => _loading = false);
    }
  }

  Future<void> _selectLot(String id) async {
    final token = ++_token;
    setState(() {
      _batchMode = false;
      _lotId = id;
      _batchId = null;
      _loading = true;
      _error = null;
      _highlight = null;
      _history.clear();
      _open = {'intake', 'milling', 'contribution'};
    });
    try {
      final results = await Future.wait([
        widget.backend.capability('get_lot_traceability', {
          'lotId': id,
          'synthetic': widget.backend.synthetic,
        }),
        widget.backend.capability('get_lot_contribution_summary', {
          'lotId': id,
          'synthetic': widget.backend.synthetic,
        }),
      ]);
      if (mounted && token == _token) {
        setState(() {
          _lot = results[0]['result'] as Json;
          _lotUse = results[1];
        });
      }
    } catch (error) {
      if (mounted && token == _token) setState(() => _error = error);
    } finally {
      if (mounted && token == _token) setState(() => _loading = false);
    }
  }

  Future<Json> _origin(String lotId) => _origins.putIfAbsent(
    lotId,
    () => widget.backend
        .capability('get_lot_traceability', {
          'lotId': lotId,
          'synthetic': widget.backend.synthetic,
        })
        .then((reply) => reply['result'] as Json),
  );

  void _highlightLot(String? lotId, {bool remember = true}) {
    if (remember) _history.add((_highlight, {..._open}));
    setState(() {
      _highlight = lotId;
      if (lotId != null) {
        _open = {..._open, 'intake', 'milling', 'contribution'};
      }
    });
  }

  VoidCallback? _resolveAction(Json action) {
    final args = (action['args'] as Json?) ?? const {};
    switch (action['type']) {
      case 'highlight_lot':
        final lotId = args['lotId'];
        if (_batchMode &&
            lotId is String &&
            _juice.any((row) => row['originLotId'] == lotId)) {
          return () => _highlightLot(lotId);
        }
      case 'open_stage':
        final stage = args['stage'];
        if (stage is! String ||
            !const {
              'intake',
              'milling',
              'contribution',
              'result',
            }.contains(stage)) {
          return null;
        }
        return () {
          _history.add((_highlight, {..._open}));
          setState(() => _open = {..._open, stage});
        };
    }
    return null;
  }

  void _undo() {
    if (_history.isEmpty) return;
    final (highlight, open) = _history.removeLast();
    setState(() {
      _highlight = highlight;
      _open = open;
    });
  }

  List<Json> get _juice => (_trace?['juice'] as List? ?? const []).cast<Json>();

  @override
  Widget build(BuildContext context) {
    final inset = niraPageInset(context);
    final selected = _batchId != null || _lotId != null;
    return AgentPageFrame(
      title: 'Telusuri Produksi',
      mascot: AgentMascot.trace,
      onNavigate: widget.onNavigate,
      body: ListView(
        padding: EdgeInsets.fromLTRB(inset, NiraSpace.sm, inset, NiraSpace.xl),
        children: [
          AgentChips<bool>(
            semanticsLabel: 'Telusuri berdasarkan',
            options: const [(true, 'Batch'), (false, 'Kloter')],
            selected: _batchMode,
            onSelected: (batch) => setState(() {
              _batchMode = batch;
              _batchId = _lotId = null;
              _search.clear();
              _results = _find('');
            }),
          ),
          const SizedBox(height: NiraSpace.sm),
          TextField(
            controller: _search,
            onChanged: _searchChanged,
            decoration: InputDecoration(
              hintText: _batchMode ? 'Cari kode batch' : 'Cari kode kloter',
              prefixIcon: const Icon(Icons.search_rounded, size: 20),
              isDense: true,
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: const BorderSide(color: agentHairline),
              ),
              enabledBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: const BorderSide(color: agentHairline),
              ),
              focusedBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: const BorderSide(color: niraGreen, width: 1.5),
              ),
            ),
          ),
          const SizedBox(height: NiraSpace.lg),
          AnimatedSwitcher(
            duration: agentMotion(context, 240),
            child: selected ? _selection() : _resultList(),
          ),
          if (selected) ...[
            const SizedBox(height: NiraSpace.lg),
            TanyaPanel(
              key: ValueKey('trace-$_batchId-$_lotId'),
              backend: widget.backend,
              page: 'trace',
              requestContext: () => {
                'period': _period.json,
                'selection': {'batchId': ?_batchId, 'lotId': ?_lotId},
              },
              resolveAction: _resolveAction,
              canUndo: _history.isNotEmpty,
              onUndo: _undo,
            ),
          ],
        ],
      ),
    );
  }

  Widget _resultList() => FutureBuilder<List<Json>>(
    key: ValueKey('results-$_batchMode'),
    future: _results,
    builder: (context, snapshot) {
      if (snapshot.hasError) {
        return AgentState.fromError(
          snapshot.error!,
          () => setState(() {
            _results = _find(_search.text.trim());
          }),
        );
      }
      final rows = snapshot.data;
      if (rows == null) return const AgentState.loading(label: 'Mencari…');
      if (rows.isEmpty) {
        final item = _batchMode ? 'batch' : 'kloter';
        return AgentState.empty(
          _search.text.trim().isEmpty
              ? 'Belum ada $item yang tercatat di pabrik ini.'
              : 'Tidak ada $item dengan kode itu.',
        );
      }
      return AgentPanel(
        padding: const EdgeInsets.symmetric(horizontal: NiraSpace.md),
        child: Column(
          children: [
            for (final (i, row) in rows.indexed) ...[
              if (i > 0) const Divider(height: 1, color: agentHairline),
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: Container(
                  width: 40,
                  height: 40,
                  decoration: BoxDecoration(
                    color: agentWash,
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Icon(
                    _batchMode
                        ? Icons.local_fire_department_outlined
                        : Icons.agriculture_outlined,
                    color: niraGreen,
                    size: 20,
                  ),
                ),
                title: Text(
                  _batchMode
                      ? '${row['code']}'
                      : '${row['displayCode'] ?? 'Kloter tanpa kode'}',
                  style: niraText(NiraType.body, weight: FontWeight.w600),
                ),
                subtitle: Text(
                  _batchMode
                      ? '${_date(row['occurred_at'])}, ${reportNumber(row['physical_weight_kg'])} kg'
                      : '${row['supplierName'] ?? 'Pemasok'}, diterima ${_date(row['receivedAt'])}',
                  style: niraText(NiraType.caption, color: niraLeaf),
                ),
                trailing: const Icon(
                  Icons.chevron_right_rounded,
                  color: agentMutedText,
                ),
                onTap: () => _batchMode
                    ? _selectBatch(row['id'] as String)
                    : _selectLot(row['id'] as String),
              ),
            ],
          ],
        ),
      );
    },
  );

  String _date(Object? iso) => switch (DateTime.tryParse('$iso')) {
    final time? => formatDate(time.toLocal(), short: true),
    null => 'tanggal belum tercatat',
  };

  Widget _selection() {
    if (_error case final error?) {
      return AgentState.fromError(
        error,
        () => _batchId != null ? _selectBatch(_batchId!) : _selectLot(_lotId!),
      );
    }
    if (_loading) {
      return const AgentState.loading(label: 'Menyusun jejak produksi…');
    }
    final batch = _batchMode;
    final title = batch
        ? 'Batch ${_trace?['code'] ?? ''}'
        : 'Kloter ${_lot?['code'] ?? 'tanpa kode'}';
    final stages = batch ? _batchStages() : _lotStages();
    final recorded = stages.whereType<_Stage>().where((s) => s.recorded).length;
    return Column(
      key: ValueKey('trail-$_batchId-$_lotId'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AgentPanel(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(batch ? 'Batch' : 'Kloter', style: agentLabel()),
              const SizedBox(height: 2),
              Text(
                title.replaceFirst(RegExp(r'^(Batch|Kloter) '), ''),
                style: agentFigure(NiraType.metric, weight: FontWeight.w600),
              ),
              const SizedBox(height: 4),
              Text(
                '$recorded dari ${stages.length} tahap sudah tercatat',
                style: agentLabel(),
              ),
              const SizedBox(height: NiraSpace.md),
              Wrap(
                spacing: NiraSpace.sm,
                runSpacing: NiraSpace.sm,
                children: [
                  OutlinedButton.icon(
                    onPressed: () => setState(() => _batchId = _lotId = null),
                    style: OutlinedButton.styleFrom(
                      minimumSize: const Size(0, 36),
                      side: const BorderSide(color: agentHairline),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(10),
                      ),
                    ),
                    icon: const Icon(Icons.swap_horiz_rounded, size: 18),
                    label: Text(batch ? 'Ganti batch' : 'Ganti kloter'),
                  ),
                  if (batch && widget.onOpenBatch != null)
                    OutlinedButton.icon(
                      onPressed: () => widget.onOpenBatch!(
                        _batchId!,
                        _trace?['code'] as String?,
                      ),
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size(0, 36),
                        side: const BorderSide(color: agentHairline),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(10),
                        ),
                      ),
                      icon: const Icon(Icons.open_in_new_rounded, size: 18),
                      label: const Text('Detail resmi'),
                    ),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: NiraSpace.lg),
        ...stages,
      ],
    );
  }

  Widget _stage(
    int number,
    String key,
    String title,
    bool recorded,
    Widget child, {
    bool last = false,
  }) => _Stage(
    number: number,
    title: title,
    recorded: recorded,
    open: _open.contains(key),
    emphasis: _highlight != null && key != 'result',
    last: last,
    onToggle: () => setState(
      () => _open = _open.contains(key)
          ? ({..._open}..remove(key))
          : {..._open, key},
    ),
    child: child,
  );

  List<Widget> _batchStages() {
    final juice = _juice;
    final byLot = <String, (String, double)>{};
    for (final row in juice) {
      final id = row['originLotId'] as String;
      final ml = double.tryParse('${row['quantityMl']}') ?? 0;
      byLot[id] = (
        row['lotCode'] as String? ?? id.substring(0, 8),
        (byLot[id]?.$2 ?? 0) + ml,
      );
    }
    final grades = (_trace?['grades'] as List? ?? const []).cast<Json>();
    final origin = _highlight;
    return [
      _stage(
        1,
        'intake',
        'Penerimaan',
        origin != null,
        _originDetail(origin, intake: true),
      ),
      _stage(
        2,
        'milling',
        'Penggilingan',
        origin != null,
        _originDetail(origin, intake: false),
      ),
      _stage(
        3,
        'contribution',
        'Kontribusi nira',
        byLot.isNotEmpty,
        byLot.isEmpty
            ? _missing('Debit nira untuk batch ini belum tercatat.')
            : _Bars(
                rows: [
                  for (final MapEntry(key: id, value: (code, ml))
                      in byLot.entries)
                    (
                      id,
                      'Kloter $code',
                      ml,
                      '${reportNumber(millilitersToLiters(_mlText(ml)))} L',
                    ),
                ],
                selected: origin,
                onSelect: (id) => _highlightLot(id == origin ? null : id),
                caption:
                    'Panjang batang memakai skala liter yang sama. Ketuk kloter untuk menyorot asalnya.',
              ),
      ),
      _stage(
        4,
        'result',
        'Hasil batch',
        grades.isNotEmpty,
        grades.isEmpty
            ? _missing('Hasil batch belum tercatat.')
            : Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      Text(
                        reportNumber(
                          _trace?['physicalWeightKg'] ??
                              _trace?['grossWeightKg'],
                        ),
                        style: agentFigure(32),
                      ),
                      const SizedBox(width: 6),
                      Padding(
                        padding: const EdgeInsets.only(bottom: 4),
                        child: Text('kg gula', style: agentLabel()),
                      ),
                    ],
                  ),
                  const SizedBox(height: NiraSpace.sm),
                  Wrap(
                    spacing: NiraSpace.sm,
                    runSpacing: NiraSpace.sm,
                    children: [
                      for (final g in grades)
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 4,
                          ),
                          decoration: BoxDecoration(
                            color: agentWash,
                            borderRadius: BorderRadius.circular(8),
                          ),
                          child: Text(
                            'Grade ${g['code']} · ${reportNumber(g['weightKg'])} kg',
                            style: agentFigure(
                              NiraType.caption,
                              weight: FontWeight.w600,
                            ),
                          ),
                        ),
                    ],
                  ),
                  const SizedBox(height: NiraSpace.sm),
                  Text(
                    'Kg gula dihitung dari HASIL timbang. Liter di atas menunjukkan asal nira, bukan bagian kg tiap kloter.',
                    style: agentLabel(),
                  ),
                ],
              ),
        last: true,
      ),
    ];
  }

  String _mlText(double ml) =>
      ml == ml.roundToDouble() ? ml.toStringAsFixed(0) : ml.toString();

  Widget _originDetail(String? lotId, {required bool intake}) {
    if (lotId == null) {
      return _missing(
        'Ketuk kloter pada Kontribusi nira untuk melihat ${intake ? 'penerimaannya' : 'penggilingannya'}.',
      );
    }
    return FutureBuilder<Json>(
      future: _origin(lotId),
      builder: (context, snapshot) {
        final lot = snapshot.data;
        if (snapshot.hasError) {
          return _missing('Rincian kloter ini belum dapat dimuat.');
        }
        if (lot == null) {
          return const AgentState.loading(label: 'Memuat kloter…');
        }
        return _recordDetail(lot, intake: intake);
      },
    );
  }

  Widget _recordDetail(Json lot, {required bool intake}) {
    final record = lot[intake ? 'intake' : 'milling'] as Json?;
    if (record == null) return _missing('Belum tercatat.');
    final approved = DateTime.tryParse('${record['approvedAt']}')?.toLocal();
    final document = record['document'] as Json?;
    final amount = intake
        ? (lot['netWeightGrams'] == null
              ? null
              : '${reportNumber(millilitersToLiters('${lot['netWeightGrams']}'))} kg tebu bersih')
        : (lot['juiceProducedLiters'] == null
              ? null
              : '${reportNumber(lot['juiceProducedLiters'])} L nira dihasilkan');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'Kloter ${lot['code'] ?? 'tanpa kode'}',
          style: niraText(NiraType.body, weight: FontWeight.w600),
        ),
        if (amount != null) Text(amount, style: niraText(NiraType.body)),
        if (intake && lot['caneTypeCode'] != null)
          Text(
            'Jenis tebu ${lot['caneTypeCode']}',
            style: niraText(NiraType.caption, color: niraLeaf),
          ),
        Text(
          [
            if (approved != null) 'Disahkan ${formatDateTime(approved)}',
            if (document?['revisionNumber'] != null)
              'nota revisi ${document!['revisionNumber']}',
          ].join(', '),
          style: niraText(NiraType.caption, color: niraLeaf),
        ),
      ],
    );
  }

  List<Widget> _lotStages() {
    final lot = _lot ?? const {};
    final uses = (_lotUse?['result']?['items'] as List? ?? const [])
        .cast<Json>();
    final byBatch = <String, double>{};
    for (final row in uses) {
      byBatch.update(
        row['batchId'] as String,
        (v) => v + (double.tryParse('${row['quantityMl']}') ?? 0),
        ifAbsent: () => double.tryParse('${row['quantityMl']}') ?? 0,
      );
    }
    return [
      _stage(
        1,
        'intake',
        'Penerimaan',
        lot['intake'] != null,
        _recordDetail(lot, intake: true),
      ),
      _stage(
        2,
        'milling',
        'Penggilingan',
        lot['milling'] != null,
        _recordDetail(lot, intake: false),
      ),
      _stage(
        3,
        'contribution',
        'Kontribusi nira',
        byBatch.isNotEmpty,
        byBatch.isEmpty
            ? _missing('Nira kloter ini belum dipakai batch sah.')
            : _Bars(
                rows: [
                  for (final MapEntry(key: id, value: ml) in byBatch.entries)
                    (
                      id,
                      'Batch ${id.length > 8 ? id.substring(0, 8) : id}',
                      ml,
                      '${reportNumber(millilitersToLiters(_mlText(ml)))} L',
                    ),
                ],
                selected: null,
                onSelect: _selectBatch,
                caption: 'Ketuk batch untuk menelusuri hasilnya.',
              ),
      ),
      _stage(
        4,
        'result',
        'Hasil batch',
        false,
        _missing('Pilih batch pada Kontribusi nira untuk melihat hasilnya.'),
        last: true,
      ),
    ];
  }

  Widget _missing(String text) => Text(text, style: agentLabel());
}

/// One step of the vertical trail; opens in place.
class _Stage extends StatelessWidget {
  const _Stage({
    required this.number,
    required this.title,
    required this.recorded,
    required this.open,
    required this.emphasis,
    required this.last,
    required this.onToggle,
    required this.child,
  });

  final int number;
  final String title;
  final bool recorded, open, emphasis, last;
  final VoidCallback onToggle;
  final Widget child;

  @override
  Widget build(BuildContext context) => IntrinsicHeight(
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SizedBox(
          width: 30,
          child: Column(
            children: [
              AnimatedContainer(
                duration: agentMotion(context, 220),
                width: 26,
                height: 26,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: recorded ? niraGreen : Colors.white,
                  border: Border.all(
                    color: recorded ? niraGreen : agentHairline,
                    width: 1.5,
                  ),
                ),
                child: recorded
                    ? const Icon(
                        Icons.check_rounded,
                        size: 16,
                        color: Colors.white,
                      )
                    : Text(
                        '$number',
                        style: niraText(
                          NiraType.caption,
                          weight: FontWeight.w600,
                          color: agentMutedText,
                        ),
                      ),
              ),
              if (!last)
                Expanded(
                  child: AnimatedContainer(
                    duration: agentMotion(context, 300),
                    width: emphasis ? 3 : 1.5,
                    color: emphasis ? niraGold : agentHairline,
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(width: NiraSpace.md),
        Expanded(
          child: Padding(
            padding: const EdgeInsets.only(bottom: NiraSpace.lg),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                InkWell(
                  onTap: onToggle,
                  borderRadius: BorderRadius.circular(niraRadius),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            title,
                            style: niraText(
                              NiraType.section,
                              weight: FontWeight.w600,
                            ),
                          ),
                        ),
                        Padding(
                          padding: const EdgeInsets.only(right: 4),
                          child: Text(
                            recorded ? 'Tercatat' : 'Belum tercatat',
                            style: agentLabel(
                              color: recorded ? agentGood : agentMutedText,
                            ),
                          ),
                        ),
                        AnimatedRotation(
                          turns: open ? .5 : 0,
                          duration: agentMotion(context, 220),
                          child: const Icon(
                            Icons.expand_more_rounded,
                            color: niraLeaf,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                AnimatedSize(
                  duration: agentMotion(context, 260),
                  curve: Curves.easeOutCubic,
                  alignment: Alignment.topCenter,
                  child: open
                      ? Padding(
                          padding: const EdgeInsets.only(top: NiraSpace.sm),
                          child: AgentPanel(
                            padding: const EdgeInsets.all(14),
                            child: child,
                          ),
                        )
                      : const SizedBox(width: double.infinity),
                ),
              ],
            ),
          ),
        ),
      ],
    ),
  );
}

/// Horizontal bars on one shared scale; the selected bar stays green, the rest fade back.
class _Bars extends StatelessWidget {
  const _Bars({
    required this.rows,
    required this.selected,
    required this.onSelect,
    required this.caption,
  });

  final List<(String id, String label, double value, String text)> rows;
  final String? selected;
  final ValueChanged<String> onSelect;
  final String caption;

  @override
  Widget build(BuildContext context) {
    final max = rows.fold<double>(0, (m, r) => r.$3 > m ? r.$3 : m);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (final (id, label, value, text) in rows)
          Semantics(
            button: true,
            selected: id == selected,
            label: '$label, $text',
            excludeSemantics: true,
            child: InkWell(
              onTap: () => onSelect(id),
              borderRadius: BorderRadius.circular(niraRadius),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            label,
                            style: niraText(
                              NiraType.body,
                              weight: id == selected
                                  ? FontWeight.w600
                                  : FontWeight.w500,
                            ),
                          ),
                        ),
                        Text(
                          text,
                          style: agentFigure(
                            NiraType.body,
                            weight: FontWeight.w600,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    LayoutBuilder(
                      builder: (context, constraints) => Stack(
                        children: [
                          Container(
                            height: 8,
                            decoration: BoxDecoration(
                              color: agentWash,
                              borderRadius: BorderRadius.circular(4),
                            ),
                          ),
                          TweenAnimationBuilder<double>(
                            tween: Tween(
                              begin: 0,
                              end: max == 0 ? 0 : value / max,
                            ),
                            duration: agentMotion(context, 600),
                            curve: Curves.easeOutCubic,
                            builder: (context, fraction, _) =>
                                AnimatedContainer(
                                  duration: agentMotion(context, 240),
                                  height: 8,
                                  width: constraints.maxWidth * fraction,
                                  decoration: BoxDecoration(
                                    color: id == selected
                                        ? niraGold
                                        : niraGreen.withValues(
                                            alpha: selected == null ? .6 : .2,
                                          ),
                                    borderRadius: BorderRadius.circular(4),
                                  ),
                                ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        const SizedBox(height: NiraSpace.xs),
        Text(caption, style: agentLabel()),
      ],
    );
  }
}
