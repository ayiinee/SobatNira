import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sobatnira/features/kloter/sugar_stock_page.dart';
import 'package:sobatnira/features/pekerjaan/review_api.dart';
import 'package:sobatnira/widgets/summary_card.dart';

const _lotId = 'lot-a';
const _lot = (id: _lotId, code: 'A-01');
const _date = '2026-11-16T04:52:00Z';

Json _source(String id, String code) => {
  'originLotId': id,
  'lotCode': code,
  'gradeCode': 'A',
  'quality': 'good',
  'onHandKg': '12.5',
  'reservedKg': '0',
  'availableKg': '12.5',
};

Json _movement(String reason) => {
  'kind': 'production',
  'gradeCode': 'A',
  'quantityDeltaKg': '25',
  'reason': reason,
  'createdAt': _date,
  'actorId': 'fixture',
};

FactoryScope _scope(String role) => FactoryScope.fromJson({
  'tenantId': 'tenant',
  'factoryId': 'factory',
  'tenantName': 'Tenant',
  'factoryName': 'Pabrik Uji',
  'role': role,
});

ReviewApi _api({
  required List<Json> sources,
  bool active = true,
  bool synthetic = false,
  String? lotId = _lotId,
  List<int>? historyOffsets,
}) {
  final api = ReviewApi(
    'fixture',
    baseUrl: 'http://localhost',
    client: MockClient((request) async {
      expect(request.method, 'GET');
      final url = request.url;
      final category = {'synthetic': '$synthetic'};
      final scope = {...category, 'lotId': ?lotId};
      if (url.path.endsWith('/stock/sugarcane')) {
        expect(url.queryParameters, {
          'lotId': lotId,
          if (synthetic) 'synthetic': 'true',
        });
        return http.Response(jsonEncode({'quantityKg': '0'}), 200);
      }
      if (url.path.endsWith('/lots/$lotId/juice/availability')) {
        expect(url.queryParameters, {if (synthetic) 'synthetic': 'true'});
        return http.Response(
          jsonEncode({'onHandMl': '65000', 'availableMl': '50250'}),
          200,
        );
      }
      if (url.path == '/tenants/tenant/factories/factory/production/sugar') {
        expect(url.queryParameters, scope);
        return http.Response(
          jsonEncode({
            'active': active,
            'activatedAt': active ? _date : null,
            'limitation': 'Pengeluaran selain rework belum dicatat.',
            if (lotId == null)
              'totals': {
                'grossWeightKg': '25',
                'reusedWeightKg': '0',
                'netAdditionalKg': '25',
                'caneKg': '0',
                'juiceOnHandMl': '135000',
              },
            'sources': sources,
          }),
          200,
        );
      }
      expect(
        url.path,
        '/tenants/tenant/factories/factory/production/sugar/history',
      );
      final offset = int.parse(url.queryParameters['offset']!);
      expect(url.queryParameters, {
        ...scope,
        'limit': '20',
        'offset': '$offset',
      });
      historyOffsets?.add(offset);
      final items = !active
          ? <Json>[]
          : offset == 0
          ? [for (var i = 0; i < 20; i++) _movement('Mutasi kloter A $i')]
          : [_movement('Mutasi kloter A halaman kedua')];
      return http.Response(
        jsonEncode({'items': items, 'hasMore': active && offset == 0}),
        200,
      );
    }),
  );
  addTearDown(api.close);
  return api;
}

Future<void> _show(WidgetTester tester, Widget home, Size size) async {
  await tester.binding.setSurfaceSize(size);
  addTearDown(() => tester.binding.setSurfaceSize(null));
  await tester.pumpWidget(MaterialApp(home: home));
  await tester.pumpAndSettle();
}

Future<void> _reveal(WidgetTester tester, String label) async {
  await tester.scrollUntilVisible(
    find.text(label),
    480,
    maxScrolls: 25,
    scrollable: find
        .descendant(
          of: find.byType(SugarStockPage),
          matching: find.byType(Scrollable),
        )
        .first,
  );
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('lot stock and both history pages use the selected lot only', (
    tester,
  ) async {
    final offsets = <int>[];
    final api = _api(
      sources: [_source('lot-a', 'A-01'), _source('lot-b', 'B-02')],
      historyOffsets: offsets,
    );
    await _show(
      tester,
      Scaffold(
        body: SugarStockCard(api: api, scope: _scope('owner'), lot: _lot),
      ),
      const Size(320, 1200),
    );
    expect(find.text('Stok kloter'), findsOneWidget);
    expect(find.text('Stok tebu'), findsOneWidget);
    expect(find.text('50,25 L'), findsOneWidget);
    expect(find.text('65 L'), findsNothing);
    expect(find.text('12,5 kg'), findsOneWidget);
    expect(find.text('25 kg'), findsNothing);
    expect(find.text('Saldo gula belum mencakup pengiriman.'), findsOneWidget);
    expect(find.text('Riwayat gula kloter'), findsOneWidget);
    await tester.tap(find.text('Lihat stok dan riwayat'));
    await tester.pumpAndSettle();

    expect(find.text('Kloter A-01'), findsOneWidget);
    expect(
      find.text('Pengeluaran selain rework belum dicatat.'),
      findsOneWidget,
    );
    expect(find.text('Ringkasan seluruh pabrik'), findsNothing);
    expect(find.text('Sumber gula kloter A-01'), findsOneWidget);
    expect(find.text('Asal: A-01'), findsOneWidget);
    expect(find.text('Asal: B-02'), findsNothing);
    await _reveal(tester, 'Riwayat gula kloter');
    expect(find.text('Riwayat gula kloter'), findsOneWidget);
    await _reveal(tester, 'Mutasi kloter A 0');
    expect(find.text('Mutasi kloter A 0'), findsOneWidget);

    await _reveal(tester, 'Berikutnya');
    await tester.tap(find.text('Berikutnya'));
    await tester.pumpAndSettle();
    await _reveal(tester, 'Mutasi kloter A halaman kedua');
    expect(find.text('Mutasi kloter A halaman kedua'), findsOneWidget);
    expect(
      tester
          .widget<TextButton>(find.widgetWithText(TextButton, 'Berikutnya'))
          .onPressed,
      isNull,
    );
    expect(offsets, [0, 20]);
    expect(tester.takeException(), isNull);
  });

  testWidgets('inactive lot stock card fits enlarged text at 320px', (
    tester,
  ) async {
    await _show(
      tester,
      Scaffold(
        body: MediaQuery(
          data: const MediaQueryData(textScaler: TextScaler.linear(2)),
          child: SingleChildScrollView(
            child: SugarStockCard(
              api: _api(sources: [], active: false),
              scope: _scope('owner'),
              lot: _lot,
            ),
          ),
        ),
      ),
      const Size(320, 800),
    );
    final title = tester.widget<Text>(find.text('Stok kloter'));
    expect(title.style?.fontSize, 23);
    expect(title.style?.color, Colors.white);
    expect(find.text('Saldo awal gula pabrik belum dicatat'), findsOneWidget);
    expect(find.text('Saldo gula belum mencakup pengiriman.'), findsOneWidget);
    expect(find.text('Gula baik'), findsNothing);
    final action = find.widgetWithText(
      OutlinedButton,
      'Lihat stok dan riwayat',
    );
    await tester.ensureVisible(action);
    await tester.pumpAndSettle();
    expect(action.hitTestable(), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('factory page keeps totals and factory-wide history', (
    tester,
  ) async {
    final api = _api(sources: [], active: false, lotId: null);
    await _show(
      tester,
      SugarStockPage(api: api, scope: _scope('owner')),
      const Size(320, 800),
    );
    expect(find.text('Stok pabrik'), findsOneWidget);
    expect(find.text('Stok tebu'), findsOneWidget);
    expect(
      find.descendant(
        of: find.byType(NiraSummaryPair),
        matching: find.text('0 kg'),
      ),
      findsOneWidget,
    );
    expect(find.text('Stok fisik nira'), findsOneWidget);
    expect(find.text('135 L'), findsOneWidget);
    await _reveal(tester, 'Riwayat seluruh pabrik');
    expect(find.text('Riwayat seluruh pabrik'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  for (final (role, synthetic) in [
    ('admin', true),
    ('owner', false),
    ('admin', false),
  ]) {
    testWidgets(
      'empty lot and opening permissions for $role, synthetic $synthetic',
      (tester) async {
        await _show(
          tester,
          SugarStockPage(
            api: _api(sources: [], active: false, synthetic: synthetic),
            scope: _scope(role),
            lot: _lot,
            synthetic: synthetic,
          ),
          const Size(320, 900),
        );
        expect(
          find.text(synthetic ? 'Kloter A-01 · Data sintetis' : 'Kloter A-01'),
          findsOneWidget,
        );
        expect(find.text('Sumber gula kloter A-01'), findsOneWidget);
        expect(
          find.text('Belum ada sumber gula tercatat untuk kloter ini.'),
          findsOneWidget,
        );
        expect(find.text('Catat saldo awal pabrik'), findsNothing);
      },
    );
  }

  testWidgets('admin can record the opening balance from factory stock', (
    tester,
  ) async {
    await _show(
      tester,
      SugarStockPage(
        api: _api(sources: [], active: false, lotId: null),
        scope: _scope('admin'),
      ),
      const Size(430, 900),
    );
    await tester.tap(find.text('Catat saldo awal pabrik'));
    await tester.pumpAndSettle();
    expect(
      find.descendant(
        of: find.byType(AlertDialog),
        matching: find.widgetWithText(FilledButton, 'Catat saldo awal pabrik'),
      ),
      findsOneWidget,
    );
    expect(find.text('Saldo awal hasil hitung fisik'), findsOneWidget);
    await tester.tap(find.text('Batal'));
    await tester.pumpAndSettle();
    expect(find.text('Catat saldo awal pabrik'), findsOneWidget);
  });
}
