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

class KloterDetailPage extends StatelessWidget {
  const KloterDetailPage({
    required this.kloter,
    required this.demo,
    required this.onNavigate,
    this.onOpenPekerjaan,
    this.onOpenSugarStock,
    this.loadStock,
    this.caneStock,
    this.production,
    this.onEdit,
    this.onTransfer,
    this.onClosure,
    this.onReturnFromProcess,
    this.approvedPhoto,
    this.approvedPhotoOriginal,
    this.statusMessage,
    super.key,
  });

  final DemoKloter kloter;
  final DemoProduction demo;
  final ValueChanged<NiraTab> onNavigate;
  final VoidCallback? onOpenPekerjaan;
  final VoidCallback? onOpenSugarStock;
  final Future<Map<String, dynamic>> Function()? loadStock;
  final Widget? caneStock;
  final Widget? production;
  final Future<bool> Function()? onEdit;
  final Future<void> Function()? onTransfer;
  final Future<void> Function()? onClosure;
  final VoidCallback? onReturnFromProcess;
  final Future<Uint8List?> Function(String)? approvedPhoto;
  final Future<Uint8List?> Function(String)? approvedPhotoOriginal;
  final Widget? statusMessage;

  Future<void> _openProcess(BuildContext context) async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => KloterProcessPage(
          demo: demo,
          kloter: kloter,
          onNavigate: onNavigate,
          onOpenPekerjaan: onOpenPekerjaan,
          approvedPhoto: approvedPhoto,
          approvedPhotoOriginal: approvedPhotoOriginal,
          loadStock: loadStock,
          onEdit: onEdit,
          onTransfer: onTransfer,
          onClosure: onClosure,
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
          header: const [
            DetailTitle('Detail kloter'),
            SizedBox(
              height: 6,
              child: DecoratedBox(
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    begin: Alignment.topCenter,
                    end: Alignment.bottomCenter,
                    colors: [Color(0x1C0B231A), Color(0x000B231A)],
                  ),
                ),
              ),
            ),
          ],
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
                  KloterHeading(kloter, inset: 0),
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
              onOpenProcess: () => _openProcess(context),
            ),
            if (statusMessage case final status?) ...[
              const SizedBox(height: NiraSpace.lg),
              status,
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
            if (onOpenSugarStock case final openStock?) ...[
              const SizedBox(height: NiraSpace.lg),
              DocumentLink('Stok gula kloter', openStock),
            ],
          ],
        ),
      );
    },
  );
}

class KloterBatchHeading extends StatelessWidget {
  const KloterBatchHeading({
    this.pendingCount,
    this.empty = false,
    this.paginated = false,
    super.key,
  });

  final int? pendingCount;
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
    final count = pendingCount;
    if (empty) {
      return Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        spacing: NiraSpace.sm,
        children: [
          Expanded(child: title),
          Flexible(
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: const Color(0xFFE5E8E4),
                borderRadius: BorderRadius.circular(niraRadius),
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: NiraSpace.sm,
                  vertical: NiraSpace.xs,
                ),
                child: Text(
                  '0 batch',
                  style: niraText(
                    NiraType.caption,
                    color: const Color(0xFF394C41),
                    weight: FontWeight.w600,
                  ),
                ),
              ),
            ),
          ),
        ],
      );
    }
    if (count == null) return title;

    final complete = count == 0;
    if (complete && !paginated) {
      return OverflowBar(
        alignment: MainAxisAlignment.spaceBetween,
        overflowAlignment: OverflowBarAlignment.end,
        spacing: NiraSpace.sm,
        overflowSpacing: NiraSpace.sm,
        children: [
          title,
          Container(
            padding: const EdgeInsets.symmetric(
              horizontal: NiraSpace.sm,
              vertical: NiraSpace.xs,
            ),
            decoration: BoxDecoration(
              color: niraGreen,
              borderRadius: BorderRadius.circular(niraRadius),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              spacing: NiraSpace.xs,
              children: [
                const ExcludeSemantics(
                  child: Icon(
                    Icons.check_rounded,
                    size: 16,
                    color: Colors.white,
                  ),
                ),
                Flexible(
                  child: Text(
                    'Semua ditinjau',
                    style: niraText(
                      NiraType.caption,
                      color: Colors.white,
                      weight: FontWeight.w600,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      );
    }

    final label = complete
        ? 'Halaman ini ditinjau'
        : '$count batch perlu ditinjau${paginated ? ' di halaman ini' : ''}';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      spacing: NiraSpace.xs,
      children: [
        title,
        Text(
          label,
          style: niraText(
            NiraType.body,
            color: complete ? niraLeaf : const Color(0xFF885509),
          ),
        ),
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
