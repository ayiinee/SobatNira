import 'package:flutter/material.dart';

import '../sobatnira_ui.dart';
import 'adaptive_value.dart';

const niraSummaryGradient = LinearGradient(
  begin: Alignment.topLeft,
  end: Alignment.bottomRight,
  colors: [Color(0xFF0B231A), Color(0xFF205D42), niraGreen],
  stops: [0, .6, 1],
);

class NiraSummaryCard extends StatelessWidget {
  const NiraSummaryCard(
    this.label,
    this.value, {
    this.boxes = false,
    this.cane = false,
    this.watermarkIcon,
    this.compactValue = false,
    this.labelHeight,
    this.revealValueOnTap = true,
    this.trailing,
    super.key,
  });

  final String label;
  final String value;
  final bool boxes;
  final bool cane;
  final IconData? watermarkIcon;
  final bool compactValue;
  final double? labelHeight;
  final bool revealValueOnTap;
  final Widget? trailing;

  NiraSummaryCard withLabelHeight(double height) => NiraSummaryCard(
    label,
    value,
    boxes: boxes,
    cane: cane,
    watermarkIcon: watermarkIcon,
    compactValue: compactValue,
    labelHeight: height,
    revealValueOnTap: revealValueOnTap,
    trailing: trailing,
    key: key,
  );

  @override
  Widget build(BuildContext context) => Container(
    clipBehavior: Clip.antiAlias,
    decoration: BoxDecoration(
      borderRadius: BorderRadius.circular(niraRadius),
      gradient: niraSummaryGradient,
    ),
    child: Stack(
      children: [
        if (cane)
          Positioned(
            right: -9,
            top: 0,
            bottom: 0,
            width: 153,
            child: IgnorePointer(
              child: Image.asset(
                'assets/sobatnira/art/hero-cane.png',
                fit: BoxFit.contain,
                alignment: Alignment.bottomRight,
                opacity: const AlwaysStoppedAnimation(.24),
                excludeFromSemantics: true,
              ),
            ),
          )
        else
          Positioned(
            bottom: -12,
            right: watermarkIcon == null ? -19 : -8,
            child: IgnorePointer(
              child: boxes
                  ? const SizedBox.square(
                      dimension: 80,
                      child: CustomPaint(painter: _BoxOverlayPainter()),
                    )
                  : Icon(
                      watermarkIcon ?? Icons.layers_outlined,
                      color: const Color(0x20FFFFFF),
                      size: 80,
                    ),
            ),
          ),
        _content(context),
      ],
    ),
  );

  Widget _content(BuildContext context) {
    final metrics = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SizedBox(
          height: labelHeight,
          child: Text(
            label,
            textAlign: TextAlign.left,
            style: niraText(
              NiraType.caption,
              color: Colors.white,
              weight: FontWeight.w600,
            ),
          ),
        ),
        const SizedBox(height: NiraSpace.xs),
        NiraValue(
          value,
          label: label,
          revealOnTap: revealValueOnTap,
          style: niraText(
            compactValue ? NiraType.title : NiraType.metric,
            color: niraYellow,
            weight: FontWeight.w700,
          ),
        ),
      ],
    );

    Widget content = metrics;
    if (trailing case final action?) {
      content = LayoutBuilder(
        builder: (context, constraints) {
          final minWidth =
              MediaQuery.textScalerOf(context).scale(NiraType.caption) * 15;
          if (constraints.maxWidth < minWidth) {
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              spacing: NiraSpace.sm,
              children: [metrics, action],
            );
          }
          return Row(
            spacing: NiraSpace.sm,
            children: [
              Expanded(child: metrics),
              action,
            ],
          );
        },
      );
    }
    return Padding(
      padding: const EdgeInsets.fromLTRB(
        NiraSpace.lg,
        NiraSpace.lg,
        NiraSpace.md,
        NiraSpace.lg,
      ),
      child: SizedBox(width: double.infinity, child: content),
    );
  }
}

class _BoxOverlayPainter extends CustomPainter {
  const _BoxOverlayPainter();

  @override
  void paint(Canvas canvas, Size size) {
    canvas.save();
    canvas.scale(size.width / 388, size.height / 388);
    final paint = Paint()..color = const Color(0x20FFFFFF);
    // Trace the reference's cube faces without its editor grid or handles.
    for (final face in const [
      [Offset(204, 0), Offset(320, 8), Offset(384, 111), Offset(268, 104)],
      [
        Offset(193, 18),
        Offset(254, 113),
        Offset(216, 180),
        Offset(165, 152),
        Offset(140, 115),
      ],
      [
        Offset(268, 123),
        Offset(375, 128),
        Offset(322, 225),
        Offset(235, 223),
        Offset(234, 191),
      ],
      [Offset(7, 204), Offset(112, 148), Offset(216, 204), Offset(112, 260)],
      [Offset(7, 224), Offset(102, 277), Offset(102, 386), Offset(7, 335)],
      [Offset(122, 277), Offset(216, 224), Offset(216, 335), Offset(123, 386)],
      [Offset(311, 283), Offset(349, 322), Offset(311, 362), Offset(273, 322)],
      [Offset(248, 344), Offset(266, 362), Offset(248, 381), Offset(230, 362)],
    ]) {
      canvas.drawPath(Path()..addPolygon(face, true), paint);
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant _BoxOverlayPainter oldDelegate) => false;
}

/// Uses the same spacing and text-scaling breakpoint on Beranda and Laporan.
class NiraSummaryPair extends StatelessWidget {
  const NiraSummaryPair({required this.first, required this.second, super.key});

  final NiraSummaryCard first;
  final NiraSummaryCard second;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      final stacked =
          constraints.maxWidth <
          MediaQuery.textScalerOf(context).scale(NiraType.metric) * 9 + 56;
      final cardWidth = stacked
          ? constraints.maxWidth
          : (constraints.maxWidth - NiraSpace.sm) / 2;
      var labelHeight = 0.0;
      for (final card in [first, second]) {
        final painter =
            TextPainter(
              text: TextSpan(
                text: card.label,
                style: niraText(
                  NiraType.caption,
                  color: Colors.white,
                  weight: FontWeight.w600,
                ),
              ),
              textDirection: Directionality.of(context),
              textScaler: MediaQuery.textScalerOf(context),
            )..layout(
              maxWidth: (cardWidth - NiraSpace.lg - NiraSpace.md).clamp(
                1,
                double.infinity,
              ),
            );
        if (painter.height > labelHeight) labelHeight = painter.height;
        painter.dispose();
      }
      final alignedFirst = first.withLabelHeight(labelHeight);
      final alignedSecond = second.withLabelHeight(labelHeight);
      return stacked
          ? Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                alignedFirst,
                const SizedBox(height: NiraSpace.sm),
                alignedSecond,
              ],
            )
          : Row(
              children: [
                Expanded(child: alignedFirst),
                const SizedBox(width: NiraSpace.sm),
                Expanded(child: alignedSecond),
              ],
            );
    },
  );
}
