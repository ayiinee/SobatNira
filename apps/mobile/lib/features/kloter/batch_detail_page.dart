import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/adaptive_value.dart';
import '../../widgets/cane_motif.dart';
import '../../widgets/review_status_label.dart';
import 'demo_production.dart';
import 'demo_lot_fixture.dart';
import 'detail_fields.dart';
import 'kloter_detail_widgets.dart';

typedef BatchDetailGrade = ({String code, String weight, String price});
typedef BatchGradeCorrection = ({
  String proposedPhysicalWeight,
  List<({BatchDetailGrade grade, VoidCallback? edit})> rows,
  List<Widget> actions,
});
typedef BatchDetailData = ({
  List<DemoField> summary,
  List<DemoField> cooking,
  List<BatchDetailGrade> grades,
  String totalWeight,
  String value,
  String caneWeight,
});

class BatchDetailPage extends StatefulWidget {
  const BatchDetailPage({
    required this.batch,
    required this.kloterCode,
    required this.demo,
    required this.onNavigate,
    super.key,
  }) : officialTitle = null,
       officialReviewed = false,
       officialCancelled = false,
       officialAction = null,
       officialData = null,
       officialStatus = null,
       officialPreview = null,
       officialPhotoTitle = 'Foto nota pemasakan',
       officialNotice = null,
       officialActions = const [],
       officialGradeCorrection = null;

  const BatchDetailPage.official({
    required this.officialTitle,
    required this.officialReviewed,
    required this.officialCancelled,
    required this.officialData,
    this.officialStatus,
    this.officialPreview,
    this.officialPhotoTitle = 'Foto nota pemasakan',
    this.officialActions = const [],
    this.officialGradeCorrection,
    this.officialAction,
    this.officialNotice,
    required this.kloterCode,
    required this.onNavigate,
    super.key,
  }) : batch = null,
       demo = null;

  final DemoBatch? batch;
  final String kloterCode;
  final DemoProduction? demo;
  final ValueChanged<NiraTab> onNavigate;
  final String? officialTitle;
  final bool officialReviewed;
  final bool officialCancelled;
  final BatchDetailData? officialData;
  final Widget? officialStatus;
  final Widget? officialPreview;
  final String officialPhotoTitle;
  final List<Widget> officialActions;
  final BatchGradeCorrection? officialGradeCorrection;
  final Widget? officialAction;
  final String? officialNotice;

  @override
  State<BatchDetailPage> createState() => _BatchDetailPageState();
}

class _BatchDetailPageState extends State<BatchDetailPage>
    with SingleTickerProviderStateMixin {
  int _tab = 0;
  DemoBatch get _batch => widget.batch!;
  DemoProduction get _demo => widget.demo!;
  bool get _official => widget.officialTitle != null;
  bool get _reviewed =>
      _official ? widget.officialReviewed : _batch.review.verified;
  BatchDetailData? get _data => widget.officialData;
  bool get _correcting => widget.officialGradeCorrection != null;
  bool get _largeText =>
      MediaQuery.textScalerOf(context).scale(NiraType.body) > 18;

  final _noteHeading = FocusNode(debugLabel: 'Foto nota pemasakan');
  final _gradeHeading = FocusNode(debugLabel: 'Hasil dan Grade');

  bool? _validationNotice;
  Timer? _noticeTimer;
  late final AnimationController _noticeAnimation;
  late final _noticeSlide = _noticeAnimation.drive(
    Tween(
      begin: const Offset(0, -1),
      end: Offset.zero,
    ).chain(CurveTween(curve: Curves.easeInOutCubic)),
  );

  @override
  void initState() {
    super.initState();
    _noticeAnimation = AnimationController(vsync: this)
      ..addStatusListener(_onNoticeStatus);
  }

  @override
  void dispose() {
    _noteHeading.dispose();
    _gradeHeading.dispose();
    _noticeTimer?.cancel();
    _noticeAnimation.dispose();
    super.dispose();
  }

  void _onNoticeStatus(AnimationStatus status) {
    if (status == AnimationStatus.completed) {
      _noticeTimer = Timer(
        const Duration(seconds: 7),
        _noticeAnimation.reverse,
      );
    } else if (status == AnimationStatus.dismissed) {
      setState(() => _validationNotice = null);
    }
  }

  void _updateValidation(bool validated) {
    if (validated) {
      _demo.verify(_batch.review);
    } else {
      _demo.reopenBatch(_batch);
    }

    _showValidation(validated);
  }

  @override
  void didUpdateWidget(covariant BatchDetailPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.officialNotice != null &&
        widget.officialNotice != oldWidget.officialNotice) {
      _tab = 0;
      _showValidation(true);
    } else if (_official &&
        !oldWidget.officialReviewed &&
        widget.officialReviewed) {
      _showValidation(true);
    }
  }

  void _showValidation(bool validated) {
    _noticeTimer?.cancel();
    final reduceMotion = MediaQuery.disableAnimationsOf(context);
    _noticeAnimation
      ..duration = reduceMotion
          ? Duration.zero
          : const Duration(milliseconds: 400)
      ..reverseDuration = reduceMotion
          ? Duration.zero
          : const Duration(milliseconds: 240)
      ..forward(from: 0);
    setState(() => _validationNotice = validated);
  }

  @override
  Widget build(BuildContext context) {
    final safeInsets = MediaQuery.viewPaddingOf(context);
    return Stack(
      fit: StackFit.expand,
      children: [
        _buildScaffold(),
        Positioned(
          top: 0,
          left: 0,
          right: 0,
          height: safeInsets.top,
          child: const AnnotatedRegion<SystemUiOverlayStyle>(
            value: SystemUiOverlayStyle(
              statusBarColor: Colors.transparent,
              statusBarIconBrightness: Brightness.light,
              statusBarBrightness: Brightness.dark,
            ),
            child: ColoredBox(color: niraGreen),
          ),
        ),
      ],
    );
  }

  List<Widget> _tabContent() => switch (_tab) {
    0 => _summary(),
    1 => _cooking(),
    _ => _grade(),
  };

  Widget _buildScaffold() => !_official
      ? ListenableBuilder(
          listenable: _demo,
          builder: (context, _) => _layout(
            'Batch ${_batch.number}',
            _batch.review.verified,
            _tabContent(),
            bottomAction: BatchReviewActions(
              batchNumber: _batch.number,
              label: 'Validasi',
              verified: _batch.review.verified,
              onVerify: () => _updateValidation(true),
              onReopen: () => _updateValidation(false),
            ),
          ),
        )
      : _layout(
          widget.officialTitle!,
          widget.officialReviewed && !_correcting,
          _data == null ? [?widget.officialStatus] : _tabContent(),
          bottomAction: widget.officialAction,
        );

  Widget _layout(
    String title,
    bool reviewed,
    List<Widget> content, {
    Widget? bottomAction,
  }) => NiraScaffold(
    tab: NiraTab.kloter,
    onNavigate: widget.onNavigate,
    bottomAction: bottomAction,
    body: KloterDetailBody(
      section: _tab,
      sectionCount: 3,
      onSectionChanged: _selectTab,
      keepContentMounted: _tab == 0,
      padding: EdgeInsets.fromLTRB(
        niraPageInset(context),
        NiraSpace.lg,
        niraPageInset(context),
        NiraSpace.lg,
      ),
      header: [
        const DetailTitle('Detail batch'),
        Padding(
          padding: EdgeInsets.only(
            left: niraPageInset(context),
            right: niraPageInset(context),
            bottom: NiraSpace.sm,
          ),
          child: Stack(
            clipBehavior: Clip.none,
            children: [
              _BatchIdentity(
                title: title,
                kloterCode: widget.kloterCode,
                status: widget.officialCancelled
                    ? const ReviewStatusLabel.neutral(label: 'Dibatalkan')
                    : !_official || _data != null
                    ? ReviewStatusLabel(
                        pending: !reviewed,
                        onGreenSurface: true,
                        label: _correcting ? 'Koreksi perlu ditinjau' : null,
                      )
                    : null,
              ),
              if (_validationNotice case final validated?)
                Positioned(
                  top: 0,
                  left: 0,
                  right: 0,
                  child: IgnorePointer(
                    child: ClipRect(
                      child: Padding(
                        padding: const EdgeInsets.only(bottom: NiraSpace.sm),
                        child: SlideTransition(
                          position: _noticeSlide,
                          child: _BatchValidationNotice(
                            batchTitle: title,
                            kloterCode: widget.kloterCode,
                            validated: validated,
                            officialTitle: widget.officialNotice,
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ),
        if (!_official || _data != null)
          NiraTabs(
            labels: const ['Ringkasan', 'Masak', 'Grade'],
            selected: _tab,
            onSelected: _selectTab,
            height: 48,
            inset: niraPageInset(context),
          ),
      ],
      children: content,
    ),
  );

  void _selectTab(int index) {
    if (_tab != index) setState(() => _tab = index);
  }

  void _openGrade() {
    _selectTab(2);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && _tab == 2) _gradeHeading.requestFocus();
    });
  }

  void _showPhoto() {
    if (_tab != 0) {
      _selectTab(0);
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && _tab == 0) _showPhoto();
      });
      return;
    }
    final target = _noteHeading.context;
    if (target == null) return;
    _noteHeading.requestFocus();
    Scrollable.ensureVisible(
      target,
      duration: MediaQuery.disableAnimationsOf(context)
          ? Duration.zero
          : const Duration(milliseconds: 240),
      curve: Curves.easeOut,
    );
  }

  List<BatchDetailGrade> get _recordedGrades =>
      _data?.grades ??
      [
        (
          code: _batch.grade,
          weight: _batch.gradeWeight,
          price: DemoBatch.gradePrices[_batch.grade]!,
        ),
      ];

  List<BatchDetailGrade> get _gradeTableRows {
    final recorded = {for (final grade in _recordedGrades) grade.code: grade};
    return [
      for (final code in {'A', 'B', 'C', ...recorded.keys})
        recorded[code] ??
            (
              code: code,
              weight: '—',
              price: _official ? '—' : DemoBatch.gradePrices[code]!,
            ),
    ];
  }

  String get _totalWeight => _data?.totalWeight ?? '${_batch.gradeWeight} kg';
  String get _productionValue =>
      _data?.value ?? demoMoney(_batch.productionValue);

  static const _fieldIcons = {
    'Nira yang dimasak': Icons.water_drop_outlined,
    'Hasil timbang': Icons.scale_outlined,
    'Brix tebu acuan': Icons.speed_outlined,
    'Jam turun': Icons.schedule_outlined,
    'Bagian kloter': Icons.layers_outlined,
    'Tanggal masak': Icons.calendar_month_outlined,
    'Tanggal': Icons.event_outlined,
    'Sesi': Icons.schedule_outlined,
    'Asal nira': Icons.water_drop_outlined,
    'Jenis tebu': Icons.grass_outlined,
    'Takaran gamping': Icons.science_outlined,
    'BTP lainnya': Icons.inventory_2_outlined,
  };

  Widget _summaryFields(
    String title,
    List<String> labels, {
    Widget? titleAction,
  }) => EditableFields(
    cardTitle: title,
    fieldIcons: _fieldIcons,
    cardTitleAction: titleAction,
    compactValues: true,
    stacked: _largeText,
    fields: detailFields(labels, _data?.summary ?? _batch.review.fields),
    formatValue: (field) => switch (field.unit) {
      'L' => '${field.value} L',
      'Kg' => '${field.value} kg',
      _ => field.display,
    },
    onEdit: _official || _reviewed ? null : _editField,
  );

  List<Widget> _summary() {
    final preview = _official
        ? widget.officialPreview
        : const DocumentPreview(batch: true);
    return [
      _summaryFields(
        'Ringkasan proses',
        batchOverviewLabels,
        titleAction: preview == null
            ? null
            : IconButton(
                tooltip: 'Lihat foto nota',
                onPressed: _showPhoto,
                icon: const Icon(Icons.photo_outlined, color: niraGreen),
              ),
      ),
      const SizedBox(height: NiraSpace.lg),
      _priceSummary(),
      const SizedBox(height: NiraSpace.lg),
      _summaryFields('Rincian proses', batchProcessLabels),
      if (widget.officialActions.isNotEmpty) ...[
        const SizedBox(height: NiraSpace.lg),
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          spacing: NiraSpace.md,
          children: widget.officialActions,
        ),
      ],
      if (preview != null) ...[
        const SizedBox(height: NiraSpace.lg),
        Focus(
          focusNode: _noteHeading,
          skipTraversal: true,
          child: KloterInfoCard(
            title: widget.officialPhotoTitle,
            children: [preview],
          ),
        ),
      ],
    ];
  }

  Widget _priceSummary() => DecoratedBox(
    decoration: const BoxDecoration(
      borderRadius: BorderRadius.all(Radius.circular(niraRadius)),
      boxShadow: kloterPanelShadows,
    ),
    child: NiraOutline(
      Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _priceSummaryHeader(),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: NiraSpace.md),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (final grade in _recordedGrades) ...[
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: NiraSpace.md),
                    child: _gradePriceSummary(grade),
                  ),
                  const Divider(height: 1, color: niraLine),
                ],
                _shortcut(
                  'Lihat rincian grade',
                  Icons.arrow_forward_rounded,
                  _openGrade,
                  spread: true,
                ),
              ],
            ),
          ),
        ],
      ),
    ),
  );

  Widget _gradePriceSummary(BatchDetailGrade grade) {
    final title = Text(
      'Grade ${grade.code}',
      style: niraText(NiraType.body, weight: FontWeight.w700),
    );
    final formula = NiraValue(
      '${_withUnit(grade.weight, ' kg')} × ${_withUnit(grade.price, '/kg')}',
      label: 'Berat dan harga Grade ${grade.code}',
      abbreviate: false,
      alignment: _largeText ? Alignment.centerLeft : Alignment.centerRight,
      style: niraText(NiraType.body, color: niraLeaf),
    );
    return _largeText
        ? Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            spacing: NiraSpace.xs,
            children: [title, formula],
          )
        : Row(
            spacing: NiraSpace.sm,
            children: [
              Expanded(child: title),
              Expanded(flex: 3, child: formula),
            ],
          );
  }

  Widget _priceSummaryHeader() => Material(
    color: niraGreen,
    child: Stack(
      children: [
        const PositionedDirectional(
          end: 0,
          bottom: 0,
          width: 144,
          height: 86,
          child: IgnorePointer(
            child: Image(
              image: AssetImage('assets/sobatnira/art/cane.png'),
              fit: BoxFit.cover,
              alignment: AlignmentDirectional.bottomEnd,
              opacity: AlwaysStoppedAnimation(.14),
              excludeFromSemantics: true,
            ),
          ),
        ),
        Padding(
          padding: const EdgeInsets.all(NiraSpace.md),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            spacing: NiraSpace.xs,
            children: [
              Row(
                spacing: NiraSpace.sm,
                children: [
                  const ExcludeSemantics(
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        color: Color(0x1FFFFFFF),
                        borderRadius: BorderRadius.all(
                          Radius.circular(niraRadius),
                        ),
                      ),
                      child: SizedBox.square(
                        dimension: 34,
                        child: Icon(
                          Icons.receipt_long_outlined,
                          size: 20,
                          color: Colors.white,
                        ),
                      ),
                    ),
                  ),
                  Expanded(
                    child: Semantics(
                      container: true,
                      headingLevel: 2,
                      child: Text(
                        _reviewed && !widget.officialCancelled
                            ? 'Ringkasan harga pengesahan'
                            : 'Ringkasan harga grade',
                        style: niraText(
                          NiraType.section,
                          weight: FontWeight.w700,
                          color: Colors.white,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: NiraSpace.xs),
              Text(
                _correcting
                    ? 'Nilai produksi batch · Hasil sah terakhir'
                    : 'Nilai produksi batch',
                style: niraText(
                  NiraType.caption,
                  color: const Color(0xFFE2EFE6),
                ),
              ),
              NiraValue(
                _productionValue,
                label: 'Nilai produksi batch',
                abbreviate: false,
                style: niraText(
                  NiraType.hero,
                  color: niraYellow,
                  weight: FontWeight.w700,
                ),
              ),
            ],
          ),
        ),
      ],
    ),
  );

  String _withUnit(String value, String suffix) =>
      value == '—' || value == '–' ? '—' : '$value$suffix';

  Widget _shortcut(
    String label,
    IconData icon,
    VoidCallback onPressed, {
    bool spread = false,
  }) => Align(
    alignment: Alignment.centerLeft,
    child: TextButton(
      onPressed: onPressed,
      style: TextButton.styleFrom(
        foregroundColor: niraGreen,
        minimumSize: const Size(0, 44),
        padding: EdgeInsets.symmetric(horizontal: spread ? 0 : NiraSpace.sm),
        textStyle: niraText(NiraType.body, weight: FontWeight.w600),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(niraRadius),
        ),
      ),
      child: Row(
        mainAxisSize: spread ? MainAxisSize.max : MainAxisSize.min,
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        spacing: NiraSpace.sm,
        children: [
          Flexible(child: Text(label)),
          Icon(icon, size: 18),
        ],
      ),
    ),
  );

  List<Widget> _cooking() {
    final document = _official
        ? (widget.officialPreview == null ? null : _showPhoto)
        : () {
            DocumentPreview.open(context, batch: true);
          };
    return [
      for (final (title, labels) in batchCookingSections) ...[
        if (title != batchCookingSections.first.$1)
          const SizedBox(height: NiraSpace.lg),
        EditableFields(
          cardTitle: title,
          fieldIcons: _fieldIcons,
          stacked: _largeText,
          fields: detailFields(labels, _data?.cooking ?? _batch.cooking),
          cardFooter: title == batchCookingSections.first.$1 && document != null
              ? _shortcut('Foto pemasakan', Icons.photo_outlined, document)
              : null,
          onEdit: _official || _reviewed ? null : _editField,
        ),
      ],
    ];
  }

  List<Widget> _grade() {
    final correction = widget.officialGradeCorrection;
    return [
      Focus(
        focusNode: _gradeHeading,
        skipTraversal: true,
        child: NiraOutline(
          Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Padding(
                padding: const EdgeInsets.all(NiraSpace.md),
                child: Wrap(
                  alignment: WrapAlignment.spaceBetween,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  spacing: NiraSpace.sm,
                  runSpacing: NiraSpace.xs,
                  children: [
                    Semantics(
                      container: true,
                      headingLevel: 2,
                      child: const DetailSectionTitle('Hasil dan Grade'),
                    ),
                    if (correction == null && (_official || _reviewed))
                      Text(
                        'Data baca-saja',
                        style: niraText(NiraType.caption, color: niraLeaf),
                      ),
                  ],
                ),
              ),
              if (correction != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(
                    NiraSpace.md,
                    0,
                    NiraSpace.md,
                    NiraSpace.sm,
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    spacing: NiraSpace.sm,
                    children: [
                      const DetailSectionTitle('Usulan koreksi grade'),
                      _gradeFact(
                        'Hasil timbang usulan',
                        correction.proposedPhysicalWeight,
                      ),
                    ],
                  ),
                ),
              _BatchGradeTable(
                rows:
                    correction?.rows ??
                    [
                      for (final grade in _gradeTableRows)
                        (
                          grade: grade,
                          edit: _official || _reviewed
                              ? null
                              : () => _editGrade(grade.code),
                        ),
                    ],
                correction: correction != null,
              ),
              Padding(
                padding: const EdgeInsets.all(NiraSpace.md),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  spacing: NiraSpace.sm,
                  children: [
                    if (correction == null)
                      _gradeFact('Total berat hasil', _totalWeight),
                    _gradeFact(
                      'Tebu bersih kloter',
                      _data?.caneWeight ??
                          '${demoNumber(_batch.lot?.caneKg ?? 0)} kg',
                    ),
                    if (correction != null) ...correction.actions,
                  ],
                ),
              ),
              if (correction == null)
                ColoredBox(
                  color: niraGreen,
                  child: Padding(
                    padding: const EdgeInsets.all(NiraSpace.md),
                    child: _gradeFact(
                      'Nilai produksi batch',
                      _productionValue,
                      emphasized: true,
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    ];
  }

  Widget _gradeFact(String label, String value, {bool emphasized = false}) {
    final caption = Text(
      label,
      style: niraText(
        emphasized ? NiraType.caption : NiraType.body,
        color: emphasized ? Colors.white : niraGreen,
        weight: emphasized ? FontWeight.w600 : FontWeight.w400,
      ),
    );
    Widget amount(Alignment alignment) => NiraValue(
      value,
      label: label,
      abbreviate: false,
      alignment: alignment,
      style: niraText(
        emphasized ? NiraType.title : NiraType.body,
        color: emphasized ? niraYellow : niraGreen,
        weight: FontWeight.w700,
      ),
    );
    return _largeText
        ? Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            spacing: NiraSpace.xs,
            children: [caption, amount(Alignment.centerLeft)],
          )
        : Row(
            spacing: NiraSpace.sm,
            children: [
              Expanded(flex: emphasized ? 2 : 3, child: caption),
              Expanded(flex: 2, child: amount(Alignment.centerRight)),
            ],
          );
  }

  Future<void> _editField(DemoField field) async {
    if (_batch.review.verified) return;
    final value = await editDemoValue(
      context,
      label: field.label,
      initial: field.value,
      unit: field.unit,
    );
    if (mounted && value != null) _demo.editBatch(_batch, field, value);
  }

  Future<void> _editGrade(String grade) async {
    if (_batch.review.verified) return;
    final value = await editDemoValue(
      context,
      label: 'Berat grade $grade',
      initial: _batch.grade == grade ? _batch.gradeWeight : '',
      unit: 'kg',
    );
    if (mounted && value != null) _demo.setGrade(_batch, grade, value);
  }
}

class _BatchIdentity extends StatelessWidget {
  const _BatchIdentity({
    required this.title,
    required this.kloterCode,
    this.status,
  });

  final String title;
  final String kloterCode;
  final Widget? status;

  @override
  Widget build(BuildContext context) => Container(
    clipBehavior: Clip.antiAlias,
    decoration: BoxDecoration(
      color: niraGreen,
      borderRadius: BorderRadius.circular(niraRadius),
      boxShadow: kloterItemShadows,
    ),
    child: Stack(
      children: [
        const Positioned.fill(
          child: IgnorePointer(
            child: CustomPaint(painter: CanePatternPainter()),
          ),
        ),
        Padding(
          padding: const EdgeInsets.symmetric(
            vertical: NiraSpace.md,
            horizontal: NiraSpace.lg,
          ),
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
                      NiraType.metric,
                      color: niraYellow,
                      weight: FontWeight.w700,
                    ),
                  ),
                  ?status,
                ],
              ),
              Text.rich(
                TextSpan(
                  text: 'Kloter asal  ',
                  children: [
                    TextSpan(
                      text: kloterCode,
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                  ],
                ),
                style: niraText(NiraType.body, color: Colors.white),
              ),
            ],
          ),
        ),
      ],
    ),
  );
}

class _BatchGradeTable extends StatelessWidget {
  const _BatchGradeTable({required this.rows, required this.correction});

  final List<({BatchDetailGrade grade, VoidCallback? edit})> rows;
  final bool correction;

  static const _weightLabel = 'Berat (kg)';
  static const _priceLabel = 'Harga (Rp/kg)';

  @override
  Widget build(BuildContext context) {
    if (rows.isEmpty) {
      return Padding(
        padding: const EdgeInsets.symmetric(horizontal: NiraSpace.md),
        child: Text(
          'Grade hasil belum tersedia.',
          style: niraText(NiraType.body, color: niraLeaf),
        ),
      );
    }
    final editable = rows.any((row) => row.edit != null);
    return LayoutBuilder(
      builder: (context, constraints) {
        final textScaler = MediaQuery.textScalerOf(context);
        final headerScale =
            textScaler.scale(NiraType.caption) / NiraType.caption;
        final stacked =
            constraints.maxWidth < 280 * headerScale ||
            textScaler.scale(NiraType.body) > 18;
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Divider(height: 1, color: niraLine),
            if (!stacked)
              ColoredBox(
                color: niraGreen,
                child: _columns(
                  _headerLabel('Grade', TextAlign.start),
                  _headerLabel(_weightLabel, TextAlign.end),
                  _headerLabel(_priceLabel, TextAlign.end),
                  editable: editable,
                ),
              ),
            for (final (index, row) in rows.indexed) ...[
              if (index > 0 || !stacked)
                const Divider(height: 1, color: niraLine),
              _row(row.grade, row.edit, editable: editable, stacked: stacked),
            ],
            const Divider(height: 1, color: niraLine),
          ],
        );
      },
    );
  }

  Widget _headerLabel(String label, TextAlign alignment) => Text(
    label,
    textAlign: alignment,
    softWrap: false,
    style: niraText(
      NiraType.caption,
      color: Colors.white,
      weight: FontWeight.w700,
    ),
  );

  Widget _columns(
    Widget grade,
    Widget weight,
    Widget price, {
    required bool editable,
    Widget? action,
  }) => Padding(
    padding: const EdgeInsets.symmetric(
      horizontal: NiraSpace.md,
      vertical: NiraSpace.sm,
    ),
    child: Row(
      spacing: NiraSpace.sm,
      children: [
        Expanded(flex: correction ? 3 : 2, child: grade),
        Expanded(flex: 4, child: weight),
        Expanded(flex: 5, child: price),
        if (editable) SizedBox(width: 16, child: action),
      ],
    ),
  );

  Widget _row(
    BatchDetailGrade grade,
    VoidCallback? edit, {
    required bool editable,
    required bool stacked,
  }) {
    final name = Text(
      correction || stacked ? 'Grade ${grade.code}' : grade.code,
      style: niraText(NiraType.body, weight: FontWeight.w700),
    );
    final alignment = stacked ? Alignment.centerLeft : Alignment.centerRight;
    final weight = NiraValue(
      grade.weight,
      label: 'Berat grade ${grade.code}',
      semanticValue: grade.weight == '—'
          ? 'Berat belum tersedia'
          : '${grade.weight} kilogram',
      abbreviate: false,
      revealOnTap: edit == null,
      alignment: alignment,
      style: niraText(NiraType.body, weight: FontWeight.w600),
    );
    final price = NiraValue(
      grade.price,
      label: 'Harga grade ${grade.code}',
      semanticValue: grade.price == '—'
          ? 'Harga belum tersedia'
          : '${grade.price} per kilogram',
      abbreviate: false,
      revealOnTap: edit == null || !correction,
      alignment: alignment,
      style: niraText(NiraType.body),
    );
    final pencil = edit == null
        ? null
        : const Icon(Icons.edit_outlined, size: 16, color: niraGreen);
    final row = stacked
        ? Padding(
            padding: const EdgeInsets.all(NiraSpace.md),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              spacing: NiraSpace.sm,
              children: [
                Row(
                  children: [
                    Expanded(child: name),
                    ?pencil,
                  ],
                ),
                _stackedValue(_weightLabel, weight),
                _stackedValue(_priceLabel, price),
              ],
            ),
          )
        : _columns(name, weight, price, editable: editable, action: pencil);
    final content = ConstrainedBox(
      constraints: BoxConstraints(minHeight: edit == null ? 38 : 48),
      child: Align(alignment: Alignment.centerLeft, child: row),
    );
    return edit == null
        ? Semantics(container: true, child: content)
        : Semantics(
            container: true,
            button: true,
            label: correction
                ? 'Edit grade ${grade.code}'
                : 'Edit berat grade ${grade.code}',
            child: InkWell(onTap: edit, child: content),
          );
  }

  Widget _stackedValue(String label, Widget value) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    spacing: NiraSpace.xs,
    children: [
      Text(label, style: niraText(NiraType.caption, weight: FontWeight.w700)),
      value,
    ],
  );
}

class _BatchValidationNotice extends StatelessWidget {
  const _BatchValidationNotice({
    required this.batchTitle,
    required this.kloterCode,
    required this.validated,
    this.officialTitle,
  });

  final String batchTitle;
  final String kloterCode;
  final bool validated;
  final String? officialTitle;

  @override
  Widget build(BuildContext context) {
    final title =
        officialTitle ??
        (validated
            ? '$batchTitle berhasil divalidasi'
            : 'Validasi $batchTitle dibatalkan');
    final detail = 'Kloter $kloterCode';
    final accent = validated ? niraGreen : niraOchre;
    return Semantics(
      liveRegion: true,
      label: '$title. $detail',
      excludeSemantics: true,
      child: Material(
        color: Colors.white,
        surfaceTintColor: Colors.transparent,
        elevation: 4,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(niraRadius),
          side: const BorderSide(color: niraLine),
        ),
        child: Padding(
          padding: const EdgeInsets.all(NiraSpace.md),
          child: Row(
            children: [
              Icon(
                validated ? Icons.check_circle : Icons.info_outline,
                color: accent,
              ),
              const SizedBox(width: NiraSpace.sm),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      title,
                      style: niraText(NiraType.body, weight: FontWeight.w700),
                    ),
                    const SizedBox(height: NiraSpace.xs),
                    Text(
                      detail,
                      style: niraText(NiraType.caption, color: niraLeaf),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
