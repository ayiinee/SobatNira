import 'dart:math' as math;
import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../../widgets/nira_loading.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/adaptive_value.dart';
import '../../widgets/cane_motif.dart';
import '../../widgets/note_photo_preview.dart';
import '../../widgets/page_header.dart';
import '../../widgets/summary_card.dart';
import '../laporan/connected_reports.dart' show reportNumber;
import 'demo_production.dart';

const reviewActionHeight = 52.0;
const reviewedActionHeight = 48.0;
const kloterPanelShadows = [
  BoxShadow(color: Color(0x1A0B231A), blurRadius: 10, offset: Offset(0, 3)),
];
const kloterItemShadows = [
  BoxShadow(color: Color(0x100B231A), blurRadius: 4, offset: Offset(0, 1)),
];

class KloterDetailBody extends StatelessWidget {
  const KloterDetailBody({
    required this.section,
    required this.header,
    required this.padding,
    required this.children,
    this.scrollHeader = false,
    this.keepContentMounted = false,
    super.key,
  });

  final int section;
  final List<Widget> header;
  final EdgeInsets padding;
  final List<Widget> children;
  final bool scrollHeader;
  final bool keepContentMounted;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      final titleSize = MediaQuery.textScalerOf(context).scale(NiraType.title);
      // Keep the destinations of in-page links mounted outside the viewport.
      final content = keepContentMounted
          ? [
              Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: children,
              ),
            ]
          : children;
      if (scrollHeader || constraints.maxHeight < 200 + titleSize * 3) {
        return CustomScrollView(
          key: ValueKey(section),
          slivers: [
            SliverToBoxAdapter(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: header,
              ),
            ),
            SliverPadding(
              padding: padding,
              sliver: SliverList.list(children: content),
            ),
          ],
        );
      }
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ...header,
          Expanded(
            child: ListView(
              key: ValueKey(section),
              padding: padding,
              children: content,
            ),
          ),
        ],
      );
    },
  );
}

class DetailTitle extends StatelessWidget {
  const DetailTitle(this.title, {this.inset, super.key});

  final String title;
  final double? inset;

  @override
  Widget build(BuildContext context) =>
      NiraPageHeader(title: Text(title), inset: inset, outlinedBack: true);
}

class KloterHeading extends StatelessWidget {
  const KloterHeading(this.kloter, {this.inset, this.statusBadge, super.key});
  final DemoKloter kloter;
  final double? inset;
  final Widget? statusBadge;

  @override
  Widget build(BuildContext context) {
    const innerPadding = EdgeInsets.symmetric(
      horizontal: NiraSpace.lg,
      vertical: NiraSpace.md,
    );
    final code = Text(
      kloter.code,
      style: niraText(
        NiraType.metric,
        color: niraYellow,
        weight: FontWeight.w700,
      ),
    );
    final facts = KloterDetailFacts(
      [
        ('Pemasok', kloter.supplier),
        ('Tanggal penerimaan', formatDate(kloter.date)),
      ],
      color: Colors.white,
      labelSize: 13,
      icons: const [Icons.badge_outlined, Icons.calendar_month_outlined],
    );
    return Padding(
      padding: EdgeInsets.symmetric(
        horizontal: inset ?? niraPageInset(context),
      ),
      child: Container(
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(
          gradient: niraSummaryGradient,
          borderRadius: BorderRadius.circular(niraRadius),
          boxShadow: kloterItemShadows,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Stack(
              children: [
                const Positioned.fill(
                  child: IgnorePointer(
                    child: RepaintBoundary(
                      child: ClipRect(
                        child: CustomPaint(painter: CanePatternPainter()),
                      ),
                    ),
                  ),
                ),
                Padding(
                  padding: innerPadding,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    spacing: NiraSpace.xs,
                    children: [
                      Text(
                        'ID kloter',
                        style: niraText(NiraType.body, color: Colors.white),
                      ),
                      SizedBox(
                        width: double.infinity,
                        child: Wrap(
                          alignment: WrapAlignment.spaceBetween,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          spacing: NiraSpace.sm,
                          runSpacing: NiraSpace.xs,
                          children: [code, ?statusBadge],
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            DecoratedBox(
              decoration: const BoxDecoration(
                color: Color(0x60051C17),
                border: Border(top: BorderSide(color: Colors.white24)),
              ),
              child: Padding(padding: innerPadding, child: facts),
            ),
          ],
        ),
      ),
    );
  }
}

class KloterDetailFacts extends StatelessWidget {
  const KloterDetailFacts(
    this.facts, {
    this.color = niraGreen,
    this.valueSize = NiraType.section,
    this.labelSize = NiraType.body,
    this.icons = const [],
    super.key,
  });

  final List<(String, String)> facts;
  final Color color;
  final double valueSize;
  final double labelSize;
  final List<IconData> icons;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      final minWidth =
          MediaQuery.textScalerOf(context).scale(valueSize) *
          (facts.length == 3 ? 5 : 7.5);
      final columns =
          ((constraints.maxWidth + NiraSpace.md) / (minWidth + NiraSpace.md))
              .floor()
              .clamp(1, facts.length);
      final width =
          (constraints.maxWidth - NiraSpace.md * (columns - 1)) / columns;
      return Wrap(
        spacing: NiraSpace.md,
        runSpacing: NiraSpace.md,
        children: [
          for (final (index, (label, value)) in facts.indexed)
            SizedBox(
              width: width,
              child: Semantics(
                container: true,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  spacing: NiraSpace.xs,
                  children: [
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      spacing: NiraSpace.xs,
                      children: [
                        if (index < icons.length)
                          Icon(icons[index], color: color, size: 15),
                        Flexible(
                          child: Text(
                            label,
                            style: niraText(
                              labelSize,
                              color: color == niraGreen ? niraLeaf : color,
                            ),
                          ),
                        ),
                      ],
                    ),
                    Text(
                      _detailValue(value),
                      style: metricValueStyle(
                        _detailValue(value),
                        niraText(
                          valueSize,
                          color: color,
                          weight: FontWeight.w700,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
        ],
      );
    },
  );
}

class KloterCaneStockBanner extends StatefulWidget {
  const KloterCaneStockBanner({this.loadStock, super.key});

  final Future<String?> Function()? loadStock;

  @override
  State<KloterCaneStockBanner> createState() => _KloterCaneStockBannerState();
}

class _KloterCaneStockBannerState extends State<KloterCaneStockBanner> {
  late Future<String?>? _stock = widget.loadStock?.call();

  String _value(AsyncSnapshot<String?> snapshot) {
    if (snapshot.connectionState == ConnectionState.waiting) return 'Memuat…';
    if (snapshot.hasError || snapshot.data == null) return 'Belum tersedia';
    return '${reportNumber(snapshot.requireData)} kg';
  }

  void _retry() {
    final request = widget.loadStock?.call();
    setState(() {
      _stock = request;
    });
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<String?>(
    future: _stock,
    builder: (context, snapshot) {
      if (snapshot.connectionState != ConnectionState.waiting &&
          !snapshot.hasError &&
          snapshot.data == null) {
        return DecoratedBox(
          decoration: BoxDecoration(
            color: niraPaper,
            border: Border.all(color: niraLine),
            borderRadius: BorderRadius.circular(niraRadius),
          ),
          child: Padding(
            padding: const EdgeInsets.symmetric(
              horizontal: NiraSpace.sm,
              vertical: NiraSpace.xs,
            ),
            child: OverflowBar(
              alignment: MainAxisAlignment.spaceBetween,
              overflowAlignment: OverflowBarAlignment.start,
              spacing: NiraSpace.sm,
              overflowSpacing: NiraSpace.xs,
              children: [
                Text('Stok tebu tersisa', style: niraText(NiraType.body)),
                Text(
                  _value(snapshot),
                  style: niraText(NiraType.body, color: niraLeaf),
                ),
              ],
            ),
          ),
        );
      }
      return DecoratedBox(
        decoration: const BoxDecoration(
          borderRadius: BorderRadius.all(Radius.circular(niraRadius)),
          boxShadow: kloterItemShadows,
        ),
        child: NiraSummaryCard(
          'Stok tebu tersisa',
          _value(snapshot),
          cane: true,
          revealValueOnTap: false,
          trailing:
              snapshot.connectionState == ConnectionState.done &&
                  snapshot.hasError
              ? OutlinedButton(
                  onPressed: _retry,
                  style: OutlinedButton.styleFrom(
                    foregroundColor: Colors.white,
                    backgroundColor: niraGreen,
                    side: const BorderSide(color: Colors.white54),
                    minimumSize: const Size(48, 48),
                    padding: const EdgeInsets.symmetric(
                      horizontal: NiraSpace.md,
                    ),
                    textStyle: niraText(NiraType.body, weight: FontWeight.w600),
                  ),
                  child: const Text('Coba lagi'),
                )
              : null,
        ),
      );
    },
  );
}

class KloterSummaryCard extends StatelessWidget {
  const KloterSummaryCard({
    required this.metrics,
    required this.onOpenProcess,
    super.key,
  });

  final List<(IconData, String, String)> metrics;
  final VoidCallback? onOpenProcess;

  @override
  Widget build(BuildContext context) => KloterInfoCard(
    title: 'Ringkasan kloter',
    children: [
      Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: NiraSpace.xs + 2,
        children: [
          for (final (icon, label, amount) in metrics)
            _metricRow(icon, label, _detailValue(amount)),
        ],
      ),
      NiraButton(
        'Buka data tebu dan penggilingan',
        onOpenProcess,
        trailingIcon: Icons.arrow_forward_rounded,
      ),
    ],
  );

  Widget _metricRow(IconData icon, String label, String value) => Semantics(
    container: true,
    child: DecoratedBox(
      decoration: _kloterInfoRowDecoration,
      child: Padding(
        padding: const EdgeInsets.all(NiraSpace.sm),
        child: LayoutBuilder(
          builder: (context, constraints) => Row(
            spacing: NiraSpace.sm,
            children: [
              _KloterInfoIcon(icon),
              Expanded(child: Text(label, style: niraText(NiraType.body))),
              ConstrainedBox(
                constraints: BoxConstraints(maxWidth: constraints.maxWidth / 2),
                child: Text(
                  value,
                  textAlign: TextAlign.end,
                  style: metricValueStyle(
                    value,
                    _summaryValueStyle.copyWith(fontSize: 18),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    ),
  );
}

const _kloterInfoRowDecoration = BoxDecoration(
  color: Color(0xFFF7FAF8),
  border: Border.fromBorderSide(BorderSide(color: niraLine)),
  borderRadius: BorderRadius.all(Radius.circular(niraRadius)),
  boxShadow: kloterItemShadows,
);

class KloterInfoCard extends StatelessWidget {
  const KloterInfoCard({
    required this.title,
    required this.children,
    this.titleAction,
    super.key,
  });

  final String title;
  final List<Widget> children;
  final Widget? titleAction;

  @override
  Widget build(BuildContext context) {
    final heading = Semantics(
      container: true,
      headingLevel: 2,
      child: Text(title, style: niraText(18, weight: FontWeight.w700)),
    );
    return DecoratedBox(
      decoration: const BoxDecoration(
        borderRadius: BorderRadius.all(Radius.circular(niraRadius)),
        boxShadow: kloterPanelShadows,
      ),
      child: NiraOutline(
        Padding(
          padding: const EdgeInsets.all(NiraSpace.md),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            spacing: NiraSpace.md,
            children: [
              if (titleAction case final action?)
                Row(
                  spacing: NiraSpace.sm,
                  children: [
                    Expanded(child: heading),
                    action,
                  ],
                )
              else
                heading,
              ...children,
            ],
          ),
        ),
      ),
    );
  }
}

class _KloterInfoIcon extends StatelessWidget {
  const _KloterInfoIcon(this.icon);

  final IconData icon;

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: DecoratedBox(
      decoration: const BoxDecoration(color: niraGreen, shape: BoxShape.circle),
      child: SizedBox.square(
        dimension: 30,
        child: Icon(icon, size: 16, color: Colors.white),
      ),
    ),
  );
}

class KloterDetailSummary extends StatelessWidget {
  const KloterDetailSummary(this.title, this.metrics, {super.key});

  final String title;
  final List<(String, String)> metrics;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    spacing: NiraSpace.sm,
    children: [
      Semantics(
        container: true,
        headingLevel: 2,
        child: Text(title, style: niraText(18, weight: FontWeight.w700)),
      ),
      DecoratedBox(
        decoration: BoxDecoration(
          color: Colors.white,
          border: Border.all(color: niraLine),
          borderRadius: BorderRadius.circular(niraRadius),
        ),
        child: LayoutBuilder(
          builder: (context, constraints) {
            final valueSize = MediaQuery.textScalerOf(
              context,
            ).scale(NiraType.title);
            final statusWidth = widestMetricStatus(
              context,
              metrics.map((metric) => _detailValue(metric.$2)),
              _summaryValueStyle,
            );
            final minimumCellWidth =
                math.max(valueSize * 4, statusWidth) + NiraSpace.lg;
            final stacked =
                constraints.maxWidth <
                metrics.length * minimumCellWidth + metrics.length - 1;
            if (stacked) {
              return Column(
                children: [
                  for (final (index, metric) in metrics.indexed) ...[
                    if (index > 0) const Divider(height: 1, color: niraLine),
                    _metric(metric, stacked: true),
                  ],
                ],
              );
            }
            return Padding(
              padding: const EdgeInsets.symmetric(vertical: NiraSpace.md),
              child: IntrinsicHeight(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    for (final (index, metric) in metrics.indexed) ...[
                      if (index > 0)
                        const VerticalDivider(width: 1, color: niraLine),
                      Expanded(child: _metric(metric, stacked: false)),
                    ],
                  ],
                ),
              ),
            );
          },
        ),
      ),
    ],
  );

  Widget _metric((String, String) metric, {required bool stacked}) {
    final (label, amount) = metric;
    final display = _detailValue(amount);
    final labelText = Text(
      label,
      style: niraText(NiraType.body, color: niraLeaf),
    );
    final value = Text(
      display,
      textAlign: stacked ? TextAlign.end : TextAlign.start,
      style: metricValueStyle(display, _summaryValueStyle),
    );
    return Semantics(
      container: true,
      child: Padding(
        padding: stacked
            ? const EdgeInsets.symmetric(
                horizontal: NiraSpace.md,
                vertical: NiraSpace.sm,
              )
            : const EdgeInsets.symmetric(horizontal: NiraSpace.sm),
        child: stacked
            ? Row(
                spacing: NiraSpace.sm,
                children: [
                  Expanded(child: labelText),
                  Expanded(child: value),
                ],
              )
            : Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                spacing: NiraSpace.xs,
                children: [labelText, value],
              ),
      ),
    );
  }
}

String _detailValue(String value) => value == '—' ? 'Belum tercatat' : value;

final _summaryValueStyle = niraText(
  NiraType.title,
  weight: FontWeight.w700,
).copyWith(fontFeatures: const [FontFeature.tabularFigures()]);

String kloterDetailWeight(DemoKloter kloter) =>
    kloter.weight.replaceFirst(RegExp(r'\s*kg$', caseSensitive: false), ' kg');

class DetailMetrics extends StatelessWidget {
  const DetailMetrics(
    this.metrics, {
    this.separate = false,
    this.centerAll = false,
    this.singleLineLabels = false,
    super.key,
  });
  final List<(String, String)> metrics;
  final bool separate;
  final bool centerAll;
  final bool singleLineLabels;

  double get _horizontalInset => singleLineLabels ? NiraSpace.xs : NiraSpace.sm;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      final valueStyle = niraText(NiraType.title, weight: FontWeight.w700);
      final statusWidth = widestMetricStatus(
        context,
        metrics.map((metric) => metric.$2),
        valueStyle,
      );
      final minWidth =
          math.max(
            MediaQuery.textScalerOf(context).scale(NiraType.title) *
                (singleLineLabels ? 3.5 : 4.5),
            statusWidth + NiraSpace.md + 2,
          ) +
          _horizontalInset * 2;
      final columns = (constraints.maxWidth / minWidth).floor().clamp(
        1,
        metrics.length,
      );
      final gap = columns < metrics.length || separate ? NiraSpace.md : 1.0;
      final width = (constraints.maxWidth - gap * (columns - 1)) / columns;
      var labelHeight = 0.0;
      for (final metric in metrics) {
        final painter =
            TextPainter(
              text: TextSpan(
                text: metric.$1,
                style: niraText(NiraType.caption, weight: FontWeight.w500),
              ),
              textDirection: Directionality.of(context),
              textScaler: MediaQuery.textScalerOf(context),
              maxLines: singleLineLabels ? 1 : null,
            )..layout(
              maxWidth: (width - _horizontalInset * 2 - 2).clamp(
                1,
                double.infinity,
              ),
            );
        if (painter.height > labelHeight) labelHeight = painter.height;
        painter.dispose();
      }
      final valueHeight = valueTextHeight(context, valueStyle);
      final height =
          (labelHeight + valueHeight + NiraSpace.xs + NiraSpace.sm * 2).clamp(
            60.0,
            double.infinity,
          );
      if (columns < metrics.length) {
        return Wrap(
          spacing: NiraSpace.md,
          runSpacing: NiraSpace.md,
          children: [
            for (final metric in metrics)
              SizedBox(
                width: width,
                child: NiraOutline(
                  _metric(metric, height, labelHeight, center: centerAll),
                ),
              ),
          ],
        );
      }
      final row = Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (var i = 0; i < metrics.length; i++) ...[
            if (i > 0)
              separate
                  ? const SizedBox(width: NiraSpace.md)
                  : SizedBox(
                      height: height,
                      child: const Padding(
                        padding: EdgeInsets.symmetric(vertical: NiraSpace.md),
                        child: VerticalDivider(
                          width: 1,
                          thickness: 1,
                          color: niraLine,
                        ),
                      ),
                    ),
            Expanded(
              child: separate
                  ? NiraOutline(
                      _metric(metrics[i], height, labelHeight, center: true),
                    )
                  : _metric(
                      metrics[i],
                      height,
                      labelHeight,
                      center: centerAll || i > 0,
                    ),
            ),
          ],
        ],
      );
      return separate ? row : NiraOutline(row);
    },
  );

  Widget _metric(
    (String, String) metric,
    double height,
    double labelHeight, {
    required bool center,
  }) {
    final label = Text(
      metric.$1,
      textAlign: center ? TextAlign.center : TextAlign.start,
      maxLines: singleLineLabels ? 1 : null,
      softWrap: !singleLineLabels,
      style: niraText(NiraType.caption, weight: FontWeight.w500),
    );
    return SizedBox(
      height: height,
      child: Padding(
        padding: EdgeInsets.symmetric(
          horizontal: _horizontalInset,
          vertical: NiraSpace.sm,
        ),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          crossAxisAlignment: center
              ? CrossAxisAlignment.center
              : CrossAxisAlignment.start,
          children: [
            SizedBox(
              height: labelHeight,
              child: singleLineLabels
                  ? FittedBox(fit: BoxFit.scaleDown, child: label)
                  : label,
            ),
            const SizedBox(height: NiraSpace.xs),
            NiraValue(
              metric.$2,
              label: metric.$1,
              alignment: center ? Alignment.center : Alignment.centerLeft,
              style: niraText(NiraType.title, weight: FontWeight.w700),
            ),
          ],
        ),
      ),
    );
  }
}

class DetailSectionTitle extends StatelessWidget {
  const DetailSectionTitle(this.title, {super.key});

  final String title;

  @override
  Widget build(BuildContext context) =>
      Text(title, style: niraText(NiraType.section, weight: FontWeight.w600));
}

class DocumentLink extends StatelessWidget {
  const DocumentLink(
    this.label,
    this.onTap, {
    this.semanticLabel,
    this.icon = Icons.description_rounded,
    super.key,
  });
  final String label;
  final VoidCallback onTap;
  final String? semanticLabel;
  final IconData icon;

  @override
  Widget build(BuildContext context) => Semantics(
    container: true,
    label: semanticLabel ?? label,
    button: true,
    onTap: onTap,
    excludeSemantics: true,
    child: NiraOutline(
      InkWell(
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 51),
          child: Padding(
            padding: const EdgeInsets.symmetric(
              horizontal: NiraSpace.sm,
              vertical: NiraSpace.sm,
            ),
            child: Row(
              children: [
                Icon(icon, color: niraGreen, size: 32),
                const SizedBox(width: NiraSpace.sm),
                Expanded(
                  child: Text(
                    label,
                    style: niraText(NiraType.body, weight: FontWeight.w500),
                  ),
                ),
                const Icon(Icons.chevron_right, color: niraGreen, size: 17),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}

class DocumentPreview extends StatelessWidget {
  const DocumentPreview({
    required this.batch,
    this.photo,
    this.loadOriginal,
    this.errorFallback,
    this.boxShadow,
    super.key,
  });

  final bool batch;
  final ImageProvider? photo;
  final Future<Uint8List?> Function()? loadOriginal;
  final Widget? errorFallback;
  final List<BoxShadow>? boxShadow;

  static String asset(bool batch) =>
      'assets/sobatnira/art/nota-${batch ? 'batch' : 'tebu'}.jpg';

  static Future<void> open(
    BuildContext context, {
    required bool batch,
    ImageProvider? photo,
    Future<Uint8List?> Function()? loadOriginal,
    bool showExample = true,
    String? title,
    VoidCallback? onReview,
  }) => showDialog<void>(
    context: context,
    builder: (context) => _DocumentViewer(
      batch: batch,
      photo: photo,
      loadOriginal: loadOriginal,
      showExample: showExample,
      title: title,
      onReview: onReview,
    ),
  );

  void _open(BuildContext context) =>
      open(context, batch: batch, photo: photo, loadOriginal: loadOriginal);

  @override
  Widget build(BuildContext context) => Image(
    image: photo ?? AssetImage(asset(batch)),
    fit: BoxFit.cover,
    alignment: batch ? Alignment.center : NotePhotoPreview.intakeAlignment,
    semanticLabel: photo == null ? 'Pratinjau foto nota' : 'Pratinjau nota sah',
    frameBuilder: (context, child, _, _) {
      final preview = NotePhotoPreview(
        onOpen: () => _open(context),
        thumbnail: InkWell(
          excludeFromSemantics: true,
          canRequestFocus: false,
          onTap: () => _open(context),
          child: child,
        ),
      );
      return boxShadow == null
          ? preview
          : DecoratedBox(
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(niraRadius),
                boxShadow: boxShadow,
              ),
              child: preview,
            );
    },
    errorBuilder: (_, _, _) =>
        errorFallback ?? const Text('Foto belum dapat dimuat'),
  );
}

class ApprovedDocumentPreview extends StatelessWidget {
  const ApprovedDocumentPreview({
    required this.photo,
    required this.batch,
    required this.fallback,
    this.loadOriginal,
    this.compactFallback = false,
    this.errorFallback,
    this.boxShadow,
    super.key,
  });

  final Future<Uint8List?>? photo;
  final bool batch;
  final Widget fallback;
  final bool compactFallback;
  final Widget? errorFallback;
  final List<BoxShadow>? boxShadow;
  final Future<Uint8List?> Function()? loadOriginal;

  Future<void> open(BuildContext context, {required String title}) =>
      DocumentPreview.open(
        context,
        batch: batch,
        title: title,
        showExample: false,
        loadOriginal: loadOriginal ?? (photo == null ? null : () => photo!),
      );

  Widget _frame(Widget child) =>
      AspectRatio(aspectRatio: NotePhotoPreview.aspectRatio, child: child);

  Widget _placeholder(Widget content) {
    final placeholder = DecoratedBox(
      decoration: BoxDecoration(
        color: const Color(0xFFF0F3EF),
        border: Border.all(color: niraLine),
        borderRadius: BorderRadius.circular(niraRadius),
        boxShadow: boxShadow,
      ),
      child: Padding(
        padding: const EdgeInsets.all(NiraSpace.sm),
        child: compactFallback ? content : Center(child: content),
      ),
    );
    return compactFallback ? placeholder : _frame(placeholder);
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<Uint8List?>(
    future: photo,
    builder: (context, snapshot) {
      if (snapshot.connectionState == ConnectionState.waiting) {
        return _frame(
          const NiraLoading(label: 'Memuat foto nota…', compact: true),
        );
      }
      final bytes = snapshot.data;
      if (bytes == null) {
        return _placeholder(
          snapshot.hasError ? errorFallback ?? fallback : fallback,
        );
      }
      return DocumentPreview(
        batch: batch,
        photo: MemoryImage(bytes),
        loadOriginal: loadOriginal,
        errorFallback: _placeholder(errorFallback ?? fallback),
        boxShadow: boxShadow,
      );
    },
  );
}

class _DocumentViewer extends StatefulWidget {
  const _DocumentViewer({
    required this.batch,
    this.photo,
    this.loadOriginal,
    this.showExample = true,
    this.title,
    this.onReview,
  });
  final bool batch;
  final ImageProvider? photo;
  final Future<Uint8List?> Function()? loadOriginal;
  final bool showExample;
  final String? title;
  final VoidCallback? onReview;

  @override
  State<_DocumentViewer> createState() => _DocumentViewerState();
}

class _DocumentViewerState extends State<_DocumentViewer> {
  final _transform = TransformationController();
  late Future<Uint8List?>? _original = widget.loadOriginal == null
      ? null
      : _requestOriginal();

  Future<Uint8List?> _requestOriginal() {
    final request = Future<Uint8List?>.sync(() => widget.loadOriginal!());
    request.then<void>((_) {}, onError: (Object error, StackTrace stack) {});
    return request;
  }

  void _retryOriginal() {
    final request = _requestOriginal();
    setState(() {
      _original = request;
    });
  }

  Widget _image() {
    if (_original == null) {
      if (widget.photo == null && !widget.showExample) {
        return _unavailable(missing: true);
      }
      return _zoomImage(
        widget.photo ?? AssetImage(DocumentPreview.asset(widget.batch)),
      );
    }
    return FutureBuilder<Uint8List?>(
      future: _original,
      builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return const NiraLoading(label: 'Memuat foto asli…');
        }
        final bytes = snapshot.data;
        return bytes == null || bytes.isEmpty
            ? _unavailable(missing: !snapshot.hasError)
            : _zoomImage(MemoryImage(bytes));
      },
    );
  }

  Widget _unavailable({bool missing = false}) {
    final message = missing
        ? 'Foto belum tersedia'
        : _original == null
        ? 'Foto belum dapat dimuat.'
        : 'Foto asli belum dapat dimuat.';
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Semantics(container: true, liveRegion: true, child: Text(message)),
          if (_original != null)
            TextButton(
              onPressed: _retryOriginal,
              child: const Text('Coba lagi foto asli'),
            ),
          if (widget.onReview case final open?)
            TextButton(
              onPressed: () {
                Navigator.pop(context);
                open();
              },
              child: const Text('Tinjau nota dan revisi'),
            ),
        ],
      ),
    );
  }

  Widget _zoomImage(ImageProvider image) => Image(
    image: image,
    fit: BoxFit.contain,
    errorBuilder: (_, _, _) => _unavailable(),
    semanticLabel: widget.photo == null
        ? 'Foto nota'
        : _original == null
        ? 'Foto nota sah'
        : 'Foto asli nota sah',
    frameBuilder: (context, child, _, _) => InteractiveViewer(
      transformationController: _transform,
      minScale: 1,
      maxScale: 6,
      trackpadScrollCausesScale: true,
      child: Center(child: child),
    ),
  );

  @override
  void dispose() {
    _transform.dispose();
    super.dispose();
  }

  void _zoom(double factor) {
    final scale = (_transform.value.getMaxScaleOnAxis() * factor).clamp(
      1.0,
      6.0,
    );
    _transform.value = Matrix4.diagonal3Values(scale, scale, 1);
  }

  @override
  Widget build(BuildContext context) => Dialog.fullscreen(
    backgroundColor: niraPaper,
    child: SafeArea(
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.only(
              left: NiraSpace.md,
              right: NiraSpace.xs,
            ),
            child: Row(
              children: [
                if (widget.title case final title?)
                  Expanded(
                    child: Text(
                      title,
                      style: niraText(
                        NiraType.section,
                        weight: FontWeight.w700,
                      ),
                    ),
                  )
                else
                  const Spacer(),
                IconButton(
                  tooltip: 'Tutup nota',
                  onPressed: () => Navigator.pop(context),
                  icon: const Icon(Icons.close),
                ),
              ],
            ),
          ),
          Expanded(child: _image()),
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              IconButton(
                tooltip: 'Perkecil gambar',
                onPressed: () => _zoom(1 / 1.4),
                icon: const Icon(Icons.remove),
              ),
              TextButton(
                onPressed: () => _transform.value = Matrix4.identity(),
                child: const Text('Atur ulang'),
              ),
              IconButton(
                tooltip: 'Perbesar gambar',
                onPressed: () => _zoom(1.4),
                icon: const Icon(Icons.add),
              ),
            ],
          ),
          const SizedBox(height: NiraSpace.sm),
        ],
      ),
    ),
  );
}

const batchDialogShape = RoundedRectangleBorder(
  borderRadius: BorderRadius.all(Radius.circular(16)),
);

Future<T?> showBatchActionDialog<T>(
  BuildContext context, {
  required WidgetBuilder builder,
  bool barrierDismissible = true,
}) async {
  final navigator = Navigator.of(context, rootNavigator: true);
  final themes = InheritedTheme.capture(from: context, to: navigator.context);
  final route = RawDialogRoute<T>(
    barrierDismissible: barrierDismissible,
    barrierLabel: MaterialLocalizations.of(context).modalBarrierDismissLabel,
    barrierColor: const Color(0x66000000),
    traversalEdgeBehavior: TraversalEdgeBehavior.closedLoop,
    transitionDuration: MediaQuery.disableAnimationsOf(context)
        ? Duration.zero
        : const Duration(milliseconds: 200),
    transitionBuilder: (_, animation, _, child) {
      final progress = animation.drive(CurveTween(curve: Curves.easeOutCubic));
      return FadeTransition(
        opacity: animation,
        child: AnimatedBuilder(
          animation: progress,
          child: child,
          builder: (_, child) => Transform.translate(
            offset: Offset(0, -12 * (1 - progress.value)),
            child: child,
          ),
        ),
      );
    },
    pageBuilder: (dialogContext, _, _) =>
        themes.wrap(SafeArea(child: builder(dialogContext))),
  );
  final result = await navigator.push(route);
  // Let the dialog and its scrim finish leaving before the notice slides in.
  await route.completed;
  return result;
}

Future<bool> confirmBatchAction(
  BuildContext context, {
  required String title,
  required String message,
  bool destructive = false,
}) async {
  final colors = Theme.of(context).colorScheme;
  final cancelColor = destructive ? colors.error : colors.primary;
  const buttonPadding = EdgeInsets.symmetric(horizontal: NiraSpace.sm);
  final confirmed = await showBatchActionDialog<bool>(
    context,
    builder: (dialogContext) => AlertDialog(
      scrollable: true,
      backgroundColor: Colors.white,
      surfaceTintColor: Colors.transparent,
      shape: batchDialogShape,
      title: Text(title, textAlign: TextAlign.center),
      content: Text(message, textAlign: TextAlign.center),
      actions: [
        Row(
          children: [
            Expanded(
              child: OutlinedButton(
                style: OutlinedButton.styleFrom(
                  backgroundColor: Colors.white,
                  foregroundColor: cancelColor,
                  side: BorderSide(color: cancelColor),
                  minimumSize: const Size(0, 48),
                  padding: buttonPadding,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(niraRadius),
                  ),
                ),
                onPressed: () => Navigator.pop(dialogContext, false),
                child: const Text('Batal', textAlign: TextAlign.center),
              ),
            ),
            const SizedBox(width: NiraSpace.sm),
            Expanded(
              child: FilledButton(
                style: FilledButton.styleFrom(
                  backgroundColor: destructive ? colors.error : null,
                  foregroundColor: destructive ? Colors.white : null,
                  minimumSize: const Size(0, 48),
                  padding: buttonPadding,
                ),
                onPressed: () => Navigator.pop(dialogContext, true),
                child: const Text('Konfirmasi', textAlign: TextAlign.center),
              ),
            ),
          ],
        ),
      ],
    ),
  );
  return confirmed == true && context.mounted;
}

class BatchReviewActions extends StatelessWidget {
  const BatchReviewActions({
    required this.batchNumber,
    this.batchCode,
    required this.label,
    required this.verified,
    required this.onVerify,
    this.enabled = true,
    this.onReopen,
    this.onCorrection,
    this.revalidating = false,
    super.key,
  });
  final int batchNumber;
  final String? batchCode;
  final String label;
  final bool verified;
  final VoidCallback onVerify;
  final bool enabled;
  final VoidCallback? onReopen;
  final VoidCallback? onCorrection;
  final bool revalidating;

  Future<void> _confirm(BuildContext context) async {
    final batchTitle = batchCode ?? 'Batch $batchNumber';
    final confirmed = await confirmBatchAction(
      context,
      title: verified
          ? 'Batalkan validasi $batchTitle?'
          : revalidating
          ? 'Validasi ulang $batchTitle?'
          : 'Validasi $batchTitle?',
      message: verified
          ? 'Batch kembali ke status Perlu ditinjau dan datanya bisa diedit lagi.'
          : revalidating
          ? 'Hasil koreksi akan dipakai dalam laporan setelah divalidasi.'
          : 'Pastikan data batch sudah benar. Data akan terkunci setelah divalidasi.',
      destructive: verified,
    );
    if (!confirmed || !context.mounted) return;
    if (verified) {
      onReopen?.call();
    } else {
      onVerify();
    }
  }

  @override
  Widget build(BuildContext context) {
    if (!verified) {
      return NiraButton(
        label,
        enabled ? () => _confirm(context) : null,
        visualDensity: VisualDensity.standard,
        minimumHeight: reviewedActionHeight,
      );
    }
    if (onCorrection case final correct?) {
      return NiraButton(
        'Buka koreksi batch',
        correct,
        visualDensity: VisualDensity.standard,
        minimumHeight: reviewedActionHeight,
      );
    }
    if (onReopen == null) return const SizedBox.shrink();
    return SizedBox(
      width: double.infinity,
      child: FilledButton(
        onPressed: () => _confirm(context),
        style: FilledButton.styleFrom(
          backgroundColor: Theme.of(context).colorScheme.error,
          foregroundColor: Colors.white,
          minimumSize: const Size(0, reviewedActionHeight),
          visualDensity: VisualDensity.standard,
          padding: const EdgeInsets.symmetric(
            vertical: NiraSpace.md,
            horizontal: NiraSpace.lg,
          ),
        ),
        child: const Text('Batalkan validasi', textAlign: TextAlign.center),
      ),
    );
  }
}

class EditableFields extends StatelessWidget {
  const EditableFields({
    required this.fields,
    required this.onEdit,
    this.canEdit,
    this.showEquals = false,
    this.showLocked = false,
    this.stacked = false,
    this.cardTitle,
    this.fieldIcons = const {},
    this.cardFooter,
    this.cardTitleAction,
    this.compactValues = false,
    this.formatValue,
    super.key,
  });

  final List<DemoField> fields;
  final ValueChanged<DemoField>? onEdit;
  final bool Function(DemoField)? canEdit;
  final bool showEquals;
  final bool showLocked;
  final bool stacked;
  final String? cardTitle;
  final Map<String, IconData> fieldIcons;
  final Widget? cardFooter;
  final Widget? cardTitleAction;
  final bool compactValues;
  final String Function(DemoField)? formatValue;

  @override
  Widget build(BuildContext context) {
    if (cardTitle case final title?) {
      return KloterInfoCard(
        title: title,
        titleAction: cardTitleAction,
        children: [
          LayoutBuilder(
            builder: (context, constraints) => Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: NiraSpace.xs + 2,
              children: [
                for (final field in fields)
                  _cardField(
                    field,
                    stacked ||
                        constraints.maxWidth < (compactValues ? 240 : 280),
                  ),
              ],
            ),
          ),
          ?cardFooter,
        ],
      );
    }

    return NiraOutline(
      Padding(
        padding: const EdgeInsets.all(NiraSpace.xs),
        child: Column(
          children: [
            for (var index = 0; index < fields.length; index++) ...[
              if (index > 0)
                const Divider(
                  height: 1,
                  thickness: 1,
                  indent: 8,
                  endIndent: 8,
                  color: niraLine,
                ),
              _field(fields[index]),
            ],
          ],
        ),
      ),
    );
  }

  bool _canEdit(DemoField field) =>
      onEdit != null && (canEdit?.call(field) ?? true);

  Widget _fieldValue(
    DemoField field,
    TextStyle style, {
    required bool editable,
    bool trailing = false,
  }) {
    final display = formatValue?.call(field) ?? field.display;
    return isDisplayNumber(display)
        ? NiraValue(
            display,
            label: field.label,
            abbreviate: false,
            revealOnTap: !editable,
            alignment: trailing ? Alignment.centerRight : Alignment.centerLeft,
            style: style,
          )
        : Text(
            display,
            style: style,
            textAlign: trailing ? TextAlign.end : TextAlign.start,
          );
  }

  Widget _cardField(DemoField field, bool stackText) {
    final editable = _canEdit(field);
    final label = Text(field.label, style: niraText(NiraType.body));
    final value = _fieldValue(
      field,
      niraText(NiraType.section, weight: FontWeight.w700),
      editable: editable,
      trailing: !stackText,
    );
    return Semantics(
      container: true,
      label: editable ? 'Edit ${field.label}' : null,
      button: editable,
      child: Ink(
        decoration: _kloterInfoRowDecoration,
        child: InkWell(
          borderRadius: BorderRadius.circular(niraRadius),
          onTap: editable ? () => onEdit!(field) : null,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 48),
            child: Padding(
              padding: const EdgeInsets.all(NiraSpace.sm),
              child: Row(
                spacing: NiraSpace.sm,
                children: [
                  if (fieldIcons[field.label] case final icon?)
                    _KloterInfoIcon(icon),
                  Expanded(
                    child: stackText
                        ? Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            spacing: NiraSpace.xs,
                            children: [label, value],
                          )
                        : Row(
                            spacing: NiraSpace.sm,
                            children: [
                              Expanded(
                                flex: compactValues ? 3 : 2,
                                child: label,
                              ),
                              Expanded(
                                flex: compactValues ? 2 : 3,
                                child: value,
                              ),
                            ],
                          ),
                  ),
                  if (editable)
                    const Icon(Icons.edit_rounded, size: 18, color: niraLeaf),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _field(DemoField field) {
    final editable = _canEdit(field);
    final label = Text(
      field.label,
      style: niraText(
        NiraType.body,
        weight: FontWeight.w500,
        color: const Color(0xFF68736E),
      ),
    );
    final value = _fieldValue(
      field,
      niraText(NiraType.body, weight: FontWeight.w600),
      editable: editable,
    );
    final valueChildren = [
      if (showEquals) ...[
        Text('=', style: niraText(NiraType.body, color: niraMuted)),
        const SizedBox(width: NiraSpace.sm),
      ],
      Expanded(child: value),
      if (editable || showLocked) ...[
        const SizedBox(width: NiraSpace.xs),
        Icon(
          editable ? Icons.edit_rounded : Icons.lock_outline_rounded,
          color: editable ? niraLeaf : niraMuted,
          size: 20,
        ),
      ],
    ];
    return Semantics(
      label: editable
          ? 'Edit ${field.label}'
          : showLocked
          ? '${field.label}, terkunci'
          : null,
      button: editable,
      child: InkWell(
        onTap: editable ? () => onEdit!(field) : null,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48),
          child: Padding(
            padding: const EdgeInsets.symmetric(
              horizontal: NiraSpace.md,
              vertical: NiraSpace.xs,
            ),
            child: stacked
                ? Padding(
                    padding: const EdgeInsets.symmetric(vertical: NiraSpace.xs),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      spacing: NiraSpace.xs,
                      children: [
                        label,
                        Row(children: valueChildren),
                      ],
                    ),
                  )
                : Row(
                    children: [
                      Expanded(child: label),
                      const SizedBox(width: NiraSpace.sm),
                      ...valueChildren,
                    ],
                  ),
          ),
        ),
      ),
    );
  }
}

Future<String?> editDemoValue(
  BuildContext context, {
  required String label,
  required String initial,
  String? unit,
}) => showDialog<String>(
  context: context,
  builder: (context) =>
      _EditValueDialog(label: label, initial: initial, unit: unit),
);

class _EditValueDialog extends StatefulWidget {
  const _EditValueDialog({
    required this.label,
    required this.initial,
    this.unit,
  });

  final String label;
  final String initial;
  final String? unit;

  @override
  State<_EditValueDialog> createState() => _EditValueDialogState();
}

class _EditValueDialogState extends State<_EditValueDialog> {
  final _form = GlobalKey<FormState>();
  late final _value = TextEditingController(text: widget.initial);

  @override
  void dispose() {
    _value.dispose();
    super.dispose();
  }

  void _save() {
    if (_form.currentState!.validate()) {
      Navigator.pop(context, _value.text.trim());
    }
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    scrollable: true,
    backgroundColor: niraPaper,
    title: Text(
      'Edit ${widget.label}',
      style: niraText(NiraType.section, weight: FontWeight.w700),
    ),
    content: Form(
      key: _form,
      child: TextFormField(
        controller: _value,
        autofocus: true,
        keyboardType: widget.unit == null
            ? TextInputType.text
            : const TextInputType.numberWithOptions(decimal: true),
        textInputAction: TextInputAction.done,
        onFieldSubmitted: (_) => _save(),
        maxLength: 80,
        decoration: InputDecoration(
          labelText: widget.label,
          suffixText: widget.unit?.trim(),
          border: const OutlineInputBorder(),
          counterText: '',
        ),
        validator: (input) {
          final value = input?.trim() ?? '';
          if (value.isEmpty) return 'Isi nilai terlebih dahulu.';
          if (widget.unit != null &&
              !RegExp(r'^\d+(?:[.,]\d+)?$').hasMatch(value)) {
            return 'Masukkan angka yang valid.';
          }
          return null;
        },
      ),
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: const Text('Batal'),
      ),
      FilledButton(onPressed: _save, child: const Text('Simpan')),
    ],
  );
}

void verifyDemoReview(
  BuildContext context,
  DemoProduction demo,
  DemoReview review,
) {
  demo.verify(review);
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(const SnackBar(content: Text('Tersimpan selama sesi demo')));
}
