import 'dart:async';
import 'dart:convert';
import 'dart:ui' show PointerDeviceKind;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sobatnira/features/kloter/batch_detail_page.dart';
import 'package:sobatnira/features/kloter/connected_production.dart';
import 'package:sobatnira/features/kloter/demo_production.dart';
import 'package:sobatnira/features/kloter/detail_fields.dart';
import 'package:sobatnira/features/kloter/kloter_detail_page.dart';
import 'package:sobatnira/features/kloter/kloter_detail_widgets.dart';
import 'package:sobatnira/features/kloter/kloter_process_page.dart';
import 'package:sobatnira/features/kloter/official_batch_workflow.dart';
import 'package:sobatnira/features/pekerjaan/review_api.dart';
import 'package:sobatnira/sobatnira_ui.dart';
import 'package:sobatnira/widgets/nira_loading.dart';

final detailScope = FactoryScope.fromJson({
  'tenantId': 'tenant',
  'tenantName': 'Tenant',
  'factoryId': 'factory',
  'factoryName': 'Pabrik uji',
  'role': 'admin',
});

Json detailLotRecord() => {
  'id': 'lot',
  'displayCode': 'KLOTER-UJI',
  'receivedAt': '2026-11-10T02:00:00Z',
  'supplierName': 'Pemasok Uji',
  'status': 'open',
  'netWeightGrams': '1500000',
  'caneTypeCode': 'BL',
  'brix': '18.5',
  'juiceProducedLiters': '250',
  'intake': {
    'document': {'revisionNumber': 1},
  },
  'milling': {
    'document': {'revisionNumber': 1},
  },
};

Json detailBatchRecord({String status = 'approved'}) => {
  'id': 'batch',
  'lot_id': 'lot',
  'code': 'BATCH-UJI',
  'wok_number': 1,
  'status': status,
  'is_synthetic': false,
  'occurred_at': '2026-11-10T04:00:00Z',
  'quantity_ml': '83500.125',
  'physical_weight_kg': '29.25',
  'grades': [
    {'code': 'A', 'weightKg': '27', 'pricePerKgRupiah': '20000'},
  ],
  'finalSugarKg': '27',
  'exactValueRupiah': '540000',
  'costSaved': true,
  'remainingMl': '0',
};

http.Response detailResponse(Object value) => http.Response(
  jsonEncode(value),
  200,
  headers: {'content-type': 'application/json'},
);

Widget detailLotPage(
  ReviewApi api,
  DemoProduction demo, {
  FactoryScope? scope,
  String? millingRevision,
}) {
  final lot = connectedLot(detailLotRecord());
  return KloterDetailPage(
    kloter: lot,
    demo: demo,
    onNavigate: (_) {},
    production: OfficialLotBatches(
      api: api,
      scope: scope ?? detailScope,
      lotId: 'lot',
      kloterCode: lot.code,
      caneWeight: lot.weight,
      kloter: lot,
      millingRevision: millingRevision,
      onOpenPekerjaan: () {},
      onNavigate: (_) {},
      onChanged: () {},
      reportLink: ([id]) async {},
    ),
  );
}

void main() {
  setUpAll(() async {
    final inter = FontLoader('Inter');
    for (final weight in ['Regular', 'Medium', 'SemiBold', 'Bold']) {
      inter.addFont(
        rootBundle.load('assets/sobatnira/fonts/Inter-$weight.ttf'),
      );
    }
    await inter.load();
  });

  testWidgets(
    'lot history shortcut animates on hover and tap and respects reduced motion',
    (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(320, 880);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);
      final demo = DemoProduction.empty();
      addTearDown(demo.dispose);
      var historyOpens = 0;

      Future<void> showDetail({bool reduceMotion = false}) async {
        await tester.pumpWidget(
          MaterialApp(
            theme: niraTheme(),
            builder: (context, child) => MediaQuery(
              data: MediaQuery.of(context).copyWith(
                disableAnimations: reduceMotion,
                textScaler: TextScaler.linear(reduceMotion ? 1.8 : 1),
              ),
              child: child!,
            ),
            home: KloterDetailPage(
              kloter: connectedLot(detailLotRecord()),
              demo: demo,
              onNavigate: (_) {},
              onOpenHistory: () => historyOpens++,
            ),
          ),
        );
        await tester.pumpAndSettle();
        await tester.scrollUntilVisible(
          find.text('Riwayat perubahan kloter'),
          150,
        );
        await tester.pumpAndSettle();
      }

      final history = find.byWidgetPredicate(
        (widget) =>
            widget is Semantics &&
            widget.properties.label == 'Riwayat perubahan kloter',
      );
      final arrow = find.descendant(
        of: history,
        matching: find.byIcon(Icons.chevron_right_rounded),
      );

      await showDetail();
      final historyRect = tester.getRect(history);
      expect(find.text('Stok gula kloter'), findsNothing);
      expect(historyRect.width, 320 - 2 * NiraSpace.lg);

      final arrowStart = tester.getCenter(arrow).dx;
      final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
      await mouse.addPointer(location: const Offset(2, 2));
      await mouse.moveTo(historyRect.center);
      await tester.pumpAndSettle();
      expect(tester.getCenter(arrow).dx, greaterThan(arrowStart));
      await mouse.removePointer();
      await tester.pumpAndSettle();
      expect(tester.getCenter(arrow).dx, arrowStart);

      await tester.tapAt(historyRect.bottomLeft + const Offset(6, -6));
      expect(historyOpens, 1);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 60));
      expect(tester.getCenter(arrow).dx, greaterThan(arrowStart));
      await tester.pumpAndSettle();
      expect(tester.getCenter(arrow).dx, arrowStart);

      await showDetail(reduceMotion: true);
      final quietArrow = tester.getCenter(arrow).dx;
      await mouse.addPointer(location: const Offset(2, 2));
      await mouse.moveTo(tester.getCenter(history));
      await tester.pumpAndSettle();
      expect(tester.getCenter(arrow).dx, quietArrow);
      await mouse.removePointer();
      await tester.tap(history);
      expect(historyOpens, 2);
    },
  );

  for (final total in [20, 21]) {
    testWidgets('paginates $total batch records without an empty page', (
      tester,
    ) async {
      final demo = DemoProduction.empty();
      addTearDown(demo.dispose);
      final api = ReviewApi(
        'fixture',
        client: MockClient((request) async {
          final query = request.url.queryParameters;
          expect(query['lotId'], 'lot');
          final offset = int.parse(query['offset']!);
          final limit = int.parse(query['limit']!);
          return detailResponse({
            'items': [
              for (var i = 1; i <= total; i++)
                {...detailBatchRecord(), 'code': 'BATCH-$i', 'wok_number': i},
            ].skip(offset).take(limit).toList(),
          });
        }),
      );
      addTearDown(api.close);
      await tester.pumpWidget(
        MaterialApp(theme: niraTheme(), home: detailLotPage(api, demo)),
      );
      await tester.pumpAndSettle();
      final next = find.byTooltip('Berikutnya');
      if (total == 20) {
        await tester.scrollUntilVisible(find.text('Batch 20'), 180);
        expect(find.text('Semua tervalidasi'), findsNothing);
        expect(find.text('Batch 20'), findsOneWidget);
        expect(next, findsNothing);
      } else {
        await tester.scrollUntilVisible(next, 180);
        await tester.pumpAndSettle();
        expect(find.text('Batch 20'), findsOneWidget);
        expect(find.text('Batch 21'), findsNothing);
        await tester.tap(next);
        await tester.pumpAndSettle();
        await tester.scrollUntilVisible(find.text('Batch 21'), 180);
        expect(find.text('Batch 21'), findsOneWidget);
        expect(find.text('Batch 20'), findsNothing);
        expect(next, findsNothing);
      }
    });
  }

  testWidgets('batch header reflects fetched correction and cancellation', (
    tester,
  ) async {
    final demo = DemoProduction.empty();
    addTearDown(demo.dispose);
    final pending = Completer<http.Response>();
    final correction = {...detailBatchRecord(), 'hasCorrection': true};
    final cancelled = {
      ...detailBatchRecord(status: 'cancelled'),
      'id': 'cancelled',
      'code': 'BATCH-BATAL',
      'wok_number': 2,
    };
    final api = ReviewApi(
      'fixture',
      client: MockClient((request) async {
        final resource = request.url.pathSegments.last;
        return switch (resource) {
          'batches' => detailResponse({
            'items': [correction, cancelled],
          }),
          'batch' => pending.future,
          'cancelled' => detailResponse(cancelled),
          _ => http.Response('{}', 404),
        };
      }),
    );
    addTearDown(api.close);
    await tester.pumpWidget(
      MaterialApp(theme: niraTheme(), home: detailLotPage(api, demo)),
    );
    await tester.pumpAndSettle();

    Future<void> open(String code) async {
      final tile = find.text(code);
      await tester.scrollUntilVisible(tile, 180);
      await tester.pumpAndSettle();
      await tester.tap(tile);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 350));
    }

    await open('Batch 1');
    expect(find.byType(NiraLoading), findsOneWidget);
    expect(find.text('Tervalidasi'), findsNothing);
    pending.complete(
      detailResponse({
        ...correction,
        'correction': {
          'id': 'correction',
          'version': 1,
          'proposed_data': {'grades': correction['grades']},
        },
      }),
    );
    await tester.pumpAndSettle();
    expect(find.text('Koreksi perlu ditinjau'), findsOneWidget);
    await tester.tap(find.byTooltip('Kembali'));
    await tester.pumpAndSettle();

    await open('Batch 2');
    await tester.pumpAndSettle();
    expect(find.text('Dibatalkan'), findsOneWidget);
    expect(find.text('Validasi'), findsNothing);
  });

  testWidgets('lot detail keeps its status visible beside or below its ID', (
    tester,
  ) async {
    final demo = DemoProduction();
    addTearDown(demo.dispose);
    addTearDown(() => tester.binding.setSurfaceSize(null));

    for (final (width, scale, lot, label) in [
      (430.0, 1.0, demo.kloter[1], 'Perlu ditinjau'),
      (320.0, 2.0, demo.kloter.first, 'Tervalidasi'),
    ]) {
      await tester.binding.setSurfaceSize(Size(width, 950));
      await tester.pumpWidget(
        MaterialApp(
          theme: niraTheme(),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: TextScaler.linear(scale)),
            child: child!,
          ),
          home: KloterDetailPage(kloter: lot, demo: demo, onNavigate: (_) {}),
        ),
      );
      await tester.pumpAndSettle();

      final header = find.byType(KloterHeading);
      final status = find.descendant(of: header, matching: find.text(label));
      final badge = tester.getRect(status);
      final code = tester.getRect(find.text(lot.code));
      final supplier = tester.getRect(find.text('Pemasok'));
      expect(badge.bottom, lessThan(supplier.top));
      expect(find.text('Stok tebu tersisa'), findsNothing);
      if (label == 'Perlu ditinjau') {
        expect(tester.widget<Text>(status).style!.color, Colors.white);
      }
      if (scale == 1) {
        expect(badge.center.dy, closeTo(code.center.dy, 1));
        expect(badge.left, greaterThan(code.right));
      } else {
        expect(badge.top, greaterThanOrEqualTo(code.bottom));
        expect(badge.right, lessThan(width));
      }
      expect(tester.takeException(), isNull);
    }
  });

  for (final (width, scale) in [(475.0, 1.0), (320.0, 1.0), (320.0, 2.0)]) {
    testWidgets('plain lot summary at width $width and scale $scale', (
      tester,
    ) async {
      var opened = 0;
      await tester.binding.setSurfaceSize(Size(width, 800));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await tester.pumpWidget(
        MaterialApp(
          theme: niraTheme(),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: TextScaler.linear(scale)),
            child: child!,
          ),
          home: Scaffold(
            body: Builder(
              builder: (context) => Padding(
                padding: EdgeInsets.symmetric(
                  horizontal: niraPageInset(context),
                ),
                child: KloterSummaryCard(
                  metrics: const [
                    (Icons.grass_outlined, 'Tebu bersih', '1.250 kg'),
                    (Icons.speed_outlined, 'Brix tebu', '12,5 °Bx'),
                    (Icons.water_drop_outlined, 'Nira dihasilkan', '90 L'),
                  ],
                  onOpenProcess: () => opened++,
                ),
              ),
            ),
          ),
        ),
      );

      final cane = tester.getTopRight(find.text('1.250 kg'));
      final brix = tester.getTopRight(find.text('12,5 °Bx'));
      final juice = tester.getTopRight(find.text('90 L'));
      expect(cane.dy, lessThan(brix.dy));
      expect(brix.dy, lessThan(juice.dy));
      expect(cane.dx, brix.dx);
      expect(brix.dx, juice.dx);
      for (final icon in [
        Icons.grass_outlined,
        Icons.speed_outlined,
        Icons.water_drop_outlined,
      ]) {
        expect(find.byIcon(icon), findsNothing);
      }
      final action = find.widgetWithText(
        FilledButton,
        'Buka data tebu dan penggilingan',
      );
      await tester.tap(action);
      expect(opened, 1);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('batch cards show an action and open from the whole card', (
    tester,
  ) async {
    var opens = 0;
    await tester.binding.setSurfaceSize(const Size(430, 950));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      MaterialApp(
        theme: niraTheme(),
        home: Scaffold(
          body: Padding(
            padding: const EdgeInsets.all(30),
            child: Align(
              alignment: Alignment.topCenter,
              child: KloterBatchTile(
                title: 'Batch 1',
                juice: '83,5 L',
                physicalWeight: '29,25 kg',
                pending: false,
                onTap: () => opens++,
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      tester.getRect(find.text('Batch 1')).bottom,
      lessThanOrEqualTo(tester.getRect(find.text('Nira batch')).top),
    );
    expect(find.text('Tervalidasi'), findsOneWidget);
    expect(find.bySemanticsLabel(RegExp('Buka detail batch')), findsOneWidget);
    expect(
      tester.getTopRight(find.text('83,5 L')).dx,
      tester.getTopRight(find.text('29,25 kg')).dx,
    );
    await tester.tap(find.text('83,5 L'));
    expect(opens, 1);
    await tester.tap(find.text('Batch 1'));
    expect(opens, 2);
  });

  testWidgets('batch metrics keep the same height with longer values', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(320, 820));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    Future<void> showBatch(String weight) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: niraTheme(),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: const TextScaler.linear(2)),
            child: child!,
          ),
          home: Scaffold(
            body: SingleChildScrollView(
              padding: const EdgeInsets.symmetric(horizontal: 30),
              child: KloterBatchTile(
                title: 'Batch 1',
                juice: '103 L',
                physicalWeight: weight,
                pending: true,
                onTap: () {},
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
    }

    final tile = find.byType(KloterBatchTile);
    await showBatch('29,25 kg');
    final height = tester.getSize(tile).height;
    final label = tester.getRect(find.text('Hasil fisik'));
    expect(
      tester.getTopLeft(find.text('29,25 kg')).dy,
      greaterThan(label.bottom),
    );

    const longWeight = '1.234.567.890.123.456,125 kg';
    await showBatch(longWeight);
    expect(tester.getSize(tile).height, height);
    expect(find.byTooltip(longWeight), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('official batch uses its source revision and exact API values', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(430, 950));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final demo = DemoProduction.empty();
    addTearDown(demo.dispose);
    final photo = (await rootBundle.load(
      'assets/sobatnira/art/nota-batch.jpg',
    )).buffer.asUint8List();
    var revisionReads = 0;
    final photoVariants = <String>[];
    final api = ReviewApi(
      'fixture',
      client: MockClient((request) async {
        expect(request.headers['Authorization'], 'Bearer fixture');
        if (request.url.path.endsWith('/review-tasks')) {
          expect(request.url.queryParameters['revision_id'], 'batch-revision');
          expect(request.url.queryParameters['factory_id'], 'factory');
          revisionReads++;
          return detailResponse({
            'items': [
              {'id': 'task', 'media_asset_id': 'asset'},
            ],
          });
        }
        if (request.url.path.endsWith('/review-tasks/task/assets/asset')) {
          photoVariants.add(
            request.url.queryParameters['variant'] ?? 'original',
          );
          if (photoVariants.length == 1) return http.Response('', 503);
          return http.Response.bytes(photo, 200);
        }
        expect(
          request.url.path,
          startsWith('/tenants/tenant/factories/factory/production/'),
        );
        if (request.url.path.endsWith('/production-report')) {
          return detailResponse({
            'items': [
              {
                'lotId': 'lot',
                'calculation': {
                  'productionMarginRupiah': '900719925474099312345',
                },
              },
            ],
          });
        }
        return detailResponse(
          request.url.path.endsWith('/batches')
              ? {
                  'items': [detailBatchRecord()],
                }
              : {
                  ...detailBatchRecord(),
                  'source_revision_id': 'batch-revision',
                },
        );
      }),
    );
    addTearDown(api.close);
    await tester.pumpWidget(
      MaterialApp(
        theme: niraTheme(),
        home: detailLotPage(api, demo, millingRevision: 'other-revision'),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Batch 1'));
    await tester.pumpAndSettle();
    expect(find.byType(BatchDetailPage), findsOneWidget);
    expect(
      tester.widgetList<EditableFields>(find.byType(EditableFields)),
      everyElement(
        isA<EditableFields>().having(
          (fields) => fields.lineRows,
          'lineRows',
          isTrue,
        ),
      ),
    );
    final fields = tester
        .widgetList<EditableFields>(find.byType(EditableFields))
        .expand((card) => card.fields)
        .toList();
    expect(fields.map((field) => field.label), [
      ...batchOverviewLabels,
      ...batchProcessLabels,
    ]);
    expect(find.text('83,500125 L'), findsOneWidget);
    expect(find.text('18,5 °Bx'), findsOneWidget);
    expect(find.text('29,25 kg'), findsOneWidget);
    expect(fields.singleWhere((field) => field.label == 'Jam turun').value, () {
      final local = DateTime.parse('2026-11-10T04:00:00Z').toLocal();
      return '${local.hour.toString().padLeft(2, '0')}.${local.minute.toString().padLeft(2, '0')}';
    }());
    expect(
      fields.singleWhere((field) => field.label == 'Bagian kloter').value,
      '100',
    );
    expect(find.textContaining('Margin kumulatif kloter'), findsNothing);
    await tester.scrollUntilVisible(find.text('Rp540.000'), 100);
    expect(find.text('Rp540.000').hitTestable(), findsOneWidget);
    expect(find.text('Ringkasan harga pengesahan'), findsOneWidget);
    expect(find.text('Grade A'), findsOneWidget);
    expect(find.text('27 kg × Rp20.000/kg'), findsOneWidget);
    expect(find.text('Grade B'), findsNothing);
    expect(find.byTooltip('Lihat foto nota'), findsNothing);
    final photoTitle = find.text('Foto nota pemasakan');
    await tester.ensureVisible(photoTitle);
    await tester.pumpAndSettle();
    expect(photoTitle.hitTestable(), findsOneWidget);
    expect(find.text('Foto belum dapat dimuat'), findsOneWidget);
    await tester.tap(find.text('Coba lagi memuat foto').hitTestable());
    await tester.pumpAndSettle();
    final preview = tester.getSize(find.byType(ApprovedDocumentPreview));
    expect(preview.width / preview.height, closeTo(2.4, .01));
    await tester.tap(find.byTooltip('Perbesar foto'));
    await tester.pumpAndSettle();
    expect(revisionReads, 3);
    expect(photoVariants, ['preview', 'preview', 'original']);
    await tester.tap(find.byTooltip('Tutup nota'));
    await tester.pumpAndSettle();
    final gradeLink = find.widgetWithText(TextButton, 'Lihat rincian grade');
    await Scrollable.ensureVisible(tester.element(gradeLink), alignment: .5);
    await tester.pumpAndSettle();
    await tester.tap(gradeLink);
    await tester.pumpAndSettle();
    expect(find.text('Hasil dan Grade').hitTestable(), findsOneWidget);
    expect(
      find.ancestor(
        of: find.text('Hasil dan Grade'),
        matching: find.byType(NiraOutline),
      ),
      findsNothing,
    );
    expect(
      tester.getTopRight(find.text('Rp20.000')).dx,
      closeTo(tester.getTopRight(find.text('Harga (Rp/kg)')).dx, 0.1),
    );
    expect(find.text('Berat (kg)'), findsOneWidget);
    expect(find.text('Harga (Rp/kg)'), findsOneWidget);
    expect(find.text('A'), findsOneWidget);
    expect(find.text('B'), findsOneWidget);
    expect(find.text('C'), findsOneWidget);
    expect(find.text('27 kg'), findsOneWidget);
    expect(find.text('Hasil fisik'), findsNothing);

    await tester.tap(find.text('Ringkasan'));
    await tester.pumpAndSettle();
    expect(find.text('Status biaya'), findsNothing);
    await tester.tap(find.text('Masak'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('Bahan tambahan'), 150);
    expect(
      tester.widgetList<EditableFields>(find.byType(EditableFields)),
      everyElement(
        isA<EditableFields>().having(
          (fields) => fields.lineRows,
          'lineRows',
          isTrue,
        ),
      ),
    );
    expect(
      tester
          .widgetList<EditableFields>(find.byType(EditableFields))
          .expand((card) => card.fields)
          .map((field) => field.label),
      batchCookingSections.expand((section) => section.$2),
    );
    expect(find.text('Pemasok Uji'), findsOneWidget);
    expect(
      tester
          .widget<EditableFields>(
            find.widgetWithText(EditableFields, 'Data pemasakan'),
          )
          .fields
          .map((field) => field.label),
      [
        'Tanggal masak',
        'Tanggal',
        'Sesi',
        'Asal nira',
        'Jenis tebu',
        'Brix tebu acuan',
      ],
    );
    expect(find.text('Foto pemasakan'), findsNothing);
    expect(find.text('Asal nira dan tebu'), findsNothing);
    expect(find.byIcon(Icons.photo_outlined), findsNothing);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  for (final status in ['draft', 'approved']) {
    testWidgets('legacy API opens $status batch detail without write actions', (
      tester,
    ) async {
      await tester.binding.setSurfaceSize(const Size(430, 950));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final demo = DemoProduction.empty();
      addTearDown(demo.dispose);
      final batch = detailBatchRecord(status: status)
        ..remove('grades')
        ..remove('finalSugarKg')
        ..remove('exactValueRupiah')
        ..remove('costSaved')
        ..remove('remainingMl');
      final api = ReviewApi(
        'fixture',
        client: MockClient((request) async {
          expect(request.method, 'GET');
          if (request.url.path.endsWith('/batches')) {
            return detailResponse({
              'items': [batch],
            });
          }
          if (request.url.path.endsWith('/production-report')) {
            return detailResponse({
              'items': [
                {
                  'lotId': 'lot',
                  'batches': [
                    {...detailBatchRecord(), 'id': 'other'},
                    if (status == 'approved') detailBatchRecord(),
                  ],
                },
              ],
            });
          }
          expect(request.url.path, endsWith('/production/batches/batch'));
          return http.Response(
            jsonEncode({'message': 'Cannot GET ${request.url.path}'}),
            404,
          );
        }),
      );
      addTearDown(api.close);
      await tester.pumpWidget(
        MaterialApp(theme: niraTheme(), home: detailLotPage(api, demo)),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Batch 1'));
      await tester.pumpAndSettle();
      expect(
        find.text(
          status == 'approved'
              ? 'Ringkasan harga pengesahan'
              : 'Ringkasan harga grade',
        ),
        findsOneWidget,
      );
      expect(find.text('83,500125 L'), findsOneWidget);
      expect(find.text('29,25 kg'), findsOneWidget);
      expect(find.text('Coba lagi memuat batch'), findsNothing);
      expect(find.text('Buka koreksi batch'), findsNothing);
      expect(find.text('Batalkan validasi'), findsNothing);
      expect(find.text('Batch tervalidasi'), findsNothing);
      expect(find.text('Validasi'), findsNothing);
      expect(find.text('Asal hasil dan riwayat rework'), findsNothing);
      expect(find.text('Isi biaya kloter'), findsNothing);
      await tester.tap(find.text('Masak'));
      await tester.pumpAndSettle();
      expect(find.text('10 November 2026'), findsOneWidget);
      await tester.tap(find.text('Grade'));
      await tester.pumpAndSettle();
      expect(
        find.text('Rp540.000'),
        status == 'approved' ? findsOneWidget : findsNothing,
      );
    });
  }

  testWidgets('owner can read a pending correction without write controls', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(430, 950));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final demo = DemoProduction.empty();
    addTearDown(demo.dispose);
    final batch = {
      ...detailBatchRecord(),
      'hasCorrection': true,
      'canCorrect': false,
      'correction': {
        'proposed_data': {
          'physicalWeightKg': '28.5',
          'grades': [
            {'code': 'A', 'weightKg': '27', 'pricePerKgRupiah': '20000'},
          ],
        },
      },
    };
    final api = ReviewApi(
      'fixture',
      client: MockClient((request) async {
        expect(request.method, 'GET');
        return detailResponse(
          request.url.path.endsWith('/batches')
              ? {
                  'items': [batch],
                }
              : batch,
        );
      }),
    );
    addTearDown(api.close);
    await tester.pumpWidget(
      MaterialApp(
        theme: niraTheme(),
        home: detailLotPage(
          api,
          demo,
          scope: FactoryScope.fromJson({
            'tenantId': 'tenant',
            'tenantName': 'Tenant',
            'factoryId': 'factory',
            'factoryName': 'Pabrik uji',
            'role': 'owner',
          }),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Batch 1'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Grade').first);
    await tester.pumpAndSettle();
    expect(find.text('Usulan koreksi grade'), findsOneWidget);
    expect(find.text('28,5 kg'), findsOneWidget);
    expect(find.byType(BatchReviewActions), findsNothing);
    expect(find.text('Buang draf koreksi'), findsNothing);
    expect(find.byIcon(Icons.edit_outlined), findsNothing);
  });

  testWidgets('price summary opens the exact grade value with large text', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(320, 850));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final semantics = tester.ensureSemantics();
    final scaler = tester.platformDispatcher;
    scaler.textScaleFactorTestValue = 2;
    addTearDown(scaler.clearTextScaleFactorTestValue);
    const price = 'Rp900.719.925.474.099.312.345';
    const formula = '27 kg × $price/kg';
    await tester.pumpWidget(
      MaterialApp(
        theme: niraTheme(),
        home: BatchDetailPage.official(
          officialTitle: 'BATCH-UJI',
          officialReviewed: true,
          officialCancelled: false,
          officialData: (
            summary: [DemoField('Hasil timbang', '27 kg')],
            cooking: [],
            grades: [(code: 'A', weight: '27', price: price)],
            totalWeight: '27 kg',
            value: price,
            caneWeight: '1.240 kg',
          ),
          kloterCode: 'KLOTER-UJI',
          onNavigate: (_) {},
        ),
      ),
    );
    await tester.pumpAndSettle();
    final value = find.bySemanticsLabel('Berat dan harga Grade A: $formula');
    await Scrollable.ensureVisible(tester.element(value), alignment: .5);
    await tester.pumpAndSettle();
    await tester.tap(value);
    await tester.pumpAndSettle();
    expect(find.widgetWithText(SelectableText, formula), findsOneWidget);
    expect(tester.takeException(), isNull);
    semantics.dispose();
  });

  testWidgets(
    'validation still uses the scoped backend after changing the design',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(430, 950));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final demo = DemoProduction.empty();
      addTearDown(demo.dispose);
      var status = 'draft';
      Json? correction;
      String? closureId;
      var physicalWeight = '29.25';
      final writes = <String>[];
      var detailReads = 0;
      final api = ReviewApi(
        'fixture',
        client: MockClient((request) async {
          final path = request.url.path;
          if (request.method != 'GET') {
            writes.add(path);
            expect(request.headers['Authorization'], 'Bearer fixture');
            if (path.contains('/corrections/')) {
              final values = jsonDecode(request.body) as Json;
              if (request.method == 'PATCH') {
                expect(values['version'], 1);
                correction = {
                  ...correction!,
                  'version': 2,
                  'proposed_data': {
                    'physicalWeightKg': values['physicalWeightKg'],
                    'grades': values['grades'],
                  },
                };
                return detailResponse(correction!);
              }
              if (path.endsWith('/approve')) {
                expect(values['version'], 2);
                physicalWeight =
                    (correction!['proposed_data'] as Json)['physicalWeightKg']
                        as String;
                correction = null;
                return detailResponse({});
              }
              if (path.endsWith('/discard')) {
                expect(values['version'], 1);
                correction = null;
                return detailResponse({});
              }
              expect(values, {
                'reason': 'Berat disesuaikan dengan nota timbang.',
                'reopenClosureId': ?closureId,
              });
              closureId = null;
              correction = {
                'id': path.split('/').last,
                'version': 1,
                'reason': values['reason'],
                'proposed_data': {
                  'physicalWeightKg': physicalWeight,
                  'grades': detailBatchRecord(status: 'approved')['grades'],
                },
              };
              return http.Response(jsonEncode(correction), 201);
            }
            status = 'approved';
            closureId = 'closure-fixture';
            return detailResponse({});
          }
          if (request.url.path.endsWith('/production-report')) {
            fail(
              'Detail batch yang tersedia tidak perlu memuat laporan kloter.',
            );
          }
          if (request.url.path.endsWith('/batches/batch')) detailReads++;
          return detailResponse(
            request.url.path.endsWith('/batches')
                ? {
                    'items': [
                      {
                        ...detailBatchRecord(status: status),
                        'hasCorrection': correction != null,
                      },
                    ],
                  }
                : {
                    ...detailBatchRecord(status: status),
                    'physical_weight_kg': physicalWeight,
                    'canCorrect': status == 'approved',
                    'lotClosed': closureId != null,
                    'lotClosureId': closureId,
                    'correction': correction,
                  },
          );
        }),
      );
      addTearDown(api.close);
      await tester.pumpWidget(
        MaterialApp(theme: niraTheme(), home: detailLotPage(api, demo)),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Batch 1'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Validasi'));
      await tester.pumpAndSettle();
      expect(writes, isEmpty);
      await tester.tap(find.text('Konfirmasi'));
      await tester.pumpAndSettle();
      expect(writes, [
        '/tenants/tenant/factories/factory/production/batches/batch/approve',
      ]);
      expect(find.text('Tervalidasi'), findsOneWidget);
      final validatedHeight = tester
          .getSize(find.widgetWithText(FilledButton, 'Buka koreksi batch'))
          .height;
      expect(find.text('Batch 1 berhasil divalidasi'), findsOneWidget);
      await tester.tap(find.text('Buka koreksi batch'));
      await tester.pumpAndSettle();
      final dialog = find.byType(AlertDialog);
      expect(find.text('Buka koreksi batch?'), findsOneWidget);
      expect(tester.widget<AlertDialog>(dialog).shape, batchDialogShape);
      expect(find.textContaining('Kloter akan dibuka kembali'), findsOneWidget);
      expect(
        find.descendant(of: dialog, matching: find.byType(TextFormField)),
        findsOneWidget,
      );
      final cancel = find.widgetWithText(TextButton, 'Batal');
      final confirm = find.widgetWithText(FilledButton, 'Konfirmasi');
      expect(writes, hasLength(1));
      expect(closureId, 'closure-fixture');
      await tester.tap(cancel);
      await tester.pumpAndSettle();
      expect(dialog, findsNothing);
      expect(writes, hasLength(1));
      await tester.tap(find.text('Buka koreksi batch'));
      await tester.pumpAndSettle();
      final readsBeforeOpen = detailReads;
      await tester.tap(confirm);
      await tester.pumpAndSettle();
      expect(writes, hasLength(1));
      await tester.enterText(
        find.byType(TextFormField),
        '  Berat disesuaikan dengan nota timbang.  ',
      );
      await tester.tap(confirm);
      await tester.pumpAndSettle();
      expect(detailReads, readsBeforeOpen);
      expect(find.text('Draf koreksi'), findsNothing);
      expect(find.text('Buang draf koreksi'), findsNothing);
      expect(find.text('Validasi ulang'), findsOneWidget);
      expect(
        tester
            .getSize(find.widgetWithText(FilledButton, 'Validasi ulang'))
            .height,
        validatedHeight,
      );
      await tester.tap(find.byTooltip('Kembali'));
      await tester.pumpAndSettle();
      expect(find.text('1 batch perlu ditinjau'), findsNothing);
      expect(
        tester.widget<KloterBatchTile>(find.byType(KloterBatchTile)).pending,
        isTrue,
      );
      await tester.tap(find.text('Batch 1'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Hasil sah terakhir'), findsOneWidget);
      final weight = find.text('Hasil timbang');
      await tester.scrollUntilVisible(weight, 150);
      expect(
        tester
            .widget<EditableFields>(
              find.widgetWithText(EditableFields, 'Ringkasan proses'),
            )
            .onEdit,
        isNull,
      );
      await tester.tap(find.text('Grade').first);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Grade A').last);
      await tester.pumpAndSettle();
      // One grade per batch: the correction edits grade, HASIL and price together.
      expect(find.text('Edit grade dan hasil'), findsOneWidget);
      await tester.enterText(
        find.widgetWithText(TextFormField, 'Berat hasil (kg)'),
        '28,5',
      );
      final readsBeforeEdit = detailReads;
      await tester.tap(find.text('Simpan'));
      await tester.pumpAndSettle();
      expect(physicalWeight, '29.25');
      expect(detailReads, readsBeforeEdit);
      await tester.tap(find.text('Ringkasan'));
      await tester.pumpAndSettle();
      expect(find.text('29,25 kg'), findsOneWidget);
      expect(find.text('28,5 kg'), findsNothing);
      await tester.tap(find.text('Grade').first);
      await tester.pumpAndSettle();
      expect(find.text('Usulan koreksi grade'), findsOneWidget);
      expect(find.text('Hasil timbang usulan'), findsOneWidget);
      expect(find.text('28,5 kg'), findsOneWidget);
      expect(find.text('Buang draf koreksi'), findsOneWidget);
      await tester.tap(find.text('Validasi ulang'));
      await tester.pumpAndSettle();
      expect(find.text('Validasi ulang BATCH-UJI?'), findsOneWidget);
      await tester.tap(find.text('Konfirmasi'));
      await tester.pumpAndSettle();
      expect(find.text('Koreksi batch berhasil divalidasi'), findsOneWidget);
      expect(find.text('Tervalidasi'), findsOneWidget);
      expect(physicalWeight, '28.5');
      expect(detailReads, readsBeforeEdit + 1);
      expect(writes, hasLength(4));

      await tester.tap(find.text('Buka koreksi batch'));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byType(TextFormField),
        'Berat disesuaikan dengan nota timbang.',
      );
      await tester.tap(confirm);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Grade').first);
      await tester.pumpAndSettle();
      final discard = find.text('Buang draf koreksi');
      await tester.ensureVisible(discard);
      await tester.tap(discard);
      await tester.pumpAndSettle();
      final readsBeforeDiscard = detailReads;
      await tester.tap(find.text('Lanjutkan'));
      await tester.pumpAndSettle();
      expect(detailReads, readsBeforeDiscard);
      expect(writes.last, endsWith('/discard'));
      expect(find.text('Tervalidasi'), findsOneWidget);
      expect(discard, findsNothing);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );

  testWidgets(
    'connected intake keeps demo rows and fits narrow enlarged text',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(320, 950));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final demo = DemoProduction.empty();
      addTearDown(demo.dispose);
      final lot = connectedLot({
        ...detailLotRecord(),
        'supplierName': 'Koperasi Tebu Makmur Nusantara Bersama',
      });
      await tester.pumpWidget(
        MaterialApp(
          theme: niraTheme(),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: const TextScaler.linear(2)),
            child: child!,
          ),
          home: KloterProcessPage(kloter: lot, demo: demo, onNavigate: (_) {}),
        ),
      );
      await tester.pumpAndSettle();
      final heading = find.byType(KloterHeading);
      Finder identityText(String label) =>
          find.descendant(of: heading, matching: find.text(label));
      expect(identityText(lot.code), findsOneWidget);
      expect(
        tester.widget<Text>(identityText(lot.code)).style?.color,
        niraYellow,
      );
      final approvedBadge = identityText('Disahkan');
      expect(approvedBadge.hitTestable(), findsOneWidget);
      expect(
        tester.getTopLeft(approvedBadge).dy,
        greaterThanOrEqualTo(tester.getBottomLeft(identityText(lot.code)).dy),
      );
      expect(
        tester.getTopLeft(identityText('Tanggal penerimaan')).dy,
        greaterThan(tester.getBottomLeft(identityText(lot.supplier)).dy),
      );
      final intakeFields = find.byType(EditableFields);
      await tester.scrollUntilVisible(intakeFields, 100);
      Finder detail(Finder matching) =>
          find.descendant(of: intakeFields, matching: matching);
      expect(detail(find.text('Detail penerimaan')), findsNothing);
      expect(find.text('Ringkasan proses'), findsOneWidget);
      expect(detail(find.byIcon(Icons.edit_rounded)), findsNothing);
      final fields = tester.widget<EditableFields>(intakeFields).fields;
      expect(fields.map((field) => field.label), [
        'Tebu bersih',
        'Brix tebu',
        ...intakeDetailLabels,
      ]);
      final dateField = fields.firstWhere(
        (field) => field.label == 'Tanggal masuk',
      );
      final dateLabel = detail(find.text(dateField.label));
      final dateValue = detail(find.text(dateField.display));
      expect(
        tester.getTopLeft(dateValue).dy,
        greaterThan(tester.getTopLeft(dateLabel).dy),
      );
      expect(find.text('ID nota'), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('framed receipt link opens Pekerjaan from the keyboard', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(390, 844));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final demo = DemoProduction.empty();
    addTearDown(demo.dispose);
    var openedPekerjaan = 0;
    await tester.pumpWidget(
      MaterialApp(
        theme: niraTheme(),
        home: KloterProcessPage(
          kloter: connectedLot(detailLotRecord()),
          demo: demo,
          onNavigate: (_) {},
          onOpenPekerjaan: () => openedPekerjaan++,
        ),
      ),
    );
    await tester.pumpAndSettle();
    final pekerjaan = find.text('Foto, bukti, dan revisi di Pekerjaan');
    await tester.ensureVisible(pekerjaan);
    await tester.pumpAndSettle();
    Focus.of(tester.element(pekerjaan)).requestFocus();
    await tester.pump();
    await tester.sendKeyEvent(LogicalKeyboardKey.enter);
    await tester.pumpAndSettle();
    expect(openedPekerjaan, 1);
    expect(find.text('Foto belum tersedia'), findsNothing);
    expect(find.text('Status foto nota'), findsNothing);
  });

  testWidgets('connected kloter opens its waiting note from Verifikasi', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(390, 844));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final demo = DemoProduction.empty();
    addTearDown(demo.dispose);
    final opened = <bool>[];
    await tester.pumpWidget(
      MaterialApp(
        theme: niraTheme(),
        home: KloterProcessPage(
          kloter: connectedLot({...detailLotRecord(), 'intake': null}),
          demo: demo,
          onNavigate: (_) {},
          onOpenSourceNote: opened.add,
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Verifikasi tebu masuk'));
    await tester.pumpAndSettle();
    expect(opened, [true]);
  });

  testWidgets(
    'failed preview can retry without replacing a missing document status',
    (tester) async {
      final demo = DemoProduction.empty();
      addTearDown(demo.dispose);
      var attempts = 0;
      await tester.pumpWidget(
        MaterialApp(
          theme: niraTheme(),
          home: KloterProcessPage(
            kloter: connectedLot({
              ...detailLotRecord(),
              'intake': {
                'document': {'revisionId': 'revision-intake'},
              },
            }),
            demo: demo,
            onNavigate: (_) {},
            approvedPhoto: (_) async {
              if (++attempts == 1) throw StateError('fixture failure');
              return null;
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Foto belum dapat dimuat'), findsOneWidget);
      final retry = find.text('Coba lagi foto nota');
      await tester.ensureVisible(retry);
      await tester.pumpAndSettle();
      await tester.tap(retry);
      await tester.pumpAndSettle();
      expect(attempts, 2);
      expect(find.text('Foto belum tersedia'), findsNothing);
      expect(find.text('Foto belum dapat dimuat'), findsNothing);
      expect(retry, findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('receipt links stay usable on both tabs with large text', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(320, 844));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final demo = DemoProduction.empty();
    addTearDown(demo.dispose);
    final lot = connectedLot(detailLotRecord());
    var openedPekerjaan = 0;
    await tester.pumpWidget(
      MaterialApp(
        theme: niraTheme(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: const TextScaler.linear(2)),
          child: child!,
        ),
        home: KloterProcessPage(
          kloter: lot,
          demo: demo,
          onNavigate: (_) {},
          onOpenPekerjaan: () => openedPekerjaan++,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Edit kloter'), findsNothing);
    final photo = find.text('Foto belum tersedia');
    final jobs = find.text('Foto, bukti, dan revisi di Pekerjaan');
    final processScroll = find.byWidgetPredicate(
      (widget) =>
          widget is Scrollable && widget.axisDirection == AxisDirection.down,
    );

    Future<void> tapVisible(String label) async {
      final target = find.text(label);
      await tester.scrollUntilVisible(
        target,
        label == 'Penggilingan' ? -150 : 150,
        scrollable: processScroll,
      );
      await tester.pumpAndSettle();
      await tester.tap(target);
      await tester.pumpAndSettle();
    }

    expect(photo, findsNothing);
    await tester.scrollUntilVisible(jobs, 150, scrollable: processScroll);
    await tester.pumpAndSettle();
    expect(jobs.hitTestable(), findsOneWidget);
    await tester.tap(jobs);
    expect(openedPekerjaan, 1);
    expect(find.byTooltip('Perbesar foto'), findsNothing);

    await tapVisible('Penggilingan');
    expect(
      find.descendant(
        of: find.byType(KloterHeading),
        matching: find.text('Disahkan'),
      ),
      findsOneWidget,
    );
    final producedJuice = find.text('250 L');
    await tester.scrollUntilVisible(
      producedJuice,
      150,
      scrollable: processScroll,
    );
    await tester.pumpAndSettle();
    expect(producedJuice.hitTestable(), findsOneWidget);
    final millingFields = find.byType(EditableFields);
    expect(
      find.descendant(
        of: millingFields,
        matching: find.byIcon(Icons.layers_outlined),
      ),
      findsNothing,
    );
    expect(
      tester.widget<EditableFields>(millingFields).fields.map((f) => f.label),
      ['Nira dihasilkan', ...millingDetailLabels],
    );
    await tester.scrollUntilVisible(jobs, 150, scrollable: processScroll);
    await tester.pumpAndSettle();
    expect(jobs.hitTestable(), findsOneWidget);
    expect(find.text('Stok nira'), findsNothing);
    expect(find.text('Stok dan aksi'), findsNothing);
    expect(find.text('Nira tersedia'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  for (final synthetic in [false, true]) {
    testWidgets('batch validation stays disabled, synthetic $synthetic', (
      tester,
    ) async {
      await tester.binding.setSurfaceSize(const Size(430, 950));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final demo = DemoProduction.empty();
      addTearDown(demo.dispose);
      final batch = {
        ...detailBatchRecord(status: 'draft'),
        'is_synthetic': synthetic,
        'costSaved': synthetic,
        'remainingMl': synthetic ? '0' : '83500.125',
        'source_document_id': 'fixture-note',
      };
      final api = ReviewApi(
        'fixture',
        client: MockClient((request) async {
          expect(request.method, 'GET');
          if (request.url.path.endsWith('/production-report')) {
            return detailResponse({'items': []});
          }
          return detailResponse(
            request.url.path.endsWith('/batches')
                ? {
                    'items': [batch],
                  }
                : batch,
          );
        }),
      );
      addTearDown(api.close);
      await tester.pumpWidget(
        MaterialApp(theme: niraTheme(), home: detailLotPage(api, demo)),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Batch 1'));
      await tester.pumpAndSettle();
      final button = tester.widget<NiraButton>(
        find.widgetWithText(NiraButton, 'Validasi'),
      );
      expect(button.onPressed, isNull);
      expect(find.byType(BatchReviewActions), findsOneWidget);
      expect(find.text('Foto nota pemasakan'), findsOneWidget);
      expect(find.byType(ApprovedDocumentPreview), findsNothing);
      expect(find.text('Foto belum tersedia'), findsNothing);
      expect(find.text('Lihat nota di Pekerjaan'), findsNothing);
      expect(find.text('Status biaya'), findsNothing);
      expect(find.text('Nira yang masih perlu direservasi'), findsNothing);
      expect(find.text('Referensi nota produksi'), findsNothing);
      expect(
        find.text(
          synthetic
              ? 'Batch ini hanya dapat dilihat.'
              : 'Isi biaya kloter di Ringkasan sebelum validasi.',
        ),
        findsOneWidget,
      );
      await tester.pumpWidget(const SizedBox.shrink());
    });
  }
}
