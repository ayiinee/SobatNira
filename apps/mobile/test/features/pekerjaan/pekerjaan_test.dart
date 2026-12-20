import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sobatnira/features/pekerjaan/intake_lot_dialog.dart';
import 'package:sobatnira/features/pekerjaan/review_api.dart';
import 'package:sobatnira/features/pekerjaan/review_detail_page.dart';
import 'package:sobatnira/features/pekerjaan/pekerjaan_page.dart';
import 'package:sobatnira/sobatnira_ui.dart';

void main() {
  testWidgets(
    'review conflict loads the latest revision without another write',
    (tester) async {
      var reads = 0;
      var writes = 0;
      final changes = <bool>[];
      final api = ReviewApi(
        'synthetic-token',
        client: MockClient((request) async {
          final path = request.url.path;
          if (path.endsWith('/read')) return http.Response('{}', 200);
          if (path.endsWith('/return')) {
            writes++;
            return http.Response('{}', 409);
          }
          if (path.endsWith('/assets/photo')) return http.Response('', 404);
          expect(path, endsWith('/review-tasks/task-demo'));
          reads++;
          return http.Response(
            jsonEncode({
              'id': 'task-demo',
              'document_id': 'document-demo',
              'revision_id': 'revision-$reads',
              'version': reads,
              'document_type': 'TRUCK_ARRIVAL_NOTE',
              'media_asset_id': 'photo',
              'status': 'PENDING_VALIDATION',
              'role': 'ADMIN',
              'actions': ['RETURN'],
              'issues': [],
              'extraction': {},
              'revisions': [],
              'operator_confirmation': {
                'version': reads,
                'confirmed_by': 'Operator Demo',
              },
            }),
            200,
          );
        }),
      );
      addTearDown(api.close);
      await tester.pumpWidget(
        MaterialApp(
          theme: niraTheme(),
          home: ReviewDetailPage(
            api: api,
            taskId: 'task-demo',
            onChanged: changes.add,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(changes, isEmpty);
      expect(find.byIcon(Icons.refresh), findsNothing);
      final returnButton = find.widgetWithText(OutlinedButton, 'Kembalikan');
      await tester.scrollUntilVisible(returnButton, 160);
      await tester.ensureVisible(returnButton);
      await tester.pumpAndSettle();
      await tester.tap(returnButton);
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), 'Periksa nota sintetis');
      await tester.tap(find.widgetWithText(FilledButton, 'Kembalikan'));
      await tester.pumpAndSettle();
      expect(reads, 2);
      expect(writes, 1);
      expect(changes, [true]);
      final latest = find.text('Dikonfirmasi Operator Demo pada revisi 2');
      await tester.scrollUntilVisible(latest, -160);
      expect(latest, findsOneWidget);
    },
  );

  test('filter antrean tetap berlaku saat API lama mengabaikannya', () async {
    final requests = <Map<String, String>>[];
    final tasks = [
      for (var i = 0; i < 125; i++)
        {
          'id': i,
          'document_type': i < 100 ? 'TRUCK_ARRIVAL_NOTE' : 'PRODUCTION_NOTE',
          'received_at': i == 100
              ? '2026-11-15T00:00:00Z'
              : '2026-11-16T00:00:00Z',
        },
    ];
    final api = ReviewApi(
      'fixture-token',
      client: MockClient((request) async {
        final query = request.url.queryParameters;
        requests.add(query);
        expect(query['factory_id'], 'pabrik-uji');
        expect(query['status'], 'PENDING_VALIDATION');
        final size = int.parse(query['page_size']!);
        final page = int.parse(query['page']!);
        return http.Response(
          jsonEncode({
            'items': tasks.skip((page - 1) * size).take(size).toList(),
          }),
          200,
        );
      }),
    );
    addTearDown(api.close);
    Future<List<Json>> page(int page) => api.list(
      'PENDING_VALIDATION',
      page,
      factoryId: 'pabrik-uji',
      documentType: 'PRODUCTION_NOTE',
      receivedFrom: DateTime.utc(2026, 11, 16),
      receivedBefore: DateTime.utc(2026, 11, 17),
    );
    final first = await page(1);
    final next = await page(2);
    expect(first.map((task) => task['id']), List.generate(20, (i) => 101 + i));
    expect(next.map((task) => task['id']), [121, 122, 123, 124]);
    expect(requests.where((q) => q.containsKey('document_type')), hasLength(1));
  });

  testWidgets('Koreksi stok opens the new approved task and retains the reason', (
    tester,
  ) async {
    final api = ReviewApi(
      'synthetic-token',
      client: MockClient((request) async {
        final endpoint = request.url.path.replaceFirst('/api/v1/mobile/', '');
        if (endpoint.endsWith('/assets/photo')) return http.Response('', 404);
        if (endpoint == 'review-tasks/original' ||
            endpoint == 'review-tasks/reconciled') {
          final corrected = endpoint.endsWith('/reconciled');
          return http.Response(
            jsonEncode({
              'document_id': 'truck',
              'revision_id': corrected ? 'revision-2' : 'revision-1',
              'document_type': 'TRUCK_ARRIVAL_NOTE',
              'version': corrected ? 2 : 1,
              'media_asset_id': 'photo',
              'status': 'VALIDATED',
              'actions': ['RECONCILE'],
              'intake': {
                'lot_id': 'lot',
                'net_weight_kg': corrected ? '1249.75' : '1252',
              },
              'issues': [],
              'revisions': [],
              'reconciliations': [
                if (corrected)
                  {
                    'revision_version': 2,
                    'material': 'sugarcane',
                    'quantity_before': '1252',
                    'quantity_after': '1249.75',
                    'reason': 'Timbang ulang',
                  },
              ],
            }),
            200,
          );
        }
        expect(endpoint, 'documents/truck/reconcile');
        expect(request.headers['Idempotency-Key'], isNotEmpty);
        expect(jsonDecode(request.body), {
          'revision_id': 'revision-1',
          'expected_version': 1,
          'lot_id': 'lot',
          'quantity': '1249.75',
          'reason': 'Timbang ulang',
        });
        return http.Response(
          '{"task_id":"reconciled","revision_id":"revision-2","version":2,"status":"VALIDATED"}',
          200,
        );
      }),
    );
    addTearDown(api.close);
    await tester.pumpWidget(
      MaterialApp(
        home: ReviewDetailPage(api: api, taskId: 'original'),
      ),
    );
    await tester.pumpAndSettle();
    final reconcile = find.widgetWithText(
      OutlinedButton,
      'Koreksi stok nota sah',
    );
    await tester.scrollUntilVisible(reconcile, 150);
    await tester.ensureVisible(reconcile);
    await tester.pumpAndSettle();
    await tester.tap(reconcile);
    await tester.pumpAndSettle();
    await tester.enterText(
      find.widgetWithText(TextFormField, 'Kuantitas yang benar (kg)'),
      '1249,75',
    );
    await tester.enterText(
      find.widgetWithText(TextFormField, 'Alasan koreksi'),
      'Timbang ulang',
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Sahkan koreksi stok'));
    await tester.pumpAndSettle();
    expect(find.text('Stok tebu tercatat: 1249.75 kg'), findsOneWidget);
    expect(find.text('Revisi 2 · 1252 → 1249.75 kg'), findsOneWidget);
    expect(find.text('Timbang ulang'), findsOneWidget);
  });

  testWidgets('Nota produksi sends liters and zoned time for new blocks only', (
    tester,
  ) async {
    var validated = false;
    final api = ReviewApi(
      'synthetic-token',
      client: MockClient((request) async {
        final endpoint = request.url.path.replaceFirst('/api/v1/mobile/', '');
        if (endpoint == 'review-tasks/production-task') {
          return http.Response(
            jsonEncode({
              'document_id': 'production-document',
              'revision_id': 'production-revision',
              'document_type': 'PRODUCTION_NOTE',
              'version': 3,
              'media_asset_id': 'photo',
              'status': validated ? 'VALIDATED' : 'PENDING_VALIDATION',
              'actions': validated ? [] : ['VALIDATE'],
              'extraction': {
                'cane_blocks': [
                  {
                    'cane_label': {
                      'status': 'READ',
                      'normalized_value': 'DEMO-A',
                    },
                  },
                  {
                    'cane_label': {
                      'status': 'READ',
                      'normalized_value': 'DEMO-B',
                    },
                  },
                ],
              },
              'kloter_links': [
                {
                  'block': 1,
                  'status': 'MATCHED',
                  'lot': {
                    'id': 'lot-b',
                    'code': 'KLOTER-B',
                    'supplier': 'Pemasok Demo',
                    'received_at': '2026-11-16T01:00:00Z',
                    'net_weight_kg': '1200',
                    'milled': false,
                  },
                },
              ],
              'milling': [
                {'cane_label': 'DEMO-A', 'juice_produced_liters': '250'},
                if (validated)
                  {'cane_label': 'DEMO-B', 'juice_produced_liters': '180.25'},
              ],
              'issues': [],
              'revisions': [],
            }),
            200,
          );
        }
        if (endpoint.endsWith('/assets/photo')) return http.Response('', 404);
        if (endpoint.endsWith('/milling-lots')) {
          return http.Response(
            jsonEncode({
              'items': [
                {
                  'id': 'lot-b',
                  'displayCode': 'KLOTER-B',
                  'receivedAt': '2026-11-16T01:00:00Z',
                  'supplierName': 'Pemasok Demo',
                },
              ],
              'next_offset': null,
            }),
            200,
          );
        }
        expect(endpoint, 'documents/production-document/validate');
        expect(jsonDecode(request.body), {
          'revision_id': 'production-revision',
          'expected_version': 3,
          'decision': 'VALIDATED',
          'milling': [
            {
              'lot_id': 'lot-b',
              'cane_label': 'DEMO-B',
              'occurred_at': '2026-11-16T01:00:00.000Z',
              'juice_produced_liters': '180.25',
            },
          ],
        });
        validated = true;
        return http.Response('{"status":"VALIDATED"}', 200);
      }),
    );
    addTearDown(api.close);

    await tester.pumpWidget(
      MaterialApp(
        home: ReviewDetailPage(api: api, taskId: 'production-task'),
      ),
    );
    await tester.pumpAndSettle();
    final validate = find.text('Validasi revisi ini');
    await tester.scrollUntilVisible(validate, 150);
    await tester.ensureVisible(validate);
    await tester.pumpAndSettle();
    await tester.tap(validate);
    await tester.pumpAndSettle();
    expect(find.text('Penggilingan DEMO-B'), findsOneWidget);
    // The kloter with the same code is listed once, first, and already chosen.
    expect(find.text('KLOTER-B'), findsOneWidget);
    expect(find.textContaining('Disarankan: kode sama'), findsOneWidget);
    expect(find.text('Waktu penggilingan'), findsOneWidget);
    await tester.enterText(
      find.widgetWithText(TextFormField, 'Total nira hasil giling (L)'),
      '180,25',
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Gunakan data penggilingan'));
    await tester.pumpAndSettle();
    expect(validated, isTrue);
    expect(find.text('DEMO-B · Nira tercatat 180.25 L'), findsOneWidget);
  });

  testWidgets('Pekerjaan loads the API and validates the displayed revision', (
    tester,
  ) async {
    var validated = false;
    var notificationRead = false;
    var listed = 0;
    final filters = <Map<String, String>>[];
    final task = {
      'id': 'task-demo',
      'document_id': 'document-demo',
      'revision_id': 'revision-demo',
      'version': 2,
      'document_type': 'TRUCK_ARRIVAL_NOTE',
      'sender_name': 'Operator Demo',
      'issue_count': 0,
      'media_asset_id': 'photo-demo',
      'received_at': DateTime.now().toUtc().toIso8601String(),
    };
    final api = ReviewApi(
      'synthetic-token',
      client: MockClient((request) async {
        expect(request.headers['Authorization'], 'Bearer synthetic-token');
        final endpoint = request.url.path.replaceFirst('/api/v1/mobile/', '');
        if (endpoint == 'review-notifications') {
          return http.Response(
            jsonEncode({'unread_count': notificationRead ? 0 : 1}),
            200,
          );
        }
        if (endpoint == 'review-notifications/task-demo/read') {
          expect(request.method, 'PATCH');
          notificationRead = true;
          return http.Response('{"acknowledged":true}', 200);
        }
        if (endpoint == 'review-tasks') {
          listed++;
          filters.add(request.url.queryParameters);
          return http.Response(
            jsonEncode({
              'items': validated ? [] : [task],
            }),
            200,
          );
        }
        if (request.url.path == '/auth/me') {
          return http.Response(
            jsonEncode({
              'access': [
                {
                  'tenantId': 'tenant',
                  'tenantName': 'Tenant Uji',
                  'factoryId': 'pabrik-uji',
                  'factoryName': 'Pabrik Uji',
                  'role': 'admin',
                },
              ],
            }),
            200,
          );
        }
        if (endpoint == 'review-tasks/task-demo/assets/photo-demo') {
          return http.Response('', 404);
        }
        if (endpoint == 'review-tasks/task-demo/intake-lots') {
          return http.Response(
            jsonEncode({
              'items': [
                {
                  'id': 'lot-demo',
                  'supplierId': 'supplier-demo',
                  'supplierName': 'Pemasok Demo',
                  'displayCode': 'KLOTER-DEMO',
                  'receivedAt': '2026-11-16T01:00:00Z',
                },
              ],
              'next_offset': null,
            }),
            200,
          );
        }
        if (endpoint == 'review-tasks/task-demo') {
          return http.Response(
            jsonEncode({
              ...task,
              'factory_id': 'pabrik-uji',
              'role': 'ADMIN',
              'status': validated ? 'VALIDATED' : 'PENDING_VALIDATION',
              if (validated) 'intake': {'net_weight_kg': '1250'},
              'actions': validated ? [] : ['CORRECT', 'VALIDATE', 'RETURN'],
              'issues': [],
              'extraction': {
                'header': {
                  'kloter_code': {
                    'raw_value': 'kloter demo',
                    'normalized_value': 'KLOTER DEMO',
                    'status': 'READ',
                    'source': 'PADDLE_OCR',
                    'unit': null,
                    'evidence': [],
                  },
                  'net_weight_kg': {
                    'raw_value': '1250',
                    'normalized_value': 1250,
                    'status': 'READ',
                    'source': 'PADDLE_OCR',
                    'unit': 'kg',
                    'evidence': [],
                  },
                },
              },
              'revisions': [
                {
                  'version': 2,
                  'media_asset_id': 'photo-demo',
                  'operator_status': 'CONFIRMED',
                  'processing_status': 'EXTRACTED',
                },
              ],
              'operator_confirmation': {
                'version': 2,
                'confirmed_by': 'Operator Demo',
              },
            }),
            200,
          );
        }
        expect(endpoint, 'documents/document-demo/validate');
        expect(request.method, 'POST');
        expect(request.headers['Idempotency-Key'], isNotEmpty);
        expect(jsonDecode(request.body), {
          'revision_id': 'revision-demo',
          'expected_version': 2,
          'decision': 'VALIDATED',
          'lot_id': 'lot-demo',
          'supplier_id': 'supplier-demo',
        });
        validated = true;
        return http.Response('{"status":"VALIDATED"}', 200);
      }),
    );
    addTearDown(api.close);

    await tester.pumpWidget(
      MaterialApp(
        theme: niraTheme(),
        home: Scaffold(body: PekerjaanPage(api: api, active: true)),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Menunggu validasi'), findsOneWidget);
    expect(find.text('1 laporan baru'), findsOneWidget);
    await tester.tap(find.text('Filter nota'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Filter tanggal penerimaan'));
    await tester.pumpAndSettle();
    expect(find.text('Pilih periode'), findsOneWidget);
    await tester.tap(find.text('Hari ini'));
    await tester.pumpAndSettle();
    expect(listed, 1);
    await tester.tap(find.text('Terapkan periode'));
    await tester.pumpAndSettle();
    final now = DateTime.now();
    expect(
      DateTime.parse(filters.last['received_from']!),
      DateTime(now.year, now.month, now.day).toUtc(),
    );
    expect(
      DateTime.parse(filters.last['received_before']!),
      DateTime(now.year, now.month, now.day + 1).toUtc(),
    );
    await tester.tap(find.text('Filter nota aktif'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Nota Kedatangan Truk'));
    await tester.pumpAndSettle();
    expect(
      find.text('Dikonfirmasi Operator Demo pada revisi 2'),
      findsOneWidget,
    );
    await tester.scrollUntilVisible(find.text('Berat bersih'), 150);
    expect(find.text('Berat bersih'), findsOneWidget);
    expect(find.text('header.net_weight_kg'), findsNothing);
    expect(find.textContaining('1250 kg'), findsOneWidget);
    expect(notificationRead, isTrue);
    final validate = find.widgetWithText(FilledButton, 'Validasi revisi ini');
    await tester.scrollUntilVisible(validate, 150);
    await tester.ensureVisible(validate);
    await tester.pumpAndSettle();
    await tester.tap(validate);
    await tester.pumpAndSettle();
    expect(find.text('Pilih kloter penerimaan'), findsOneWidget);
    expect(validated, isFalse);
    expect(find.textContaining('Disarankan: kode sama'), findsOneWidget);
    expect(find.text('Buat kloter dari nota'), findsOneWidget);
    await tester.tap(find.text('Sahkan dan catat stok'));
    await tester.pumpAndSettle();
    expect(find.text('Tervalidasi'), findsOneWidget);
    expect(find.text('Stok tebu tercatat: 1250 kg'), findsOneWidget);
    await tester.tap(find.byTooltip('Kembali'));
    await tester.pumpAndSettle();
    expect(
      find.text('Belum ada nota yang sesuai pada status “Menunggu validasi”.'),
      findsOneWidget,
    );
    expect(find.text('1 laporan baru'), findsNothing);
    expect(listed, 3);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  Json field(Object value) => {'status': 'READ', 'normalized_value': value};

  /// Opens a note, starts its approval and returns the bodies sent to the API.
  Future<List<Json>> approve(
    WidgetTester tester,
    Json task, {
    List<Json> lots = const [],
  }) async {
    final sent = <Json>[];
    final api = ReviewApi(
      'synthetic-token',
      client: MockClient((request) async {
        if (request.url.path.endsWith('/review-tasks/task')) {
          return http.Response(
            jsonEncode({
              'document_id': 'document',
              'revision_id': 'revision',
              'version': 2,
              'media_asset_id': 'photo',
              'status': sent.isEmpty ? 'PENDING_VALIDATION' : 'VALIDATED',
              'actions': sent.isEmpty ? ['VALIDATE'] : [],
              'issues': [],
              'revisions': [],
              ...task,
            }),
            200,
          );
        }
        if (request.url.path.endsWith('-lots')) {
          return http.Response(
            jsonEncode({'items': lots, 'next_offset': null}),
            200,
          );
        }
        if (request.url.path.endsWith('/validate')) {
          sent.add(jsonDecode(request.body) as Json);
          return http.Response('{"status":"VALIDATED"}', 200);
        }
        return http.Response('', 404);
      }),
    );
    addTearDown(api.close);
    await tester.pumpWidget(
      MaterialApp(
        home: ReviewDetailPage(api: api, taskId: 'task'),
      ),
    );
    await tester.pumpAndSettle();
    final validate = find.text('Validasi revisi ini');
    await tester.scrollUntilVisible(validate, 150);
    await tester.ensureVisible(validate);
    await tester.pumpAndSettle();
    await tester.tap(validate);
    await tester.pumpAndSettle();
    return sent;
  }

  testWidgets('Penerimaan terisi dari identitas kloter', (tester) async {
    final header = {
      'arrival_date': field('2026-09-26'),
      'supplier_name': field('Kebun Makmur'),
    };
    await approve(tester, {
      'document_type': 'TRUCK_ARRIVAL_NOTE',
      'extraction': {'header': header},
      'kloter': {
        'code': 'MKM-260926-1A',
        'arrived_at': '2026-09-26T07:32:00.000Z',
      },
    });
    var dialog = tester.widget<IntakeLotDialog>(find.byType(IntakeLotDialog));
    expect(dialog.noteCode, 'MKM-260926-1A');
    expect(dialog.newLot!['displayCode'], 'MKM-260926-1A');
    expect(
      DateTime.parse('${dialog.newLot!['receivedAt']}').toUtc(),
      DateTime.utc(2026, 9, 26, 7, 32),
    );

    await tester.pumpWidget(const SizedBox.shrink());
    await approve(tester, {
      'document_type': 'TRUCK_ARRIVAL_NOTE',
      'extraction': {
        'header': {
          ...header,
          'kloter_code': field('K-243'),
          'arrival_time': field('09:15'),
        },
      },
      'kloter': null,
    });
    dialog = tester.widget<IntakeLotDialog>(find.byType(IntakeLotDialog));
    expect(dialog.noteCode, 'K-243');
    expect(dialog.newLot!['receivedAt'], '2026-09-26T09:15:00.000');
  });

  Json production(Map<String, num> suggestions, List<Json> milling) => {
    'document_type': 'PRODUCTION_NOTE',
    'extraction': {
      'header': {'production_date': field('2026-09-01')},
      'cane_blocks': [
        for (final label in ['MKM-260926-1A', 'REJ-260926-1A'])
          {
            'cane_label': field(label),
            // A blank day continues the day of the section above it.
            'section': {
              'production_date': label.startsWith('MKM')
                  ? field('2026-09-27')
                  : {'status': 'BLANK', 'normalized_value': null},
            },
          },
      ],
    },
    'juice_suggestions': suggestions,
    'milling': milling,
  };
  Json booked(String label) => {
    'cane_label': label,
    'juice_produced_liters': '230',
  };

  testWidgets('Liter nira terisi dari ISI dan tetap dapat diubah', (
    tester,
  ) async {
    final sent = await approve(
      tester,
      production(
        {'MKM-260926-1A': 230, 'REJ-260926-1A': 345},
        [booked('MKM-260926-1A')],
      ),
      lots: [
        {
          'id': 'lot-rejo',
          'displayCode': 'REJ-260926-1A',
          'receivedAt': '2026-09-26T01:00:00Z',
          'supplierName': 'Kebun Rejo',
        },
      ],
    );
    expect(find.text('Penggilingan REJ-260926-1A'), findsOneWidget);
    final liters = find.widgetWithText(
      TextFormField,
      'Total nira hasil giling (L)',
    );
    expect(
      find.descendant(of: liters, matching: find.text('345')),
      findsOneWidget,
    );
    await tester.enterText(liters, '340,5');
    await tester.pumpAndSettle();
    await tester.tap(find.text('Gunakan data penggilingan'));
    await tester.pumpAndSettle();
    final [mapping as Json] = sent.single['milling'] as List;
    expect(mapping['juice_produced_liters'], '340.5');
    expect(
      DateTime.parse('${mapping['occurred_at']}').toLocal(),
      DateTime(2026, 9, 27, 6),
    );
    // The booked kloter has no extra ISI, so nothing was asked or sent for it.
    expect(sent.single.containsKey('juice_top_ups'), isFalse);
  });

  testWidgets('Kloter yang sudah dibukukan menawarkan tambahan nira', (
    tester,
  ) async {
    final task = production(
      {'MKM-260926-1A': 345, 'REJ-260926-1A': 230.5},
      [booked('MKM-260926-1A'), booked('REJ-260926-1A')],
    );
    final sent = await approve(tester, task);
    expect(find.text('Tambahan nira MKM-260926-1A'), findsOneWidget);
    expect(find.text('115'), findsOneWidget);
    await tester.tap(find.text('Tambahkan'));
    await tester.pumpAndSettle();
    expect(find.text('Tambahan nira REJ-260926-1A'), findsOneWidget);
    expect(sent, isEmpty);
    await tester.tap(find.text('Lewati'));
    await tester.pumpAndSettle();
    expect(sent.single['milling'], isEmpty);
    expect(sent.single['juice_top_ups'], [
      {'cane_label': 'MKM-260926-1A', 'added_liters': '115'},
    ]);

    await tester.pumpWidget(const SizedBox.shrink());
    final cancelled = await approve(tester, task);
    await tester.tap(find.text('Batal'));
    await tester.pumpAndSettle();
    expect(cancelled, isEmpty);
  });
}
