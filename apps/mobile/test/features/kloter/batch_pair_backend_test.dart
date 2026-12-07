import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/io_client.dart';
import 'package:sobatnira/features/kloter/batch_draft_page.dart';
import 'package:sobatnira/features/kloter/official_batch_workflow.dart';
import 'package:sobatnira/features/pekerjaan/review_api.dart';

const _base = String.fromEnvironment('PRODUCTION_TEST_API');
const _tenant = String.fromEnvironment('PRODUCTION_TEST_TENANT');
const _factory = String.fromEnvironment('PRODUCTION_TEST_FACTORY');
const _lot = String.fromEnvironment('PRODUCTION_TEST_CLOSURE_LOT');

class _LocalHttpOverrides extends HttpOverrides {}

void main() {
  testWidgets(
    'draft and correction persist the same HASIL for one selected grade',
    (tester) async {
      expect(Uri.parse(_base).host, '127.0.0.1');
      expect(_lot, isNotEmpty);
      tester.view.physicalSize = const Size(1000, 1150);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final api = ReviewApi(
        'fixture-admin',
        baseUrl: _base,
        client: IOClient(
          HttpOverrides.runWithHttpOverrides(
            HttpClient.new,
            _LocalHttpOverrides(),
          ),
        ),
      );
      addTearDown(api.close);
      final scope = FactoryScope.fromJson({
        'tenantId': _tenant,
        'tenantName': 'Synthetic tenant',
        'factoryId': _factory,
        'factoryName': 'Synthetic factory',
        'role': 'admin',
      });
      Future<void> pumpUntil(bool Function() ready, String failure) async {
        for (var attempt = 0; attempt < 400; attempt++) {
          await tester.runAsync(
            () => Future<void>.delayed(const Duration(milliseconds: 25)),
          );
          await tester.pump(const Duration(milliseconds: 20));
          if (ready()) return;
        }
        fail(failure);
      }

      Future<void> until(Finder finder) => pumpUntil(
        () => finder.evaluate().isNotEmpty,
        'Flutter did not show $finder',
      );

      Future<T> backend<T>(Future<T> Function() request) async {
        T? result;
        Object? error;
        var done = false;
        request().then(
          (value) {
            result = value;
            done = true;
          },
          onError: (Object failure) {
            error = failure;
            done = true;
          },
        );
        await pumpUntil(() => done, 'The synthetic API did not respond.');
        if (error != null) throw error!;
        return result as T;
      }

      Future<void> fill(Finder finder, String text) async {
        await tester.ensureVisible(finder);
        await tester.enterText(finder, text);
      }

      Future<Json> batch(String id) =>
          backend(() => api.factoryBatch(scope, id));

      await tester.pumpWidget(
        MaterialApp(
          home: Builder(
            builder: (context) => Scaffold(
              body: TextButton(
                onPressed: () => Navigator.of(context).push(
                  MaterialPageRoute<Json>(
                    builder: (_) =>
                        BatchDraftPage(api: api, scope: scope, lotId: _lot),
                  ),
                ),
                child: const Text('Buka draf'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Buka draf'));
      await tester.pumpAndSettle();
      expect(find.text('Tambah grade'), findsNothing);
      final manualTime = find.text('Masukkan waktu secara manual');
      await tester.ensureVisible(manualTime);
      await tester.tap(manualTime);
      await tester.pumpAndSettle();
      for (final (label, value) in [
        ('Kode batch', 'PAIR-FLUTTER'),
        ('Nomor wajan', '1'),
        ('Waktu pemasakan (format ISO)', '2026-11-16T03:20:00Z'),
        ('Volume nira (L)', '10'),
        ('Hasil fisik (kg)', '12,5'),
        ('Kode grade', 'A'),
        ('Harga grade per kg (Rp)', '100'),
      ]) {
        await fill(find.widgetWithText(TextField, label), value);
      }
      await tester.ensureVisible(find.text('Simpan draf'));
      await tester.tap(find.text('Simpan draf'));
      await until(find.text('Buka draf').hitTestable());
      final items =
          (await backend(() => api.factoryBatches(scope, _lot)))['items']
              as List;
      final created = await batch(
        (items.singleWhere((b) => b['code'] == 'PAIR-FLUTTER') as Json)['id']
            as String,
      );
      expect(created['physical_weight_kg'], '12.5');
      expect(created['grades'], [
        {
          'code': 'A',
          'weightKg': '12.5',
          'pricePerKgRupiah': '100',
          'exactValueRupiah': '1250',
        },
      ]);

      final approved =
          items.singleWhere((b) => b['code'] == 'CLOSURE-FIXTURE') as Json;
      final approvedId = approved['id'] as String;
      await backend(
        () => api.openBatchCorrection(
          scope,
          approvedId,
          ReviewApi.requestUuid(),
          'Timbang ulang sintetis',
        ),
      );
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: OfficialLotBatches(
              api: api,
              scope: scope,
              lotId: _lot,
              kloterCode: 'SIM',
              caneWeight: '1250',
              onOpenPekerjaan: () {},
              millingRevision: null,
              canCreate: true,
              onNavigate: (_) {},
              onChanged: () {},
              reportLink: ([id]) async {},
            ),
          ),
        ),
      );
      await until(find.text('CLOSURE-FIXTURE'));
      await tester.tap(find.text('CLOSURE-FIXTURE'));
      await until(find.text('Validasi ulang'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Grade').first);
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Grade A').last);
      await tester.tap(find.text('Grade A').last);
      await tester.pumpAndSettle();
      expect(find.text('Edit grade dan hasil'), findsOneWidget);
      await fill(
        find.widgetWithText(TextFormField, 'Berat hasil (kg)'),
        '31,75',
      );
      await tester.tap(find.text('Simpan').last);
      await until(find.text('Validasi ulang').hitTestable());
      final proposal = (await batch(approvedId))['correction']['proposed_data'];
      expect(proposal['physicalWeightKg'], '31.75');
      expect(proposal['grades'], [
        {'code': 'A', 'weightKg': '31.75', 'pricePerKgRupiah': '20000'},
      ]);
      await tester.pumpWidget(const SizedBox.shrink());
      api.close();
      await tester.pump();
    },
    skip: _base.isEmpty,
  );
}
