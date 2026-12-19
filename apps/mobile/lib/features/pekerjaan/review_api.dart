import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

const reviewApiBase = String.fromEnvironment(
  'API_BASE_URL',
  defaultValue: 'http://127.0.0.1:3000',
);
const supabaseProject = String.fromEnvironment('SUPABASE_URL');
const supabasePublicKey = String.fromEnvironment(
  'SUPABASE_PUBLISHABLE_KEY',
  defaultValue: String.fromEnvironment('SUPABASE_ANON_KEY'),
);

typedef Json = Map<String, dynamic>;

class JuiceTransferRequest {
  const JuiceTransferRequest({
    required this.requestId,
    required this.toLotId,
    required this.toLabel,
    required this.originLotId,
    required this.originLabel,
    required this.quantityMl,
  });
  final String requestId;
  final String toLotId;
  final String toLabel;
  final String originLotId;
  final String originLabel;
  final String quantityMl;

  Json get body => {
    'requestId': requestId,
    'toLotId': toLotId,
    'originLotId': originLotId,
    'quantityMl': quantityMl,
  };
}

enum ProductionCatalog {
  suppliers('suppliers', 'Pemasok'),
  caneTypes('cane-types', 'Jenis tebu'),
  operators('operators', 'Operator WhatsApp');

  const ProductionCatalog(this.path, this.label);
  final String path;
  final String label;

  String get itemLabel =>
      this == operators ? 'operator WhatsApp' : label.toLowerCase();
}

class FactoryScope {
  FactoryScope.fromJson(Json row)
    : tenantId = row['tenantId'] as String,
      tenantName = row['tenantName'] as String,
      factoryId = row['factoryId'] as String,
      factoryName = row['factoryName'] as String,
      role = row['role'] as String?;

  final String tenantId;
  final String tenantName;
  final String factoryId;
  final String factoryName;
  final String? role;

  List<String> get _base => ['tenants', tenantId, 'factories', factoryId];
  List<String> get _lots => [..._base, 'lots'];
  List<String> get basePath => List.unmodifiable(_base);
  List<String> lotsPath(String lotId) => [..._lots, lotId];
}

String documentType(Object? type) => switch (type) {
  'TRUCK_ARRIVAL_NOTE' => 'Nota Kedatangan Truk',
  'PRODUCTION_NOTE' => 'Nota Produksi',
  _ => 'Nota belum dikenali',
};

String reviewTaskStatus(Object? status) => switch (status) {
  'PENDING_VALIDATION' => 'Menunggu validasi',
  'VALIDATED' => 'Tervalidasi',
  'RETURNED_FOR_CORRECTION' => 'Dikembalikan',
  'MANUAL_REVIEW_REQUIRED' => 'Perlu tinjauan manual',
  _ => 'Status belum diketahui',
};

class ReviewApiError implements Exception {
  const ReviewApiError(this.status, {this.authCode, this.detail, this.code});

  factory ReviewApiError.fromSignInResponse(http.Response response) {
    String? authCode;
    try {
      final payload = jsonDecode(response.body);
      final code = payload is Json ? payload['error_code'] : null;
      if (code is String &&
          const {
            'invalid_credentials',
            'email_not_confirmed',
            'user_banned',
          }.contains(code)) {
        authCode = code;
      }
    } on FormatException {
      // Gateways may return a non-JSON error body.
    }
    return ReviewApiError(response.statusCode, authCode: authCode);
  }

  final int status;
  final String? authCode;
  final String? detail;
  final String? code;

  bool get unsupportedQuery =>
      status == 400 && detail == 'Terdapat field yang tidak didukung.';

  bool get missingRoute =>
      status == 404 &&
      RegExp(r'^Cannot (GET|POST|PATCH|DELETE) /').hasMatch(detail ?? '');

  String get message => switch (status) {
    401 => 'Layanan ini belum dapat memverifikasi sesi masuk.',
    403 || 404 => 'Data tidak tersedia untuk akun ini.',
    409 =>
      'Data terkait mungkin sudah berubah. Periksa data terbaru sebelum melanjutkan.',
    400 => 'Periksa nilai yang dimasukkan.',
    _ => 'Layanan SobatNira belum dapat dihubungi.',
  };
}

enum ReportFileFormat {
  pdf('application/pdf'),
  xlsx('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');

  const ReportFileFormat(this.mimeType);
  final String mimeType;
}

class ReviewApi {
  ReviewApi(this._token, {http.Client? client, this.baseUrl = reviewApiBase})
    : _client = client ?? http.Client();

  static const _accountPath = ['auth', 'me'];

  bool get usesLegacyProduction =>
      switch (const String.fromEnvironment('SOBATNIRA_PRODUCTION_API')) {
        'current' => false,
        'legacy' => true,
        _ =>
          Uri.tryParse(baseUrl)?.host ==
              'eloquent-analysis-production.up.railway.app',
      };

  final String _token;
  final http.Client _client;
  final _productionReads = <Uri, Future<http.Response>>{};
  final String baseUrl;
  final _pendingTransfers = <String, JuiceTransferRequest>{};
  final _pendingReservations = <String, Json>{};
  final _pendingInventory = <String, Json>{};
  bool _supportsLotReport = true;
  bool _supportsReportSummary = true;
  bool _supportsLotCursor = true;
  bool _supportsReviewFilters = true;
  ReviewApiError? _missingSugarRoute;
  bool get supportsLotCursor => !usesLegacyProduction && _supportsLotCursor;
  bool _supportsSyntheticLotPage = true;
  void Function()? onUnauthorized;
  String? accountId;
  String? accountEmail;
  String? accountDisplayName;
  String get accountLabel {
    final name = accountDisplayName?.trim();
    if (name != null && name.isNotEmpty) return name;
    final email = accountEmail?.trim();
    return email != null && email.isNotEmpty ? email : 'Akun saya';
  }
  bool reportExportsEnabled = false;

  String _transferKey(FactoryScope scope, String lotId) =>
      '${scope.tenantId}/${scope.factoryId}/$lotId';

  JuiceTransferRequest? pendingTransfer(FactoryScope scope, String lotId) =>
      _pendingTransfers[_transferKey(scope, lotId)];

  JuiceTransferRequest prepareTransfer(
    FactoryScope scope,
    String lotId, {
    required String toLotId,
    required String toLabel,
    required String originLotId,
    required String originLabel,
    required String quantityMl,
  }) => _pendingTransfers.putIfAbsent(
    _transferKey(scope, lotId),
    () => JuiceTransferRequest(
      requestId: requestUuid(),
      toLotId: toLotId,
      toLabel: toLabel,
      originLotId: originLotId,
      originLabel: originLabel,
      quantityMl: quantityMl,
    ),
  );

  Future<Json> transferJuice(
    FactoryScope scope,
    String lotId,
    JuiceTransferRequest transfer,
  ) async {
    try {
      final receipt = await _productionWrite([
        ...scope._lots,
        lotId,
        'juice',
        'transfers',
      ], transfer.body);
      if (receipt['requestId'] != transfer.requestId) {
        throw const FormatException('Transfer receipt does not match.');
      }
      _pendingTransfers.remove(_transferKey(scope, lotId));
      return receipt;
    } on ReviewApiError catch (error) {
      if (error.status == 400 || error.status == 409) {
        _pendingTransfers.remove(_transferKey(scope, lotId));
      }
      rethrow;
    }
  }

  static String requestUuid() {
    final random = Random.secure();
    final bytes = List<int>.generate(16, (_) => random.nextInt(256));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    final hex = bytes
        .map((byte) => byte.toRadixString(16).padLeft(2, '0'))
        .join();
    return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}';
  }

  static List<String> get invalidConfiguration => [
    if (!_validOrigin(supabaseProject)) 'SUPABASE_URL',
    if (supabasePublicKey.isEmpty) 'SUPABASE_PUBLISHABLE_KEY',
    if (!const bool.hasEnvironment('API_BASE_URL') ||
        !_validOrigin(reviewApiBase))
      'API_BASE_URL',
  ];

  static Future<ReviewApi> signIn(String email, String password) async {
    if (invalidConfiguration.isNotEmpty) throw const ReviewApiError(503);
    final uri = Uri.parse(supabaseProject).replace(
      path: '/auth/v1/token',
      queryParameters: {'grant_type': 'password'},
    );
    final response = await http
        .post(
          uri,
          headers: {
            'apikey': supabasePublicKey,
            'Content-Type': 'application/json',
          },
          body: jsonEncode({'email': email, 'password': password}),
        )
        .timeout(const Duration(seconds: 10));
    if (response.statusCode != 200) {
      throw ReviewApiError.fromSignInResponse(response);
    }
    final payload = jsonDecode(response.body);
    final token = payload is Json ? payload['access_token'] : null;
    if (token is! String || token.isEmpty) throw const ReviewApiError(503);
    return ReviewApi(token);
  }

  static Future<void> completeInvitation(
    String accessToken,
    String password,
  ) async {
    if (invalidConfiguration.isNotEmpty) throw const ReviewApiError(503);
    final response = await http
        .put(
          Uri.parse(supabaseProject).replace(path: '/auth/v1/user'),
          headers: {
            'apikey': supabasePublicKey,
            'Authorization': 'Bearer $accessToken',
            'Content-Type': 'application/json',
          },
          body: jsonEncode({'password': password}),
        )
        .timeout(const Duration(seconds: 10));
    if (response.statusCode != 200) throw ReviewApiError(response.statusCode);
  }

  static bool _validOrigin(String value) {
    final uri = Uri.tryParse(value);
    return uri != null &&
        uri.host.isNotEmpty &&
        uri.userInfo.isEmpty &&
        (uri.path.isEmpty || uri.path == '/') &&
        !uri.hasQuery &&
        !uri.hasFragment &&
        (uri.scheme == 'https' ||
            (uri.scheme == 'http' &&
                ['127.0.0.1', 'localhost', '::1'].contains(uri.host)));
  }

  Uri _url(String endpoint, [Map<String, String>? query]) => Uri.parse(
    baseUrl,
  ).replace(path: '/api/v1/mobile/$endpoint', queryParameters: query);

  Map<String, String> get _headers => {'Authorization': 'Bearer $_token'};

  Future<Json> _json(
    Future<http.Response> request, {
    int expectedStatus = 200,
  }) async {
    final response = await request.timeout(const Duration(seconds: 10));
    _requireStatus(response, expectedStatus);
    return jsonDecode(response.body) as Json;
  }

  void _requireStatus(http.Response response, int expectedStatus) {
    final status = response.statusCode;
    if (status == expectedStatus) return;
    if (status == 401) onUnauthorized?.call();
    String? detail;
    String? code;
    if (status == 400 || status == 404 || status == 409) {
      try {
        final body = jsonDecode(response.body);
        final message = body is Json ? body['message'] : null;
        if (message is String && message.length <= 200) detail = message;
        final errorCode = body is Json ? body['code'] : null;
        if (errorCode is String && errorCode.length <= 80) code = errorCode;
      } on FormatException {
        // Proxies may return a plain text response.
      }
    }
    throw ReviewApiError(status, detail: detail, code: code);
  }

  Future<Json> _productionGet(
    List<String> path, {
    Map<String, String>? query,
  }) => _json(_getProductionResponse(path, query: query));

  Future<http.Response> _getProductionResponse(
    List<String> path, {
    Map<String, String>? query,
  }) async {
    final sorted = query == null ? null : Map.fromEntries(
      query.entries.toList()..sort((a, b) => a.key.compareTo(b.key)),
    );
    final uri = Uri.parse(baseUrl).replace(
      pathSegments: ['', ...path], queryParameters: sorted,
    );
    final pending = _productionReads[uri];
    if (pending != null) return pending;
    final request = _client.get(uri, headers: _headers);
    _productionReads[uri] = request;
    try {
      return await request;
    } finally {
      if (identical(_productionReads[uri], request)) _productionReads.remove(uri);
    }
  }

  Future<Json> getProduction(List<String> path, {Map<String, String>? query}) {
    if (usesLegacyProduction &&
        path.length >= 2 &&
        path[path.length - 2] == 'production' &&
        const {'masters', 'sugar'}.contains(path.last)) {
      return Future.error(
        ReviewApiError(404, detail: 'Cannot GET /${path.join('/')}'),
      );
    }
    return _productionGet(path, query: query);
  }

  static Future<bool> readFeatureAvailable(Future<Json> request) async {
    try {
      await request;
      return true;
    } on ReviewApiError catch (error) {
      return !error.missingRoute && !error.unsupportedQuery;
    } catch (_) {
      // A temporary failure does not establish that the route is absent.
      return true;
    }
  }

  Future<Json> requestReportExport(
    FactoryScope scope, {
    required DateTime from,
    required DateTime before,
    required bool synthetic,
    required String requestId,
    Map<String, String> selection = const {},
  }) => writeProduction(
    [...scope._base, 'report-exports'],
    {
      'from': from.toUtc().toIso8601String(),
      'before': before.toUtc().toIso8601String(),
      'synthetic': synthetic,
      ...selection,
    },
    requestId: requestId,
    expectedStatus: 202,
  );

  Future<Json> reportExportStatus(FactoryScope scope, String id) =>
      _productionGet([...scope._base, 'report-exports', id]);

  Future<Uint8List> reportExportFile(
    FactoryScope scope,
    String id,
    ReportFileFormat format,
  ) async {
    final response = await _client
        .get(
          Uri.parse(baseUrl).replace(
            pathSegments: [
              '',
              ...scope._base,
              'report-exports',
              id,
              'files',
              format.name,
            ],
          ),
          headers: _headers,
        )
        .timeout(const Duration(seconds: 30));
    _requireStatus(response, 200);
    if (response.headers['content-type']?.split(';').first != format.mimeType ||
        response.bodyBytes.isEmpty) {
      throw const FormatException('Format file laporan tidak sesuai.');
    }
    return response.bodyBytes;
  }

  Future<List<FactoryScope>> factories() async {
    final response = await _productionGet(_accountPath);
    reportExportsEnabled = response['reportExportsEnabled'] == true;
    accountDisplayName = null;
    accountEmail = null;
    accountId = null;
    if (response['user'] case final Json user) {
      accountId = user['id'] as String?;
      accountEmail = user['email'] as String?;
      accountDisplayName = user['displayName'] is String
          ? user['displayName'] as String
          : null;
    }
    return (response['access'] as List)
        .cast<Json>()
        .map(FactoryScope.fromJson)
        .toList();
  }

  Future<bool> rejectsSession() async {
    final response = await _getProductionResponse(
      _accountPath,
    ).timeout(const Duration(seconds: 10));
    return response.statusCode == 401;
  }

  Future<Json> productionReport(
    FactoryScope scope, {
    DateTime? from,
    DateTime? before,
    bool synthetic = false,
    bool summaryOnly = false,
    Map<String, String> selection = const {},
  }) async {
    final path = [...scope._base, 'production', 'production-report'];
    final query = {
      'synthetic': '$synthetic',
      if (from != null) 'from': from.toUtc().toIso8601String(),
      if (before != null) 'before': before.toUtc().toIso8601String(),
      ...selection,
    };
    if (summaryOnly && !usesLegacyProduction && _supportsReportSummary) {
      try {
        return await _productionGet(path, query: {...query, 'view': 'summary'});
      } on ReviewApiError catch (error) {
        if (!error.unsupportedQuery) rethrow;
        _supportsReportSummary = false;
      }
    }
    return _productionGet(path, query: query);
  }

  Future<Json> lotProductionReport(
    FactoryScope scope,
    String lotId, {
    required bool synthetic,
  }) async {
    if (_supportsLotReport) {
      try {
        return await _productionGet(
          [...scope._base, 'production', 'production-report'],
          query: {'lotId': lotId, 'synthetic': '$synthetic'},
        );
      } on ReviewApiError catch (error) {
        if (!error.unsupportedQuery) rethrow;
        _supportsLotReport = false;
      }
    }
    return productionReport(scope, synthetic: synthetic);
  }

  Future<Json> reportDetailPage(
    FactoryScope scope, {
    required bool synthetic,
    required int offset,
    int limit = 20,
    DateTime? from,
    DateTime? before,
    Map<String, String> selection = const {},
  }) => usesLegacyProduction
      ? Future.error(
          const ReviewApiError(
            400,
            detail: 'Terdapat field yang tidak didukung.',
          ),
        )
      : _productionGet(
          [...scope._base, 'production', 'production-report'],
          query: {
            'view': 'page',
            'limit': '$limit',
            'offset': '$offset',
            'synthetic': '$synthetic',
            if (from != null) 'from': from.toUtc().toIso8601String(),
            if (before != null) 'before': before.toUtc().toIso8601String(),
            ...selection,
          },
        );

  Future<Uint8List> reportExportPdf(FactoryScope scope, String id) async {
    final response = await _client.get(
      Uri.parse(baseUrl).replace(
        pathSegments: [
          '',
          ...scope._base,
          'report-exports',
          id,
          'files',
          'pdf',
        ],
      ),
      headers: _headers,
    );
    _requireStatus(response, 200);
    return response.bodyBytes;
  }

  Future<Json> factoryBatches(
    FactoryScope scope,
    String lotId, {
    int offset = 0,
    int limit = 20,
    bool synthetic = false,
  }) async {
    final path = [...scope._base, 'production', 'batches'];
    try {
      return await _productionGet(
        path,
        query: {
          'lotId': lotId,
          'synthetic': '$synthetic',
          'limit': '$limit',
          'offset': '$offset',
        },
      );
    } on ReviewApiError catch (error) {
      if (!error.unsupportedQuery) rethrow;
    }

    // Older deployments only accept pagination on the factory batch list.
    const scanSize = 100;
    final matches = <Json>[];
    var skipped = 0;
    for (var scanOffset = 0; matches.length < limit; scanOffset += scanSize) {
      final page = await _productionGet(
        path,
        query: {'limit': '$scanSize', 'offset': '$scanOffset'},
      );
      final rows = (page['items'] as List).cast<Json>();
      for (final row in rows) {
        if (row['lot_id'] != lotId || row['is_synthetic'] != synthetic) {
          continue;
        }
        if (skipped < offset) {
          skipped++;
          continue;
        }
        matches.add(row);
        if (matches.length == limit) break;
      }
      if (rows.length < scanSize) break;
    }
    return {'items': matches, 'limit': limit, 'offset': offset};
  }

  Future<Json> factoryBatch(FactoryScope scope, String batchId) =>
      _productionGet([...scope._base, 'production', 'batches', batchId]);

  Future<Json> openBatchCorrection(
    FactoryScope scope,
    String batch,
    String correction,
    String reason, {
    String? reopenClosureId,
  }) => writeProduction(
    [...scope._base, 'production', 'batches', batch, 'corrections', correction],
    {'reason': reason, 'reopenClosureId': ?reopenClosureId},
  );

  Future<Json> saveBatchCorrection(
    FactoryScope scope,
    String batch,
    String correction,
    Json values,
  ) => writeProduction(
    [...scope._base, 'production', 'batches', batch, 'corrections'],
    values,
    id: correction,
  );

  Future<Json> finishBatchCorrection(
    FactoryScope scope,
    String batch,
    String correction,
    int version, {
    bool discard = false,
  }) => writeProduction(
    [
      ...scope._base,
      'production',
      'batches',
      batch,
      'corrections',
      correction,
      discard ? 'discard' : 'approve',
    ],
    {'version': version},
    expectedStatus: 200,
  );

  Future<Json?> lotCosts(FactoryScope scope, String lotId) async {
    try {
      return await _productionGet([
        ...scope._base,
        'production',
        'lots',
        lotId,
        'cost-corrections',
      ]);
    } on ReviewApiError catch (error) {
      if (error.status == 404) return null;
      rethrow;
    }
  }

  Future<Json> sugarStock(
    FactoryScope scope, {
    bool synthetic = false,
    String? lotId,
  }) async {
    if (_missingSugarRoute case final error?) throw error;
    try {
      return await getProduction(
        [...scope.basePath, 'production', 'sugar'],
        query: {'synthetic': '$synthetic', 'lotId': ?lotId},
      );
    } on ReviewApiError catch (error) {
      if (error.missingRoute) _missingSugarRoute = error;
      rethrow;
    }
  }

  Json? pendingInventory(FactoryScope scope) =>
      _pendingInventory[_transferKey(scope, 'sugar')];

  Future<Json> inventoryCommand(
    FactoryScope scope,
    List<String> path,
    Json body,
  ) async {
    final key = _transferKey(scope, 'sugar');
    final pending = _pendingInventory.putIfAbsent(
      key,
      () => {
        'path': path,
        'body': {'requestId': requestUuid(), ...body},
      },
    );
    try {
      final result = await writeProduction(
        (pending['path'] as List).cast<String>(),
        pending['body'] as Json,
      );
      _pendingInventory.remove(key);
      return result;
    } on ReviewApiError catch (error) {
      if (error.status == 400 || error.status == 409) {
        _pendingInventory.remove(key);
      }
      rethrow;
    }
  }

  /// Owner read-only capability (Agents tab); the server re-checks role and factory scope.
  Future<Json> capability(
    FactoryScope scope,
    String operation,
    Json arguments,
  ) => writeProduction(
    [...scope.basePath, 'capabilities', 'query'],
    {'operation': operation, 'arguments': arguments},
    expectedStatus: 200,
  );

  /// "Tanya SobatNira": the answer and its actions are built by the server from official data.
  Future<Json> askAssistant(FactoryScope scope, Json body) => writeProduction(
    [...scope.basePath, 'assistant'],
    body,
    expectedStatus: 200,
  );

  Future<Json> batchTrace(FactoryScope scope, String id) => getProduction([
    ...scope.basePath,
    'production',
    'batches',
    id,
    'traceability',
  ]);

  Future<Json> saveLotCosts(FactoryScope scope, String lotId, Json costs) =>
      writeProduction(
        [...scope._base, 'production', 'lots', lotId, 'costs'],
        costs,
        expectedStatus: 200,
      );

  Future<Json> lotCostCorrections(FactoryScope scope, {int offset = 0}) =>
      _productionGet(
        [...scope._base, 'production', 'cost-corrections'],
        query: {'offset': '$offset'},
      );

  Future<Json> requestLotCostCorrection(
    FactoryScope scope,
    String lotId,
    String requestId,
    Json values,
  ) => writeProduction([
    ...scope._base,
    'production',
    'lots',
    lotId,
    'cost-corrections',
    requestId,
  ], values);

  Future<Json> approveLotCostCorrection(
    FactoryScope scope,
    String lotId,
    String requestId,
  ) => writeProduction([
    ...scope._base,
    'production',
    'lots',
    lotId,
    'cost-corrections',
    requestId,
    'approve',
  ], const {});

  Future<Json> reserveBatchJuice(
    FactoryScope scope,
    String lotId,
    String batchId,
    String quantityMl, {
    String? originLotId,
    String? requestId,
    bool synthetic = false,
  }) => writeProduction(
    [...scope._lots, lotId, 'juice', 'reservations'],
    {
      'requestId': requestId ?? batchId,
      'batchId': batchId,
      'originLotId': originLotId ?? lotId,
      'quantityMl': quantityMl,
      'synthetic': synthetic,
    },
  );

  Json? pendingReservation(String batchId) => _pendingReservations[batchId];

  Future<Json> reserveJuiceSource(
    FactoryScope scope,
    String lotId,
    String batchId, {
    required String originLotId,
    required String quantityMl,
    bool synthetic = false,
  }) async {
    final pending = _pendingReservations.putIfAbsent(
      batchId,
      () => {
        'requestId': requestUuid(),
        'originLotId': originLotId,
        'quantityMl': quantityMl,
        'synthetic': synthetic,
      },
    );
    try {
      final result = await reserveBatchJuice(
        scope,
        lotId,
        batchId,
        pending['quantityMl'] as String,
        originLotId: pending['originLotId'] as String,
        requestId: pending['requestId'] as String,
        synthetic: pending['synthetic'] as bool,
      );
      _pendingReservations.remove(batchId);
      return result;
    } on ReviewApiError catch (error) {
      if (error.status == 400 || error.status == 409) {
        _pendingReservations.remove(batchId);
      }
      rethrow;
    }
  }

  Future<Json> finishBatch(
    FactoryScope scope,
    String id, {
    bool cancel = false,
  }) => writeProduction(
    [
      ...scope._base,
      'production',
      'batches',
      id,
      cancel ? 'cancel' : 'approve',
    ],
    {},
    expectedStatus: 200,
  );

  Future<Json> lots(
    FactoryScope scope, {
    required int offset,
    required String search,
    int limit = 20,
    bool includeSummary = false,
  }) => _productionGet(
    scope._lots,
    query: {
      'limit': '$limit',
      'offset': '$offset',
      if (includeSummary) 'includeSummary': 'true',
      if (search.isNotEmpty) 'q': search,
    },
  );

  Future<Json> lotCursor(
    FactoryScope scope, {
    Map<String, String> filters = const {},
    String? after,
  }) async {
    try {
      return await _productionGet(
        scope._lots,
        query: {
          ...filters,
          'pagination': 'cursor',
          'limit': '30',
          'includeSummary': 'true',
          'after': ?after,
        },
      );
    } on ReviewApiError catch (error) {
      if (error.unsupportedQuery && after == null) _supportsLotCursor = false;
      rethrow;
    }
  }

  Future<Json> legacyLotPage(
    FactoryScope scope,
    Map<String, String> filters,
    int offset,
  ) => _productionGet(
    scope._lots,
    query: {
      for (final key in ['synthetic', 'receivedFrom', 'receivedBefore'])
        key: ?filters[key],
      'offset': '$offset',
      'limit': '100',
      'includeSummary': 'true',
    },
  );

  Future<Json> lotCounts(FactoryScope scope, Map<String, String> filters) =>
      _productionGet([...scope._lots, 'counts'], query: filters);

  Future<Json> lotSuggestions(
    FactoryScope scope,
    Map<String, String> filters,
  ) => _productionGet(
    [...scope._lots, 'suggestions'],
    query: {...filters, 'limit': '5'},
  );

  Future<Json?> syntheticLotPage(FactoryScope scope, int offset) async {
    if (!_supportsSyntheticLotPage) return null;
    try {
      return await _productionGet(
        scope._lots,
        query: {
          'limit': '100',
          'offset': '$offset',
          'includeSummary': 'true',
          'synthetic': 'true',
        },
      );
    } on ReviewApiError catch (error) {
      if (!error.unsupportedQuery) rethrow;
      _supportsSyntheticLotPage = false;
      return null;
    }
  }

  Future<Json> lot(FactoryScope scope, String id, {bool synthetic = false}) =>
      _productionGet(
        [...scope._lots, id],
        query: {if (synthetic) 'synthetic': 'true'},
      );

  Future<Json> juice(FactoryScope scope, String id, {bool synthetic = false}) =>
      _productionGet(
        [...scope._lots, id, 'juice', 'availability'],
        query: {if (synthetic) 'synthetic': 'true'},
      );

  Future<Json> caneStock(
    FactoryScope scope,
    String id, {
    bool synthetic = false,
  }) => _productionGet(
    [...scope._base, 'stock', 'sugarcane'],
    query: {'lotId': id, if (synthetic) 'synthetic': 'true'},
  );

  Future<Json> catalog(
    FactoryScope scope,
    ProductionCatalog kind, {
    int offset = 0,
    String search = '',
    bool? active,
  }) => _productionGet(
    [...scope._base, kind.path],
    query: {
      'limit': '20',
      'offset': '$offset',
      if (search.isNotEmpty) 'q': search,
      if (active != null) 'isActive': '$active',
    },
  );

  Future<http.Response> _sendProduction(http.BaseRequest request) async {
    // A refresh after a mutation must not join a read started before that write.
    _productionReads.clear();
    try {
      return await http.Response.fromStream(await _client.send(request));
    } finally {
      _productionReads.clear();
    }
  }

  Future<Json> _productionWrite(List<String> path, Json values, {String? id}) {
    final request = http.Request(
      id == null ? 'POST' : 'PATCH',
      Uri.parse(baseUrl).replace(pathSegments: ['', ...path, ?id]),
    );
    request.headers.addAll({..._headers, 'Content-Type': 'application/json'});
    request.body = jsonEncode(values);
    return _json(
      _sendProduction(request),
      expectedStatus: id == null ? 201 : 200,
    );
  }

  /// Owner support access: GET without [body] (state, history), POST with it (grant, revoke, approve, reject).
  Future<Json> supportAccess(
    FactoryScope scope,
    List<String> path, {
    Json? body,
  }) {
    final request = http.Request(
      body == null ? 'GET' : 'POST',
      Uri.parse(baseUrl).replace(pathSegments: ['', ...scope._base, ...path]),
    );
    request.headers.addAll(_headers);
    if (body != null) {
      request.headers['Content-Type'] = 'application/json';
      request.body = jsonEncode(body);
    }
    return _json(_client.send(request).then(http.Response.fromStream));
  }

  /// The caller's own WhatsApp number; each method answers with its new state, POST with a code.
  Future<Json> whatsappLink(
    FactoryScope scope, {
    String method = 'GET',
    Json? body,
  }) {
    final request = http.Request(
      method,
      Uri.parse(
        baseUrl,
      ).replace(pathSegments: ['', ...scope._base, 'whatsapp-link']),
    );
    request.headers.addAll(_headers);
    if (body != null) {
      request.headers['Content-Type'] = 'application/json';
      request.body = jsonEncode(body);
    }
    return _json(
      _client.send(request).then(http.Response.fromStream),
      expectedStatus: method == 'POST' ? 201 : 200,
    );
  }

  Future<Json> writeProduction(
    List<String> path,
    Json values, {
    String? id,
    String? requestId,
    int? expectedStatus,
  }) {
    final request = http.Request(
      id == null ? 'POST' : 'PATCH',
      Uri.parse(baseUrl).replace(pathSegments: ['', ...path, ?id]),
    );
    request.headers.addAll({
      ..._headers,
      'Content-Type': 'application/json',
      'idempotency-key': ?requestId,
    });
    request.body = jsonEncode(values);
    return _json(
      _sendProduction(request),
      expectedStatus: expectedStatus ?? (id == null ? 201 : 200),
    );
  }

  Future<Json> saveCatalog(
    FactoryScope scope,
    ProductionCatalog kind,
    Json values, {
    String? id,
  }) => _productionWrite([...scope._base, kind.path], values, id: id);

  Future<Json> operatorHistory(
    FactoryScope scope,
    String operatorId, {
    required int offset,
  }) => _productionGet(
    [...scope._base, ProductionCatalog.operators.path, operatorId, 'history'],
    query: {'limit': '20', 'offset': '$offset'},
  );

  Future<Json> saveLot(FactoryScope scope, Json values, {String? id}) =>
      _productionWrite(scope._lots, values, id: id);

  Future<Json> lotHistory(FactoryScope scope, String lotId, {int offset = 0}) =>
      _productionGet(
        [...scope._lots, lotId, 'history'],
        query: {'limit': '20', 'offset': '$offset'},
      );

  Future<Json> lotClosure(
    FactoryScope scope,
    String lotId, {
    bool synthetic = false,
  }) => _productionGet(
    [...scope._lots, lotId, 'closure'],
    query: {if (synthetic) 'synthetic': 'true'},
  );

  Future<Json> lotClosureHistory(
    FactoryScope scope,
    String lotId, {
    int offset = 0,
    bool synthetic = false,
  }) => _productionGet(
    [...scope._lots, lotId, 'closure', 'history'],
    query: {
      'limit': '20',
      'offset': '$offset',
      if (synthetic) 'synthetic': 'true',
    },
  );

  Future<Json> changeLotClosure(
    FactoryScope scope,
    String lotId, {
    String? closureId,
    String? reason,
    bool synthetic = false,
  }) async {
    final request = http.Request(
      'POST',
      Uri.parse(baseUrl).replace(
        pathSegments: [
          '',
          ...scope._lots,
          lotId,
          'closure',
          if (closureId != null) 'reopen',
        ],
      ),
    );
    request.headers.addAll({..._headers, 'Content-Type': 'application/json'});
    request.body = jsonEncode({
      if (closureId != null) ...{'closureId': closureId, 'reason': reason},
      if (synthetic) 'synthetic': true,
    });
    return _json(_sendProduction(request));
  }

  Future<List<Json>> list(
    String status,
    int page, {
    String? factoryId,
    String? revisionId,
    String? documentType,
    DateTime? receivedFrom,
    DateTime? receivedBefore,
  }) async {
    const limit = 20;
    Future<List<Json>> read(
      int number,
      int pageSize, {
      bool filtered = false,
    }) async {
      final response = await _json(
        _client.get(
          _url('review-tasks', {
            'status': status,
            'page': '$number',
            'page_size': '$pageSize',
            'factory_id': ?factoryId,
            'revision_id': ?revisionId,
            if (filtered) ...{
              'document_type': ?documentType,
              'received_from': ?receivedFrom?.toUtc().toIso8601String(),
              'received_before': ?receivedBefore?.toUtc().toIso8601String(),
            },
          }),
          headers: _headers,
        ),
      );
      return (response['items'] as List).cast<Json>();
    }

    bool matches(Json task) {
      if (documentType != null && task['document_type'] != documentType) {
        return false;
      }
      if (receivedFrom == null && receivedBefore == null) return true;
      final received = DateTime.tryParse('${task['received_at']}');
      return received != null &&
          (receivedFrom == null || !received.isBefore(receivedFrom)) &&
          (receivedBefore == null || received.isBefore(receivedBefore));
    }

    if (documentType == null &&
        receivedFrom == null &&
        receivedBefore == null) {
      return read(page, limit);
    }
    if (_supportsReviewFilters) {
      try {
        final items = await read(page, limit, filtered: true);
        if (items.every(matches)) return items;
      } on ReviewApiError catch (error) {
        if (!error.unsupportedQuery) rethrow;
      }
      _supportsReviewFilters = false;
    }
    // Older API versions accept these parameters but ignore them. Filter the
    // scoped result before returning a page so later matches are reachable.
    const legacyLimit = 100;
    final found = <Json>[];
    for (var number = 1; found.length < page * limit; number++) {
      final items = await read(number, legacyLimit);
      found.addAll(items.where(matches));
      if (items.length < legacyLimit) break;
    }
    return found.skip((page - 1) * limit).take(limit).toList();
  }

  /// Kloter waiting for approval: made at KIRIM, filled by production notes.
  Future<List<Json>> kloterReviews(String factoryId) async {
    final response = await _json(
      _client.get(
        _url('kloter-reviews', {'factory_id': factoryId}),
        headers: _headers,
      ),
    );
    return (response['items'] as List).cast<Json>();
  }

  Future<Json> detail(String id) =>
      _json(_client.get(_url('review-tasks/$id'), headers: _headers));

  Future<Json> intakeLots(String taskId, int offset, {bool milling = false}) =>
      _json(
        _client.get(
          _url('review-tasks/$taskId/${milling ? 'milling' : 'intake'}-lots', {
            'offset': '$offset',
          }),
          headers: _headers,
        ),
      );

  Future<int> unreadNotifications({String? factoryId}) async {
    final response = await _json(
      _client.get(
        _url(
          'review-notifications',
          factoryId == null ? null : {'factory_id': factoryId},
        ),
        headers: _headers,
      ),
    );
    return response['unread_count'] as int;
  }

  Future<void> registerReviewPush(String installation, String factoryId) async {
    await _json(
      _client.put(
        _url('review-push'),
        headers: {..._headers, 'Content-Type': 'application/json'},
        body: jsonEncode({
          'installation_id': installation,
          'factory_id': factoryId,
        }),
      ),
    );
  }

  Future<void> revokeReviewPush(String installation) async {
    await _json(
      _client.delete(
        _url('review-push'),
        headers: {..._headers, 'Content-Type': 'application/json'},
        body: jsonEncode({'installation_id': installation}),
      ),
    );
  }

  Future<void> markNotificationRead(String taskId, String revisionId) async {
    await _json(
      _client.patch(
        _url('review-notifications/$taskId/read'),
        headers: {..._headers, 'Content-Type': 'application/json'},
        body: jsonEncode({'revision_id': revisionId}),
      ),
    );
  }

  Future<Uint8List> photo(
    String id,
    String asset, {
    String variant = 'original',
  }) async {
    final response = await _client
        .get(
          _url(
            'review-tasks/$id/assets/$asset',
            variant == 'original' ? null : {'variant': variant},
          ),
          headers: _headers,
        )
        .timeout(const Duration(seconds: 12));
    _requireStatus(response, 200);
    return response.bodyBytes;
  }

  Future<Uint8List?> approvedPhoto(
    FactoryScope scope,
    String revisionId, {
    String variant = 'original',
  }) async {
    final tasks = await list(
      'VALIDATED',
      1,
      factoryId: scope.factoryId,
      revisionId: revisionId,
    );
    final task = tasks.firstOrNull;
    if (task == null) return null;
    return photo(
      task['id'] as String,
      task['media_asset_id'] as String,
      variant: variant,
    );
  }

  Future<Json> change(
    Json task,
    String action,
    Json values, {
    required String key,
  }) async {
    final request = http.Request(
      action == 'draft' ? 'PATCH' : 'POST',
      _url('documents/${task['document_id']}/$action'),
    );
    request.headers.addAll({
      ..._headers,
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
    });
    request.body = jsonEncode({
      'revision_id': task['revision_id'],
      'expected_version': task['version'],
      ...values,
    });
    return _json(_sendProduction(request));
  }

  static String actionKey() {
    final random = Random.secure();
    return base64UrlEncode(List<int>.generate(24, (_) => random.nextInt(256)));
  }

  void close() {
    onUnauthorized = null;
    _productionReads.clear();
    accountId = null;
    accountEmail = null;
    accountDisplayName = null;
    _client.close();
  }
}
