import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';

/// Banner kuota paket untuk owner. Tidak tampil bila tidak ada paket, tidak
/// ada peringatan, atau pengambilan data gagal (mis. 403 untuk non-owner).
class QuotaBanner extends StatefulWidget {
  const QuotaBanner({required this.load, super.key});

  final Future<Map<String, dynamic>> Function() load;

  @override
  State<QuotaBanner> createState() => _QuotaBannerState();
}

class _QuotaBannerState extends State<QuotaBanner> {
  late final Future<List<String>> _lines = _fetch();

  Future<List<String>> _fetch() async {
    try {
      final q = await widget.load();
      if (q['plan'] == null) return const [];
      final notes = q['notes'] as Map?;
      final ai = q['aiReports'] as Map?;
      final lines = <String>[];
      final used = notes?['used'], quota = notes?['quota'];
      if (q['level'] != null && used is num && quota is num && quota > 0) {
        if (used >= quota) {
          lines.add(
            'Kuota nota bulan ini sudah terlampaui. Nota tetap diterima dan kelebihannya dicatat.',
          );
        } else {
          // shortcut: API hanya mengirim level gabungan; ambang terkecil 50%.
          final pct = (used * 100 / quota).floor();
          if (pct >= 50) {
            lines.add('Pemakaian nota bulan ini sudah $pct% dari kuota paket.');
          }
        }
      }
      final aiUsed = ai?['used'], aiQuota = ai?['quota'];
      if (aiUsed is num && aiQuota is num && aiUsed >= aiQuota) {
        lines.add('Kuota laporan AI bulan ini sudah habis.');
      }
      return lines;
    } catch (_) {
      return const [];
    }
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<List<String>>(
    future: _lines,
    builder: (context, snapshot) {
      final lines = snapshot.data ?? const <String>[];
      if (lines.isEmpty) return const SizedBox.shrink();
      return Container(
        key: const ValueKey('quota-banner'),
        margin: const EdgeInsets.only(top: NiraSpace.md),
        padding: const EdgeInsets.all(NiraSpace.md),
        decoration: BoxDecoration(
          color: const Color(0xFFFFF4D6),
          border: Border.all(color: niraGold),
          borderRadius: BorderRadius.circular(niraRadius),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            for (final line in lines)
              Text(line, style: niraText(NiraType.caption)),
          ],
        ),
      );
    },
  );
}
