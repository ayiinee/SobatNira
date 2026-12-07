import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sobatnira/features/kloter/kloter_card.dart';
import 'package:sobatnira/features/kloter/demo_production.dart';
import 'package:sobatnira/features/kloter/kloter_list_page.dart';
import 'package:sobatnira/features/kloter/kloter_detail_widgets.dart';
import 'package:sobatnira/main.dart';
import 'package:sobatnira/sobatnira_ui.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUpAll(() async {
    final inter = FontLoader('Inter');
    for (final weight in ['Regular', 'Medium', 'SemiBold', 'Bold']) {
      inter.addFont(
        rootBundle.load('assets/sobatnira/fonts/Inter-$weight.ttf'),
      );
    }
    await inter.load();
  });

  Future<void> openDemo(
    WidgetTester tester, {
    Size size = const Size(393, 853),
  }) async {
    await tester.binding.setSurfaceSize(size);
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(const SobatNiraApp(connected: false));
    await tester.pumpAndSettle();
  }

  Future<void> tap(WidgetTester tester, Finder finder) async {
    await tester.ensureVisible(finder);
    await tester.tap(finder);
    await tester.pumpAndSettle();
  }

  testWidgets(
    'accordion mengurutkan tanggal dan menyimpan pilihan buka tutup',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(393, 853));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      DemoKloter? opened;
      final older = DemoKloter('LAMA', 18, KloterStatus.review, 'Pemasok A');
      final newest = DemoKloter('BARU', 20, KloterStatus.review, 'Pemasok B');
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: KloterListPage(
              kloter: [
                older,
                newest,
                DemoKloter('BARU-TUNTAS', 20, KloterStatus.done, 'Pemasok C'),
                DemoKloter('TENGAH', 19, KloterStatus.done, 'Pemasok D'),
              ],
              onOpenKloter: (item) => opened = item,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final headers = find.byWidgetPredicate(
        (widget) => widget is Semantics && widget.properties.expanded != null,
      );
      expect(headers, findsNWidgets(3));
      expect(
        tester.getTopLeft(headers.at(0)).dy,
        lessThan(tester.getTopLeft(headers.at(1)).dy),
      );
      expect(find.text('BARU'), findsOneWidget);
      expect(find.text('BARU-TUNTAS'), findsOneWidget);
      expect(find.text('LAMA'), findsNothing);
      expect(find.text('TENGAH'), findsNothing);

      await tap(tester, find.text('18 Oktober 2026'));
      expect(find.text('LAMA'), findsOneWidget);
      // Multiple dates can stay open independently.
      expect(find.text('BARU'), findsOneWidget);
      await tap(tester, find.text('LAMA'));
      expect(opened, same(older));
      await tap(tester, headers.first);
      expect(find.text('BARU'), findsNothing);
      await tap(tester, find.text('Perlu Ditinjau'));
      expect(find.text('BARU'), findsNothing);
      expect(find.text('LAMA'), findsOneWidget);
      expect(find.text('19 Oktober 2026'), findsNothing);
      await tap(tester, find.text('Semua'));
      expect(find.text('BARU'), findsNothing);
      expect(find.text('LAMA'), findsOneWidget);
    },
  );

  testWidgets('saran ID dan Enter membuka tanggal kloter yang dipilih', (
    tester,
  ) async {
    final older = DemoKloter('MJT-01', 18, KloterStatus.review, 'Pemasok A');
    final newest = DemoKloter('MJT-02', 20, KloterStatus.review, 'Pemasok B');
    DemoKloter? opened;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: KloterListPage(
            kloter: [newest, older],
            onOpenKloter: (lot) => opened = lot,
          ),
        ),
      ),
    );
    final field = find.byType(TextField);
    final tabs = find.text('Semua');
    final tabPosition = tester.getTopLeft(tabs);
    await tester.enterText(field, 'mjt');
    await tester.pumpAndSettle();
    final suggestions = find.byType(ListTile);
    expect(suggestions, findsNWidgets(2));
    final fieldBounds = tester.getRect(field);
    final firstSuggestion = tester.getRect(suggestions.first);
    expect(firstSuggestion.left, closeTo(fieldBounds.left, 1));
    expect(firstSuggestion.width, closeTo(fieldBounds.width, 1));
    expect(firstSuggestion.top, closeTo(fieldBounds.bottom, 1));
    expect(tester.getTopLeft(tabs), tabPosition);
    expect(firstSuggestion.overlaps(tester.getRect(tabs)), isTrue);
    expect(
      find.descendant(of: suggestions.first, matching: find.text('MJT-01')),
      findsOneWidget,
    );
    await tester.tap(suggestions.last);
    await tester.pumpAndSettle();
    expect(suggestions, findsNothing);
    expect(tester.widget<TextField>(field).controller!.text, 'MJT-02');
    await tester.enterText(field, 'mjt');
    await tester.pumpAndSettle();
    await tester.sendKeyEvent(LogicalKeyboardKey.tab);
    await tester.pumpAndSettle();
    expect(suggestions, findsNWidgets(2));
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(suggestions, findsNothing);
    await tester.enterText(field, 'mj');
    await tester.pumpAndSettle();
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowDown);
    await tester.pumpAndSettle();
    expect(tester.widget<ListTile>(suggestions.first).selected, isTrue);
    await tester.sendKeyEvent(LogicalKeyboardKey.enter);
    await tester.pumpAndSettle();
    expect(tester.widget<TextField>(field).controller!.text, 'MJT-01');
    await tester.enterText(field, 'mjt01');
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();
    expect(find.textContaining('ID cocok'), findsNothing);
    expect(
      find.byWidgetPredicate(
        (widget) => widget is Semantics && widget.properties.expanded == true,
      ),
      findsOneWidget,
    );
    expect(find.byType(KloterCard), findsOneWidget);
    expect(opened, isNull);
    await tap(tester, find.byType(KloterCard));
    expect(opened, same(older));
  });

  testWidgets('pagination menampilkan maksimal 10 tanggal per halaman', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(393, 1100));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: KloterListPage(
            kloter: [
              for (var day = 10; day <= 20; day++)
                DemoKloter(
                  'KLOTER-$day',
                  day,
                  KloterStatus.review,
                  'Pemasok A',
                ),
              DemoKloter('TAMBAHAN-11', 11, KloterStatus.review, 'Pemasok B'),
            ],
            onOpenKloter: (_) {},
          ),
        ),
      ),
    );
    final dateHeaders = find.byWidgetPredicate(
      (widget) => widget is Semantics && widget.properties.expanded != null,
    );
    expect(dateHeaders, findsNWidgets(10));
    expect(find.text('1 dari 2'), findsOneWidget);
    expect(find.byTooltip('Sebelumnya'), findsNothing);
    expect(find.text('10 Oktober 2026'), findsNothing);
    await tap(tester, find.text('11 Oktober 2026'));
    expect(find.text('KLOTER-11'), findsOneWidget);
    expect(find.text('TAMBAHAN-11'), findsOneWidget);

    await tap(tester, find.byTooltip('Berikutnya'));
    expect(find.text('2 dari 2'), findsOneWidget);
    expect(find.byTooltip('Berikutnya'), findsNothing);
    expect(dateHeaders, findsOneWidget);
    expect(find.text('11 Oktober 2026'), findsNothing);
    expect(find.text('KLOTER-10'), findsOneWidget);
    await tap(tester, find.byTooltip('Sebelumnya'));
    expect(dateHeaders, findsNWidgets(10));

    await tap(tester, find.byTooltip('Berikutnya'));
    await tap(tester, find.byTooltip('Filter tanggal'));
    await tap(tester, find.text('Minggu ini'));
    await tap(tester, find.text('Terapkan periode'));
    expect(find.byType(NiraPagination), findsNothing);
    expect(find.text('KLOTER-20'), findsOneWidget);
    expect(find.text('10 Oktober 2026'), findsNothing);

    await tester.enterText(find.byType(TextField), 'KLOTER-20');
    await tester.pumpAndSettle();
    expect(find.byType(KloterCard), findsOneWidget);
    expect(find.byType(NiraPagination), findsNothing);
    await tap(tester, find.text('Tuntas'));
    expect(find.text('Kloter tidak ditemukan'), findsOneWidget);
    expect(find.byType(NiraPagination), findsNothing);
  });

  testWidgets('pencarian, tab dan rentang bisa digabung dan dipulihkan', (
    tester,
  ) async {
    await openDemo(tester);
    expect(find.text('Tebu diterima (kg)'), findsOneWidget);
    // Status labels change how many cards fit in the initial viewport.
    expect(find.byType(KloterCard).evaluate().length, greaterThanOrEqualTo(1));

    await tap(tester, find.bySemanticsLabel('Kloter'));
    final next = find.byTooltip('Berikutnya');
    expect(next.hitTestable(), findsNothing);
    await tester.scrollUntilVisible(
      next,
      160,
      scrollable: find.descendant(
        of: find.byKey(const PageStorageKey('kloter-scroll')),
        matching: find.byType(Scrollable),
      ),
    );
    await tester.pumpAndSettle();
    expect(next.hitTestable(), findsOneWidget);
    expect(find.text('1 dari 2'), findsOneWidget);
    await tap(tester, next);
    expect(find.text('2 dari 2'), findsOneWidget);
    expect(find.text('MJT-160926-1A'), findsOneWidget);
    await tap(tester, find.byTooltip('Sebelumnya'));

    void expectSearchAligned() {
      final search = InputDecorator.containerOf(
        tester.element(find.byType(EditableText)),
      )!;
      final filter = tester.getRect(find.byTooltip('Filter tanggal'));
      expect(search.localToGlobal(Offset.zero).dy, filter.top);
      expect(search.size.height, filter.height);
    }

    expectSearchAligned();
    await tester.enterText(find.byType(TextField), ' mjt-260926-2a ');
    await tester.pumpAndSettle();
    expectSearchAligned();
    await tap(tester, find.text('Perlu Ditinjau'));
    expect(find.byType(KloterCard), findsOneWidget);
    expect(find.text('MJT-260926-2A'), findsOneWidget);

    await tap(tester, find.byTooltip('Filter tanggal'));
    await tap(tester, find.bySemanticsLabel('31 Oktober 2026'));
    expect(find.textContaining('Pilih tanggal akhir'), findsOneWidget);
    expect(
      tester
          .widget<FilledButton>(
            find.widgetWithText(FilledButton, 'Terapkan periode'),
          )
          .onPressed,
      isNull,
    );

    await tap(tester, find.byTooltip('Tutup pemilihan periode'));
    await tap(tester, find.byTooltip('Filter tanggal'));
    await tap(tester, find.bySemanticsLabel('20 Oktober 2026'));
    await tap(tester, find.bySemanticsLabel('20 Oktober 2026'));
    await tap(tester, find.text('Terapkan periode'));
    expect(find.byType(KloterCard), findsOneWidget);
    await tap(tester, find.text('MJT-260926-2A'));
    expect(find.text('Detail kloter'), findsOneWidget);
    await tap(tester, find.byTooltip('Kembali'));
    expect(find.text(' mjt-260926-2a '), findsOneWidget);
    expect(find.byTooltip('Filter tanggal: Rentang tanggal'), findsOneWidget);

    await tap(tester, find.byTooltip('Filter tanggal: Rentang tanggal'));
    await tap(tester, find.text('Hari ini'));
    await tap(tester, find.text('Terapkan periode'));
    expect(find.text('Kloter tidak ditemukan'), findsOneWidget);
    await tap(tester, find.byTooltip('Filter tanggal: Hari ini'));
    await tap(tester, find.text('Semua tanggal'));
    await tap(tester, find.text('Terapkan periode'));
    expect(find.text('MJT-260926-2A'), findsOneWidget);
  });

  testWidgets('angka detail mengikuti kloter dan perubahan batch demo', (
    tester,
  ) async {
    await openDemo(tester, size: const Size(393, 1000));
    await tap(tester, find.bySemanticsLabel('Kloter'));
    await tester.enterText(find.byType(TextField), 'mjt-220926');
    await tester.pumpAndSettle();

    expect(find.text('1.435Kg'), findsOneWidget);
    await tap(
      tester,
      find.descendant(
        of: find.byType(KloterCard),
        matching: find.text('MJT-220926-1A'),
      ),
    );
    expect(find.text('Tebu bersih'), findsOneWidget);
    expect(find.text('1.435 kg'), findsOneWidget);
    expect(find.text('19,4 °Bx'), findsOneWidget);
    expect(find.text('267 L'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('82 L'), 160);
    expect(find.text('28 kg'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('96 L'), 160);
    expect(find.text('31 kg'), findsOneWidget);

    await tester.scrollUntilVisible(
      find.text('Buka data tebu dan penggilingan'),
      -160,
    );
    await tap(tester, find.text('Buka data tebu dan penggilingan'));
    expect(find.text('1.435 kg'), findsOneWidget);
    expect(find.text('19,4 °Bx'), findsOneWidget);
    await tap(tester, find.text('Penggilingan'));
    expect(find.text('267 L'), findsOneWidget);
    await tap(tester, find.byTooltip('Kembali'));

    await tap(tester, find.text('Batch 3'));
    expect(find.text('96 L'), findsOneWidget);
    expect(find.text('31 kg'), findsOneWidget);
    await tap(tester, find.text('Nira yang dimasak'));
    await tester.enterText(find.byType(TextFormField), '101,5');
    await tap(tester, find.text('Simpan'));
    await tap(tester, find.byTooltip('Kembali'));
    expect(find.text('101,5 L'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('272,5 L'), -160);
    expect(find.text('272,5 L'), findsOneWidget);

    await tap(tester, find.byTooltip('Kembali'));
    await tap(
      tester,
      find.descendant(
        of: find.byType(KloterCard),
        matching: find.text('MJT-220926-2A'),
      ),
    );
    expect(find.text('1.580 kg'), findsOneWidget);
    expect(find.text('567 L'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('83 L'), 160);
    expect(find.text('101,5 L'), findsNothing);
  });

  testWidgets('edit, verifikasi dan validasi batch tersimpan selama sesi', (
    tester,
  ) async {
    const statusBarHeight = 44.0;
    tester.view.viewPadding = FakeViewPadding(
      top: statusBarHeight * tester.view.devicePixelRatio,
    );
    addTearDown(tester.view.resetViewPadding);

    Rect reviewButtonRect(String label) => tester.getRect(
      find.descendant(
        of: find.widgetWithText(NiraButton, label),
        matching: find.byType(Material),
      ),
    );

    await openDemo(tester, size: const Size(430, 853));
    await tap(tester, find.text('MJT-260926-2A'));
    expect(find.text('Data sintetis'), findsNothing);
    await tap(tester, find.text('Buka data tebu dan penggilingan'));
    expect(find.text('Data sintetis'), findsNothing);
    expect(find.text('Foto contoh sintetis'), findsNothing);
    final noteImage = find.descendant(
      of: find.widgetWithText(TextButton, 'Lihat foto nota'),
      matching: find.byType(Image),
    );
    expect(
      tester.widget<Image>(noteImage).image,
      AssetImage(DocumentPreview.asset(false)),
    );
    expect(find.byIcon(Icons.scale_outlined), findsOneWidget);
    expect(find.byIcon(Icons.speed_outlined), findsOneWidget);
    final intakeButton = reviewButtonRect('Verifikasi tebu masuk');
    final intakeFields = find.byType(EditableFields);
    Finder intakeText(String label) =>
        find.descendant(of: intakeFields, matching: find.text(label));
    expect(intakeText('Detail penerimaan'), findsOneWidget);
    final sender = intakeText('Pengirim');
    await tester.ensureVisible(sender);
    await tester.pumpAndSettle();
    await tap(tester, sender.hitTestable());
    await tester.enterText(find.byType(TextFormField), 'Pengirim Coba');
    await tap(tester, find.text('Simpan'));
    expect(intakeText('Pengirim Coba'), findsOneWidget);
    await tap(tester, find.text('Penggilingan'));
    expect(find.text('Data sintetis'), findsNothing);
    expect(find.text('Foto contoh sintetis'), findsNothing);
    expect(
      tester.widget<Image>(noteImage).image,
      AssetImage(DocumentPreview.asset(true)),
    );
    expect(reviewButtonRect('Verifikasi penggilingan'), intakeButton);
    expect(find.text('Nira batch tercatat'), findsOneWidget);
    expect(find.text('Nira tersedia'), findsOneWidget);
    expect(find.text('Belum tersedia'), findsOneWidget);
    final demoStock = find.text('Saldo nira belum tersedia.');
    expect(demoStock.hitTestable(), findsNothing);
    await tap(
      tester,
      find.widgetWithText(TextButton, 'Stok nira').hitTestable(),
    );
    expect(demoStock.hitTestable(), findsOneWidget);
    expect(find.text('Transfer nira'), findsNothing);
    await tap(tester, find.text('Tebu masuk'));
    await tap(tester, find.text('Penggilingan'));
    final millingFields = find.byType(EditableFields);
    expect(
      find.descendant(
        of: millingFields,
        matching: find.text('Detail penggilingan'),
      ),
      findsOneWidget,
    );
    final operator = find.text('Operator');
    await tester.ensureVisible(operator);
    await tester.pumpAndSettle();
    await tap(tester, operator.hitTestable());
    await tester.enterText(find.byType(TextFormField), 'Operator Coba');
    await tap(tester, find.text('Batal'));
    expect(find.text('Operator Demo 3'), findsOneWidget);

    await tap(tester, operator.hitTestable());
    await tester.enterText(find.byType(TextFormField), 'Operator Baru');
    await tap(tester, find.text('Simpan'));
    expect(find.text('Operator Baru'), findsOneWidget);
    final heading = find.byType(KloterHeading);
    final semantics = tester.ensureSemantics();
    final verifiedBadge = find.descendant(
      of: heading,
      matching: find.text('Terverifikasi'),
    );
    final kloterId = find.descendant(
      of: heading,
      matching: find.text('MJT-260926-2A'),
    );
    expect(verifiedBadge, findsNothing);
    await tap(tester, find.text('Verifikasi penggilingan'));
    expect(verifiedBadge, findsOneWidget);
    expect(find.text('Terverifikasi'), findsOneWidget);
    expect(find.text('Verifikasi penggilingan'), findsNothing);
    expect(find.text('Penggilingan terverifikasi'), findsNothing);
    expect(find.bySemanticsLabel('Penggilingan terverifikasi'), findsOneWidget);
    expect(
      tester.getCenter(verifiedBadge).dy,
      closeTo(tester.getCenter(kloterId).dy, 1),
    );
    expect(
      tester.getRect(verifiedBadge).left,
      greaterThan(tester.getRect(kloterId).right),
    );
    await tap(tester, find.text('Tebu masuk'));
    expect(verifiedBadge, findsNothing);
    expect(find.bySemanticsLabel('Penggilingan terverifikasi'), findsNothing);
    await tap(tester, find.text('Verifikasi tebu masuk'));
    expect(verifiedBadge, findsOneWidget);
    expect(find.text('Verifikasi tebu masuk'), findsNothing);
    expect(find.text('Tebu masuk terverifikasi'), findsNothing);
    expect(find.bySemanticsLabel('Tebu masuk terverifikasi'), findsOneWidget);
    semantics.dispose();
    await tester.pump(const Duration(seconds: 5));
    await tap(tester, find.byTooltip('Kembali'));
    expect(find.text('1 batch perlu ditinjau'), findsOneWidget);
    await tap(tester, find.text('Batch 3'));

    await tap(tester, find.text('Masak'));
    expect(find.text('Data pemasakan'), findsOneWidget);
    await tap(
      tester,
      find.descendant(of: find.byType(NiraTabs), matching: find.text('Grade')),
    );
    final editGradeB = find.bySemanticsLabel(RegExp('Edit berat grade B'));
    expect(tester.getSize(editGradeB).height, 48);
    expect(
      tester.getTopRight(find.text('Rp18.000')).dx,
      closeTo(tester.getTopRight(find.text('Harga (Rp/kg)')).dx, .1),
    );
    await tap(tester, find.text('Rp18.000'));
    expect(find.text('Edit Berat grade B'), findsOneWidget);
    await tester.enterText(find.byType(TextFormField), 'bukan angka');
    await tap(tester, find.text('Simpan'));
    expect(find.text('Masukkan angka yang valid.'), findsOneWidget);
    await tester.enterText(find.byType(TextFormField), '24,5');
    await tap(tester, find.text('Simpan'));
    expect(find.text('24,5'), findsOneWidget);

    await tap(tester, find.text('Ringkasan'));
    final pendingBatchButton = reviewButtonRect('Validasi');
    expect(pendingBatchButton.height, reviewedActionHeight);
    await tester.tap(find.text('Validasi'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 45));
    final dialog = find.byType(AlertDialog);
    final openingTop = tester.getTopLeft(dialog).dy;
    final dialogFade = find
        .ancestor(of: dialog, matching: find.byType(FadeTransition))
        .first;
    expect(
      tester.widget<FadeTransition>(dialogFade).opacity.value,
      inExclusiveRange(0.0, 1.0),
    );
    await tester.pumpAndSettle();
    final settledTop = tester.getTopLeft(dialog).dy;
    expect(settledTop, greaterThan(openingTop));
    expect(
      (tester.widget<AlertDialog>(dialog).shape! as RoundedRectangleBorder)
          .borderRadius,
      BorderRadius.circular(16),
    );
    expect(find.text('Validasi Batch 3?'), findsOneWidget);
    final cancelAction = find.widgetWithText(OutlinedButton, 'Batal');
    final confirmAction = find.widgetWithText(FilledButton, 'Konfirmasi');
    expect(
      tester.getSize(cancelAction).width,
      tester.getSize(confirmAction).width,
    );
    final cancelStyle = tester.widget<OutlinedButton>(cancelAction).style!;
    expect(cancelStyle.foregroundColor!.resolve({}), niraGreen);
    expect(cancelStyle.side!.resolve({})!.color, niraGreen);
    final validatedNotice = find.text('Batch 3 berhasil divalidasi');
    final batchOverview = find.widgetWithText(
      EditableFields,
      'Ringkasan proses',
    );
    await tester.tap(cancelAction);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect(tester.getTopLeft(dialog).dy, lessThan(settledTop));
    expect(
      tester.widget<FadeTransition>(dialogFade).opacity.value,
      inExclusiveRange(0.0, 1.0),
    );
    await tester.pumpAndSettle();
    expect(dialog, findsNothing);
    final reopenAction = find.widgetWithText(FilledButton, 'Batalkan validasi');
    expect(find.text('Batch tervalidasi'), findsNothing);
    expect(reopenAction, findsNothing);
    expect(validatedNotice, findsNothing);
    expect(tester.widget<EditableFields>(batchOverview).onEdit, isNotNull);
    await tap(tester, find.text('Validasi'));
    await tap(tester, find.text('Konfirmasi'));
    expect(find.text('Batch tervalidasi'), findsNothing);
    expect(find.text('Tervalidasi'), findsOneWidget);
    expect(reopenAction, findsOneWidget);
    expect(validatedNotice, findsOneWidget);
    expect(find.text('Kloter MJT-260926-2A'), findsOneWidget);
    final noticeSurface = find
        .ancestor(of: validatedNotice, matching: find.byType(Material))
        .first;
    final noticeBounds = tester.getRect(noticeSurface);
    final contentBounds = tester.getRect(batchOverview);
    expect(noticeBounds.left, contentBounds.left);
    expect(noticeBounds.right, contentBounds.right);
    expect(noticeBounds.top, tester.getBottomLeft(find.byType(DetailTitle)).dy);
    expect(find.byTooltip('Kembali').hitTestable(), findsOneWidget);
    expect(tester.widget<Material>(noticeSurface).color, Colors.white);
    final reopenButton = tester.getRect(reopenAction);
    expect(reopenButton, pendingBatchButton);
    expect(tester.widget<EditableFields>(batchOverview).onEdit, isNull);
    final noticeTop = tester.getTopLeft(validatedNotice).dy;
    await tester.pump(const Duration(seconds: 6));
    expect(tester.getTopLeft(validatedNotice).dy, noticeTop);
    await tester.pump(const Duration(seconds: 1));
    await tester.pump(const Duration(milliseconds: 160));
    expect(tester.getTopLeft(validatedNotice).dy, lessThan(noticeTop));
    await tester.pumpAndSettle();
    expect(validatedNotice, findsNothing);
    await tap(
      tester,
      find.descendant(of: find.byType(NiraTabs), matching: find.text('Grade')),
    );
    expect(find.bySemanticsLabel(RegExp('Edit berat grade')), findsNothing);
    await tap(tester, reopenAction);
    expect(find.text('Batalkan validasi Batch 3?'), findsOneWidget);
    expect(
      tester.getSize(cancelAction).width,
      tester.getSize(confirmAction).width,
    );
    await tap(tester, find.text('Batal'));
    expect(reopenAction, findsOneWidget);
    expect(find.bySemanticsLabel(RegExp('Edit berat grade')), findsNothing);
    await tap(tester, reopenAction);
    await tap(tester, find.text('Konfirmasi'));
    expect(reviewButtonRect('Validasi').height, reopenButton.height);
    expect(find.bySemanticsLabel(RegExp('Edit berat grade B')), findsOneWidget);
    final reopenedNotice = find.text('Validasi Batch 3 dibatalkan');
    expect(reopenedNotice, findsOneWidget);
    expect(find.text('Kloter MJT-260926-2A'), findsOneWidget);
    final reopenedBounds = tester.getRect(
      find.ancestor(of: reopenedNotice, matching: find.byType(Material)).first,
    );
    expect(reopenedBounds.left, contentBounds.left);
    expect(reopenedBounds.right, contentBounds.right);
    await tap(tester, find.text('Validasi'));
    await tester.tap(find.text('Konfirmasi'));
    await tester.pump();
    expect(validatedNotice, findsNothing);
    for (
      var frame = 0;
      frame < 30 && validatedNotice.evaluate().isEmpty;
      frame++
    ) {
      await tester.pump(const Duration(milliseconds: 16));
    }
    expect(find.byType(AlertDialog), findsNothing);
    expect(validatedNotice, findsOneWidget);
    expect(reopenedNotice, findsNothing);
    final settledNoticeTop = tester.getBottomLeft(find.byType(DetailTitle)).dy;
    final enteringTop = tester.getTopLeft(noticeSurface).dy;
    expect(enteringTop, lessThan(settledNoticeTop));
    await tester.pump(const Duration(milliseconds: 200));
    final midwayTop = tester.getTopLeft(noticeSurface).dy;
    expect(midwayTop, greaterThan(enteringTop));
    expect(midwayTop, lessThan(settledNoticeTop));
    await tester.pumpAndSettle();
    expect(tester.getTopLeft(noticeSurface).dy, settledNoticeTop);
    await tap(tester, find.text('Ringkasan'));
    await tester.pump(const Duration(seconds: 5));
    await tap(tester, find.byTooltip('Kembali'));
    expect(find.text('Semua tervalidasi'), findsOneWidget);
    expect(find.text('Batch 3'), findsOneWidget);
  });

  testWidgets('pembatalan validasi hanya tersedia pada batch yang dipilih', (
    tester,
  ) async {
    await openDemo(tester);
    await tap(tester, find.bySemanticsLabel('Kloter'));
    await tap(tester, find.text('MJT-260926-1A'));
    expect(find.text('Batalkan validasi'), findsNothing);
    expect(find.text('Kloter tervalidasi'), findsNothing);
    await tap(tester, find.text('Buka data tebu dan penggilingan'));
    expect(find.text('Batalkan validasi'), findsNothing);
    await tap(tester, find.byTooltip('Kembali'));
    await tap(tester, find.text('Batch 1'));
    expect(find.text('Batalkan validasi'), findsOneWidget);
    final batchOverview = find.widgetWithText(
      EditableFields,
      'Ringkasan proses',
    );
    expect(tester.widget<EditableFields>(batchOverview).onEdit, isNull);
    await tap(tester, find.text('Batalkan validasi'));
    await tap(tester, find.text('Konfirmasi'));
    expect(tester.widget<EditableFields>(batchOverview).onEdit, isNotNull);
    await tap(tester, find.byTooltip('Kembali'));
    final pendingBatches = find.text('1 batch perlu ditinjau');
    await tester.scrollUntilVisible(pendingBatches, -120);
    await Scrollable.ensureVisible(
      tester.element(pendingBatches),
      alignment: .5,
    );
    await tester.pumpAndSettle();
    expect(pendingBatches.hitTestable(), findsOneWidget);
    await tap(tester, find.byTooltip('Kembali'));
    final card = tester.widget<KloterCard>(
      find.ancestor(
        of: find.text('MJT-260926-1A'),
        matching: find.byType(KloterCard),
      ),
    );
    expect(card.kloter.status, KloterStatus.review);
    final material = tester.widget<Material>(
      find
          .descendant(of: find.byWidget(card), matching: find.byType(Material))
          .first,
    );
    expect(material.color, const Color(0xFFCFA331));
  });

  testWidgets('pratinjau foto bisa diperbesar, dizoom dan ditutup', (
    tester,
  ) async {
    await openDemo(tester);
    await tap(tester, find.text('MJT-260926-2A'));
    await tap(tester, find.text('Buka data tebu dan penggilingan'));
    await tap(tester, find.text('Lihat foto nota'));
    await tap(tester, find.byTooltip('Perbesar foto'));
    final viewer = tester.widget<InteractiveViewer>(
      find.byType(InteractiveViewer),
    );
    await tap(tester, find.byTooltip('Perbesar gambar'));
    expect(
      viewer.transformationController!.value.getMaxScaleOnAxis(),
      greaterThan(1),
    );
    await tap(tester, find.text('Atur ulang'));
    expect(viewer.transformationController!.value.getMaxScaleOnAxis(), 1);
    await tap(tester, find.byTooltip('Tutup nota'));
    expect(find.byType(InteractiveViewer), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('konten dapat digulir ketika ukuran teks diperbesar', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(360, 720));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      const MediaQuery(
        data: MediaQueryData(
          size: Size(360, 720),
          textScaler: TextScaler.linear(2),
        ),
        child: SobatNiraApp(connected: false),
      ),
    );
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -440));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.bySemanticsLabel('Kloter').hitTestable(), findsOneWidget);
  });
}
