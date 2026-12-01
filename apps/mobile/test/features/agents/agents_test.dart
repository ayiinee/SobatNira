import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sobatnira/features/agents/agents_backend.dart';
import 'package:sobatnira/features/agents/agents_page.dart';
import 'package:sobatnira/features/agents/analisis_produksi_page.dart';
import 'package:sobatnira/features/agents/laporan_agents_page.dart';
import 'package:sobatnira/features/agents/nota_detail_page.dart';
import 'package:sobatnira/main.dart';

Future<void> _mount(WidgetTester tester, Widget page) async {
  await tester.binding.setSurfaceSize(const Size(430, 2600));
  addTearDown(() => tester.binding.setSurfaceSize(null));
  await tester.pumpWidget(MaterialApp(home: page));
  await tester.pumpAndSettle();
}

Future<void> _tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('demo owner gets the Agents tab and its hub', (tester) async {
    await tester.binding.setSurfaceSize(const Size(430, 932));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(const SobatNiraApp(connected: false));
    await tester.pumpAndSettle();
    await tester.tap(find.bySemanticsLabel('Agents'));
    await tester.pumpAndSettle();
    expect(find.byType(AgentsPage), findsOneWidget);
    for (final title in ['Pantau Nota', 'Telusuri Produksi', 'Analisis Produksi', 'Laporan']) {
      expect(find.text(title, skipOffstage: false), findsWidgets);
    }
    expect(tester.takeException(), isNull);
  });

  test('evidence box is kept only for the shown photo in normalized space', () {
    Map<String, Object?> field(Object? evidence) => {
      'status': 'READ',
      'normalized_value': 250,
      'evidence': [evidence],
    };
    final box = {'asset_id': 'a1', 'coordinate_space': 'ORIGINAL_IMAGE_NORMALIZED', 'bbox': [0.1, 0.2, 0.3, 0.1]};
    final fields = notaFields({
      'batches': [
        {'hasil_kg': field(box)},
        {'hasil_kg': field({...box, 'asset_id': 'other'})},
        {'hasil_kg': field({...box, 'coordinate_space': 'PREVIEW_PIXELS'})},
        {'hasil_kg': field({...box, 'bbox': [0.9, 0.2, 0.3, 0.1]})},
      ],
    }, 'a1');
    expect(fields.map((f) => f.label), ['HASIL (kg), baris 1', 'HASIL (kg), baris 2', 'HASIL (kg), baris 3', 'HASIL (kg), baris 4']);
    expect(fields.first.box, const Rect.fromLTWH(0.1, 0.2, 0.3, 0.1));
    expect(fields.skip(1).map((f) => f.box), everyElement(isNull));
  });

  testWidgets('assistant compare action applies and Batalkan restores the view', (tester) async {
    await _mount(
      tester,
      AnalisisProduksiPage(backend: DemoAgentsBackend(latency: Duration.zero), onNavigate: (_) {}),
    );
    expect(find.text('Periode sebelumnya'), findsNothing);
    await _tap(tester, find.text('Grade mana yang memberi perubahan terbesar?'));
    await _tap(tester, find.widgetWithText(OutlinedButton, 'Tampilkan perbandingan'));
    expect(find.text('Periode sebelumnya'), findsOneWidget);
    expect(find.text('Selisih'), findsWidgets);
    await _tap(tester, find.text('Batalkan'));
    expect(find.text('Periode sebelumnya'), findsNothing);
    expect(find.text('Batalkan'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('report export moves from processing to ready', (tester) async {
    await _mount(
      tester,
      LaporanAgentsPage(backend: DemoAgentsBackend(latency: Duration.zero), onNavigate: (_) {}),
    );
    await _tap(tester, find.text('Buat Laporan'));
    await tester.pump(const Duration(seconds: 1));
    await tester.pumpAndSettle();
    await tester.pump(const Duration(seconds: 1));
    await tester.pumpAndSettle();
    expect(find.text('Laporan siap diunduh'), findsOneWidget);
    expect(find.text('Unduh PDF'), findsOneWidget);
    expect(find.text('Unduh XLSX'), findsOneWidget);
  });
}
