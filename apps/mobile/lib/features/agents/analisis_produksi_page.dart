import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../kloter/demo_production.dart';
import '../laporan/connected_reports.dart';
import '../pekerjaan/review_api.dart';
import 'agents_backend.dart';
import 'agents_widgets.dart';
import 'tanya_panel.dart';

enum ChartMode { single, dual, delta }

typedef _View = ({bool compare, ChartMode mode, String? grade});

/// Analisis Produksi: what changed between two periods and which grades made the change.
class AnalisisProduksiPage extends StatefulWidget {
  const AnalisisProduksiPage({
    required this.backend,
    required this.onNavigate,
    this.onOpenReport,
    super.key,
  });

  final AgentsBackend backend;
  final ValueChanged<NiraTab> onNavigate;
  final ValueChanged<AgentPeriod>? onOpenReport;

  @override
  State<AnalisisProduksiPage> createState() => _AnalisisProduksiPageState();
}

class _AnalisisProduksiPageState extends State<AnalisisProduksiPage> {
  AgentPeriod _period = AgentPeriod.lastDays(7);
  _View _view = (compare: false, mode: ChartMode.single, grade: null);
  final _history = <_View>[];
  Future<Json>? _data;
  int _version = 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  void _load() =>
      _data = widget.backend.capability('compare_production_periods', {
        'first': _period.previous.json,
        'second': _period.json,
        'synthetic': widget.backend.synthetic,
      });

  void _setView(_View next, {bool remember = true}) {
    if (next == _view) return;
    if (remember) _history.add(_view);
    setState(() => _view = next);
  }

  VoidCallback? _resolveAction(Json action) {
    final args = (action['args'] as Json?) ?? const {};
    switch (action['type']) {
      case 'compare_periods':
        // The answer may use periods named in the question; the chart only draws the screen's pair.
        if (!mapEquals(args['first'] as Map?, _period.previous.json) ||
            !mapEquals(args['second'] as Map?, _period.json)) {
          return null;
        }
        return () =>
            _setView((compare: true, mode: ChartMode.dual, grade: _view.grade));
      case 'filter_grade':
        return () => _setView((
          compare: _view.compare,
          mode: _view.mode,
          grade: args['grade'] as String?,
        ));
    }
    return null;
  }

  void _undo() {
    if (_history.isEmpty) return;
    setState(() => _view = _history.removeLast());
  }

  @override
  Widget build(BuildContext context) {
    final inset = niraPageInset(context);
    return AgentPageFrame(
      title: 'Analisis Produksi',
      mascot: AgentMascot.analysis,
      onNavigate: widget.onNavigate,
      body: ListView(
        padding: EdgeInsets.fromLTRB(inset, NiraSpace.sm, inset, NiraSpace.xl),
        children: [
          AgentPeriodBar(
            value: _period,
            onChanged: (p) => setState(() {
              _period = p;
              _history.clear();
              _view = (compare: _view.compare, mode: _view.mode, grade: null);
              _version++;
              _load();
            }),
          ),
          const SizedBox(height: NiraSpace.md),
          FutureBuilder<Json>(
            future: _data,
            builder: (context, snapshot) {
              if (snapshot.hasError) {
                return AgentState.fromError(
                  snapshot.error!,
                  () => setState(_load),
                );
              }
              final reply = snapshot.data;
              if (reply == null) {
                return const AgentState.loading(label: 'Menghitung produksi…');
              }
              return _content(reply);
            },
          ),
          const SizedBox(height: NiraSpace.lg),
          TanyaPanel(
            key: ValueKey('analysis-$_version'),
            backend: widget.backend,
            page: 'analysis',
            requestContext: () => {
              'period': _period.json,
              if (_view.compare) 'compare': _period.previous.json,
              if (_view.grade case final grade?) 'selection': {'grade': grade},
            },
            resolveAction: _resolveAction,
            canUndo: _history.isNotEmpty,
            onUndo: _undo,
          ),
          if (widget.onOpenReport != null) ...[
            const SizedBox(height: NiraSpace.md),
            OutlinedButton.icon(
              onPressed: () => widget.onOpenReport!(_period),
              icon: const Icon(Icons.description_outlined),
              label: const Text('Buat laporan periode ini'),
            ),
          ],
        ],
      ),
    );
  }

  Widget _content(Json reply) {
    final result = reply['result'] as Json;
    final now = result['second'] as Json, before = result['first'] as Json;
    final sugar = double.tryParse('${now['totals']?['finalSugarKg']}') ?? 0;
    final base = double.tryParse('${before['totals']?['finalSugarKg']}') ?? 0;
    final rows = gradeRows(
      (now['grades'] as List).cast<Json>(),
      (before['grades'] as List).cast<Json>(),
    );
    if (reply['data_status'] == 'no_data') {
      return const AgentState.empty(
        'Belum ada produksi resmi pada kedua periode. Pilih periode lain.',
      );
    }
    final mode = _view.compare ? _view.mode : ChartMode.single;
    final limits = [
      for (final code in reply['limitations'] as List? ?? const [])
        if (code == 'margin_has_business_scope_limits')
          'Margin masih sementara untuk kloter yang belum ditutup.',
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _SugarCard(
          sugar: sugar,
          base: base,
          compare: _view.compare,
          period: _period,
        ),
        const SizedBox(height: NiraSpace.md),
        Row(
          children: [
            Expanded(
              child: Text(
                'Distribusi grade',
                style: niraText(NiraType.section, weight: FontWeight.w700),
              ),
            ),
            Text(
              'Bandingkan',
              style: niraText(NiraType.caption, color: niraLeaf),
            ),
            Switch(
              value: _view.compare,
              onChanged: (on) => _setView((
                compare: on,
                mode: on ? ChartMode.dual : ChartMode.single,
                grade: _view.grade,
              )),
            ),
          ],
        ),
        AnimatedSize(
          duration: agentMotion(context, 220),
          child: _view.compare
              ? Padding(
                  padding: const EdgeInsets.only(bottom: NiraSpace.sm),
                  child: AgentChips<ChartMode>(
                    semanticsLabel: 'Tampilan perbandingan',
                    options: const [
                      (ChartMode.dual, 'Dua periode'),
                      (ChartMode.delta, 'Selisih'),
                    ],
                    selected: _view.mode,
                    onSelected: (m) =>
                        _setView((compare: true, mode: m, grade: _view.grade)),
                  ),
                )
              : const SizedBox(width: double.infinity),
        ),
        GradeChart(
          rows: rows,
          mode: mode,
          selected: _view.grade,
          onSelect: (code) => _setView((
            compare: _view.compare,
            mode: _view.mode,
            grade: code == _view.grade ? null : code,
          )),
        ),
        const SizedBox(height: NiraSpace.sm),
        _Legend(mode: mode),
        const SizedBox(height: NiraSpace.md),
        _GradeTable(rows: rows, compare: _view.compare, selected: _view.grade),
        if (limits.isNotEmpty) ...[
          const SizedBox(height: NiraSpace.md),
          AgentNotice(limits),
        ],
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton.icon(
            onPressed: () => showAgentSources(
              context,
              sources: reply['sources'] as List? ?? const [],
            ),
            icon: const Icon(Icons.fact_check_outlined, size: 18),
            label: const Text('Lihat sumber'),
          ),
        ),
        AnimatedSwitcher(
          duration: agentMotion(context, 240),
          child: _view.grade == null
              ? const SizedBox.shrink()
              : _GradeBatches(
                  key: ValueKey('${_view.grade}-$_version'),
                  backend: widget.backend,
                  period: _period,
                  grade: _view.grade!,
                ),
        ),
      ],
    );
  }
}

/// One grade across both periods; a grade absent from an official period produced 0 kg there.
typedef GradeRow = ({String code, double now, double before});

List<GradeRow> gradeRows(List<Json> now, List<Json> before) {
  double weight(List<Json> rows, String code) =>
      double.tryParse(
        '${rows.where((g) => g['code'] == code).firstOrNull?['weightKg']}',
      ) ??
      0;
  final codes = {
    ...now.map((g) => g['code'] as String),
    ...before.map((g) => g['code'] as String),
  }.toList()..sort();
  return [
    for (final code in codes)
      (code: code, now: weight(now, code), before: weight(before, code)),
  ];
}

String _kg(double value) => reportNumber(
  value == value.roundToDouble()
      ? value.toStringAsFixed(0)
      : value.toStringAsFixed(2),
);
String _signedKg(double value) =>
    '${value > 0
        ? '+'
        : value < 0
        ? '−'
        : ''}${_kg(value.abs())}';

class _SugarCard extends StatelessWidget {
  const _SugarCard({
    required this.sugar,
    required this.base,
    required this.compare,
    required this.period,
  });

  final double sugar, base;
  final bool compare;
  final AgentPeriod period;

  @override
  Widget build(BuildContext context) {
    final delta = sugar - base;
    final percent = base == 0 ? null : delta / base * 100;
    return Container(
      padding: const EdgeInsets.all(NiraSpace.lg),
      decoration: BoxDecoration(
        color: niraGreen,
        borderRadius: BorderRadius.circular(niraRadius),
        boxShadow: const [niraShadow],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Gula final, ${period.label.toLowerCase()}',
            style: niraText(NiraType.body, color: Colors.white),
          ),
          const SizedBox(height: NiraSpace.xs),
          TweenAnimationBuilder<double>(
            tween: Tween(begin: 0, end: sugar),
            duration: agentMotion(context, 700),
            curve: Curves.easeOutCubic,
            builder: (context, value, _) => Text(
              '${_kg(value)} kg',
              style: niraText(
                NiraType.hero,
                color: niraYellow,
                weight: FontWeight.w700,
              ),
            ),
          ),
          AnimatedSize(
            duration: agentMotion(context, 240),
            child: compare
                ? Padding(
                    padding: const EdgeInsets.only(top: NiraSpace.xs),
                    child: Text(
                      '${_signedKg(delta)} kg dibanding ${_kg(base)} kg periode sebelumnya'
                      '${percent == null ? ', persentase tidak tersedia karena pembanding 0 kg' : ' (${percent >= 0 ? '+' : '−'}${percent.abs().toStringAsFixed(1).replaceAll('.', ',')}%)'}',
                      style: niraText(NiraType.body, color: Colors.white),
                    ),
                  )
                : const SizedBox(width: double.infinity),
          ),
        ],
      ),
    );
  }
}

class _Legend extends StatelessWidget {
  const _Legend({required this.mode});

  final ChartMode mode;

  @override
  Widget build(BuildContext context) {
    Widget dot(Color color, String label) => Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 12,
          height: 12,
          decoration: BoxDecoration(
            color: color,
            borderRadius: BorderRadius.circular(3),
          ),
        ),
        const SizedBox(width: 6),
        Text(label, style: niraText(NiraType.caption, color: niraLeaf)),
      ],
    );
    return Wrap(
      spacing: NiraSpace.lg,
      children: switch (mode) {
        ChartMode.single => [dot(niraGreen, 'Periode ini')],
        ChartMode.dual => [
          dot(_previousColor, 'Periode sebelumnya'),
          dot(niraGreen, 'Periode ini'),
        ],
        ChartMode.delta => [dot(niraGreen, 'Naik'), dot(niraOchre, 'Turun')],
      },
    );
  }
}

const _previousColor = Color(0xFFB9CDBF);

/// Grade bars that morph between one period, two periods and the change from zero.
class GradeChart extends StatefulWidget {
  const GradeChart({
    required this.rows,
    required this.mode,
    required this.onSelect,
    this.selected,
    super.key,
  });

  final List<GradeRow> rows;
  final ChartMode mode;
  final String? selected;
  final ValueChanged<String> onSelect;

  @override
  State<GradeChart> createState() => _GradeChartState();
}

class _GradeChartState extends State<GradeChart>
    with SingleTickerProviderStateMixin {
  late final _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 650),
    value: 0,
  );
  late ChartMode _from = widget.mode;
  bool _grow = true;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _run());
  }

  @override
  void didUpdateWidget(GradeChart old) {
    super.didUpdateWidget(old);
    // A selection change only repaints; new data grows in, a new mode morphs from the old one.
    final newData = !listEquals(old.rows, widget.rows);
    if (old.mode != widget.mode || newData) {
      _from = old.mode;
      _grow = newData;
      _run();
    }
  }

  void _run() {
    if (!mounted) return;
    if (MediaQuery.disableAnimationsOf(context)) {
      _controller.value = 1;
    } else {
      _controller.forward(from: 0);
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final rows = widget.rows;
    final summary = rows
        .map(
          (r) =>
              'Grade ${r.code} ${_kg(r.now)} kg${widget.mode == ChartMode.single ? '' : ', sebelumnya ${_kg(r.before)} kg'}',
        )
        .join('; ');
    return Semantics(
      label: 'Grafik distribusi grade. $summary',
      child: LayoutBuilder(
        builder: (context, constraints) => GestureDetector(
          onTapUp: (details) {
            if (rows.isEmpty) return;
            final slot = constraints.maxWidth / rows.length;
            final index = (details.localPosition.dx / slot).floor().clamp(
              0,
              rows.length - 1,
            );
            widget.onSelect(rows[index].code);
          },
          child: AnimatedBuilder(
            animation: _controller,
            builder: (context, _) => CustomPaint(
              size: Size(constraints.maxWidth, 220),
              painter: _ChartPainter(
                rows: rows,
                grow: _grow,
                from: _from,
                to: widget.mode,
                t: Curves.easeInOutCubic.transform(_controller.value),
                selected: widget.selected,
                scaler: MediaQuery.textScalerOf(context),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _ChartPainter extends CustomPainter {
  _ChartPainter({
    required this.rows,
    required this.grow,
    required this.from,
    required this.to,
    required this.t,
    required this.selected,
    required this.scaler,
  });

  final List<GradeRow> rows;
  final bool grow;
  final ChartMode from, to;
  final double t;
  final String? selected;
  final TextScaler scaler;

  static const _top = 22.0, _bottom = 26.0;

  /// Rectangles for (previous, current) bars of every grade in one mode.
  (List<(Rect, Rect)>, double zero) _layout(Size size, ChartMode mode) {
    final plot = size.height - _top - _bottom;
    final slot = rows.isEmpty ? size.width : size.width / rows.length;
    final barWidth = math.min(34.0, slot * .42);
    double zero = _top + plot;
    double scale;
    if (mode == ChartMode.delta) {
      final deltas = rows.map((r) => r.now - r.before);
      final up = math.max(0.0, deltas.fold<double>(0, math.max));
      final down = math.max(0.0, -deltas.fold<double>(0, math.min));
      final span = up + down == 0 ? 1.0 : up + down;
      zero = _top + plot * (up / span);
      scale = plot / span;
    } else {
      final peak = rows.fold<double>(
        0,
        (m, r) =>
            math.max(m, math.max(r.now, mode == ChartMode.dual ? r.before : 0)),
      );
      scale = peak == 0 ? 0 : plot / peak;
    }
    final rects = <(Rect, Rect)>[];
    for (final (i, row) in rows.indexed) {
      final center = slot * (i + .5);
      switch (mode) {
        case ChartMode.single:
          final h = row.now * scale;
          final cur = Rect.fromLTWH(
            center - barWidth / 2,
            zero - h,
            barWidth,
            h,
          );
          rects.add((Rect.fromLTWH(center, zero, 0, 0), cur));
        case ChartMode.dual:
          final w = barWidth * .5;
          rects.add((
            Rect.fromLTWH(
              center - w - 2,
              zero - row.before * scale,
              w,
              row.before * scale,
            ),
            Rect.fromLTWH(
              center + 2,
              zero - row.now * scale,
              w,
              row.now * scale,
            ),
          ));
        case ChartMode.delta:
          final d = (row.now - row.before) * scale;
          rects.add((
            Rect.fromLTWH(center, zero, 0, 0),
            Rect.fromLTRB(
              center - barWidth / 2,
              math.min(zero, zero - d),
              center + barWidth / 2,
              math.max(zero, zero - d),
            ),
          ));
      }
    }
    return (rects, zero);
  }

  void _label(
    Canvas canvas,
    String text,
    Offset anchor,
    Color color,
    double opacity, {
    bool bold = false,
  }) {
    if (opacity <= 0) return;
    final painter = TextPainter(
      text: TextSpan(
        text: text,
        style: niraText(
          11,
          color: color.withValues(alpha: opacity),
          weight: bold ? FontWeight.w700 : FontWeight.w500,
        ),
      ),
      textDirection: TextDirection.ltr,
      textScaler: scaler,
    )..layout();
    painter.paint(
      canvas,
      anchor - Offset(painter.width / 2, painter.height / 2),
    );
    painter.dispose();
  }

  @override
  void paint(Canvas canvas, Size size) {
    final (b, zeroB) = _layout(size, to);
    var (a, zeroA) = _layout(size, from);
    if (grow) {
      // New data rises from the zero line of the target view.
      a = [
        for (final (p, c) in b)
          (
            Rect.fromLTWH(p.center.dx, zeroB, p.width, 0),
            Rect.fromLTWH(c.left, zeroB, c.width, 0),
          ),
      ];
      zeroA = zeroB;
    }
    final zero = zeroA + (zeroB - zeroA) * t;
    final double deltaWeight =
        (from == ChartMode.delta && !grow ? 1 - t : 0.0) +
        (to == ChartMode.delta ? t : 0.0);
    canvas.drawLine(
      Offset(0, zero),
      Offset(size.width, zero),
      Paint()
        ..color = deltaWeight > 0 ? niraLeaf : niraLine
        ..strokeWidth = 1,
    );
    for (final (i, row) in rows.indexed) {
      final faded = selected != null && selected != row.code;
      final prev = Rect.lerp(a[i].$1, b[i].$1, t)!;
      final cur = Rect.lerp(a[i].$2, b[i].$2, t)!;
      final up = row.now >= row.before;
      final currentColor = Color.lerp(
        niraGreen,
        up ? niraGreen : niraOchre,
        deltaWeight,
      )!;
      final alpha = faded ? .3 : 1.0;
      if (prev.width > .5 && prev.height > 0) {
        canvas.drawRRect(
          RRect.fromRectAndCorners(
            prev,
            topLeft: const Radius.circular(4),
            topRight: const Radius.circular(4),
          ),
          Paint()..color = _previousColor.withValues(alpha: alpha),
        );
      }
      if (cur.height > 0) {
        canvas.drawRRect(
          RRect.fromRectAndRadius(cur, const Radius.circular(4)),
          Paint()..color = currentColor.withValues(alpha: alpha),
        );
      }
      if (selected == row.code) {
        canvas.drawRRect(
          RRect.fromRectAndRadius(cur.inflate(3), const Radius.circular(6)),
          Paint()
            ..color = niraGold
            ..style = PaintingStyle.stroke
            ..strokeWidth = 2,
        );
      }
      final center = cur.center.dx;
      final text = to == ChartMode.delta
          ? _signedKg(row.now - row.before)
          : _kg(row.now);
      // A falling bar keeps its label above the zero line so it never meets the grade code.
      final labelY = to == ChartMode.delta && !up ? zero - 10 : cur.top - 10;
      _label(
        canvas,
        text,
        Offset(center, labelY),
        niraGreen,
        (t * 1.6 - .6).clamp(0.0, 1.0) * (faded ? .5 : 1),
      );
      _label(
        canvas,
        row.code,
        Offset(size.width / rows.length * (i + .5), size.height - 10),
        niraGreen,
        faded ? .5 : 1,
        bold: selected == row.code,
      );
    }
  }

  @override
  bool shouldRepaint(_ChartPainter old) =>
      old.t != t ||
      old.from != from ||
      old.to != to ||
      old.selected != selected ||
      !listEquals(old.rows, rows);
}

class _GradeTable extends StatelessWidget {
  const _GradeTable({
    required this.rows,
    required this.compare,
    required this.selected,
  });

  final List<GradeRow> rows;
  final bool compare;
  final String? selected;

  @override
  Widget build(BuildContext context) {
    final head = niraText(
      NiraType.caption,
      color: niraLeaf,
      weight: FontWeight.w600,
    );
    return Table(
      columnWidths: const {0: FlexColumnWidth(1.1)},
      children: [
        TableRow(
          children: [
            Text('Grade', style: head),
            Text('Periode ini', style: head, textAlign: TextAlign.right),
            if (compare)
              Text('Sebelumnya', style: head, textAlign: TextAlign.right),
            if (compare)
              Text('Selisih', style: head, textAlign: TextAlign.right),
          ],
        ),
        for (final row in rows)
          TableRow(
            decoration: BoxDecoration(
              color: row.code == selected ? agentSage : null,
            ),
            children: [
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: Text(
                  row.code,
                  style: niraText(NiraType.body, weight: FontWeight.w600),
                ),
              ),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: Text(
                  '${_kg(row.now)} kg',
                  textAlign: TextAlign.right,
                  style: niraText(NiraType.body),
                ),
              ),
              if (compare)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Text(
                    '${_kg(row.before)} kg',
                    textAlign: TextAlign.right,
                    style: niraText(NiraType.body),
                  ),
                ),
              if (compare)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Text(
                    '${_signedKg(row.now - row.before)} kg',
                    textAlign: TextAlign.right,
                    style: niraText(
                      NiraType.body,
                      weight: FontWeight.w600,
                      color: row.now >= row.before ? niraGreen : niraOchre,
                    ),
                  ),
                ),
            ],
          ),
      ],
    );
  }
}

class _GradeBatches extends StatefulWidget {
  const _GradeBatches({
    required this.backend,
    required this.period,
    required this.grade,
    super.key,
  });

  final AgentsBackend backend;
  final AgentPeriod period;
  final String grade;

  @override
  State<_GradeBatches> createState() => _GradeBatchesState();
}

class _GradeBatchesState extends State<_GradeBatches> {
  late Future<Json> _load = _fetch();

  Future<Json> _fetch() => widget.backend.gradeBatches(
    widget.period.from,
    widget.period.before,
    widget.grade,
  );

  @override
  Widget build(BuildContext context) => NiraOutline(
    Padding(
      padding: const EdgeInsets.all(NiraSpace.md),
      child: FutureBuilder<Json>(
        future: _load,
        builder: (context, snapshot) {
          if (snapshot.hasError) {
            return AgentState.fromError(
              snapshot.error!,
              () => setState(() {
                _load = _fetch();
              }),
            );
          }
          final data = snapshot.data;
          if (data == null) {
            return const AgentState.loading(label: 'Memuat batch…');
          }
          final batches = [
            for (final lot in (data['items'] as List? ?? const []).cast<Json>())
              for (final batch
                  in (lot['batches'] as List? ?? const []).cast<Json>())
                (lot['code'], batch),
          ];
          return Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Batch grade ${widget.grade}',
                style: niraText(NiraType.section, weight: FontWeight.w700),
              ),
              const SizedBox(height: NiraSpace.xs),
              if (batches.isEmpty)
                Text(
                  'Tidak ada batch grade ini pada periode yang dipilih.',
                  style: niraText(NiraType.body, color: niraLeaf),
                )
              else
                for (final (lot, batch) in batches.take(20))
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            '${batch['code']}, kloter ${lot ?? 'tanpa kode'}${switch (DateTime.tryParse('${batch['occurredAt']}')) {
                              final time? => ', ${formatDate(time.toLocal(), short: true)}',
                              null => '',
                            }}',
                            style: niraText(NiraType.body),
                          ),
                        ),
                        Text(
                          '${reportNumber((batch['grades'] as List?)?.cast<Json>().where((g) => g['code'] == widget.grade).firstOrNull?['weightKg'] ?? batch['finalSugarKg'])} kg',
                          style: niraText(
                            NiraType.body,
                            weight: FontWeight.w600,
                          ),
                        ),
                      ],
                    ),
                  ),
            ],
          );
        },
      ),
    ),
  );
}
