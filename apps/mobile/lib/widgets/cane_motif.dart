import 'package:flutter/material.dart';

/// The two stalks and leaves used in the Keuntungan card pattern.
class CaneMotif {
  static final stems = _buildStems();
  static final leaves = Path()
    ..moveTo(6, 7)
    ..quadraticBezierTo(-6, 7, -5, -1)
    ..quadraticBezierTo(3, -1, 6, 7)
    ..close()
    ..moveTo(7, 7)
    ..quadraticBezierTo(7, -5, 17, -4)
    ..quadraticBezierTo(17, 4, 7, 7)
    ..close();

  static final silhouette = Path()
    ..addPath(stems, Offset.zero)
    ..addPath(leaves, Offset.zero);

  static Path _buildStems() {
    final path = Path();
    for (var stalk = 0; stalk < 2; stalk++) {
      for (var joint = 0; joint < 3; joint++) {
        path.addRRect(
          RRect.fromRectAndRadius(
            Rect.fromLTWH(stalk * 7.0, joint * 7.0, 5, 6),
            const Radius.circular(1.3),
          ),
        );
      }
    }
    return path;
  }
}

/// Decorative sugarcane motif used in the Beranda and kloter banners.
class CanePatternPainter extends CustomPainter {
  const CanePatternPainter();

  @override
  void paint(Canvas canvas, Size size) {
    final outline = Paint()
      ..color = const Color(0x08D6E9DB)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.6;
    final leaf = Paint()..color = const Color(0x08D6E9DB);
    for (var row = 0; row * 29 < size.height + 29; row++) {
      for (var col = 0; col * 28 < size.width + 28; col++) {
        canvas.save();
        canvas.translate(col * 28 + (row.isOdd ? 14 : 0), row * 29.0);
        canvas.rotate(.35);
        canvas.drawPath(CaneMotif.stems, outline);
        canvas.drawPath(CaneMotif.leaves, leaf);
        canvas.restore();
      }
    }
  }

  @override
  bool shouldRepaint(covariant CanePatternPainter oldDelegate) => false;
}
