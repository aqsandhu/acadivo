import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/core/api_client.dart';
import 'package:acadivo/core/repo.dart';
import 'package:acadivo/core/storage.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers.dart';

void main() {
  group('ApiClient', () {
    test('adds the bearer token and language header', () async {
      final adapter = FakeAdapter((r) => (200, ok({'x': 1})));
      final api = fakeApi(adapter, tokens: MemoryTokenStore(accessToken: 'abc'))..languageCode = 'ur';
      await api.get('/student/dashboard');
      expect(adapter.requests.single.headers['Authorization'], 'Bearer abc');
      expect(adapter.requests.single.headers['Accept-Language'], 'ur');
    });

    test('401 → refreshes the token once → repeats the request', () async {
      final tokens = MemoryTokenStore(accessToken: 'old', refreshToken: 'r1');
      final adapter = FakeAdapter((r) {
        if (r.path == ApiConstants.refresh) {
          return (200, ok({'tokens': {'accessToken': 'new', 'refreshToken': 'r2'}}));
        }
        return r.headers['Authorization'] == 'Bearer new' ? (200, ok({'fine': true})) : (401, err('expired', code: 'TOKEN_EXPIRED'));
      });
      final res = await fakeApi(adapter, tokens: tokens).get('/teacher/dashboard');
      expect(res.map['fine'], isTrue);
      expect(tokens.accessToken, 'new');
      expect(tokens.refreshToken, 'r2');
      expect(adapter.to(ApiConstants.refresh).single.data, {'refreshToken': 'r1'});
      expect(adapter.to('/teacher/dashboard'), hasLength(2));
    });

    test('rejected refresh token ends the session', () async {
      final tokens = MemoryTokenStore(accessToken: 'old', refreshToken: 'dead');
      var expired = 0;
      final adapter = FakeAdapter((r) => (401, err('nope')));
      final api = fakeApi(adapter, tokens: tokens)..onSessionExpired = () => expired++;
      await expectLater(api.get('/parent/dashboard'), throwsA(isA<ApiException>().having((e) => e.statusCode, 'status', 401)));
      expect(expired, 1);
      expect(tokens.accessToken, isNull);
    });

    test('a wrong password (401 on login) never triggers a refresh', () async {
      final adapter = FakeAdapter((r) => (401, err('Invalid ID or password')));
      final api = fakeApi(adapter, tokens: MemoryTokenStore(accessToken: 'a', refreshToken: 'b'));
      await expectLater(api.post(ApiConstants.login, body: {}), throwsA(isA<ApiException>()));
      expect(adapter.to(ApiConstants.refresh), isEmpty);
    });

    test('validation details and network errors become readable messages', () async {
      final adapter = FakeAdapter((r) => (400, {
            'success': false,
            'message': 'Validation failed',
            'error': {
              'code': 'VALIDATION_ERROR',
              'details': [
                {'path': 'content', 'message': 'Please write your question'}
              ]
            }
          }));
      final api = fakeApi(adapter);
      await expectLater(
        api.post('/qa/questions', body: {}),
        throwsA(isA<ApiException>()
            .having((e) => e.message, 'message', 'Please write your question')
            .having((e) => e.code, 'code', 'VALIDATION_ERROR')),
      );
      adapter.handler = FakeAdapter.offline;
      await expectLater(api.get('/x'), throwsA(isA<ApiException>().having((e) => e.isNetwork, 'isNetwork', isTrue)));
    });

    test('a refused form says which field is wrong, not only "Validation failed"', () async {
      Map<String, dynamic> refused(Map<String, dynamic> details) => {
            'success': false,
            'message': 'Validation failed',
            'error': {'code': 'VALIDATION_ERROR', 'details': details}
          };
      final adapter = FakeAdapter((r) => (400, refused({'maxStorageMb': ['Required']})));
      final api = fakeApi(adapter);
      await expectLater(api.post('/super-admin/plans', body: {}), throwsA(isA<ApiException>().having((e) => e.message, 'message', 'Max storage mb: Required')));
      adapter.handler = (r) => (400, refused({'root': ['Write an answer or attach at least one file']}));
      await expectLater(api.post('/homework/1/submit', body: {}), throwsA(isA<ApiException>().having((e) => e.message, 'message', 'Write an answer or attach at least one file')));
      adapter.handler = (r) => (400, refused({'items.0.quantity': ['Too big']}));
      await expectLater(api.post('/canteen/orders', body: {}), throwsA(isA<ApiException>().having((e) => e.message, 'message', 'Quantity: Too big')));
      adapter.handler = (r) => (400, refused({'guardianPhone': ['Enter a valid Pakistani mobile number, e.g. 03001234567']}));
      await expectLater(api.post('/school-admin/students', body: {}),
          throwsA(isA<ApiException>().having((e) => e.message, 'message', 'Enter a valid Pakistani mobile number, e.g. 03001234567')));
      expect(fieldWords('root'), '');
      expect(fieldWords('startTime'), 'Start time');
    });
  });

  group('DataRepo (offline mode)', () {
    late FakeAdapter adapter;
    late MemoryStore store;
    late DataRepo repo;

    setUp(() {
      adapter = FakeAdapter((r) => (200, ok({'attendance': 91}, meta: {'totalPages': 4})));
      store = MemoryStore();
      repo = DataRepo(api: fakeApi(adapter), store: store, userId: 'u-1');
    });

    test('caches a good answer and serves it when offline', () async {
      final fresh = await repo.fetch('/student/dashboard');
      expect(fresh.fromCache, isFalse);
      expect(fresh.totalPages, 4);

      adapter.handler = FakeAdapter.offline;
      final cached = await repo.fetch('/student/dashboard');
      expect(cached.fromCache, isTrue);
      expect(cached.map['attendance'], 91);
      expect(cached.savedAt, isNotNull);
    });

    test('offline with nothing saved → network error', () async {
      adapter.handler = FakeAdapter.offline;
      await expectLater(repo.fetch('/never/seen'), throwsA(isA<ApiException>()));
    });

    test('cache is separated per user and per query', () async {
      await repo.fetch('/student/homework', query: {'status': 'pending'});
      expect(repo.peek('/student/homework', query: {'status': 'pending'}), isNotNull);
      expect(repo.peek('/student/homework', query: {'status': 'graded'}), isNull);
      final other = DataRepo(api: fakeApi(adapter), store: store, userId: 'u-2');
      expect(other.peek('/student/homework', query: {'status': 'pending'}), isNull);
    });

    test('server errors are not hidden behind old data', () async {
      await repo.fetch('/student/dashboard');
      adapter.handler = (r) => (403, err('Forbidden'));
      await expectLater(repo.fetch('/student/dashboard'), throwsA(isA<ApiException>().having((e) => e.statusCode, 's', 403)));
    });

    test('queueable writes wait offline and are sent on reconnect, in order', () async {
      adapter.handler = FakeAdapter.offline;
      final sent = await repo.write('POST', ApiConstants.attendanceMark, body: {'classId': 'c1'}, queueable: true);
      expect(sent, isFalse);
      await repo.write('POST', ApiConstants.qaQuestions, body: {'content': 'Why?'}, queueable: true);
      expect(repo.pendingWrites, hasLength(2));
      expect(await repo.flushQueue(), 0); // still offline: nothing lost
      expect(repo.pendingWrites, hasLength(2));

      adapter.requests.clear();
      adapter.handler = (r) => (201, ok({}));
      expect(await repo.flushQueue(), 2);
      expect(adapter.requests.map((r) => r.path), [ApiConstants.attendanceMark, ApiConstants.qaQuestions]);
      expect(adapter.requests.first.data, {'classId': 'c1'});
      expect(repo.pendingWrites, isEmpty);
    });

    test('non-queueable writes fail loudly when offline', () async {
      adapter.handler = FakeAdapter.offline;
      await expectLater(repo.write('POST', '/fee/records/1/payments', body: {}), throwsA(isA<ApiException>()));
      expect(repo.pendingWrites, isEmpty);
    });

    test('two flushes at once send each queued write only once (W5 review)', () async {
      adapter.handler = FakeAdapter.offline;
      await repo.write('POST', ApiConstants.attendanceMark, body: {'classId': 'c1'}, queueable: true);
      adapter.requests.clear();
      adapter.handler = (r) async {
        await Future<void>.delayed(const Duration(milliseconds: 20));
        return (201, ok({}));
      };
      // Back online + app resumed fire together.
      final results = await Future.wait([repo.flushQueue(), repo.flushQueue()]);
      expect(results, [1, 1]);
      expect(adapter.to(ApiConstants.attendanceMark), hasLength(1));
      expect(repo.pendingWrites, isEmpty);
    });

    test('a temporary server problem keeps the write queued (W5 review)', () async {
      adapter.handler = FakeAdapter.offline;
      await repo.write('POST', ApiConstants.attendanceMark, body: {}, queueable: true);
      adapter.handler = (r) => (503, err('Service unavailable'));
      expect(await repo.flushQueue(), 0);
      expect(repo.pendingWrites, hasLength(1));
      adapter.handler = (r) => (201, ok({}));
      expect(await repo.flushQueue(), 1);
      expect(repo.pendingWrites, isEmpty);
    });

    test('a write the server rejects is dropped from the queue', () async {
      adapter.handler = FakeAdapter.offline;
      await repo.write('POST', ApiConstants.attendanceMark, body: {}, queueable: true);
      adapter.handler = (r) => (400, err('Attendance for this day can no longer be changed'));
      expect(await repo.flushQueue(), 0);
      expect(repo.pendingWrites, isEmpty);
    });
  });
}
