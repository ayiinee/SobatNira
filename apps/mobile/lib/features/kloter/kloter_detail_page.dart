import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/adaptive_value.dart';
import '../../widgets/kloter_cane_overlay.dart';
import '../../widgets/review_status_label.dart';
import 'batch_detail_page.dart';
import 'demo_production.dart';
import 'kloter_detail_widgets.dart';
import 'kloter_process_page.dart';
import 'kloter_review_notes.dart';

class KloterDetailPage extends StatelessWidget {
  const KloterDetailPage({
    required this.kloter,
    required this.demo,
    required this.onNavigate,
    this.onOpenPekerjaan,
    this.reviewNotes = const [],
    this.onOpenReview,
    this.onOpenSourceNote,
    this.onOpenHistory,
    this.caneStock,
    this.production,
    this.onEdit,
    this.onReturnFromProcess,
    this.approvedPhoto,
    this.approvedPhotoOriginal,
    this.statusMessage,
    this.canOpenProcess = true,
    super.key,
  });

  final DemoKloter kloter;
  final DemoProduction demo;
  final ValueChanged<NiraTab> onNavigate;
  final VoidCallback? onOpenPekerjaan;
  final List<KloterReviewNote> reviewNotes;
  final ValueChanged<KloterReviewNote>? onOpenReview;
  final ValueChanged<bool>? onOpenSourceNote;
  final VoidCallback? onOpenHistory;
  final Widget? caneStock;
  final Widget? production;
  final Future<bool> Function()? onEdit;
  final VoidCallback? onReturnFromProcess;
  final Future<Uint8List?> Function(String)? approvedPhoto;
  final Future<Uint8List?> Function(String)? approvedPhotoOriginal;
  final Widget? statusMessage;
  final bool canOpenProcess;

  Future<void> _openProcess(BuildContext context) async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => KloterProcessPage(
          demo: demo,
          kloter: kloter,
          onNavigate: onNavigate,
          onOpenPekerjaan: onOpenPekerjaan,
          onOpenSourceNote: onOpenSourceNote,
          approvedPhoto: approvedPhoto,
          approvedPhotoOriginal: approvedPhotoOriginal,
          onEdit: onEdit,
        ),
      ),
    );
    onReturnFromProcess?.call();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: demo,
    builder: (context, _) {
      final inset = niraPageInset(context);
      return NiraScaffold(
        tab: NiraTab.kloter,
        onNavigate: onNavigate,
        body: KloterDetailBody(
          section: 0,
          header: const [DetailTitle('Detail kloter')],
          padding: EdgeInsets.fromLTRB(
            inset,
            NiraSpace.sm,
            inset,
            NiraSpace.xl,
          ),
          children: [
            Container(
              padding: const EdgeInsets.all(NiraSpace.sm),
              decoration: BoxDecoration(
                color: Colors.white,
                border: Border.all(color: niraGreen, width: 1.35),
                borderRadius: BorderRadius.circular(niraRadius),
                boxShadow: kloterPanelShadows,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                spacing: NiraSpace.sm,
                children: [
                  KloterHeading(
                    kloter,
                    inset: 0,
                    statusBadge: ReviewStatusLabel(
                      pending: kloter.status == KloterStatus.review,
                      label: kloter.statusLabel,
                    ),
                  ),
                  caneStock ?? const KloterCaneStockBanner(),
                ],
              ),
            ),
            const SizedBox(height: NiraSpace.lg),
            KloterSummaryCard(
              metrics: [
                (
                  Icons.grass_outlined,
                  'Tebu bersih',
                  kloterDetailWeight(kloter),
                ),
                (
                  Icons.speed_outlined,
                  'Brix tebu',
                  formatQuantity(kloter.brix, '°Bx'),
                ),
                if (kloter.record == null)
                  (
                    Icons.water_drop_outlined,
                    'Nira batch',
                    formatQuantity(kloter.batchJuiceLiters, 'L'),
                  )
                else
                  (
                    Icons.water_drop_outlined,
                    'Nira dihasilkan',
                    formatQuantity(kloter.juiceLiters, 'L'),
                  ),
              ],
              onOpenProcess: canOpenProcess
                  ? () => _openProcess(context)
                  : null,
            ),
            if (statusMessage case final status?) ...[
              const SizedBox(height: NiraSpace.lg),
              status,
            ],
            if (reviewNotes.isNotEmpty && onOpenReview != null) ...[
              const SizedBox(height: NiraSpace.lg),
              const DetailSectionTitle('Nota yang perlu ditinjau'),
              const SizedBox(height: NiraSpace.sm),
              for (final note in reviewNotes)
                NotaReviewTile(note: note, onTap: () => onOpenReview!(note)),
            ],
            const SizedBox(height: NiraSpace.lg),
            Container(
              padding: const EdgeInsets.all(NiraSpace.md),
              decoration: BoxDecoration(
                color: niraPaper,
                border: Border.all(color: niraGreen, width: 1.15),
                borderRadius: BorderRadius.circular(niraRadius),
                boxShadow: kloterPanelShadows,
              ),
              child:
                  production ??
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    spacing: NiraSpace.md,
                    children: [
                      KloterBatchHeading(
                        empty: kloter.id == null && kloter.batches.isEmpty,
                        pendingCount:
                            kloter.id == null && kloter.batches.isNotEmpty
                            ? kloter.batchesToReview
                            : null,
                      ),
                      if (kloter.id != null)
                        Text(
                          'Rincian batch resmi belum tersedia.',
                          style: niraText(NiraType.body, color: niraLeaf),
                        )
                      else if (kloter.batches.isEmpty)
                        const KloterBatchEmpty(),
                      for (final batch in kloter.batches)
                        KloterBatchTile(
                          title: 'Batch ${batch.number}',
                          juice: batch.juice.display,
                          physicalWeight: batch.physicalWeight.display,
                          pending: !batch.review.verified,
                          onTap: () => Navigator.of(context).push(
                            MaterialPageRoute<void>(
                              builder: (_) => BatchDetailPage(
                                batch: batch,
                                kloterCode: kloter.code,
                                demo: demo,
                                onNavigate: onNavigate,
                              ),
                            ),
                          ),
                        ),
                    ],
                  ),
            ),
            if (onOpenHistory case final openHistory?) ...[
              const SizedBox(height: NiraSpace.lg),
              _KloterShortcut(
                'Riwayat perubahan kloter',
                Icons.history_rounded,
                openHistory,
              ),
            ],
          ],
        ),
      );
    },
  );
}

class _KloterShortcut extends StatefulWidget {
  const _KloterShortcut(this.label, this.icon, this.onTap);

  final String label;
  final IconData icon;
  final VoidCallback onTap;

  @override
  State<_KloterShortcut> createState() => _KloterShortcutState();
}

class _KloterShortcutState extends State<_KloterShortcut> {
  bool _hovered = false;
  bool _activating = false;

  void _open() {
    if (!MediaQuery.disableAnimationsOf(context)) {
      setState(() => _activating = true);
    }
    widget.onTap();
  }

  @override
  Widget build(BuildContext context) {
    final reduceMotion = MediaQuery.disableAnimationsOf(context);
    final arrowOffset = switch ((_activating, _hovered, reduceMotion)) {
      (_, _, true) => Offset.zero,
      (true, _, false) => const Offset(.35, 0),
      (false, true, false) => const Offset(.18, 0),
      _ => Offset.zero,
    };
    return Semantics(
      container: true,
      button: true,
      label: widget.label,
      excludeSemantics: true,
      onTap: _open,
      child: Material(
        color: niraGreen,
        elevation: 2,
        shadowColor: const Color(0x4D0B231A),
        surfaceTintColor: Colors.transparent,
        borderRadius: BorderRadius.circular(niraRadius),
        clipBehavior: Clip.antiAlias,
        child: Stack(
          fit: StackFit.passthrough,
          children: [
            Positioned(
              right: -7,
              bottom: -7,
              child: IgnorePointer(
                child: Image.asset(
                  'assets/sobatnira/art/hero-cane.png',
                  width: 104,
                  height: 73,
                  fit: BoxFit.contain,
                  alignment: Alignment.bottomRight,
                  opacity: const AlwaysStoppedAnimation(.18),
                  excludeFromSemantics: true,
                ),
              ),
            ),
            InkWell(
              onTap: _open,
              onHover: (hovered) => setState(() => _hovered = hovered),
              overlayColor: niraGreenOverlay,
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 88),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: NiraSpace.md,
                    vertical: NiraSpace.sm,
                  ),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    spacing: NiraSpace.sm,
                    children: [
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Icon(widget.icon, color: Colors.white, size: 24),
                          AnimatedSlide(
                            offset: arrowOffset,
                            duration: reduceMotion
                                ? Duration.zero
                                : const Duration(milliseconds: 125),
                            curve: Curves.easeOutCubic,
                            onEnd: () {
                              if (_activating) {
                                setState(() => _activating = false);
                              }
                            },
                            child: const Icon(
                              Icons.chevron_right_rounded,
                              color: Colors.white,
                              size: 20,
                            ),
                          ),
                        ],
                      ),
                      Text(
                        widget.label,
                        style: niraText(
                          NiraType.body,
                          color: Colors.white,
                          weight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class KloterBatchHeading extends StatelessWidget {
  const KloterBatchHeading({
    this.pendingCount,
    this.validatedCount = 0,
    this.cancelledCount = 0,
    this.empty = false,
    this.paginated = false,
    super.key,
  });

  final int? pendingCount;
  final int validatedCount;
  final int cancelledCount;
  final bool empty;
  final bool paginated;

  @override
  Widget build(BuildContext context) {
    final title = Semantics(
      container: true,
      header: true,
      child: Text(
        'Batch kloter',
        style: niraText(NiraType.section, weight: FontWeight.w700),
      ),
    );
    final badge = switch (pendingCount) {
      _ when empty => const ReviewStatusLabel.neutral(label: '0 batch'),
      null => null,
      final int count when count > 0 => ReviewStatusLabel(
        pending: true,
        label: '$count batch perlu ditinjau',
      ),
      _ when cancelledCount > 0 => ReviewStatusLabel.neutral(
        label: [
          if (validatedCount > 0) '$validatedCount tervalidasi',
          '$cancelledCount dibatalkan',
        ].join(' · '),
      ),
      _ => ReviewStatusLabel(
        pending: false,
        onPaper: true,
        label: paginated ? 'Selesai ditinjau' : 'Semua tervalidasi',
      ),
    };
    if (badge == null) return title;

    return OverflowBar(
      alignment: MainAxisAlignment.spaceBetween,
      spacing: NiraSpace.sm,
      overflowSpacing: NiraSpace.xs,
      children: [
        title,
        if (paginated)
          MergeSemantics(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.end,
              spacing: NiraSpace.xs,
              children: [
                badge,
                Text(
                  'Di halaman ini',
                  style: niraText(NiraType.caption, color: niraLeaf),
                ),
              ],
            ),
          )
        else
          badge,
      ],
    );
  }
}

class KloterBatchEmpty extends StatelessWidget {
  const KloterBatchEmpty({super.key});

  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: BoxDecoration(
      color: Colors.white,
      border: Border.all(color: niraLine),
      borderRadius: BorderRadius.circular(niraRadius),
      boxShadow: kloterItemShadows,
    ),
    child: Padding(
      padding: const EdgeInsets.symmetric(
        horizontal: NiraSpace.md,
        vertical: NiraSpace.lg,
      ),
      child: Column(
        children: [
          Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(
              color: const Color(0xFFE9EFEB),
              borderRadius: BorderRadius.circular(niraRadius),
            ),
            alignment: Alignment.center,
            child: const Icon(
              Icons.inventory_2_outlined,
              size: 20,
              color: niraGreen,
            ),
          ),
          const SizedBox(height: NiraSpace.sm),
          Text(
            'Belum ada catatan pemasakan',
            textAlign: TextAlign.center,
            style: niraText(NiraType.body, weight: FontWeight.w700),
          ),
          const SizedBox(height: NiraSpace.xs),
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 240),
            child: Text(
              'Rincian pemasakan dan hasil timbang akan tampil di sini.',
              textAlign: TextAlign.center,
              style: niraText(NiraType.body, color: niraLeaf),
            ),
          ),
        ],
      ),
    ),
  );
}

class KloterBatchTile extends StatelessWidget {
  const KloterBatchTile({
    required this.title,
    required this.juice,
    required this.physicalWeight,
    required this.pending,
    required this.onTap,
    this.cancelled = false,
    super.key,
  });

  final String title;
  final String juice;
  final String physicalWeight;
  final bool pending;
  final VoidCallback onTap;
  final bool cancelled;

  @override
  Widget build(BuildContext context) {
    final status = cancelled
        ? 'Dibatalkan'
        : pending
        ? 'Perlu ditinjau'
        : 'Tervalidasi';
    final surface = cancelled
        ? niraLine
        : pending
        ? niraGold
        : niraGreen;
    final foreground = pending || cancelled
        ? const Color(0xFF123728)
        : Colors.white;
    final batchJuice = juice.replaceFirst(
      RegExp(r'\s*l$', caseSensitive: false),
      ' L',
    );
    final weight = physicalWeight.replaceFirst(
      RegExp(r'\s*kg$', caseSensitive: false),
      ' kg',
    );
    return Semantics(
      container: true,
      label:
          '$title, $status. Nira batch $batchJuice. Hasil fisik $weight. '
          'Buka detail batch.',
      button: true,
      onTap: onTap,
      excludeSemantics: true,
      child: Material(
        color: surface,
        elevation: 2,
        shadowColor: const Color(0x4D0B231A),
        surfaceTintColor: Colors.transparent,
        clipBehavior: Clip.antiAlias,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(niraRadius),
          side: BorderSide(
            color: pending && !cancelled ? niraOchre : niraGreen,
          ),
        ),
        child: InkWell(
          onTap: onTap,
          overlayColor: niraGreenOverlay,
          child: Stack(
            children: [
              if (!cancelled) KloterCaneOverlay(pending: pending, batch: true),
              Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: NiraSpace.md,
                  vertical: NiraSpace.sm,
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  spacing: 2,
                  children: [
                    Wrap(
                      alignment: WrapAlignment.spaceBetween,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      spacing: NiraSpace.sm,
                      runSpacing: NiraSpace.xs,
                      children: [
                        Text(
                          title,
                          style: niraText(
                            NiraType.section,
                            color: pending || cancelled
                                ? foreground
                                : niraYellow,
                            weight: FontWeight.w700,
                          ),
                        ),
                        if (cancelled)
                          Text(
                            status,
                            style: niraText(
                              NiraType.caption,
                              color: foreground,
                            ),
                          )
                        else
                          ReviewStatusLabel(pending: pending),
                      ],
                    ),
                    _info('Nira batch', batchJuice, foreground, surface),
                    _info('Hasil fisik', weight, foreground, surface),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _info(String label, String value, Color color, Color surface) {
    final style = niraText(NiraType.body, color: color);
    return LayoutBuilder(
      builder: (context, constraints) {
        final scaledSize = MediaQuery.textScalerOf(
          context,
        ).scale(NiraType.body);
        final labelWidth = scaledSize * 5.2;
        final stacked =
            constraints.maxWidth < labelWidth + NiraSpace.sm + scaledSize * 4;
        final name = Text(label, style: style);
        final amount = NiraValue(
          value,
          label: label,
          style: style.copyWith(
            fontWeight: FontWeight.w700,
            backgroundColor: surface,
          ),
          revealOnTap: false,
          alignment: stacked ? Alignment.centerLeft : Alignment.centerRight,
        );

        if (stacked) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            spacing: NiraSpace.xs,
            children: [name, amount],
          );
        }
        return Row(
          spacing: NiraSpace.sm,
          children: [
            SizedBox(width: labelWidth, child: name),
            Expanded(child: amount),
          ],
        );
      },
    );
  }
}
