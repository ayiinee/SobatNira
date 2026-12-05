import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sobatnira/features/agents/agents_backend.dart';
import 'package:sobatnira/features/agents/agents_page.dart';
import 'package:sobatnira/features/agents/analisis_produksi_page.dart';
import 'package:sobatnira/features/agents/laporan_agents_page.dart';
import 'package:sobatnira/features/agents/nota_detail_page.dart';
import 'package:sobatnira/features/agents/pantau_nota_page.dart';
import 'package:sobatnira/features/agents/agents_widgets.dart';
import 'package:sobatnira/features/agents/pola_page.dart';
import 'package:sobatnira/features/agents/agents_charts.dart';
import 'package:sobatnira/features/agents/simulasi_page.dart';
import 'package:sobatnira/features/agents/tanya_ai_page.dart';
import 'package:sobatnira/features/agents/telusuri_produksi_page.dart';
import 'package:sobatnira/sobatnira_ui.dart';
import 'package:sobatnira/features/pekerjaan/review_api.dart';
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

/// Demo data with every request recorded, optionally in synthetic mode.
class _Recording extends DemoAgentsBackend {
  _Recording({this.synthetic = false, this.onCapability, this.onAsk})
    : super(latency: Duration.zero);

  @override
  final bool synthetic;
  final Json? Function(String operation, Json arguments)? onCapability;
  final Json? Function(Json body)? onAsk;
  final calls = <(String, Json)>[];

  @override
  Future<Json> capability(String operation, Json arguments) async {
    calls.add((operation, arguments));
    return onCapability?.call(operation, arguments) ??
        await super.capability(operation, arguments);
  }

  @override
  Future<Json> ask(Json body) async {
    calls.add(('ask', body));
    return onAsk?.call(body) ?? await super.ask(body);
  }
}

class _NoBatches extends DemoAgentsBackend {
  _NoBatches() : super(latency: Duration.zero);

  @override
  Future<Json> batches(int offset) async => {
    'items': <Json>[],
    'nextOffset': null,
  };
}

Json _note(int i) => {
  'task_id': 'task-$i',
  'document_id': 'doc-$i',
  'status': 'MANUAL_REVIEW_REQUIRED',
  'document_type': 'PRODUCTION_NOTE',
  'received_at': '2026-11-30T01:00:00Z',
  'reasons': [
    {'code': i.isEven ? 'UNKNOWN_LAYOUT' : 'OUTPUT_ROW_VERIFICATION_REQUIRED'},
  ],
};

void main() {
  testWidgets('demo owner gets the Agents tab and its hub', (tester) async {
    // Asset reads are real I/O; load the offline dataset outside the fake clock once.
    await tester.runAsync(DemoAgentsBackend.demoInsights);
    await tester.binding.setSurfaceSize(const Size(430, 932));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(const SobatNiraApp(connected: false));
    await tester.pumpAndSettle();
    await tester.tap(find.bySemanticsLabel('Agents'));
    await tester.pumpAndSettle();
    expect(find.byType(AgentsPage), findsOneWidget);
    // Analisis Pintar: every tool is a card.
    expect(find.text('Analisis Pintar'), findsOneWidget);
    final tools = find.byType(Scrollable).first;
    for (final title in [
      'Pola dan Penyebab',
      'Simulasi',
      'Target',
      'Telusuri Produksi',
      'Pantau Nota',
      'Analisis Grade',
      'Laporan',
    ]) {
      await tester.scrollUntilVisible(find.text(title), 200, scrollable: tools);
      expect(find.text(title), findsOneWidget);
    }
    // Swiping left opens Insight Data, whose badge counts findings that need attention.
    await tester.fling(find.byType(TabBarView), const Offset(-400, 0), 1000);
    await tester.pumpAndSettle();
    expect(find.text('Rantai rendemen'), findsOneWidget);
    expect(find.textContaining('kloter,'), findsOneWidget);
    expect(
      find.bySemanticsLabel(RegExp(r'temuan perlu perhatian')),
      findsOneWidget,
    );
    final insight = find.byType(Scrollable).at(1);
    await tester.scrollUntilVisible(
      find.text('Temuan'),
      200,
      scrollable: insight,
    );
    expect(find.text('Rendemen di bawah target'), findsOneWidget);
    // Tanya AI is a conversation.
    await tester.tap(find.text('Tanya AI'));
    await tester.pumpAndSettle();
    expect(find.text('Ringkas kondisi pabrik'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('Tanya AI keeps the conversation and draws the answer chart', (
    tester,
  ) async {
    await tester.runAsync(DemoAgentsBackend.demoInsights);
    await tester.binding.setSurfaceSize(const Size(430, 932));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final opened = <Json>[];
    await tester.pumpWidget(
      MaterialApp(
        theme: niraTheme(),
        home: Scaffold(
          body: TanyaAiTab(
            backend: DemoAgentsBackend(latency: Duration.zero),
            period: AgentPeriod.lastDays(30),
            onPeriod: (_) {},
            onAction: (action) {
              opened.add(action);
              return true;
            },
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Pemasok mana yang rendemennya paling tinggi?'));
    await tester.pumpAndSettle();
    expect(
      find.text('Pemasok mana yang rendemennya paling tinggi?'),
      findsOneWidget,
    );
    expect(find.textContaining('Tertinggi:'), findsOneWidget);
    expect(find.byType(RankBars), findsOneWidget);
    await tester.scrollUntilVisible(
      find.text('Buka di Pola'),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(find.text('Buka di Pola'));
    expect(opened.single['type'], 'open_pola');
    // Follow-up suggestions leave out what was already asked.
    expect(find.text('Ringkas kondisi pabrik'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('owner moves from a pattern to a simulation and a saved target', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(430, 932));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.runAsync(DemoAgentsBackend.demoInsights);
    final backend = DemoAgentsBackend(latency: Duration.zero);
    final period = AgentPeriod.lastDays(30);
    await tester.pumpWidget(
      MaterialApp(
        theme: niraTheme(),
        home: PolaPage(
          backend: backend,
          onNavigate: (_) {},
          period: period,
          initialDimension: 'supplier',
          initialMetric: 'rendemen',
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Rendemen per pemasok'), findsOneWidget);
    expect(find.textContaining('Rata-rata pabrik'), findsOneWidget);
    expect(find.textContaining('Selisih'), findsOneWidget);
    await tester.ensureVisible(find.text('Chef'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Chef'));
    await tester.pumpAndSettle();
    expect(find.text('Grade teratas per chef'), findsOneWidget);
    expect(find.text('Eko'), findsOneWidget);

    await tester.pumpWidget(
      MaterialApp(
        theme: niraTheme(),
        home: SimulasiPage(
          backend: backend,
          onNavigate: (_) {},
          period: period,
          focus: 'rendemen',
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.textContaining('Sama dengan sekarang'), findsOneWidget);
    final slider = find.byType(Slider).first;
    await tester.drag(slider, const Offset(120, 0));
    await tester.pumpAndSettle();
    expect(find.textContaining('dibanding sekarang'), findsOneWidget);
    await tester.scrollUntilVisible(
      find.text('Jadikan target'),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(find.text('Jadikan target'));
    await tester.pumpAndSettle();
    expect(
      find.textContaining('target disimpan dari simulasi'),
      findsOneWidget,
    );
    expect(
      (await backend.targets()).map((t) => t['metric']),
      contains('rendemen'),
    );
  });

  testWidgets('the offline dataset carries findings and every breakdown', (
    tester,
  ) async {
    final data = await tester.runAsync(DemoAgentsBackend.demoInsights);
    final report = data!['report'] as Json;
    expect(report['findings'], isNotEmpty);
    expect((report['breakdowns'] as Json).keys, contains('chef'));
  });

  test('evidence box is kept only for the shown photo in normalized space', () {
    Map<String, Object?> field(Object? evidence) => {
      'status': 'READ',
      'normalized_value': 250,
      'evidence': [evidence],
    };
    final box = {
      'asset_id': 'a1',
      'coordinate_space': 'ORIGINAL_IMAGE_NORMALIZED',
      'bbox': [0.1, 0.2, 0.3, 0.1],
    };
    final fields = notaFields({
      'batches': [
        {'hasil_kg': field(box)},
        {
          'hasil_kg': field({...box, 'asset_id': 'other'}),
        },
        {
          'hasil_kg': field({...box, 'coordinate_space': 'PREVIEW_PIXELS'}),
        },
        {
          'hasil_kg': field({
            ...box,
            'bbox': [0.9, 0.2, 0.3, 0.1],
          }),
        },
      ],
    }, 'a1');
    expect(fields.map((f) => f.label), [
      'HASIL (kg), baris 1',
      'HASIL (kg), baris 2',
      'HASIL (kg), baris 3',
      'HASIL (kg), baris 4',
    ]);
    expect(fields.first.box, const Rect.fromLTWH(0.1, 0.2, 0.3, 0.1));
    expect(fields.skip(1).map((f) => f.box), everyElement(isNull));
  });

  testWidgets(
    'assistant compare action applies and Batalkan restores the view',
    (tester) async {
      await _mount(
        tester,
        AnalisisProduksiPage(
          backend: DemoAgentsBackend(latency: Duration.zero),
          onNavigate: (_) {},
        ),
      );
      expect(find.text('Periode sebelumnya'), findsNothing);
      await _tap(
        tester,
        find.text('Grade mana yang memberi perubahan terbesar?'),
      );
      await _tap(
        tester,
        find.widgetWithText(OutlinedButton, 'Tampilkan perbandingan'),
      );
      expect(find.text('Periode sebelumnya'), findsOneWidget);
      expect(find.text('Selisih'), findsWidgets);
      await _tap(tester, find.text('Batalkan'));
      expect(find.text('Periode sebelumnya'), findsNothing);
      expect(find.text('Batalkan'), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('compare action for periods the chart does not show is refused', (
    tester,
  ) async {
    final backend = _Recording(
      onAsk: (_) => {
        'status': 'ok',
        'answer': 'November dibanding Oktober.',
        'actions': [
          {
            'type': 'compare_periods',
            'args': {
              'first': {
                'from': '2026-09-30T17:00:00.000Z',
                'before': '2026-10-31T17:00:00.000Z',
              },
              'second': {
                'from': '2026-10-31T17:00:00.000Z',
                'before': '2026-11-30T17:00:00.000Z',
              },
            },
            'label': 'Tampilkan perbandingan',
          },
        ],
      },
    );
    await _mount(
      tester,
      AnalisisProduksiPage(backend: backend, onNavigate: (_) {}),
    );
    await _tap(tester, find.text('Apa yang berubah?'));
    await _tap(
      tester,
      find.widgetWithText(OutlinedButton, 'Tampilkan perbandingan'),
    );
    expect(
      find.text('Tampilan ini belum tersedia di halaman ini.'),
      findsOneWidget,
    );
    expect(find.text('Periode sebelumnya'), findsNothing);
    expect(find.text('Batalkan'), findsNothing);
  });

  testWidgets('synthetic mode reaches every report read and question', (
    tester,
  ) async {
    final backend = _Recording(synthetic: true);
    await _mount(
      tester,
      LaporanAgentsPage(backend: backend, onNavigate: (_) {}),
    );
    await _tap(tester, find.text('Ringkas untuk rapat'));
    final snapshot = backend.calls
        .firstWhere((c) => c.$1 == 'get_report_snapshot')
        .$2;
    final question = backend.calls.firstWhere((c) => c.$1 == 'ask').$2;
    expect(snapshot['synthetic'], isTrue);
    expect((question['context'] as Json)['synthetic'], isTrue);

    final analysis = _Recording(synthetic: true);
    await tester.pumpWidget(
      MaterialApp(
        home: AnalisisProduksiPage(backend: analysis, onNavigate: (_) {}),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      analysis.calls
          .firstWhere((c) => c.$1 == 'compare_production_periods')
          .$2['synthetic'],
      isTrue,
    );
  });

  testWidgets(
    'Pantau Nota pages with a string offset, filters by reason and undoes',
    (tester) async {
      final backend = _Recording(
        onCapability: (operation, args) {
          if (operation != 'get_document_attention') return null;
          final offset = int.parse(args['offset'] as String? ?? '0');
          final reason = args['issueCode'] as String?;
          final all = [for (var i = 0; i < 21; i++) _note(i)]
              .where(
                (n) =>
                    reason == null ||
                    (n['reasons'] as List).first['code'] == reason,
              )
              .toList();
          final page = all.skip(offset).take(20).toList();
          return {
            'data_status': 'complete',
            'result': {
              'matching': all.length,
              'byReason': [
                {'code': 'UNKNOWN_LAYOUT', 'count': 11},
                {'code': 'OUTPUT_ROW_VERIFICATION_REQUIRED', 'count': 10},
              ],
              'items': page,
              'nextOffset': offset + page.length < all.length
                  ? offset + 20
                  : null,
            },
          };
        },
      );
      await _mount(
        tester,
        PantauNotaPage(backend: backend, onNavigate: (_) {}),
      );
      expect(find.text('21'), findsOneWidget);
      await _tap(tester, find.text('Muat nota berikutnya'));
      final paged = backend.calls
          .where((c) => c.$1 == 'get_document_attention')
          .last
          .$2;
      expect(paged['offset'], '20');
      expect(find.text('Muat nota berikutnya'), findsNothing);

      await _tap(
        tester,
        find.text('Template nota belum dikenali (11)', skipOffstage: false),
      );
      expect(backend.calls.last.$2['issueCode'], 'UNKNOWN_LAYOUT');
      expect(backend.calls.last.$2.containsKey('offset'), isFalse);
      expect(find.text('11'), findsOneWidget);

      await _tap(
        tester,
        find.text('Template nota belum dikenali (11)', skipOffstage: false),
      );
      expect(backend.calls.last.$2.containsKey('issueCode'), isFalse);
      expect(find.text('21'), findsOneWidget);
    },
  );

  testWidgets(
    'empty factory: trace says nothing is recorded yet and export is disabled',
    (tester) async {
      await _mount(
        tester,
        TelusuriProduksiPage(backend: _NoBatches(), onNavigate: (_) {}),
      );
      expect(
        find.text('Belum ada batch yang tercatat di pabrik ini.'),
        findsOneWidget,
      );
      await tester.enterText(find.byType(TextField), 'B-99');
      await tester.pump(const Duration(milliseconds: 400));
      await tester.pumpAndSettle();
      expect(find.text('Tidak ada batch dengan kode itu.'), findsOneWidget);

      final backend = _Recording(
        onCapability: (operation, _) => operation == 'get_report_snapshot'
            ? {'data_status': 'no_data', 'result': <String, dynamic>{}}
            : null,
      );
      await tester.pumpWidget(
        MaterialApp(
          home: LaporanAgentsPage(backend: backend, onNavigate: (_) {}),
        ),
      );
      await tester.pumpAndSettle();
      final button = find.widgetWithText(
        FilledButton,
        'Belum ada produksi untuk dilaporkan',
      );
      expect(button, findsOneWidget);
      expect(tester.widget<FilledButton>(button).onPressed, isNull);
    },
  );

  testWidgets('report export moves from processing to ready', (tester) async {
    await _mount(
      tester,
      LaporanAgentsPage(
        backend: DemoAgentsBackend(latency: Duration.zero),
        onNavigate: (_) {},
      ),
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
