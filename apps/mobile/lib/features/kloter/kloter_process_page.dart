import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/review_status_label.dart';

import 'demo_production.dart';
import 'detail_fields.dart';
import 'kloter_detail_widgets.dart';

class KloterProcessPage extends StatefulWidget {
  const KloterProcessPage({
    required this.demo,
    required this.kloter,
    required this.onNavigate,
    this.onOpenPekerjaan,
    this.approvedPhoto,
    this.approvedPhotoOriginal,
    this.onEdit,
    this.onVerify,
    super.key,
  });

  final DemoProduction demo;
  final DemoKloter kloter;
  final ValueChanged<NiraTab> onNavigate;
  final VoidCallback? onOpenPekerjaan;
  final Future<Uint8List?> Function(String)? approvedPhoto;
  final Future<Uint8List?> Function(String)? approvedPhotoOriginal;
  final Future<bool> Function()? onEdit;
  final Future<void> Function(String taskId)? onVerify;

  @override
  State<KloterProcessPage> createState() => _KloterProcessPageState();
}

class _KloterProcessPageState extends State<KloterProcessPage> {
  int _selected = 0;
  final _photos = <String, Future<Uint8List?>?>{};

  void _selectTab(int value) {
    if (value == _selected) return;
    setState(() => _selected = value);
  }

  Future<void> _edit() async {
    if (await widget.onEdit!() && mounted) Navigator.of(context).pop();
  }

  Widget _sectionHeading(String title) => Semantics(
    container: true,
    headingLevel: 2,
    child: DetailSectionTitle(title),
  );

  Future<Uint8List?>? _photo(String? revision) => revision == null
      ? null
      : _photos.putIfAbsent(
          revision,
          () => widget.approvedPhoto?.call(revision),
        );

  Widget _noteSection({
    required bool intake,
    required bool connected,
    required String? revision,
    required Future<Uint8List?>? photo,
  }) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    spacing: NiraSpace.sm,
    children: [
      _sectionHeading(intake ? 'Foto nota kedatangan' : 'Foto nota produksi'),
      if (connected)
        ApprovedDocumentPreview(
          batch: !intake,
          photo: photo,
          compactFallback: true,
          boxShadow: kloterItemShadows,
          loadOriginal: widget.approvedPhotoOriginal != null && revision != null
              ? () => widget.approvedPhotoOriginal!(revision)
              : null,
          fallback: _noteFallback(),
          errorFallback: _noteFallback(
            error: 'Foto belum dapat dimuat',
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

  Widget _noteFallback({String? error, VoidCallback? onRetry}) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    spacing: NiraSpace.sm,
    children: [
      if (error != null) Text(error, style: niraText(NiraType.body)),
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
    builder: (context, _) => _buildPage(context),
  );

  Widget _buildPage(BuildContext context) {
    final kloter = widget.kloter;
    final intake = _selected == 0;
    final processName = intake ? 'Tebu masuk' : 'Penggilingan';
    final connected = kloter.id != null;
    final review = intake ? kloter.intake : kloter.milling;
    final fields = detailFields(
      intake ? intakeDetailLabels : millingDetailLabels,
      review.fields,
    );
    final inset = niraPageInset(context);
    final viewport = MediaQuery.sizeOf(context);
    final shortViewport = viewport.height < (viewport.width <= 360 ? 700 : 600);
    final largeText =
        MediaQuery.textScalerOf(context).scale(NiraType.body) > 20;
    final revision = kloter.noteRevision(intake: intake);
    final photo = connected ? _photo(revision) : null;
    final task = kloter.pendingTask(intake: intake);
    final verify = widget.onVerify;
    return NiraScaffold(
      tab: NiraTab.kloter,
      onNavigate: widget.onNavigate,
      bottomAction:
          review.verified || connected && (task == null || verify == null)
          ? null
          : NiraButton(
              intake ? 'Verifikasi tebu masuk' : 'Verifikasi penggilingan',
              () async {
                if (!connected) {
                  return verifyDemoReview(context, widget.demo, review);
                }
                await verify!(task!);
                // Back to the kloter, which reloads with the approved note.
                if (context.mounted) await Navigator.of(context).maybePop();
              },
              visualDensity: VisualDensity.standard,
              minimumHeight: reviewActionHeight,
            ),
      body: KloterDetailBody(
        section: _selected,
        sectionCount: 2,
        onSectionChanged: _selectTab,
        padding: EdgeInsets.fromLTRB(inset, NiraSpace.lg, inset, NiraSpace.lg),
        scrollHeader: largeText || shortViewport,
        keepContentMounted: true,
        header: [
          const DetailTitle('Detail kloter'),
          KloterHeading(
            kloter,
            compact: true,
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
            inset: 0,
            onSelected: _selectTab,
          ),
        ],
        children: [
          Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: NiraSpace.sm,
            runSpacing: NiraSpace.xs,
            children: [
              _sectionHeading('Ringkasan proses'),
              if (!review.verified)
                ReviewStatusLabel(
                  pending: true,
                  label: connected ? 'Belum disahkan' : 'Perlu ditinjau',
                ),
            ],
          ),
          const SizedBox(height: NiraSpace.sm),
          EditableFields(
            lineRows: true,
            fields: [
              if (intake) ...[
                DemoField('Tebu bersih', kloterDetailWeight(kloter)),
                DemoField('Brix tebu', formatQuantity(kloter.brix, '°Bx')),
              ] else if (connected) ...[
                DemoField(
                  'Nira dihasilkan',
                  formatQuantity(kloter.juiceLiters, 'L'),
                ),
              ] else ...[
                DemoField(
                  'Nira batch tercatat',
                  formatQuantity(kloter.batchJuiceLiters, 'L'),
                ),
              ],
              ...fields,
            ],
            canEdit: fields.contains,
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
          const SizedBox(height: NiraSpace.lg),
          _noteSection(
            intake: intake,
            connected: connected,
            revision: revision,
            photo: photo,
          ),
        ],
      ),
    );
  }
}
