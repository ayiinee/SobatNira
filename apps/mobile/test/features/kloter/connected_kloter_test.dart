import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sobatnira/features/beranda/home_page.dart';
import 'package:sobatnira/features/pekerjaan/review_api.dart';
import 'package:sobatnira/main.dart';
import '../../support/demo_login.dart';

void main() {
  testWidgets(
    'app login opens the shared home and keeps factory scope in review',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(430, 950));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final requests = <Uri>[];
      final api = ReviewApi(
        'fixture',
        client: MockClient((request) async {
          expect(request.headers['Authorization'], 'Bearer fixture');
          requests.add(request.url);
          final path = request.url.path;
          final Object result;
          if (path == '/auth/me') {
            result = {
              'access': [
                for (final factory in ['A', 'B'])
                  {
                    'tenantId': 'tenant',
                    'tenantName': 'Tenant',
                    'factoryId': factory,
                    'factoryName': 'Pabrik $factory',
                    'role': 'admin',
                  },
              ],
            };
          } else if (path.endsWith('/production-report')) {
            result = {
              'synthetic': false,
              'items': [],
              'grades': [],
              'totals': {
                'lotCount': 0,
                'producedLotCount': 0,
                'batchCount': 0,
                'caneNetKg': '0',
                'finalSugarKg': '0',
                'productionValueRupiah': '0',
                'totalCostRupiah': '0',
                'productionMarginRupiah': '0',
              },
            };
          } else if (path.endsWith('/lots/counts')) {
            result = {'total': 1, 'open': 1, 'closed': 0};
          } else if (path.endsWith('/lots')) {
            result = {
              'items': [
                {
                  'id': 'existing-lot',
                  'displayCode': 'KLOTER-TERHUBUNG',
                  'supplierName': 'Pemasok Uji',
                  'receivedAt': '2026-11-01T00:00:00Z',
                  'status': 'open',
                  'netWeightGrams': '1000000',
                },
              ],
              'total': 1,
            };
          } else if (path == '/api/v1/mobile/review-tasks') {
            final status = request.url.queryParameters['status'];
            result = {
              'items': [
                if (status == 'PENDING_VALIDATION')
                  {
                    'id': 'linked-task',
                    'document_id': 'linked-note',
                    'status': status,
                    'document_type': 'PRODUCTION_NOTE',
                    'version': 1,
                    'sender_name': 'Operator B',
                    'received_at': '2026-11-01T00:00:00Z',
                    'lot_context': {
                      'references': [
                        {'code': 'KLOTER-TERHUBUNG', 'lot_id': 'existing-lot'},
                      ],
                      'unresolved': false,
                    },
                  },
                if (status == 'RETURNED_FOR_CORRECTION')
                  {
                    'id': 'draft-task',
                    'document_id': 'draft-note',
                    'status': status,
                    'document_type': 'TRUCK_ARRIVAL_NOTE',
                    'version': 1,
                    'sender_name': 'Operator A',
                    'received_at': '2026-11-01T00:00:00Z',
                    'lot_context': {
                      'references': [
                        {'code': 'DRAFT-KLOTER', 'lot_id': null},
                      ],
                      'unresolved': false,
                    },
                  },
                if (status == 'MANUAL_REVIEW_REQUIRED')
                  {
                    'id': 'unlinked-task',
                    'document_id': 'unlinked-note',
                    'status': status,
                    'document_type': 'UNKNOWN',
                    'version': 1,
                    'sender_name': 'Operator Belum Terhubung',
                    'received_at': '2026-11-01T00:00:00Z',
                    'lot_context': {'references': [], 'unresolved': true},
                  },
              ],
            };
          } else if (path == '/api/v1/mobile/review-notifications') {
            result = {'unread_count': 0};
          } else {
            throw StateError('Unexpected route $path');
          }
          return http.Response(jsonEncode(result), 200);
        }),
      );
      await tester.pumpWidget(
        SobatNiraApp(
          configurationErrors: const [],
          signIn: (_, _) async => api,
        ),
      );
      await openDemoLogin(tester);
      await tester.enterText(
        find.byType(TextFormField).at(0),
        'admin@example.invalid',
      );
      await tester.enterText(
        find.byType(TextFormField).at(1),
        'fixture-password',
      );
      final submit = loginSheetButton('Masuk');
      await tester.ensureVisible(submit);
      await tester.tap(submit);
      await tester.pumpAndSettle();
      expect(find.byType(NiraHome), findsOneWidget);
      expect(find.text('Pabrik A'), findsOneWidget);
      await tester.tap(find.byTooltip('Pilih pabrik'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Pabrik B'));
      await tester.pumpAndSettle();
      expect(
        requests.any((uri) => uri.path.contains('/factories/B/lots')),
        isTrue,
      );
      await tester.tap(find.bySemanticsLabel('Kloter'));
      await tester.pumpAndSettle();
      expect(find.text('DRAFT-KLOTER'), findsOneWidget);
      expect(find.text('Dikembalikan'), findsOneWidget);
      expect(find.text('KLOTER-TERHUBUNG'), findsOneWidget);
      expect(find.text('Menunggu validasi'), findsOneWidget);
      expect(find.text('Operator Belum Terhubung'), findsNothing);
      await tester.tap(find.bySemanticsLabel('Pengaturan'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Pekerjaan'));
      await tester.tap(find.text('Pekerjaan'));
      await tester.pumpAndSettle();
      expect(find.text('Semua status'), findsOneWidget);
      expect(find.text('Filter nota'), findsOneWidget);
      expect(find.textContaining('Operator Belum Terhubung'), findsOneWidget);
      expect(find.text('DRAFT-KLOTER'), findsNothing);
      final review = requests.where(
        (uri) => uri.path.startsWith('/api/v1/mobile/'),
      );
      expect(review, isNotEmpty);
      expect(
        review.every((uri) => uri.queryParameters['factory_id'] == 'B'),
        isTrue,
      );
      final readsBeforeBack = requests.length;
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(find.text('Filter nota'), findsNothing);
      expect(requests, hasLength(readsBeforeBack));
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
}
