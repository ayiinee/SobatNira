import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/adaptive_value.dart';
import '../../widgets/nira_loading.dart';
import '../../widgets/review_status_label.dart';

import '../laporan/connected_reports.dart' show reportNumber;
import '../pekerjaan/review_api.dart';
import 'demo_production.dart';
import 'detail_fields.dart';
import 'juice_volume.dart';
import 'kloter_detail_widgets.dart';

const _processFieldIcons = {
  'Tanggal masuk': Icons.calendar_month_outlined,
  'Jenis tebu': Icons.grass_outlined,
  'Pengirim': Icons.person_outline_rounded,
  'No. Kendaraan': Icons.local_shipping_outlined,
  'Operator': Icons.badge_outlined,
  'Tanggal penggilingan': Icons.calendar_month_outlined,
  'Kloter sumber': Icons.layers_outlined,
};

class KloterProcessPage extends StatefulWidget {
  const KloterProcessPage({
    required this.demo,
    required this.kloter,
    required this.onNavigate,
    this.onOpenPekerjaan,
    this.approvedPhoto,
    this.approvedPhotoOriginal,
    this.loadStock,
    this.onEdit,
    this.onTransfer,
    this.onClosure,
    super.key,
  });

  final DemoProduction demo;
  final DemoKloter kloter;
  final ValueChanged<NiraTab> onNavigate;
  final VoidCallback? onOpenPekerjaan;
  final Future<Uint8List?> Function(String)? approvedPhoto;
  final Future<Uint8List?> Function(String)? approvedPhotoOriginal;
  final Future<Json> Function()? loadStock;
  final Future<bool> Function()? onEdit;
  final Future<void> Function()? onTransfer;
  final Future<void> Function()? onClosure;

  @override
  State<KloterProcessPage> createState() => _KloterProcessPageState();
}

class _KloterProcessPageState extends State<KloterProcessPage> {
  int _selected = 0;
  final _intakeNote = FocusNode(debugLabel: 'Foto nota kedatangan');
  final _millingNote = FocusNode(debugLabel: 'Foto nota produksi');
  final _stockHeading = FocusNode(debugLabel: 'Stok nira');
  final _photos = <String, Future<Uint8List?>?>{};
  Future<Json>? _stock;

  @override
  void dispose() {
    _intakeNote.dispose();
    _millingNote.dispose();
    _stockHeading.dispose();
    super.dispose();
  }

  void _selectTab(int value) {
    if (value == _selected) return;
    setState(() {
      _selected = value;
      if (value == 1) _stock ??= _loadStock();
    });
  }

  Future<void> _edit() async {
    if (await widget.onEdit!() && mounted) Navigator.of(context).pop();
  }

  Future<void> _runStockAction(Future<void> Function() action) async {
    await action();
    if (mounted) _reloadStock();
  }

  Future<Json>? _loadStock() => switch (widget.loadStock) {
    final load? => Future<Json>.sync(load)..ignore(),
    null => null,
  };

  void _reloadStock() {
    final stock = _loadStock();
    setState(() {
      _stock = stock;
    });
  }

  Future<void> _jumpTo(FocusNode heading, {Future<Json>? pendingStock}) async {
    final target = heading.context;
    if (target == null) return;
    heading.requestFocus();
    final motion = Scrollable.ensureVisible(
      target,
      duration: MediaQuery.disableAnimationsOf(context)
          ? Duration.zero
          : const Duration(milliseconds: 240),
      curve: Curves.easeOut,
    );
    if (pendingStock == null) return;
    await motion;
    if (!mounted || !heading.hasFocus || !target.mounted) return;
    final position = Scrollable.of(target).position;
    final offset = position.pixels;
    await pendingStock.then<void>((_) {}, onError: (Object _, StackTrace _) {});
    await WidgetsBinding.instance.endOfFrame;
    if (!mounted || !heading.hasFocus || !target.mounted) return;
    // A slow stock response can resize content above the note.
    if (identical(_stock, pendingStock) &&
        Scrollable.of(target).position == position &&
        position.pixels == offset &&
        !position.isScrollingNotifier.value) {
      await Scrollable.ensureVisible(target);
    }
  }

  Widget _sectionHeading(String title, {FocusNode? focusNode}) {
    final heading = Semantics(
      container: true,
      headingLevel: 2,
      child: DetailSectionTitle(title),
    );
    return focusNode == null
        ? heading
        : Focus(focusNode: focusNode, skipTraversal: true, child: heading);
  }

  String _liters(Json? stock, String key) {
    final value = stock?[key];
    return value == null
        ? 'Belum tersedia'
        : '${reportNumber(millilitersToLiters(value.toString()))} L';
  }

  Widget _stockSection(AsyncSnapshot<Json> snapshot, Json? stock) {
    final hasBalance = stock?['availableMl'] != null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: NiraSpace.sm,
      children: [
        _sectionHeading('Stok nira', focusNode: _stockHeading),
        DecoratedBox(
          decoration: BoxDecoration(
            color: Colors.white,
            border: Border.all(color: niraLine),
            borderRadius: BorderRadius.circular(niraRadius),
            boxShadow: hasBalance ? kloterPanelShadows : null,
          ),
          child: Padding(
            padding: const EdgeInsets.all(NiraSpace.sm),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: NiraSpace.sm,
              children: [
                if (widget.loadStock == null)
                  Padding(
                    padding: const EdgeInsets.all(NiraSpace.sm),
                    child: Text(
                      'Saldo nira belum tersedia.',
                      style: niraText(NiraType.body, color: niraLeaf),
                    ),
                  )
                else if (snapshot.connectionState == ConnectionState.waiting)
                  const NiraLoading(label: 'Memuat stok nira…')
                else if (stock == null)
                  TextButton(
                    onPressed: _reloadStock,
                    child: const Text('Coba lagi memuat stok nira'),
                  )
                else ...[
                  DecoratedBox(
                    decoration: BoxDecoration(
                      color: hasBalance ? niraGreen : const Color(0xFFF0F3EF),
                      borderRadius: BorderRadius.circular(niraRadius),
                    ),
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(niraRadius),
                      child: Stack(
                        children: [
                          if (hasBalance) const _ProcessCaneOverlay(),
                          Padding(
                            padding: EdgeInsets.all(
                              hasBalance ? NiraSpace.md : NiraSpace.sm,
                            ),
                            child: _ProcessMetric(
                              'Nira tersedia',
                              _liters(stock, 'availableMl'),
                              icon: hasBalance
                                  ? Icons.water_drop_outlined
                                  : null,
                              onGreen: hasBalance,
                              valueSize: hasBalance
                                  ? NiraType.hero
                                  : NiraType.metric,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: NiraSpace.sm,
                    ),
                    child: _ProcessMetrics([
                      (
                        'Stok fisik nira',
                        _liters(stock, 'onHandMl'),
                        hasBalance ? Icons.water_outlined : null,
                      ),
                      (
                        'Nira direservasi',
                        _liters(stock, 'reservedMl'),
                        hasBalance ? Icons.lock_outline_rounded : null,
                      ),
                    ], valueSize: NiraType.title),
                  ),
                ],
                if (widget.onTransfer case final transfer?)
                  DocumentLink(
                    'Transfer nira',
                    () => _runStockAction(transfer),
                    icon: Icons.swap_horiz_rounded,
                  ),
                if (widget.onClosure case final closure?)
                  DocumentLink(
                    'Penutupan dan riwayat',
                    () => _runStockAction(closure),
                    icon: Icons.history_rounded,
                  ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Future<Uint8List?>? _photo(String? revision) => revision == null
      ? null
      : _photos.putIfAbsent(
          revision,
          () => widget.approvedPhoto?.call(revision),
        );

  Widget _shortcut(
    String label,
    Widget leading,
    FocusNode target, {
    Future<Json>? pendingStock,
    bool chevron = false,
  }) => TextButton.icon(
    onPressed: () => _jumpTo(target, pendingStock: pendingStock),
    icon: leading,
    label: chevron
        ? Row(
            mainAxisSize: MainAxisSize.min,
            spacing: NiraSpace.xs,
            children: [
              Flexible(child: Text(label)),
              const Icon(Icons.chevron_right_rounded, size: 16),
            ],
          )
        : Text(label),
    style: TextButton.styleFrom(
      foregroundColor: Colors.white,
      minimumSize: const Size(0, 44),
      padding: const EdgeInsets.symmetric(horizontal: NiraSpace.xs),
      alignment: AlignmentDirectional.centerStart,
    ),
  );

  Widget _noteThumbnail(ImageProvider? photo) {
    const fallback = Icon(Icons.photo_outlined, size: 20);
    return SizedBox.square(
      dimension: 32,
      child: ClipRRect(
        borderRadius: BorderRadius.circular(NiraSpace.xs),
        child: photo == null
            ? const Center(child: fallback)
            : Image(
                image: photo,
                fit: BoxFit.cover,
                alignment: Alignment.topLeft,
                excludeFromSemantics: true,
                errorBuilder: (_, _, _) => const Center(child: fallback),
              ),
      ),
    );
  }

  Widget _noteSection({
    required bool intake,
    required bool connected,
    required FocusNode heading,
    required String? revision,
    required Future<Uint8List?>? photo,
  }) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    spacing: NiraSpace.sm,
    children: [
      _sectionHeading(
        intake ? 'Foto nota kedatangan' : 'Foto nota produksi',
        focusNode: heading,
      ),
      if (connected)
        ApprovedDocumentPreview(
          batch: !intake,
          photo: photo,
          compactFallback: true,
          boxShadow: kloterItemShadows,
          loadOriginal: widget.approvedPhotoOriginal != null && revision != null
              ? () => widget.approvedPhotoOriginal!(revision)
              : null,
          fallback: _noteFallback('Foto belum tersedia'),
          errorFallback: _noteFallback(
            'Foto belum dapat dimuat',
            onRetry: revision == null
                ? null
                : () => setState(() {
                    _photos.remove(revision);
                  }),
          ),
        )
      else
        DocumentPreview(batch: !intake, boxShadow: kloterItemShadows),
    ],
  );

  Widget _noteFallback(String label, {VoidCallback? onRetry}) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    spacing: NiraSpace.sm,
    children: [
      Text(label, style: niraText(NiraType.body, weight: FontWeight.w600)),
      if (onRetry != null)
        OutlinedButton(
          onPressed: onRetry,
          child: const Text('Coba lagi foto nota'),
        ),
      if (widget.onOpenPekerjaan case final open?)
        DocumentLink('Foto, bukti, dan revisi di Pekerjaan', open),
    ],
  );

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.demo,
    builder: (context, _) =>
        FutureBuilder<Json>(future: _stock, builder: _buildPage),
  );

  Widget _buildPage(BuildContext context, AsyncSnapshot<Json> stockSnapshot) {
    final kloter = widget.kloter;
    final intake = _selected == 0;
    final processName = intake ? 'Tebu masuk' : 'Penggilingan';
    final connected = kloter.id != null;
    final review = intake ? kloter.intake : kloter.milling;
    final inset = niraPageInset(context);
    final viewport = MediaQuery.sizeOf(context);
    final shortViewport = viewport.height < (viewport.width <= 360 ? 700 : 600);
    final largeText =
        MediaQuery.textScalerOf(context).scale(NiraType.body) > 20;
    final revision = kloter.noteRevision(intake: intake);
    final photo = connected ? _photo(revision) : null;
    final noteHeading = intake ? _intakeNote : _millingNote;
    final showStock = !intake && (!connected || widget.loadStock != null);
    final stock = stockSnapshot.connectionState == ConnectionState.done
        ? stockSnapshot.data
        : null;
    return NiraScaffold(
      tab: NiraTab.kloter,
      onNavigate: widget.onNavigate,
      bottomAction: connected || review.verified
          ? null
          : NiraButton(
              intake ? 'Verifikasi tebu masuk' : 'Verifikasi penggilingan',
              () => verifyDemoReview(context, widget.demo, review),
              visualDensity: VisualDensity.standard,
              minimumHeight: reviewActionHeight,
            ),
      body: KloterDetailBody(
        section: _selected,
        padding: EdgeInsets.fromLTRB(inset, NiraSpace.lg, inset, NiraSpace.lg),
        scrollHeader: largeText || shortViewport,
        keepContentMounted: true,
        header: [
          const DetailTitle('Detail kloter'),
          KloterHeading(
            kloter,
            statusBadge: review.verified
                ? Semantics(
                    container: true,
                    liveRegion: true,
                    label:
                        '$processName ${connected ? 'disahkan' : 'terverifikasi'}',
                    excludeSemantics: true,
                    child: ReviewStatusLabel(
                      pending: false,
                      label: connected ? 'Disahkan' : 'Terverifikasi',
                    ),
                  )
                : null,
          ),
          const SizedBox(height: NiraSpace.sm),
          NiraTabs(
            labels: const ['Tebu masuk', 'Penggilingan'],
            selected: _selected,
            wideIndicator: true,
            stacked: largeText,
            inset: inset,
            onSelected: _selectTab,
          ),
        ],
        children: [
          DecoratedBox(
            decoration: const BoxDecoration(
              borderRadius: BorderRadius.all(Radius.circular(niraRadius)),
              boxShadow: kloterPanelShadows,
            ),
            child: Material(
              color: niraGreen,
              borderRadius: BorderRadius.circular(niraRadius),
              clipBehavior: Clip.antiAlias,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Stack(
                    children: [
                      const _ProcessCaneOverlay(),
                      Padding(
                        padding: const EdgeInsets.all(NiraSpace.lg),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          spacing: NiraSpace.md,
                          children: [
                            Wrap(
                              alignment: WrapAlignment.spaceBetween,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              spacing: NiraSpace.sm,
                              runSpacing: NiraSpace.xs,
                              children: [
                                Semantics(
                                  container: true,
                                  headingLevel: 2,
                                  child: Text(
                                    'Ringkasan proses',
                                    style: niraText(
                                      NiraType.section,
                                      color: Colors.white,
                                      weight: FontWeight.w700,
                                    ),
                                  ),
                                ),
                                if (!review.verified)
                                  ReviewStatusLabel(
                                    pending: true,
                                    label: connected
                                        ? 'Belum disahkan'
                                        : 'Perlu ditinjau',
                                  ),
                              ],
                            ),
                            _ProcessMetrics(
                              [
                                if (intake) ...[
                                  (
                                    'Tebu bersih',
                                    kloterDetailWeight(kloter),
                                    Icons.scale_outlined,
                                  ),
                                  (
                                    'Brix tebu',
                                    formatQuantity(kloter.brix, '°Bx'),
                                    Icons.speed_outlined,
                                  ),
                                ] else if (connected) ...[
                                  (
                                    'Nira dihasilkan',
                                    formatQuantity(kloter.juiceLiters, 'L'),
                                    Icons.water_outlined,
                                  ),
                                  if (showStock &&
                                      stock?['availableMl'] != null)
                                    (
                                      'Nira tersedia',
                                      _liters(stock, 'availableMl'),
                                      Icons.water_drop_outlined,
                                    ),
                                ] else ...[
                                  (
                                    'Nira batch tercatat',
                                    formatQuantity(
                                      kloter.batchJuiceLiters,
                                      'L',
                                    ),
                                    Icons.layers_outlined,
                                  ),
                                  (
                                    'Nira tersedia',
                                    'Belum tersedia',
                                    Icons.water_drop_outlined,
                                  ),
                                ],
                              ],
                              onGreen: true,
                              valueSize: largeText
                                  ? NiraType.title
                                  : NiraType.metric,
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const Divider(height: 1, color: Colors.white24),
                  Material(
                    color: const Color(0xFF10382C),
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(
                        NiraSpace.md,
                        NiraSpace.xs,
                        NiraSpace.md,
                        NiraSpace.xs,
                      ),
                      child: Wrap(
                        spacing: NiraSpace.lg,
                        runSpacing: NiraSpace.xs,
                        children: [
                          FutureBuilder<Uint8List?>(
                            future: photo,
                            builder: (context, snapshot) {
                              final bytes = snapshot.data;
                              final ImageProvider? thumbnail = !connected
                                  ? AssetImage(DocumentPreview.asset(!intake))
                                  : bytes == null || bytes.isEmpty
                                  ? null
                                  : MemoryImage(bytes);
                              return _shortcut(
                                thumbnail != null
                                    ? 'Lihat foto nota'
                                    : 'Status foto nota',
                                _noteThumbnail(thumbnail),
                                noteHeading,
                                chevron: true,
                                pendingStock:
                                    showStock &&
                                        stockSnapshot.connectionState ==
                                            ConnectionState.waiting
                                    ? _stock
                                    : null,
                              );
                            },
                          ),
                          if (showStock)
                            _shortcut(
                              connected ? 'Stok dan aksi' : 'Stok nira',
                              const Icon(Icons.arrow_downward_rounded),
                              _stockHeading,
                            ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: NiraSpace.lg),
          EditableFields(
            cardTitle: intake ? 'Detail penerimaan' : 'Detail penggilingan',
            fieldIcons: _processFieldIcons,
            fields: detailFields(
              intake ? intakeDetailLabels : millingDetailLabels,
              review.fields,
            ),
            stacked: largeText,
            onEdit: connected
                ? null
                : (field) async {
                    final value = await editDemoValue(
                      context,
                      label: field.label,
                      initial: field.value,
                    );
                    if (mounted && value != null) {
                      widget.demo.edit(review, field, value);
                    }
                  },
          ),
          if (intake && widget.onEdit != null) ...[
            const SizedBox(height: NiraSpace.sm),
            DocumentLink('Edit kloter', _edit, icon: Icons.edit_outlined),
          ],
          if (showStock) ...[
            const SizedBox(height: NiraSpace.lg),
            _stockSection(stockSnapshot, stock),
          ],
          const SizedBox(height: NiraSpace.lg),
          _noteSection(
            intake: intake,
            connected: connected,
            heading: noteHeading,
            revision: revision,
            photo: photo,
          ),
        ],
      ),
    );
  }
}

class _ProcessCaneOverlay extends StatelessWidget {
  const _ProcessCaneOverlay();

  @override
  Widget build(BuildContext context) => const PositionedDirectional(
    end: 0,
    bottom: 0,
    width: 144,
    height: 86,
    child: IgnorePointer(
      child: Image(
        image: AssetImage('assets/sobatnira/art/cane.png'),
        fit: BoxFit.cover,
        alignment: AlignmentDirectional.bottomEnd,
        opacity: AlwaysStoppedAnimation(.12),
        excludeFromSemantics: true,
      ),
    ),
  );
}

class _ProcessMetrics extends StatelessWidget {
  const _ProcessMetrics(
    this.metrics, {
    this.onGreen = false,
    this.valueSize = NiraType.metric,
  });

  final List<(String, String, IconData?)> metrics;
  final bool onGreen;
  final double valueSize;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      final minimumWidth =
          MediaQuery.textScalerOf(context).scale(valueSize) * 5;
      final sideBySide =
          metrics.length > 1 &&
          constraints.maxWidth >= minimumWidth * 2 + NiraSpace.md;
      final entries = [
        for (final (label, value, icon) in metrics)
          _ProcessMetric(
            label,
            value,
            icon: icon,
            onGreen: onGreen,
            valueSize: valueSize,
          ),
      ];
      final row = Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        spacing: NiraSpace.md,
        children: [for (final entry in entries) Expanded(child: entry)],
      );
      return sideBySide
          ? onGreen
                ? Stack(
                    children: [
                      row,
                      const Positioned.fill(
                        child: IgnorePointer(
                          child: Center(
                            child: VerticalDivider(
                              width: 1,
                              color: Colors.white30,
                            ),
                          ),
                        ),
                      ),
                    ],
                  )
                : row
          : Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: NiraSpace.sm,
              children: entries,
            );
    },
  );
}

class _ProcessMetric extends StatelessWidget {
  const _ProcessMetric(
    this.label,
    this.value, {
    this.icon,
    this.onGreen = false,
    this.valueSize = NiraType.metric,
  });

  final String label;
  final String value;
  final IconData? icon;
  final bool onGreen;
  final double valueSize;

  @override
  Widget build(BuildContext context) {
    final labelColor = onGreen ? const Color(0xFFE1ECE5) : niraLeaf;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: NiraSpace.xs,
      children: [
        Row(
          spacing: NiraSpace.xs,
          children: [
            if (icon case final glyph?)
              ExcludeSemantics(child: Icon(glyph, size: 16, color: labelColor)),
            Flexible(
              child: Text(
                label,
                style: niraText(
                  NiraType.caption,
                  color: labelColor,
                  weight: FontWeight.w500,
                ),
              ),
            ),
          ],
        ),
        NiraValue(
          value,
          label: label,
          style: niraText(
            valueSize,
            color: onGreen ? Colors.white : niraGreen,
            weight: FontWeight.w700,
          ).copyWith(fontFeatures: const [FontFeature.tabularFigures()]),
        ),
      ],
    );
  }
}
