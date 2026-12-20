import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sobatnira/features/kloter/kloter_review_notes.dart';
import 'package:sobatnira/features/kloter/connected_production.dart';
import 'package:sobatnira/features/pekerjaan/review_api.dart';

void main() {
  for (final size in [0, 20, 99, 100, 101]) {
    test('queue size $size per status', () async {
      var calls = 0;
      final api = ReviewApi(
        'test',
        baseUrl: 'http://test.invalid',
        client: MockClient((request) async {
          calls++;
          final q = request.url.queryParameters;
          expect(q['lot_context'], 'true');
          expect(q['page_size'], '100');
          final start = (int.parse(q['page']!) - 1) * 100;
          return http.Response(
            jsonEncode({
              'items': [
                for (var i = start; i < start + 100 && i < size; i++)
                  {
                    'id': "${q['status']}-$i",
                    'lot_context': {
                      'references': [
                        {'lot_id': 'lot-$i', 'code': 'K-$i'},
                        {'lot_id': null, 'code': 'K-$i'},
                      ],
                    },
                  },
              ],
            }),
            200,
          );
        }),
      );
      final queue = KloterReviewNotes(
        api,
        FactoryScope.fromJson({
          'tenantId': 't',
          'tenantName': 'T',
          'factoryId': 'f',
          'factoryName': 'F',
          'role': 'admin',
        }),
      );
      await Future.wait([queue.refresh(), queue.refresh()]);
      expect(queue.error, isNull);
      expect(queue.notes.length, size * 3);
      expect(calls, 3 * (1 + size ~/ 100));
      if (size > 0) {
        final row = {
          'id': 'lot-0',
          'displayCode': 'k 0',
          'supplierName': 'S',
          'receivedAt': '2026-12-01',
        };
        expect(queue.forLot(connectedLot(row)), hasLength(3));
        expect(
          queue.forLot(connectedLot({...row, 'id': 'other'})),
          hasLength(3),
        );
        expect(
          queue.forLot(connectedLot({...row, 'displayCode': 'other'})),
          hasLength(3),
        );
      }
      queue.dispose();
      api.close();
    });
  }
}
