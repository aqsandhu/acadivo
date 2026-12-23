// Live test of the wave-4 AI + billing flows against a running, seeded Acadivo API (mock AI
// provider, mock payment gateway). Skipped unless ACADIVO_LIVE_API is set, e.g.
//   ACADIVO_LIVE_API=http://localhost:5110/api/v1 flutter test test/live_ai_test.dart
// Every write goes through lib/services/app_actions.dart and every read through the same
// parsers the screens use, so a wrong path, payload or field name fails here.
@Tags(['live'])
library;

import 'dart:io';

import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/core/api_client.dart';
import 'package:acadivo/core/json.dart';
import 'package:acadivo/core/storage.dart';
import 'package:acadivo/features/ai/ai_models.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/models/user.dart';
import 'package:acadivo/services/app_actions.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

final _base = Platform.environment['ACADIVO_LIVE_API'] ?? '';
final _password = Platform.environment['ACADIVO_DEMO_PASSWORD'] ?? 'Acadivo@123';
final _sessions = <String, (ApiClient, AppUser)>{};

Future<(ApiClient, AppUser)> signIn(String id) async {
  final cached = _sessions[id];
  if (cached != null) return cached;
  final tokens = MemoryTokenStore();
  final api = ApiClient(tokens: tokens, dio: Dio(BaseOptions(baseUrl: _base, receiveTimeout: const Duration(seconds: 90))));
  final o = await AuthController(api: api, tokens: tokens, store: MemoryStore()).login(id, _password);
  expect(o, isA<LoginSuccess>(), reason: 'login $id');
  return _sessions[id] = (api, (o as LoginSuccess).user);
}

Future<T> act<T>(String what, Future<T> Function() run) async {
  try {
    return await run();
  } on ApiException catch (e) {
    fail('$what → ${e.statusCode} ${e.code}: ${e.message} ${e.details ?? ''}');
  }
}

void main() {
  final skip = _base.isEmpty ? 'set ACADIVO_LIVE_API to run' : null;
  final stamp = DateTime.now().millisecondsSinceEpoch;

  test('plans and entitlements parse; prices come from the API', () async {
    final (api, _) = await signIn('PRN-LHR001-0001');
    final plans = Plans.fromJson((await api.get(ApiConstants.billingPlans)).map);
    expect(plans.institution.map((p) => p.tier), ['FREE', 'BASIC', 'STANDARD', 'PREMIUM']);
    expect(plans.institution.first.priceMonthly, 0);
    expect(plans.institution.last.priceMonthly, greaterThan(0));
    expect(plans.institution.last.modelLabel, isNotEmpty);
    expect(plans.studentPrice, greaterThan(0));
    final ent = Entitlements.fromJson((await api.get(ApiConstants.billingEntitlements)).map);
    expect(ent.features.keys, containsAll(premiumFeatures));
    final sub = (await api.get(ApiConstants.billingSubscription)).map;
    expect(jAt(sub, 'aiUsage.limit'), isNotNull);
  }, skip: skip);

  test('write · teacher AI: generate + refine, then send with aiAssisted (badge for the student)', () async {
    final (sApi, _) = await signIn('STD-LHR001-0001');
    final teachers = (await sApi.get(ApiConstants.qaTeachers)).list(const ['teachers']);
    final t = teachers.first;
    final text = 'Why do leaves change colour? ($stamp)';
    await act('ask', () => AppActions(api: sApi).askQuestion(teacherId: jId(t), content: text));
    final (tApi, _) = await signIn(jStr(t, ['uniqueId', 'user.uniqueId']));
    final open = (await tApi.get(ApiConstants.qaQuestions, query: {'status': 'OPEN', 'limit': 50})).list(const ['questions']);
    final q = open.firstWhere((x) => jStr(x, ['content']) == text, orElse: () => fail('teacher does not see the question'));
    final actions = AppActions(api: tApi);
    final gen = await act('generate', () => actions.aiDraft(jId(q), mode: 'generate'));
    expect(jStr(gen, ['text']), isNotEmpty);
    expect(jInt(gen, ['usage.limit']), greaterThan(0));
    final ref = await act('refine', () => actions.aiDraft(jId(q), mode: 'refine', draft: 'leaves lose chlorophyll'));
    expect(jStr(ref, ['mode']), 'refine');
    await act('answer', () => actions.answerQuestion(jId(q), '${jStr(ref, ['text'])} (checked)', aiAssisted: true));
    final mine = (await sApi.get(ApiConstants.qaQuestions, query: {'limit': 50})).list(const ['questions']);
    final answered = mine.firstWhere((x) => jId(x) == jId(q));
    expect(isAiAssisted(answered), isTrue);
  }, skip: skip);

  test('write · student AI: not subscribed → mock checkout → verify → history', () async {
    final (api, _) = await signIn('STD-KHI001-0001');
    final actions = AppActions(api: api);
    // Ask + get an answer first.
    final teachers = (await api.get(ApiConstants.qaTeachers)).list(const ['teachers']);
    final text = 'What is gravity? ($stamp)';
    await act('ask', () => actions.askQuestion(teacherId: jId(teachers.first), content: text));
    final (tApi, _) = await signIn(jStr(teachers.first, ['uniqueId', 'user.uniqueId']));
    final open = (await tApi.get(ApiConstants.qaQuestions, query: {'status': 'OPEN', 'limit': 50})).list(const ['questions']);
    final q = open.firstWhere((x) => jStr(x, ['content']) == text);
    await act('answer', () => AppActions(api: tApi).answerQuestion(jId(q), 'Gravity pulls things towards the Earth.'));

    final status = (await api.get(ApiConstants.studentAi)).map;
    if (!jBool(status, ['active'])) {
      try {
        await actions.aiVerify(jId(q));
        fail('verify should need the student plan');
      } on ApiException catch (e) {
        expect(AiProblem.from(e).kind, AiProblemKind.studentNotSubscribed);
      }
      final c = await act('checkout', () => actions.startStudentAiCheckout());
      expect(jStr(c, ['checkoutUrl']), contains('/payments/mock/'));
      final done = await act('confirm', () => actions.confirmBillingPayment(jStr(c, ['paymentId'])));
      expect(jStr(done, ['status']), 'COMPLETED');
    }
    final r = VerifyResult.fromJson(await act('verify', () => actions.aiVerify(jId(q))));
    expect(['CORRECT', 'PARTIALLY_CORRECT', 'NEEDS_REVIEW'], contains(r.verdict));
    expect(r.explanation, isNotEmpty);
    expect(r.disclaimer, isNotEmpty);
    final history = (await api.get(ApiConstants.aiStudentVerifications(jId(q)))).list();
    expect(history, isNotEmpty);
  }, skip: skip);

  test('write · parent buys the student plan for a child (checkout starts)', () async {
    final (api, _) = await signIn('PRT-KHI001-0002');
    final children = (await api.get(ApiConstants.parentChildren)).list(const ['children']);
    final child = jId(children.first);
    final s = (await api.get(ApiConstants.studentAi, query: {'studentId': child})).map;
    expect(jNum(s, ['priceMonthly']), greaterThan(0));
    final c = await act('checkout', () => AppActions(api: api).startStudentAiCheckout(studentId: child));
    expect(jStr(c, ['paymentId']), isNotEmpty);
  }, skip: skip);

  test('write · principal: plan checkout (mock), then cancel at period end', () async {
    final (api, _) = await signIn('PRN-KHI001-0001');
    final actions = AppActions(api: api);
    final c = await act('checkout', () => actions.startPlanCheckout('BASIC'));
    final done = await act('confirm', () => actions.confirmBillingPayment(jStr(c, ['paymentId'])));
    expect(jStr(done, ['kind']), 'INSTITUTION');
    final cancelled = await act('cancel', () => actions.cancelPlan());
    expect(jBool(cancelled, ['cancelAtPeriodEnd']), isTrue);
    final sub = (await api.get(ApiConstants.billingSubscription)).map;
    expect(jBool(sub, ['cancelAtPeriodEnd']), isTrue);
  }, skip: skip);

  test('write · super admin: AI settings save (the same patch the screen sends) + usage', () async {
    final (api, _) = await signIn('SA-0001');
    final before = (await api.get(ApiConstants.superAiSettings)).map;
    final basic = asJson(jAt(before, 'tiers.BASIC'));
    final patch = {
      'premiumFeatures': before['premiumFeatures'],
      'teacherAiEnabled': before['teacherAiEnabled'],
      'providersEnabled': before['providersEnabled'],
      'tiers': {
        'BASIC': {
          'provider': basic['provider'],
          'model': basic['model'],
          'label': basic['label'],
          'monthlyRequests': jInt(basic, ['monthlyRequests']) + 1,
          'features': basic['features'],
        },
      },
      'student': {
        'enabled': jBool(before, ['student.enabled'], true),
        'provider': jStr(before, ['student.provider']),
        'priceMonthly': jNum(before, ['student.priceMonthly']),
        'dailySoftLimit': jInt(before, ['student.dailySoftLimit']),
        'dailyHardCap': jInt(before, ['student.dailyHardCap']),
      },
    };
    final after = await act('save', () => AppActions(api: api).saveAiSettings(patch));
    expect(jInt(after, ['tiers.BASIC.monthlyRequests']), jInt(basic, ['monthlyRequests']) + 1);
    await act(
        'restore',
        () => AppActions(api: api).saveAiSettings({
              'tiers': {
                'BASIC': {
                  'monthlyRequests': jInt(basic, ['monthlyRequests'])
                }
              }
            }));
    final usage = (await api.get(ApiConstants.superAiUsage)).map;
    expect(usage['totals'], isNotNull);
  }, skip: skip);
}
