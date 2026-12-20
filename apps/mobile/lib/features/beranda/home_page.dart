import 'dart:async';
import '../kloter/sugar_stock_page.dart';

import 'package:flutter/material.dart';

import '../agents/agents_backend.dart';
import '../agents/agents_page.dart';
import '../beranda/beranda_page.dart';
import '../pekerjaan/review_detail_page.dart';
import '../pekerjaan/pekerjaan_page.dart';
import '../bantuan/bantuan_page.dart';
import '../beranda/quick_action_icon.dart';
import '../beranda/quota_banner.dart';
import '../kloter/connected_production.dart';
import '../kloter/official_batch_workflow.dart';
import '../kloter/lot_history_page.dart';
import '../kloter/production_catalog_page.dart';
import '../kloter/production_lot_editor.dart';
import '../kloter/kloter_review_notes.dart';
import '../pekerjaan/android_review_push.dart';
import '../kloter/demo_production.dart';
import '../kloter/demo_lot_fixture.dart';
import '../kloter/kloter_detail_page.dart';
import '../kloter/kloter_list_page.dart';
import '../laporan/demo_analytics.dart';
import '../laporan/laporan_page.dart';
import '../laporan/connected_report_controls.dart';
import '../laporan/report_detail_page.dart';
import '../laporan/report_export_page.dart';
import '../laporan/printable_report.dart';
import '../laporan/report_expiry_notifications.dart';
import '../pekerjaan/review_api.dart';
import '../pengaturan/pengaturan_page.dart';
import '../pengaturan/connected_settings_page.dart';
import '../pengaturan/production_masters_page.dart';
import '../pengaturan/settings_demo.dart';
import '../pengaturan/support_access_page.dart';
import '../pengaturan/whatsapp_page.dart';
import '../pengaturan/harga_biaya_page.dart';
import '../pengaturan/connected_expenses_page.dart';
import '../../sobatnira_ui.dart';
import '../../widgets/settings_page_ui.dart';

import '../../widgets/page_frame.dart';

class NiraHome extends StatefulWidget {
  const NiraHome({
    super.key,
    this.api,
    this.factories = const [],
    this.scope,
    this.selectFactory,
    this.signOut,
    this.synthetic = false,
    this.onSyntheticChanged,
  });

  final ReviewApi? api;
  final List<FactoryScope> factories;
  final FactoryScope? scope;
  final ValueChanged<FactoryScope>? selectFactory;
  final VoidCallback? signOut;
  final bool synthetic;
  final ValueChanged<bool>? onSyntheticChanged;

  @override
  State<NiraHome> createState() => _NiraHomeState();
}

class _NiraHomeState extends State<NiraHome> {
  NavigatorState get _navigator => Navigator.of(context);
  late final _demo = widget.api == null
      ? DemoProduction()
      : DemoProduction.empty();
  late final _live = widget.api == null
      ? null
      : ConnectedProduction(
          widget.api!,
          widget.scope!,
          synthetic: widget.synthetic,
          onSyntheticChanged: widget.onSyntheticChanged,
        );
  final _storage = PageStorageBucket();
  late final _analytics = DemoAnalytics(
    production: widget.api == null ? _demo : null,
  );
  final _settings = SettingsDemo();
  final _tab = ValueNotifier(NiraTab.beranda);
  final _pages = <NiraTab, Widget>{};
  late final _mastersAvailable = _settingsFeature(['production', 'masters']);
  late final _membershipsAvailable = _settingsFeature(['memberships']);
  late final _retentionAvailable = _settingsFeature(['retention']);
  AndroidReviewPush? _push;
  bool _openingReview = false;
  bool _signingOut = false;

  late final AgentsBackend _agentsDemo = DemoAgentsBackend();

  // The Agents tab is for owners; offline demo mode shows it with synthetic data.
  bool get _agents => widget.api == null || widget.scope?.role == 'owner';

  AgentsBackend _agentsBackend() => switch (_live) {
    final live? => ConnectedAgentsBackend(
      live.api,
      live.scope,
      synthetic: live.reports.synthetic,
    ),
    null => _agentsDemo,
  };

  @override
  void initState() {
    super.initState();
    niraShowAgents.value = _agents;
    _live?.refresh();
    if (_live != null && widget.scope?.role == 'owner') {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) {
          unawaited(
            showReportExpiryReminder(context, _live.reports).catchError((_) {}),
          );
        }
      });
    }
    if (AndroidReviewPush.supported && widget.api != null) {
      final push = _push = AndroidReviewPush(
        widget.api!,
        widget.scope!,
        _openReviewFromPush,
      );
      unawaited(push.started);
    }
  }

  Future<void> _openReviewFromPush() async {
    if (!mounted || _openingReview || _signingOut) return;
    _openingReview = true;
    try {
      final scopes = await widget.api!.factories();
      if (mounted &&
          !_signingOut &&
          scopes.any(
            (scope) =>
                scope.factoryId == widget.scope!.factoryId &&
                scope.role == 'admin',
          )) {
        if (_tab.value == NiraTab.kloter && !_live!.reports.synthetic) {
          unawaited(_live.reviewNotes.refresh());
        }
        _navigate(NiraTab.kloter);
      }
    } catch (_) {
      // An unavailable or expired session cannot open a review from a notification.
    } finally {
      _openingReview = false;
    }
  }

  Future<void> _signOut() async {
    if (_signingOut) return;
    _signingOut = true;
    await _push?.signOut();
    if (mounted) widget.signOut?.call();
  }

  String get _profileName => widget.api?.accountLabel ?? 'Admin Demo';

  String _factoryLabel(FactoryScope factory) {
    final count = widget.factories
        .where((other) => other.factoryName == factory.factoryName)
        .length;
    return count > 1
        ? '${factory.factoryName} · ${factory.tenantName}'
        : factory.factoryName;
  }

  void _selectFactory(String id) {
    final factory = widget.factories.firstWhere((item) => item.factoryId == id);
    widget.selectFactory!(factory);
  }

  Future<bool> _settingsFeature(List<String> path) {
    final live = _live!;
    return ReviewApi.readFeatureAvailable(
      live.api.getProduction([...live.scope.basePath, ...path]),
    );
  }

  Listenable _tabData(NiraTab tab) {
    final live = _live;
    if (live == null) return Listenable.merge([_demo, _analytics]);
    return switch (tab) {
      NiraTab.beranda => Listenable.merge([live.home, live.reports.summary]),
      NiraTab.kloter => Listenable.merge([
        live.browser,
        live.reviewNotes,
        live.source,
      ]),
      NiraTab.agents => live.source,
      // Both pages already listen to their own models.
      NiraTab.laporan || NiraTab.pengaturan => Listenable.merge([]),
    };
  }

  Widget _pageFor(NiraTab tab) => _pages.putIfAbsent(
    tab,
    () => ListenableBuilder(
      listenable: _tabData(tab),
      builder: (context, _) => switch (tab) {
        NiraTab.beranda => BerandaPage(
          pager: _live?.home,
          kloter: _demo.kloter,
          onOpenKloter: _openKloter,
          onQuickAction: _openQuickAction,
          factoryId: widget.scope?.factoryId,
          factories: {
            for (final factory in widget.factories)
              factory.factoryId: _factoryLabel(factory),
          },
          onFactoryChanged: _live == null ? null : _selectFactory,
          profile: _live == null ? null : _profileName,
          onOpenNotifications: _live != null && widget.scope?.role == 'owner'
              ? () => openReportExpiryNotifications(
                  context,
                  _live.reports,
                  openWork: _openUnresolvedNotes,
                )
              : null,
          summary: _summary(),
          period: switch ((_live == null
                  ? _analytics.dateFilter
                  : _live.reports.filter)
              ?.range) {
            final range? =>
              '${formatDate(range.start)} – ${formatDate(range.end)}',
            null => null,
          },
          profit:
              _live?.reports.summary.amount(
                'productionMarginRupiah',
                money: true,
              ) ??
              demoMoney(_analytics.marginTotal),
          reportStatus: _live == null
              ? null
              : ConnectedReportStatus(
                  reports: _live.reports.summary,
                  compact: true,
                ),
          quota: _live != null && widget.scope?.role == 'owner'
              ? QuotaBanner(
                  key: ValueKey('quota-${widget.scope?.factoryId}'),
                  load: () => _live.api.getProduction([
                    ..._live.scope.basePath,
                    'quota',
                  ]),
                )
              : null,
          synthetic: _live?.reports.synthetic ?? false,
        ),
        NiraTab.kloter => KloterListPage(
          key: ValueKey(
            'kloter-${widget.scope?.factoryId}-${_live?.reports.synthetic}',
          ),
          pager: _live?.browser,
          kloter: _demo.kloter,
          onOpenKloter: _openKloter,
          filterToday: _live?.reports.filterToday,
          reviewNotes: _live?.reports.synthetic == false
              ? _live?.reviewNotes
              : null,
          onOpenReview: (note) => _openReviewTask(note.id),
          onCreate:
              widget.scope?.role == 'admin' &&
                  !(_live?.reports.synthetic ?? false)
              ? () => _editLot()
              : null,
        ),
        NiraTab.laporan => LaporanPage(
          analytics: _analytics,
          reports: _live?.reports,
          onOpenDetail: _openReportDetail,
          onOpenStock: _live == null || _live.api.usesLegacyProduction
              ? null
              : () => _navigator.push<void>(
                  MaterialPageRoute(
                    builder: (_) => SugarStockPage(
                      api: _live.api,
                      scope: _live.scope,
                      synthetic: _live.reports.synthetic,
                    ),
                  ),
                ),
        ),
        NiraTab.agents when !_agents => const SizedBox.shrink(),
        NiraTab.agents => AgentsPage(
          key: ValueKey('agents-${_live?.reports.synthetic}'),
          backend: _agentsBackend(),
          onNavigate: _navigate,
          onOpenReview: _live == null ? null : _openReviewTask,
          onOpenBatch: _live == null
              ? null
              : (batchId, code) => _navigator.push<void>(
                  MaterialPageRoute(
                    builder: (_) => BatchTracePage(
                      api: widget.api!,
                      scope: widget.scope!,
                      batchId: batchId,
                      batchCode: code,
                    ),
                  ),
                ),
        ),
        NiraTab.pengaturan => PengaturanPage(
          settings: _settings,
          onNavigate: _navigate,
          onOpenPekerjaan: _live == null ? null : _openUnresolvedNotes,
          connectedFactoryName: _live?.scope.factoryName,
          onConnectedEntry: _live == null
              ? null
              : {
                  for (final entry in [...factoryEntries, ...productionEntries])
                    if (switch (entry.section) {
                      SettingSection.identity ||
                      SettingSection.facilities ||
                      SettingSection.operators ||
                      SettingSection.whatsapp ||
                      SettingSection.grades => true,
                      SettingSection.access ||
                      SettingSection.support ||
                      SettingSection.retention ||
                      SettingSection.prices => _live.scope.role == 'owner',
                      _ => false,
                    })
                      entry.section: () => _openSettings(entry, _live),
                },
          entryAvailability: _live == null
              ? const {}
              : {
                  SettingSection.facilities: _mastersAvailable,
                  SettingSection.grades: _mastersAvailable,
                  if (_live.scope.role == 'owner')
                    SettingSection.access: _membershipsAvailable,
                  if (_live.scope.role == 'owner')
                    SettingSection.retention: _retentionAvailable,
                },
          catalogLinks: _live == null
              ? const {}
              : {
                  ProductionCatalog.suppliers.label: () =>
                      _openCatalog(ProductionCatalog.suppliers),
                  ProductionCatalog.caneTypes.label: () =>
                      _openCatalog(ProductionCatalog.caneTypes),
                },
          reviewPushSetting: switch (_push) {
            final push? when push.available => ListenableBuilder(
              listenable: push,
              builder: (_, _) => SwitchListTile(
                contentPadding: const EdgeInsets.symmetric(
                  horizontal: NiraSpace.md,
                ),
                secondary: const SizedBox(
                  width: 40,
                  child: Icon(Icons.notifications_none, color: niraGreen),
                ),
                title: Text(
                  'Notifikasi pekerjaan Android',
                  style: niraText(NiraType.body, weight: FontWeight.w600),
                ),
                subtitle: push.error == null
                    ? null
                    : Text(
                        push.error!,
                        style: niraText(NiraType.caption, color: niraLeaf),
                      ),
                value: push.enabled,
                onChanged: push.busy ? null : (_) => push.toggle(),
              ),
            ),
            _ => null,
          },
          onSignOut: widget.signOut == null ? null : _signOut,
        ),
      },
    ),
  );

  ({String cane, String lots}) _summary() {
    final live = _live;
    if (live != null) {
      return (
        cane: live.reports.summary.amount('caneNetKg'),
        lots: live.reports.summary.data == null
            ? '—'
            : '${live.reports.summary.totals['lotCount']}',
      );
    }
    return (
      cane: demoNumber(_analytics.caneTotal),
      lots: '${_analytics.visibleLots.length}',
    );
  }

  void _openSettings(SettingEntry entry, ConnectedProduction live) {
    if (entry.section == SettingSection.operators) {
      _openCatalog(ProductionCatalog.operators);
      return;
    }
    _navigator.push<void>(
      MaterialPageRoute(
        builder: (_) => ListenableBuilder(
          listenable: live.reports,
          builder: (_, _) {
            final synthetic = live.reports.synthetic;
            return switch (entry.section) {
              SettingSection.facilities ||
              SettingSection.grades => ProductionMastersPage(
                key: ValueKey(synthetic),
                api: live.api,
                scope: live.scope,
                kind: entry.section == SettingSection.facilities
                    ? 'wok'
                    : 'grade',
                synthetic: synthetic,
                onNavigate: _navigate,
                title: entry.title,
              ),
              SettingSection.prices => ConnectedExpensesPage(
                key: ValueKey(synthetic),
                production: live,
                fromSettings: true,
                onNavigate: _navigate,
              ),
              SettingSection.whatsapp => WhatsAppPage(
                api: live.api,
                scope: live.scope,
                onNavigate: _navigate,
              ),
              SettingSection.support => SupportAccessPage(
                api: live.api,
                scope: live.scope,
                onNavigate: _navigate,
              ),
              _ => ConnectedSettingsPage(
                key: ValueKey(synthetic),
                entry: entry,
                api: live.api,
                scope: live.scope,
                onNavigate: _navigate,
              ),
            };
          },
        ),
      ),
    );
  }

  Future<void> _afterChange({bool includeReviews = false}) async {
    if (!mounted) return;
    await _live?.afterChange(
      browserVisible: _tab.value == NiraTab.kloter,
      reportVisible: _tab.value == NiraTab.laporan,
      includeReviews: includeReviews,
    );
  }

  Future<void> _openCatalog(ProductionCatalog kind) async {
    var changed = false;
    await _navigator.push<void>(
      MaterialPageRoute(
        builder: (_) => ProductionCatalogPage(
          api: widget.api!,
          scope: widget.scope!,
          kind: kind,
          onNavigate: _navigate,
          onChanged: () => changed = true,
        ),
      ),
    );
    if (changed && kind != ProductionCatalog.operators) await _afterChange();
  }

  Future<bool> _openReviewTask(
    String taskId, {
    NiraTab tab = NiraTab.kloter,
  }) async {
    var changed = false;
    var productionChanged = false;
    var returned = false;
    Future<void> reload() async {
      if (!mounted || !changed) return;
      if (productionChanged) {
        await _afterChange(includeReviews: true);
      } else {
        await _live?.reviewNotes.refreshAfterWrite();
      }
    }

    await _navigator.push<void>(
      MaterialPageRoute(
        builder: (_) => ReviewDetailPage(
          onChanged: (affectsProduction) {
            changed = true;
            productionChanged = productionChanged || affectsProduction;
            if (returned) unawaited(reload());
          },
          api: widget.api!,
          taskId: taskId,
          tab: tab,
          onNavigate: _navigate,
        ),
      ),
    );
    returned = true;
    await reload();
    return productionChanged;
  }

  Future<void> _openUnresolvedNotes() async {
    final reviews = _live!.reviewNotes;
    await _navigator.push<void>(
      MaterialPageRoute(
        builder: (_) => NiraPageScaffold(
          title: const Text('Pekerjaan'),
          tab: NiraTab.pengaturan,
          onNavigate: _navigate,
          body: SafeArea(
            child: PekerjaanPage(
              api: widget.api!,
              factoryId: widget.scope!.factoryId,
              active: true,
              onNavigate: _navigate,
              unresolvedNotes: reviews,
              onOpenTask: (id) => _openReviewTask(id, tab: NiraTab.pengaturan),
            ),
          ),
        ),
      ),
    );
  }

  Future<bool> _editLot([Json? lot]) async {
    final saved = await _navigator.push<bool>(
      MaterialPageRoute(
        builder: (_) => ProductionLotEditor(
          api: widget.api!,
          scope: widget.scope!,
          lot: lot,
          onNavigate: _navigate,
        ),
      ),
    );
    if (saved == true) await _afterChange(includeReviews: true);
    return saved == true;
  }

  @override
  void dispose() {
    _push?.dispose();
    _tab.dispose();
    _analytics.dispose();
    _demo.dispose();
    _live?.dispose();
    _settings.dispose();
    super.dispose();
  }

  void _navigate(NiraTab tab) {
    final navigator = _navigator;
    FocusManager.instance.primaryFocus?.unfocus();
    navigator.popUntil((route) => route.isFirst);
    if (tab == NiraTab.laporan) _live?.reports.ensureDetails();
    if (_tab.value == tab) return;
    if (tab == NiraTab.kloter) unawaited(_live?.visitBrowser());
    if (tab == NiraTab.kloter && _live?.reports.synthetic == false) {
      unawaited(_live!.reviewNotes.refresh());
    }
    _tab.value = tab;
  }

  void _openReportDetail(ReportDetailKind kind) {
    final row = _analytics.selectedRow;
    final reports = _live?.reports;
    final report = reports?.data;
    final lot = reports?.lots
        .where((item) => item['lotId'] == row?.id)
        .firstOrNull;
    if (reports != null && report == null) return;
    _navigator.push(
      MaterialPageRoute<void>(
        builder: (_) => ReportDetailPage(
          kind: kind,
          onNavigate: _navigate,
          row: row,
          analytics: _analytics,
          report: report,
          officialLot: lot,
        ),
      ),
    );
  }

  void _openQuickAction(QuickActionKind action) {
    final kind = switch (action) {
      QuickActionKind.profit => PrintableReportKind.profit,
      QuickActionKind.recap => PrintableReportKind.production,
      _ => null,
    };
    if (kind == null) {
      _navigator.push(
        MaterialPageRoute<void>(
          builder: (_) {
            if (action != QuickActionKind.expenses) {
              return BantuanPage(onNavigate: _navigate);
            }
            if (_live case final live?) {
              return ConnectedExpensesPage(
                production: live,
                onNavigate: _navigate,
              );
            }
            return HargaBiayaPage(
              settings: _settings,
              onNavigate: _navigate,
              operationalFirst: true,
              demoLots: _demo.kloter,
            );
          },
        ),
      );
      return;
    }
    unawaited(_live?.reports.ensureDetails());
    _navigator.push(
      MaterialPageRoute<void>(
        builder: (_) => ReportExportPage(
          kind: kind,
          analytics: _analytics,
          production: _live == null ? _demo : null,
          reports: _live?.reports,
          factory: widget.scope?.factoryName ?? _settings.factory.name,
          onNavigate: _navigate,
        ),
      ),
    );
  }

  Future<void> _openKloter(DemoKloter kloter) async {
    final live = _live;
    await _navigator.push<void>(
      MaterialPageRoute<void>(
        builder: (_) => live == null
            ? KloterDetailPage(
                kloter: kloter,
                demo: _demo,
                onNavigate: _navigate,
              )
            : _LotDetail(
                initial: kloter,
                live: live,
                demo: _demo,
                onEdit: _editLot,
                onNavigate: _navigate,
                onOpenReviewTask: _openReviewTask,
                onProductionChanged: () => _afterChange(),
              ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => PageStorage(
    bucket: _storage,
    child: ValueListenableBuilder<NiraTab>(
      valueListenable: _tab,
      builder: (context, tab, _) => NiraScaffold(
        floatingNavigation: true,
        topGap: switch (tab) {
          NiraTab.pengaturan || NiraTab.agents || NiraTab.laporan => 0,
          _ => NiraSpace.md,
        },
        tab: tab,
        onNavigate: _navigate,
        body: IndexedStack(
          index: tab.index,
          children: [
            for (final destination in NiraTab.values)
              TickerMode(
                enabled: destination == tab,
                child: destination == tab || _pages.containsKey(destination)
                    ? _pageFor(destination)
                    : const SizedBox.shrink(),
              ),
          ],
        ),
      ),
    ),
  );
}

class _LotDetail extends StatefulWidget {
  const _LotDetail({
    required this.initial,
    required this.live,
    required this.demo,
    required this.onEdit,
    required this.onNavigate,
    required this.onOpenReviewTask,
    required this.onProductionChanged,
  });

  final DemoKloter initial;
  final ConnectedProduction live;
  final DemoProduction demo;
  final Future<bool> Function(Json) onEdit;
  final ValueChanged<NiraTab> onNavigate;
  final Future<bool> Function(String) onOpenReviewTask;
  final VoidCallback onProductionChanged;

  @override
  State<_LotDetail> createState() => _LotDetailState();
}

class _LotDetailState extends State<_LotDetail> {
  ReviewApi get _api => widget.live.api;
  FactoryScope get _scope => widget.live.scope;
  String get _id => widget.initial.id!;
  late DemoKloter _lot = widget.initial;
  late Future<Json> _request = _load();

  bool get _synthetic => widget.live.reports.synthetic;

  Future<Json> _load() => _api.lot(_scope, _id, synthetic: _synthetic);

  @override
  void initState() {
    super.initState();
    if (!_synthetic && !widget.live.reviewNotes.initialized) {
      unawaited(widget.live.reviewNotes.refresh());
    }
  }

  Future<void> _openReview(String taskId) async {
    final changed = await widget.onOpenReviewTask(taskId);
    if (mounted && changed) _reload();
  }

  Future<void> _openSourceNote(bool intake, [String? revision]) async {
    final wanted = intake ? 'TRUCK_ARRIVAL_NOTE' : 'PRODUCTION_NOTE';
    final notes = widget.live.reviewNotes
        .forLot(_lot)
        .where((note) => note.type == wanted)
        .toList();
    final sourceRevision = revision ?? _lot.noteRevision(intake: intake);
    if (sourceRevision != null && (revision != null || notes.isEmpty)) {
      try {
        final tasks = await _api.list(
          'VALIDATED',
          1,
          factoryId: _scope.factoryId,
          revisionId: sourceRevision,
        );
        if (!mounted) return;
        if (tasks.isNotEmpty) {
          await _openReview(tasks.first['id'] as String);
          return;
        }
      } catch (_) {
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Nota belum bisa dimuat. Coba lagi.')),
        );
        return;
      }
    }
    if (!mounted) return;
    if (notes.length == 1) {
      await _openReview(notes.single.id);
    } else if (notes.isNotEmpty) {
      final id = await showModalBottomSheet<String>(
        context: context,
        builder: (context) => SafeArea(
          child: ListView(
            shrinkWrap: true,
            padding: EdgeInsets.all(niraPageInset(context)),
            children: [
              SettingsRows(
                rows: [
                  for (final note in notes)
                    NotaReviewTile(
                      note: note,
                      onTap: () => Navigator.pop(context, note.id),
                    ),
                ],
              ),
            ],
          ),
        ),
      );
      if (id != null && mounted) await _openReview(id);
    } else {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Belum ada nota yang terhubung ke proses ini.'),
        ),
      );
    }
  }

  void _reload() {
    final request = _load();
    setState(() {
      _request = request;
    });
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.live.reviewNotes,
    builder: (context, _) => FutureBuilder<Json>(
      future: _request,
      builder: (context, snapshot) {
        final detailComplete = snapshot.connectionState == ConnectionState.done;
        final detailReady = detailComplete && snapshot.hasData;
        if (detailReady) {
          _lot = connectedLot(snapshot.requireData);
        }
        final canManage =
            snapshot.hasData && _scope.role == 'admin' && !_synthetic;
        return KloterDetailPage(
          kloter: _lot,
          demo: widget.demo,
          canOpenProcess: detailReady,
          onNavigate: widget.onNavigate,
          reviewNotes: _synthetic
              ? const []
              : widget.live.reviewNotes.forLot(_lot),
          onOpenReview: _synthetic ? null : (note) => _openReview(note.id),
          onOpenSourceNote: _synthetic ? null : _openSourceNote,
          onOpenHistory: detailReady && !_api.usesLegacyProduction
              ? () => Navigator.of(context).push<void>(
                  MaterialPageRoute(
                    builder: (_) => LotHistoryPage(
                      api: _api,
                      scope: _scope,
                      lotId: _id,
                      lotCode: _lot.code,
                    ),
                  ),
                )
              : null,
          approvedPhoto: (revision) =>
              _api.approvedPhoto(_scope, revision, variant: 'preview'),
          approvedPhotoOriginal: (revision) =>
              _api.approvedPhoto(_scope, revision),
          onReturnFromProcess: () {
            if (mounted) _reload();
          },
          onEdit: canManage
              ? () async {
                  final saved = await widget.onEdit(_lot.record!);
                  if (saved && mounted) _reload();
                  return saved;
                }
              : null,
          production: OfficialLotBatches(
            api: _api,
            scope: _scope,
            lotId: _id,
            synthetic: _synthetic,
            kloterCode: _lot.code,
            caneWeight: _lot.weight,
            kloter: _lot,
            onOpenPekerjaan: _synthetic ? null : () => _openSourceNote(false),
            onOpenSourceNote: _synthetic
                ? null
                : (revision) => _openSourceNote(false, revision),
            millingRevision: _lot.noteRevision(intake: false),
            onNavigate: widget.onNavigate,
            onChanged: () {
              _reload();
              widget.onProductionChanged();
            },
            reportLink: _production,
          ),
          statusMessage: !detailComplete
              ? Semantics(
                  liveRegion: true,
                  child: const Text('Memuat data kloter…'),
                )
              : snapshot.hasError
              ? _LoadFailed(snapshot.error!, _reload)
              : null,
        );
      },
    ),
  );

  Future<void> _production([String? batchId]) async {
    final notice = ScaffoldMessenger.of(context);
    try {
      final report = await _api.lotProductionReport(
        _scope,
        _id,
        synthetic: _synthetic,
      );
      if (!mounted) return;
      final lot = (report['items'] as List)
          .cast<Json>()
          .where((item) => item['lotId'] == _id)
          .firstOrNull;
      if (lot == null) {
        notice.showSnackBar(
          const SnackBar(content: Text('Belum ada penerimaan sah.')),
        );
        return;
      }
      await Navigator.of(context).push<void>(
        MaterialPageRoute(
          builder: (_) => ReportDetailPage(
            kind: ReportDetailKind.margin,
            report: report,
            officialLot: lot,
            batchId: batchId,
            onNavigate: widget.onNavigate,
          ),
        ),
      );
    } catch (_) {
      if (mounted) {
        notice.showSnackBar(
          const SnackBar(
            content: Text('Laporan belum dapat dimuat. Coba lagi.'),
          ),
        );
      }
    }
  }
}

class _LoadFailed extends StatelessWidget {
  const _LoadFailed(this.error, this.retry);

  final Object error;
  final VoidCallback retry;

  @override
  Widget build(BuildContext context) => Column(
    mainAxisSize: MainAxisSize.min,
    children: [
      Text(
        error is ReviewApiError
            ? (error as ReviewApiError).message
            : 'Data kloter gagal dimuat.',
      ),
      TextButton(onPressed: retry, child: const Text('Coba lagi')),
    ],
  );
}
