import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sobatnira/features/pekerjaan/review_api.dart';
import 'package:sobatnira/features/pekerjaan/review_detail_page.dart';
import 'package:sobatnira/features/kloter/kloter_detail_widgets.dart';

void main() {
  final image = base64Decode(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADklEQVQImWP4DwYMEAoAU7oL9W/sIDEAAAAASUVORK5CYII=',
  );
  testWidgets(
    'approved note previews load original only on zoom and allow retry',
    (tester) async {
      var originals = 0;
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: ApprovedDocumentPreview(
              batch: false,
              photo: Future.value(image),
              fallback: const Text('No preview'),
              loadOriginal: () async {
                originals++;
                if (originals <= 2) throw StateError('synthetic failure');
                return image;
              },
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(originals, 0);
      final thumbnail = find.byType(Image);
      final expand = find.byTooltip('Perbesar foto');
      expect(tester.widget<Image>(thumbnail).fit, BoxFit.cover);
      final photoBounds = tester.getRect(thumbnail);
      final buttonBounds = tester.getRect(expand);
      expect(buttonBounds.size, const Size.square(48));
      expect(buttonBounds.top, photoBounds.top + 4);
      expect(buttonBounds.right, photoBounds.right - 4);
      expect(find.byIcon(Icons.open_in_full), findsOneWidget);
      expect(find.text('Perbesar foto'), findsNothing);
      await tester.tap(expand);
      await tester.pumpAndSettle();
      expect(originals, 1);
      expect(find.text('Foto asli belum dapat dimuat.'), findsOneWidget);
      await tester.tap(find.text('Coba lagi foto asli'));
      await tester.pumpAndSettle();
      expect(originals, 2);
      expect(find.text('Foto asli belum dapat dimuat.'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.tap(find.text('Coba lagi foto asli'));
      await tester.pumpAndSettle();
      expect(originals, 3);
      expect(find.byType(InteractiveViewer), findsOneWidget);
      await tester.tap(find.byTooltip('Tutup nota'));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
    },
  );

  test(
    'approved photo variant preserves factory and revision filters',
    () async {
      final requests = <Uri>[];
      final api = ReviewApi(
        'token',
        client: MockClient((request) async {
          requests.add(request.url);
          if (request.url.path.endsWith('/review-tasks')) {
            return http.Response(
              '{"items":[{"id":"task","media_asset_id":"asset"}]}',
              200,
            );
          }
          return http.Response.bytes(image, 200);
        }),
      );
      addTearDown(api.close);
      final scope = FactoryScope.fromJson({
        'tenantId': 'tenant',
        'factoryId': 'factory',
        'factoryName': 'Synthetic',
        'tenantName': 'Synthetic',
        'role': 'admin',
      });
      await api.approvedPhoto(scope, 'revision', variant: 'preview');
      expect(requests.first.queryParameters['factory_id'], 'factory');
      expect(requests.first.queryParameters['revision_id'], 'revision');
      expect(requests.last.queryParameters['variant'], 'preview');
      await api.approvedPhoto(scope, 'revision');
      expect(requests.last.queryParameters, isEmpty);
    },
  );
  for (final previewFails in [false, true]) {
    testWidgets(
      'photo uses preview then requests original on demand, preview failure=$previewFails',
      (tester) async {
        tester.view.physicalSize = const Size(320, 700);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);
        final photos = <Uri>[];
        final api = ReviewApi(
          'synthetic',
          client: MockClient((request) async {
            expect(request.headers['Authorization'], 'Bearer synthetic');
            if (request.url.path.contains('/assets/')) {
              photos.add(request.url);
              if (previewFails &&
                  request.url.queryParameters['variant'] == 'preview') {
                return http.Response('', 503);
              }
              return http.Response.bytes(image, 200);
            }
            if (request.method == 'PATCH') return http.Response('{}', 200);
            return http.Response(
              jsonEncode({
                'media_asset_id': 'asset',
                'document_type': 'TRUCK_ARRIVAL_NOTE',
                'document_id': 'document',
                'revision_id': 'revision',
                'version': 1,
                'sender_name': 'Synthetic',
                'status': 'VALIDATED',
                'actions': [],
                'issues': [],
                'revisions': [],
                'extraction': {
                  'header': {
                    'net_weight_kg': {
                      'normalized_value': 1250,
                      'evidence': [
                        {
                          'asset_id': 'asset',
                          'coordinate_space': 'ORIGINAL_IMAGE_NORMALIZED',
                          'bbox': [0.2, 0.8, 0.3, 0.1],
                        },
                      ],
                    },
                  },
                },
              }),
              200,
            );
          }),
        );
        addTearDown(api.close);
        await tester.pumpWidget(
          MaterialApp(
            home: ReviewDetailPage(api: api, taskId: 'task'),
          ),
        );
        await tester.pumpAndSettle();
        expect(photos, hasLength(1));
        expect(photos.single.queryParameters, {'variant': 'preview'});
        final photoFinder = find.byWidgetPredicate(
          (widget) =>
              widget is Image &&
              widget.semanticLabel == 'Pratinjau foto bukti nota',
        );
        if (previewFails) {
          expect(
            find.textContaining('Pratinjau belum dapat dimuat'),
            findsOneWidget,
          );
        } else {
          // The preview decodes through dart:ui outside the test clock.
          await tester.runAsync(() async {
            for (var attempt = 0; attempt < 100; attempt++) {
              await tester.pump();
              if (photoFinder.evaluate().isNotEmpty) return;
              await Future<void>.delayed(const Duration(milliseconds: 10));
            }
          });
          expect(photoFinder, findsOneWidget);
        }
        await tester.tap(find.byTooltip('Perbesar foto'));
        await tester.pumpAndSettle();
        expect(photos, hasLength(2));
        expect(photos.last.queryParameters, isEmpty);
        expect(find.byType(InteractiveViewer), findsOneWidget);
        expect(tester.takeException(), isNull);
        await tester.tap(find.byTooltip('Tutup foto asli'));
        await tester.pumpAndSettle();
        expect(find.byType(InteractiveViewer), findsNothing);
        if (!previewFails) {
          final evidence = find.byTooltip('Lihat bukti Berat bersih');
          await tester.scrollUntilVisible(evidence, 150);
          await tester.ensureVisible(evidence);
          await tester.pumpAndSettle();
          await tester.tap(evidence);
          await tester.pumpAndSettle();
          expect(find.text('Bukti foto · Berat bersih'), findsOneWidget);
          final photoStack = find
              .ancestor(of: photoFinder, matching: find.byType(Stack))
              .first;
          final marker = find.descendant(
            of: photoStack,
            matching: find.byType(DecoratedBox),
          );
          final photo = tester.getRect(photoFinder);
          final mark = tester.getRect(marker);
          expect(mark.left, closeTo(photo.left + photo.width * .2, .01));
          expect(mark.top, closeTo(photo.top + photo.height * .8, .01));
          expect(mark.width, closeTo(photo.width * .3, .01));
          expect(mark.height, closeTo(photo.height * .1, .01));
          expect(photos, hasLength(2));
          expect(tester.takeException(), isNull);
        }
      },
    );
  }
}
