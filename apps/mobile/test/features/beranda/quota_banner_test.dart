import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sobatnira/features/beranda/quota_banner.dart';

Map<String, dynamic> _q({
  Object? plan = const {'code': 'p', 'name': 'P'},
  int used = 10,
  int? quota = 100,
  int ai = 0,
  int? aiQuota = 10,
  String? level,
  String? notesLevel,
  String? aiLevel,
}) => {
  'plan': plan,
  'notes': {'used': used, 'quota': quota},
  'aiReports': {'used': ai, 'quota': aiQuota},
  'level': level,
  'notesLevel': notesLevel,
  'aiLevel': aiLevel,
};

Future<void> _pump(
  WidgetTester tester,
  Future<Map<String, dynamic>> Function() load,
) async {
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(
        body: QuotaBanner(key: UniqueKey(), load: load),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('shows nothing when level is null or load fails', (t) async {
    await _pump(t, () async => _q());
    expect(find.byKey(const ValueKey('quota-banner')), findsNothing);
    await _pump(t, () async => _q(plan: null, level: 'WARNING'));
    expect(find.byKey(const ValueKey('quota-banner')), findsNothing);
    await _pump(t, () async => throw Exception('403'));
    expect(find.byKey(const ValueKey('quota-banner')), findsNothing);
  });

  testWidgets('WARNING shows percent rounded down', (t) async {
    await _pump(
      t,
      () async =>
          _q(used: 857, quota: 1000, level: 'WARNING', notesLevel: 'WARNING'),
    );
    expect(
      find.text('Pemakaian nota bulan ini sudah 85% dari kuota paket.'),
      findsOneWidget,
    );
  });

  testWidgets('EXCEEDED notes shows exceeded text', (t) async {
    await _pump(
      t,
      () async => _q(used: 101, level: 'EXCEEDED', notesLevel: 'EXCEEDED'),
    );
    expect(
      find.text(
        'Kuota nota bulan ini sudah terlampaui. Nota tetap diterima dan kelebihannya dicatat.',
      ),
      findsOneWidget,
    );
  });

  testWidgets('aiReports used >= quota adds AI line, also quota 0', (t) async {
    await _pump(t, () async => _q(ai: 10, level: 'EXCEEDED'));
    expect(
      find.text('Kuota laporan AI bulan ini sudah habis.'),
      findsOneWidget,
    );
    await _pump(t, () async => _q(ai: 0, aiQuota: 0, level: 'EXCEEDED'));
    expect(
      find.text('Kuota laporan AI bulan ini sudah habis.'),
      findsOneWidget,
    );
    await _pump(t, () async => _q(aiQuota: null));
    expect(find.byKey(const ValueKey('quota-banner')), findsNothing);
  });

  testWidgets('AI-only WARNING with notes at 60% shows no notes line', (
    t,
  ) async {
    await _pump(
      t,
      () async => _q(used: 60, level: 'WARNING', aiLevel: 'WARNING', ai: 9),
    );
    expect(find.byKey(const ValueKey('quota-banner')), findsNothing);
  });

  testWidgets('notes EXCEEDED with quota 0 shows exceeded text', (t) async {
    await _pump(
      t,
      () async =>
          _q(used: 0, quota: 0, level: 'EXCEEDED', notesLevel: 'EXCEEDED'),
    );
    expect(find.textContaining('terlampaui'), findsOneWidget);
  });
}
