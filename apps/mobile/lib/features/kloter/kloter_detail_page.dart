import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import 'batch_detail_page.dart';
import 'demo_production.dart';
import 'kloter_detail_widgets.dart';
import 'kloter_process_page.dart';

class KloterDetailPage extends StatelessWidget {
  const KloterDetailPage({
    required this.kloter,
    required this.demo,
    required this.onNavigate,
    this.loadStock,
    this.production,
    this.onEdit,
    this.onTransfer,
    this.onClosure,
    this.onOpenPekerjaan,
    this.onReturnFromProcess,
    this.approvedPhoto,
    this.approvedPhotoOriginal,
    this.statusMessage,
    super.key,
  });

  final DemoKloter kloter;
  final DemoProduction demo;
  final ValueChanged<NiraTab> onNavigate;
  final Future<Map<String, dynamic>> Function()? loadStock;
  final Widget? production;
  final Future<bool> Function()? onEdit;
  final Future<void> Function()? onTransfer;
  final Future<void> Function()? onClosure;
  final VoidCallback? onOpenPekerjaan;
  final VoidCallback? onReturnFromProcess;
  final Future<Uint8List?> Function(String)? approvedPhoto;
  final Future<Uint8List?> Function(String)? approvedPhotoOriginal;
  final Widget? statusMessage;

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
          padding: EdgeInsets.fromLTRB(inset, 0, inset, NiraSpace.xl),
          children: [
            KloterHeading(kloter, inset: 0),
            const SizedBox(height: NiraSpace.lg),
            KloterDetailSummary('Ringkasan kloter', [
              ('Tebu bersih', kloterDetailWeight(kloter)),
              ('Brix tebu', formatQuantity(kloter.brix, '°Bx')),
              if (kloter.record == null)
                ('Nira batch', formatQuantity(kloter.batchJuiceLiters, 'L'))
              else
                ('Nira dihasilkan', formatQuantity(kloter.juiceLiters, 'L')),
            ]),
            const SizedBox(height: NiraSpace.md),
            NiraButton(
              'Buka data tebu dan penggilingan',
              () async {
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
              },
              trailingIcon: Icons.arrow_forward_rounded,
            ),
            if (statusMessage case final status?) ...[
              const SizedBox(height: NiraSpace.lg),
              status,
            ],
            const SizedBox(height: NiraSpace.xl),
            const DetailSectionTitle('Batch kloter'),
            const SizedBox(height: NiraSpace.sm),
            if (production case final batches?)
              batches
            else ...[
              Text(
                kloter.id != null
                    ? 'Rincian batch resmi belum tersedia.'
                    : kloter.batches.isEmpty
                    ? 'Belum ada batch'
                    : kloter.batchesToReview == 0
                    ? 'Semua batch telah ditinjau'
                    : '${kloter.batchesToReview} batch perlu ditinjau',
                style: niraText(NiraType.body, color: niraLeaf),
              ),
              const SizedBox(height: NiraSpace.md),
              for (final batch in kloter.batches)
                Padding(
                  padding: const EdgeInsets.only(bottom: NiraSpace.sm),
                  child: KloterBatchTile(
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
                ),
            ],
          ],
        ),
      );
    },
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
    final statusColor = cancelled
        ? niraLine.withValues(alpha: .45)
        : pending
        ? niraGold.withValues(alpha: .22)
        : niraGreen.withValues(alpha: .09);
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
        color: Colors.white,
        clipBehavior: Clip.antiAlias,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(niraRadius),
          side: const BorderSide(color: niraLine),
        ),
        child: InkWell(
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(NiraSpace.md),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: NiraSpace.sm,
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
                        weight: FontWeight.w700,
                      ),
                    ),
                    DecoratedBox(
                      decoration: BoxDecoration(
                        color: statusColor,
                        borderRadius: BorderRadius.circular(niraRadius),
                      ),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: NiraSpace.sm,
                          vertical: NiraSpace.xs,
                        ),
                        child: Text(status, style: niraText(NiraType.body)),
                      ),
                    ),
                  ],
                ),
                const Divider(height: 1, color: niraLine),
                KloterDetailFacts([
                  ('Nira batch', batchJuice),
                  ('Hasil fisik', weight),
                ]),
                Ink(
                  decoration: BoxDecoration(
                    color: niraGreen.withValues(alpha: .08),
                    borderRadius: BorderRadius.circular(niraRadius),
                  ),
                  padding: const EdgeInsets.all(NiraSpace.sm),
                  child: Row(
                    spacing: NiraSpace.sm,
                    children: [
                      Expanded(
                        child: Text(
                          'Buka detail batch',
                          style: niraText(
                            NiraType.body,
                            weight: FontWeight.w600,
                          ),
                        ),
                      ),
                      const Icon(
                        Icons.arrow_forward_rounded,
                        size: 20,
                        color: niraGreen,
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
