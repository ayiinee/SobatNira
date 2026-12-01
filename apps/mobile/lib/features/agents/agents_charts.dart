import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import 'agents_look.dart';

/// Draws its child's painter once from 0 to 1 when the data changes.
class _DrawIn extends StatefulWidget {
  const _DrawIn({required this.dataKey, required this.builder});

  final Object dataKey;
  final Widget Function(double progress) builder;

  @override
  State<_DrawIn> createState() => _DrawInState();
}

class _DrawInState extends State<_DrawIn> with SingleTickerProviderStateMixin {
  late final _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 700),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _run();
  }

  @override
  void didUpdateWidget(_DrawIn old) {
    super.didUpdateWidget(old);
    if (old.dataKey != widget.dataKey) _run();
  }

  void _run() {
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
  Widget build(BuildContext context) => AnimatedBuilder(
    animation: _controller,
    builder: (context, _) =>
        widget.builder(Curves.easeOutCubic.transform(_controller.value)),
  );
}

TextPainter _text(String value, TextStyle style, {double maxWidth = 200}) =>
    TextPainter(
      text: TextSpan(text: value, style: style),
      textDirection: TextDirection.ltr,
      maxLines: 1,
      ellipsis: '…',
    )..layout(maxWidth: maxWidth);

/// One stop of the cane-to-sugar chain.
typedef FlowStop = ({String label, String value, double mass, bool money});

/// "Rantai rendemen": cane, juice and sugar drawn as a band whose height follows the mass that
/// is left at each stop, ending in what the sugar was worth. Sugar carries the accent.
class FlowRibbon extends StatelessWidget {
  const FlowRibbon({required this.stops, super.key});

  final List<FlowStop> stops;

  @override
  Widget build(BuildContext context) => Semantics(
    label: stops.map((s) => '${s.label} ${s.value}').join(', '),
    child: ExcludeSemantics(
      child: _DrawIn(
        dataKey: stops.map((s) => s.value).join('|'),
        builder: (progress) => SizedBox(
          height: 150,
          width: double.infinity,
          child: CustomPaint(painter: _FlowPainter(stops, progress)),
        ),
      ),
    ),
  );
}

class _FlowPainter extends CustomPainter {
  _FlowPainter(this.stops, this.progress);

  final List<FlowStop> stops;
  final double progress;

  @override
  void paint(Canvas canvas, Size size) {
    if (stops.isEmpty) return;
    const top = 26.0, bottom = 40.0;
    final band = size.height - top - bottom;
    final mid = top + band / 2;
    final step = size.width / stops.length;
    final mass = stops.where((s) => !s.money).map((s) => s.mass);
    final peak = mass.isEmpty ? 1.0 : mass.reduce(math.max);
    // Square-root scale keeps a 6 % sugar stop visible next to the cane it came from.
    double height(FlowStop stop) => stop.money
        ? band * .34
        : math.max(6, band * math.sqrt((stop.mass / peak).clamp(0, 1)));
    canvas.save();
    canvas.clipRect(Rect.fromLTWH(0, 0, size.width * progress, size.height));
    for (var i = 0; i < stops.length; i++) {
      final x = step * i + 8, w = step - 16;
      final h = height(stops[i]);
      final last = i == stops.length - 1;
      final sugar =
          !stops[i].money && i == stops.lastIndexWhere((s) => !s.money);
      final color = stops[i].money
          ? agentWash
          : sugar
          ? niraGold
          : Color.lerp(niraGreen, niraPaper, .25 + i * .2)!;
      if (!last) {
        final next = height(stops[i + 1]);
        final path = Path()
          ..moveTo(x + w, mid - h / 2)
          ..cubicTo(
            x + w + 8,
            mid - h / 2,
            x + step - 8,
            mid - next / 2,
            x + step + 8,
            mid - next / 2,
          )
          ..lineTo(x + step + 8, mid + next / 2)
          ..cubicTo(
            x + step - 8,
            mid + next / 2,
            x + w + 8,
            mid + h / 2,
            x + w,
            mid + h / 2,
          )
          ..close();
        canvas.drawPath(path, Paint()..color = color.withValues(alpha: .28));
      }
      final rect = RRect.fromRectAndRadius(
        Rect.fromLTWH(x, mid - h / 2, w, h),
        const Radius.circular(6),
      );
      canvas.drawRRect(rect, Paint()..color = color);
      if (stops[i].money) {
        canvas.drawRRect(
          rect,
          Paint()
            ..color = agentHairline
            ..style = PaintingStyle.stroke,
        );
      }
      final label = _text(stops[i].label, agentLabel(), maxWidth: step - 4);
      label.paint(canvas, Offset(x, 4));
      final value = _text(
        stops[i].value,
        agentFigure(NiraType.body, weight: FontWeight.w600),
        maxWidth: step - 4,
      );
      value.paint(canvas, Offset(x, size.height - bottom + 10));
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(_FlowPainter old) =>
      old.progress != progress || old.stops != stops;
}

typedef RankPoint = ({
  String key,
  String label,
  double value,
  String text,
  bool thin,
});

/// Ranked horizontal bars: the leader carries gold, the rest stay green, the factory average is
/// a vertical rule. Groups with little data are drawn lighter and say so.
class RankBars extends StatelessWidget {
  const RankBars({
    required this.points,
    this.average,
    this.averageText,
    this.onTap,
    this.lowerIsBetter = false,
    super.key,
  });

  final List<RankPoint> points;
  final double? average;
  final String? averageText;
  final bool lowerIsBetter;
  final ValueChanged<RankPoint>? onTap;

  @override
  Widget build(BuildContext context) {
    if (points.isEmpty) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: NiraSpace.lg),
        child: Text(
          'Belum ada data untuk dibandingkan.',
          style: niraText(NiraType.body, color: niraLeaf),
        ),
      );
    }
    final values = [...points.map((p) => p.value), ?average];
    final high = values.reduce(math.max),
        low = math.min(0.0, values.reduce(math.min));
    final leader = lowerIsBetter
        ? points.reduce((a, b) => b.value < a.value ? b : a)
        : points.reduce((a, b) => b.value > a.value ? b : a);
    return _DrawIn(
      dataKey: points.map((p) => '${p.key}${p.value}').join(),
      builder: (progress) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final point in points)
            Semantics(
              button: onTap != null,
              label:
                  '${point.label}: ${point.text}${point.thin ? ', data sedikit' : ''}',
              excludeSemantics: true,
              child: InkWell(
                onTap: onTap == null ? null : () => onTap!(point),
                borderRadius: BorderRadius.circular(8),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Row(
                    children: [
                      SizedBox(
                        width: 112,
                        child: Text(
                          point.label,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: niraText(
                            NiraType.caption,
                            color: point.thin ? agentMutedText : niraGreen,
                            weight: point == leader
                                ? FontWeight.w600
                                : FontWeight.w400,
                          ),
                        ),
                      ),
                      const SizedBox(width: NiraSpace.sm),
                      Expanded(
                        child: SizedBox(
                          height: 22,
                          child: CustomPaint(
                            painter: _BarPainter(
                              fraction: high == low
                                  ? 1
                                  : (point.value - low) /
                                        (high - low) *
                                        progress,
                              average: average == null || high == low
                                  ? null
                                  : (average! - low) / (high - low),
                              color: point == leader
                                  ? niraGold
                                  : niraGreen.withValues(
                                      alpha: point.thin ? .22 : .55,
                                    ),
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: NiraSpace.sm),
                      SizedBox(
                        width: 76,
                        child: Text(
                          point.text,
                          textAlign: TextAlign.right,
                          style: agentFigure(
                            NiraType.caption,
                            weight: point == leader
                                ? FontWeight.w600
                                : FontWeight.w400,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          if (averageText case final text?)
            Padding(
              padding: const EdgeInsets.only(top: NiraSpace.sm),
              child: Row(
                children: [
                  Container(width: 12, height: 2, color: niraOchre),
                  const SizedBox(width: 6),
                  Text(text, style: agentLabel()),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class _BarPainter extends CustomPainter {
  _BarPainter({
    required this.fraction,
    required this.average,
    required this.color,
  });

  final double fraction;
  final double? average;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final track = RRect.fromRectAndRadius(
      Rect.fromLTWH(0, size.height / 2 - 5, size.width, 10),
      const Radius.circular(5),
    );
    canvas.drawRRect(track, Paint()..color = agentWash);
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        Rect.fromLTWH(
          0,
          size.height / 2 - 5,
          math.max(4, size.width * fraction.clamp(0, 1)),
          10,
        ),
        const Radius.circular(5),
      ),
      Paint()..color = color,
    );
    if (average case final a?) {
      final x = size.width * a.clamp(0, 1);
      canvas.drawLine(
        Offset(x, 0),
        Offset(x, size.height),
        Paint()
          ..color = niraOchre
          ..strokeWidth = 1.5,
      );
    }
  }

  @override
  bool shouldRepaint(_BarPainter old) =>
      old.fraction != fraction || old.average != average || old.color != color;
}

typedef TrendPoint = ({String label, double value});

/// A day-by-day line with the period average as a dashed rule; the latest day is marked.
class TrendLine extends StatelessWidget {
  const TrendLine({
    required this.points,
    required this.format,
    this.average,
    this.height = 160,
    super.key,
  });

  final List<TrendPoint> points;
  final String Function(double) format;
  final double? average;
  final double height;

  @override
  Widget build(BuildContext context) {
    if (points.length < 2) {
      return Text(
        'Grafik muncul setelah ada hasil pada dua hari atau lebih.',
        style: niraText(NiraType.caption, color: niraLeaf),
      );
    }
    return Semantics(
      label:
          'Grafik ${points.length} hari, dari ${format(points.first.value)} sampai ${format(points.last.value)}',
      child: ExcludeSemantics(
        child: _DrawIn(
          dataKey: points.map((p) => p.value).join(','),
          builder: (progress) => SizedBox(
            height: height,
            width: double.infinity,
            child: CustomPaint(
              painter: _TrendPainter(points, average, format, progress),
            ),
          ),
        ),
      ),
    );
  }
}

class _TrendPainter extends CustomPainter {
  _TrendPainter(this.points, this.average, this.format, this.progress);

  final List<TrendPoint> points;
  final double? average;
  final String Function(double) format;
  final double progress;

  @override
  void paint(Canvas canvas, Size size) {
    const left = 4.0, right = 52.0, top = 10.0, bottom = 24.0;
    final values = [...points.map((p) => p.value), ?average];
    var high = values.reduce(math.max), low = values.reduce(math.min);
    if (high == low) {
      high += 1;
      low -= 1;
    }
    final pad = (high - low) * .12;
    high += pad;
    low -= pad;
    final w = size.width - left - right, h = size.height - top - bottom;
    Offset at(int i, double v) => Offset(
      left + w * i / (points.length - 1),
      top + h * (1 - (v - low) / (high - low)),
    );
    final grid = Paint()
      ..color = agentHairline
      ..strokeWidth = 1;
    for (final f in [0.0, .5, 1.0]) {
      canvas.drawLine(
        Offset(left, top + h * f),
        Offset(left + w, top + h * f),
        grid,
      );
    }
    for (final (f, v) in [(0.0, high - pad), (1.0, low + pad)]) {
      _text(
        format(v),
        agentLabel(),
        maxWidth: right - 6,
      ).paint(canvas, Offset(left + w + 6, top + h * f - 7));
    }
    if (average case final a?) {
      final y = at(0, a).dy;
      for (var x = left; x < left + w; x += 8) {
        canvas.drawLine(
          Offset(x, y),
          Offset(math.min(x + 4, left + w), y),
          Paint()
            ..color = niraOchre
            ..strokeWidth = 1.2,
        );
      }
    }
    final path = Path();
    for (var i = 0; i < points.length; i++) {
      final p = at(i, points[i].value);
      if (i == 0) {
        path.moveTo(p.dx, p.dy);
      } else {
        final prev = at(i - 1, points[i - 1].value);
        final cx = (prev.dx + p.dx) / 2;
        path.cubicTo(cx, prev.dy, cx, p.dy, p.dx, p.dy);
      }
    }
    canvas.save();
    canvas.clipRect(Rect.fromLTWH(0, 0, left + w * progress + 4, size.height));
    final fill = Path.from(path)
      ..lineTo(left + w, top + h)
      ..lineTo(left, top + h)
      ..close();
    canvas.drawPath(fill, Paint()..color = niraGreen.withValues(alpha: .06));
    canvas.drawPath(
      path,
      Paint()
        ..color = niraGreen
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2
        ..strokeJoin = StrokeJoin.round,
    );
    canvas.restore();
    if (progress >= 1) {
      final last = at(points.length - 1, points.last.value);
      canvas.drawCircle(last, 4.5, Paint()..color = niraGold);
      canvas.drawCircle(
        last,
        4.5,
        Paint()
          ..color = Colors.white
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1.5,
      );
    }
    final first = _text(points.first.label, agentLabel());
    first.paint(canvas, Offset(left, size.height - bottom + 6));
    final end = _text(points.last.label, agentLabel());
    end.paint(canvas, Offset(left + w - end.width, size.height - bottom + 6));
  }

  @override
  bool shouldRepaint(_TrendPainter old) =>
      old.progress != progress ||
      old.points != points ||
      old.average != average;
}
