import 'dart:async';

import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/features/ai/ai_models.dart';
import 'package:acadivo/features/ai/ai_widgets.dart';
import 'package:acadivo/features/ai/billing_screens.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/features/common/widgets.dart';
import 'package:acadivo/features/qa/qa_screens.dart';
import 'package:acadivo/core/api_client.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers.dart';

/// Signs a user in (through the real controller) before showing [child].
class _SignedIn extends ConsumerStatefulWidget {
  const _SignedIn({required this.child});
  final Widget child;
  @override
  ConsumerState<_SignedIn> createState() => _SignedInState();
}

class _SignedInState extends ConsumerState<_SignedIn> {
  @override
  void initState() {
    super.initState();
    Future.microtask(() => ref.read(authProvider.notifier).login('X', 'Secret123'));
  }

  @override
  Widget build(BuildContext context) => ref.watch(authProvider).isSignedIn ? widget.child : const SizedBox.shrink();
}

Map<String, dynamic> _ent({bool teacherAi = true, bool studentAi = true, bool? subscribed}) => {
      'tier': 'BASIC',
      'features': {'AI_TEACHER': teacherAi, 'AI_STUDENT_VERIFY': studentAi, 'SMS': true, 'ONLINE_CLASSES': false},
      if (subscribed != null)
        'studentAi': {'active': subscribed, 'usedToday': subscribed ? 5 : 0, 'dailyLimit': 20, 'remaining': subscribed ? 15 : 0, 'renewsAt': null},
    };

typedef _Route = (int, Object?) Function(RequestOptions r);

FakeAdapter _adapter(String role, Map<String, _Route> routes) => FakeAdapter((r) {
      if (r.path == ApiConstants.login) return (200, ok(loginPayload(role)));
      final h = routes['${r.method} ${r.path}'];
      if (h != null) return h(r);
      return (200, ok(<String, dynamic>{}));
    });

/// Answer box + the teacher's AI panel, like the answer sheet.
class _AnswerBox extends StatefulWidget {
  const _AnswerBox();
  @override
  State<_AnswerBox> createState() => _AnswerBoxState();
}

class _AnswerBoxState extends State<_AnswerBox> {
  final ctrl = TextEditingController();
  bool used = false;
  @override
  Widget build(BuildContext context) => Scaffold(
        body: ListView(padding: const EdgeInsets.all(16), children: [
          TextField(key: const Key('answer'), controller: ctrl),
          Text('used:$used'),
          TeacherAiPanel(questionId: 'q1', controller: ctrl, onAiUsed: (v) => setState(() => used = v)),
        ]),
      );
}

/// Lets the fake HTTP calls finish even when nothing on screen animates.
Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 10; i++) {
    await tester.pump(const Duration(milliseconds: 50));
  }
  await tester.pumpAndSettle();
}

Future<void> _tall(WidgetTester tester) async {
  tester.view.physicalSize = const Size(1080, 4200);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
}

void main() {
  test('error codes become plain-language problems', () {
    AiProblem p(int status, String code, [Object? details]) =>
        AiProblem.from(ApiException('x', statusCode: status, code: code, details: details));
    expect(p(402, 'FEATURE_NOT_IN_PLAN').kind, AiProblemKind.notInPlan);
    expect(p(402, 'STUDENT_AI_NOT_SUBSCRIBED').kind, AiProblemKind.studentNotSubscribed);
    final q = p(429, 'AI_QUOTA_EXCEEDED', {'resetsAt': '2027-01-01T00:00:00.000Z'});
    expect(q.kind, AiProblemKind.quota);
    expect(q.resetsAt!.isAtSameMomentAs(DateTime.utc(2027)), isTrue);
    // The student plan's 429 is its daily safety cap (details carry dailyLimit).
    final cap = p(429, 'AI_QUOTA_EXCEEDED', {'resetsAt': '2027-01-01T19:00:00.000Z', 'limit': 200, 'dailyLimit': 20});
    expect(cap.kind, AiProblemKind.dailyCap);
    final v = VerifyResult.fromJson({'verdict': 'CORRECT', 'usedToday': 21, 'dailyLimit': 20, 'onFallbackModel': true, 'cached': true});
    expect([v.today.usedToday, v.today.dailyLimit, v.today.onFallbackModel, v.cached], [21, 20, true, true]);
    // An older answer without onFallbackModel: derived from the count.
    expect(StudentAiDaily.fromJson({'usedToday': 20, 'dailyLimit': 20}).onFallbackModel, isTrue);
    expect(Entitlements.fromJson({'tier': 'FREE', 'features': {}, 'studentAi': {'active': true, 'usedToday': 3, 'dailyLimit': 20}}).studentAiToday.usedToday, 3);
    expect(p(429, 'AI_RATE_LIMITED').kind, AiProblemKind.tooFast);
    expect(p(503, 'AI_PROVIDER_UNAVAILABLE').kind, AiProblemKind.unavailable);
    expect(p(422, 'AI_CONTENT_BLOCKED').kind, AiProblemKind.blocked);
    expect(VerifyResult.fromJson({'verdict': 'WRONG'}).verdict, 'NEEDS_REVIEW');
    final plans = Plans.fromJson({
      'institution': [
        {
          'tier': 'PREMIUM',
          'priceMonthly': 14999,
          'features': ['AI_TEACHER'],
          'ai': {'modelLabel': 'Premium AI', 'monthlyRequests': 900}
        },
        {
          'tier': 'FREE',
          'priceMonthly': 0,
          'features': [],
          'ai': {'modelLabel': null, 'monthlyRequests': 0}
        },
      ],
      'student': {'priceMonthly': 199, 'dailyLimit': 20, 'fallbackAfterLimit': true, 'enabled': true},
    });
    expect(plans.studentDailyLimit, 20);
    expect(plans.institution.map((e) => e.tier), ['FREE', 'PREMIUM']);
    expect(plans.institution.last.features, ['AI_TEACHER']);
    expect(plans.studentPrice, 199);
  });

  testWidgets('teacher: AI writes into the answer box (nothing is sent) and can be undone', (tester) async {
    await _tall(tester);
    final adapter = _adapter('TEACHER', {
      'GET ${ApiConstants.billingEntitlements}': (_) => (200, ok(_ent())),
      'POST ${ApiConstants.aiTeacherDraft('q1')}': (r) => (
            200,
            ok({
              'text': 'AI answer about photosynthesis',
              'mode': (r.data as Map)['mode'],
              'tier': 'BASIC',
              'modelLabel': 'Basic AI',
              'usage': {'requestsUsed': 3, 'limit': 1000}
            })
          ),
    });
    await tester.pumpWidget(testApp(const _SignedIn(child: _AnswerBox()), adapter: adapter));
    await _settle(tester);

    expect(find.text('AI can make mistakes — please check before sending.'), findsOneWidget);
    expect(tester.widget<OutlinedButton>(find.byKey(const Key('ai-refine'))).onPressed, isNull);

    await tester.tap(find.byKey(const Key('ai-generate')));
    await _settle(tester);
    expect(find.text('AI answer about photosynthesis'), findsOneWidget);
    expect(find.text('used:true'), findsOneWidget);
    expect(find.text('3 of 1000 AI requests used this month'), findsOneWidget);
    expect(adapter.requests.where((r) => r.path.startsWith('/qa/')), isEmpty);

    await tester.tap(find.byKey(const Key('ai-undo')));
    await _settle(tester);
    expect(find.text('AI answer about photosynthesis'), findsNothing);
    expect(find.text('used:false'), findsOneWidget);

    // Refine sends the teacher's own words.
    await tester.enterText(find.byKey(const Key('answer')), 'plants make food');
    await _settle(tester);
    await tester.tap(find.byKey(const Key('ai-refine')));
    await _settle(tester);
    final sent = adapter.to(ApiConstants.aiTeacherDraft('q1')).last.data as Map;
    expect(sent['mode'], 'refine');
    expect(sent['draft'], 'plants make food');
  });

  testWidgets('teacher: free plan shows the upsell (no buy button for teachers)', (tester) async {
    await _tall(tester);
    final adapter = _adapter('TEACHER', {'GET ${ApiConstants.billingEntitlements}': (_) => (200, ok(_ent(teacherAi: false)))});
    await tester.pumpWidget(testApp(const _SignedIn(child: _AnswerBox()), adapter: adapter));
    await _settle(tester);
    expect(find.byKey(const Key('ai-upsell')), findsOneWidget);
    expect(find.byKey(const Key('ai-generate')), findsNothing);
    expect(find.text('See plans'), findsNothing);
  });

  testWidgets('teacher: quota (429) says when it resets; busy (503) offers a retry', (tester) async {
    await _tall(tester);
    var n = 0;
    final adapter = _adapter('TEACHER', {
      'GET ${ApiConstants.billingEntitlements}': (_) => (200, ok(_ent())),
      'POST ${ApiConstants.aiTeacherDraft('q1')}': (_) => ++n == 1
          ? (
              429,
              {
                'success': false,
                'message': 'Used up',
                'error': {
                  'code': 'AI_QUOTA_EXCEEDED',
                  'details': {'resetsAt': '2027-01-15T12:00:00.000Z'}
                }
              }
            )
          : (503, err('busy', code: 'AI_PROVIDER_UNAVAILABLE')),
    });
    await tester.pumpWidget(testApp(const _SignedIn(child: _AnswerBox()), adapter: adapter));
    await _settle(tester);
    await tester.tap(find.byKey(const Key('ai-generate')));
    await _settle(tester);
    expect(find.byKey(const Key('ai-problem-quota')), findsOneWidget);
    expect(find.textContaining('It resets on'), findsOneWidget);
    await tester.tap(find.byKey(const Key('ai-generate')));
    await _settle(tester);
    expect(find.byKey(const Key('ai-problem-unavailable')), findsOneWidget);
    expect(find.text('Try again'), findsOneWidget);
  });

  testWidgets('teacher panel speaks Urdu', (tester) async {
    await _tall(tester);
    final adapter = _adapter('TEACHER', {'GET ${ApiConstants.billingEntitlements}': (_) => (200, ok(_ent()))});
    await tester.pumpWidget(testApp(const _SignedIn(child: _AnswerBox()), adapter: adapter, locale: const Locale('ur')));
    await _settle(tester);
    expect(find.text('پورا جواب اے آئی سے لکھوائیں'), findsOneWidget);
    expect(find.text('میرا جواب اے آئی سے بہتر کروائیں'), findsOneWidget);
  });

  testWidgets("student: AI check shows verdict, explanation and today's checks; AI-assisted badge shows", (tester) async {
    await _tall(tester);
    final adapter = _adapter('STUDENT', {
      'GET ${ApiConstants.billingEntitlements}': (_) => (200, ok(_ent(subscribed: true))),
      'POST ${ApiConstants.aiStudentVerify('q7')}': (_) => (
            200,
            ok({
              'verdict': 'PARTIALLY_CORRECT',
              'explanation': 'Mostly right.',
              'keyPoints': ['Sunlight', 'Chlorophyll'],
              'disclaimer': 'AI can be wrong.',
              'usedToday': 16,
              'dailyLimit': 20,
              'onFallbackModel': false,
              'remaining': 4
            })
          ),
    });
    final q = {'id': 'q7', 'content': 'How do plants eat?', 'answer': 'They make food.', 'status': 'ANSWERED', 'aiAssisted': true};
    await tester
        .pumpWidget(testApp(_SignedIn(child: Scaffold(body: ListView(children: [QuestionCard(q: q, studentAi: true)]))), adapter: adapter));
    await _settle(tester);
    expect(find.byKey(const Key('ai-assisted-badge')), findsOneWidget);
    await tester.tap(find.byKey(const Key('ai-check')));
    await _settle(tester);
    expect(find.byKey(const Key('verdict-PARTIALLY_CORRECT')), findsOneWidget);
    expect(find.text('Partly correct'), findsOneWidget);
    expect(find.text('Mostly right.'), findsOneWidget);
    expect(find.text('Chlorophyll'), findsOneWidget);
    expect(find.text('16 of 20 today — after that answers continue with a simpler AI model'), findsOneWidget);
    expect(find.textContaining('month'), findsNothing);
    expect(find.byKey(const Key('ai-fallback-badge')), findsNothing);
  });

  testWidgets('student: after the daily limit a simpler model answers (not blocked); Urdu wording', (tester) async {
    await _tall(tester);
    final adapter = _adapter('STUDENT', {
      'GET ${ApiConstants.billingEntitlements}': (_) => (200, ok(_ent(subscribed: true))),
      'POST ${ApiConstants.aiStudentVerify('q8')}': (_) => (
            200,
            ok({
              'verdict': 'CORRECT',
              'explanation': 'Right.',
              'keyPoints': ['One'],
              'disclaimer': 'AI can be wrong.',
              'usedToday': 21,
              'dailyLimit': 20,
              'onFallbackModel': true,
              'remaining': 0
            })
          ),
    });
    final q = {'id': 'q8', 'content': 'What is 2+2?', 'answer': '4', 'status': 'ANSWERED'};
    await tester.pumpWidget(testApp(_SignedIn(child: Scaffold(body: ListView(children: [QuestionCard(q: q, studentAi: true)]))),
        adapter: adapter, locale: const Locale('ur')));
    await _settle(tester);
    await tester.tap(find.byKey(const Key('ai-check')));
    await _settle(tester);
    expect(find.byKey(const Key('ai-fallback-badge')), findsOneWidget);
    expect(find.text('سادہ اے آئی ماڈل'), findsOneWidget);
    expect(find.text('آج 21 جانچیں — آج کی 20 پوری ہو گئیں، اس لیے رات بارہ بجے تک جواب ایک سادہ اے آئی ماڈل سے آئیں گے'), findsOneWidget);
  });

  testWidgets('student: the daily safety cap (429) says checks start again after midnight', (tester) async {
    await _tall(tester);
    final adapter = _adapter('STUDENT', {
      'GET ${ApiConstants.billingEntitlements}': (_) => (200, ok(_ent(subscribed: true))),
      'POST ${ApiConstants.aiStudentVerify('q9')}': (_) => (
            429,
            {
              'success': false,
              'message': 'Used up',
              'error': {
                'code': 'AI_QUOTA_EXCEEDED',
                'details': {'resetsAt': '2027-01-01T19:00:00.000Z', 'limit': 200, 'dailyLimit': 20}
              }
            }
          ),
    });
    final q = {'id': 'q9', 'content': 'What is 3+3?', 'answer': '6', 'status': 'ANSWERED'};
    await tester
        .pumpWidget(testApp(_SignedIn(child: Scaffold(body: ListView(children: [QuestionCard(q: q, studentAi: true)]))), adapter: adapter));
    await _settle(tester);
    await tester.tap(find.byKey(const Key('ai-check')));
    await _settle(tester);
    expect(find.byKey(const Key('ai-problem-dailyCap')), findsOneWidget);
    expect(find.text("You have used today's AI checks. You can check again after midnight."), findsOneWidget);
  });

  testWidgets('student: not subscribed → plan card with API price → test checkout activates', (tester) async {
    await _tall(tester);
    var active = false;
    final adapter = _adapter('STUDENT', {
      'GET ${ApiConstants.billingEntitlements}': (_) => (200, ok(_ent(subscribed: active))),
      'GET ${ApiConstants.studentAi}': (_) => (
            200,
            ok({
              'active': active,
              'remaining': active ? 25 : 0,
              'renewsAt': active ? '2027-01-22T00:00:00.000Z' : null,
              'priceMonthly': 249,
              'usedToday': 0,
              'dailyLimit': 25,
              'onFallbackModel': false,
              'fallbackAfterLimit': true,
              'enabled': true
            })
          ),
      'POST ${ApiConstants.studentAiCheckout}': (_) =>
          (200, ok({'paymentId': 'pay-1', 'checkoutUrl': 'http://localhost:3000/payments/mock/MOCK-1?ref=pay-1'})),
      'POST ${ApiConstants.billingConfirm('pay-1')}': (_) {
        active = true;
        return (200, ok({'paymentId': 'pay-1', 'status': 'COMPLETED'}));
      },
    });
    await tester.pumpWidget(
        testApp(const _SignedIn(child: Scaffold(body: SingleChildScrollView(child: StudentAiCheck(questionId: 'q7')))), adapter: adapter));
    await _settle(tester);
    await tester.tap(find.byKey(const Key('ai-check')));
    await _settle(tester);
    expect(adapter.to(ApiConstants.aiStudentVerify('q7')), isEmpty);
    expect(find.byKey(const Key('student-ai-plan')), findsOneWidget);
    expect(findPlain('Rs 249 / month'), findsOneWidget);
    expect(find.text('25 AI checks a day — after that answers continue with a simpler AI model'), findsOneWidget);

    await tester.tap(find.byKey(const Key('student-ai-subscribe')));
    // The Subscribe button keeps spinning while the payment sheet is open: pump, don't settle.
    for (var i = 0; i < 20; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }
    expect(find.text('Test payment'), findsOneWidget);
    await tester.tap(find.byKey(const Key('mock-pay')));
    await _settle(tester);
    expect((adapter.to(ApiConstants.billingConfirm('pay-1')).single.data as Map)['success'], true);
    expect(find.byKey(const Key('student-ai-active')), findsOneWidget);
    expect(find.byKey(const Key('student-ai-today')), findsOneWidget);
    expect(find.textContaining('0 of 25 today — after that answers continue with a simpler AI model · renews'), findsOneWidget);
  });

  testWidgets('student: an expired checkout (409 PAYMENT_EXPIRED) starts a fresh one and then activates', (tester) async {
    await _tall(tester);
    var active = false;
    var checkouts = 0;
    final adapter = _adapter('STUDENT', {
      'GET ${ApiConstants.studentAi}': (_) => (200, ok({'active': active, 'remaining': active ? 20 : 0, 'priceMonthly': 199, 'usedToday': 0, 'dailyLimit': 20, 'enabled': true})),
      'POST ${ApiConstants.studentAiCheckout}': (_) {
        checkouts++;
        return (200, ok({'paymentId': 'pay-$checkouts', 'checkoutUrl': 'http://localhost:3000/payments/mock/M-$checkouts?ref=pay-$checkouts'}));
      },
      'POST ${ApiConstants.billingConfirm('pay-1')}': (_) =>
          (409, {'success': false, 'message': 'This checkout has expired. Please start the payment again.', 'error': {'code': 'PAYMENT_EXPIRED'}}),
      'POST ${ApiConstants.billingConfirm('pay-2')}': (_) {
        active = true;
        return (200, ok({'paymentId': 'pay-2', 'status': 'COMPLETED'}));
      },
    });
    await tester.pumpWidget(testApp(const _SignedIn(child: Scaffold(body: SingleChildScrollView(child: StudentAiPlanCard()))), adapter: adapter));
    await _settle(tester);
    await tester.tap(find.byKey(const Key('student-ai-subscribe')));
    for (var i = 0; i < 20; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }
    await tester.tap(find.byKey(const Key('mock-pay')));
    for (var i = 0; i < 20; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }
    expect(find.text('This checkout has expired. Please start the payment again.'), findsOneWidget);
    await tester.tap(find.text('Start the payment again'));
    for (var i = 0; i < 20; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }
    expect(checkouts, 2);
    await tester.tap(find.byKey(const Key('mock-pay')));
    await _settle(tester);
    expect(adapter.to(ApiConstants.billingConfirm('pay-2')), hasLength(1));
    expect(find.byKey(const Key('student-ai-active')), findsOneWidget);
  });

  testWidgets('parent: a child who has left (400 STUDENT_NOT_ACTIVE) — the buy button goes, the reason shows', (tester) async {
    await _tall(tester);
    final adapter = _adapter('PARENT', {
      'GET ${ApiConstants.studentAi}': (_) => (200, ok({'active': false, 'remaining': 0, 'priceMonthly': 199, 'usedToday': 0, 'dailyLimit': 20, 'enabled': true})),
      'POST ${ApiConstants.studentAiCheckout}': (_) =>
          (400, {'success': false, 'message': 'The Student AI plan is only for current students', 'error': {'code': 'STUDENT_NOT_ACTIVE'}}),
    });
    await tester.pumpWidget(testApp(
        const _SignedIn(child: Scaffold(body: SingleChildScrollView(child: StudentAiPlanCard(studentId: 's9', childName: 'Ali')))),
        adapter: adapter,
        locale: const Locale('ur')));
    await _settle(tester);
    await tester.tap(find.byKey(const Key('student-ai-subscribe')));
    await _settle(tester);
    expect(find.byKey(const Key('student-ai-subscribe')), findsNothing);
    expect(find.text('اسٹوڈنٹ اے آئی پلان صرف موجودہ طلبہ کے لیے ہے۔'), findsOneWidget);
  });

  testWidgets('student: hidden when the school plan has no student AI', (tester) async {
    await _tall(tester);
    final adapter = _adapter('STUDENT', {'GET ${ApiConstants.billingEntitlements}': (_) => (200, ok(_ent(studentAi: false)))});
    await tester.pumpWidget(testApp(const _SignedIn(child: Scaffold(body: StudentAiCheck(questionId: 'q7'))), adapter: adapter));
    await _settle(tester);
    expect(find.byKey(const Key('ai-check')), findsNothing);
  });

  testWidgets('principal: Plan & billing shows free use, usage and API prices', (tester) async {
    await _tall(tester);
    final adapter = _adapter('PRINCIPAL', {
      'GET ${ApiConstants.billingSubscription}': (_) => (
            200,
            ok({
              'tier': 'BASIC',
              'status': 'ACTIVE',
              'renewsAt': '2027-01-22T00:00:00.000Z',
              'cancelAtPeriodEnd': false,
              'aiUsage': {'requests': 200, 'limit': 800, 'tokens': 9000, 'resetsAt': '2027-01-01T00:00:00.000Z'},
              'history': <Object>[],
              'payments': [
                {'id': 'bp1', 'tier': 'BASIC', 'amount': 3111, 'status': 'COMPLETED', 'createdAt': '2026-12-22T00:00:00.000Z'}
              ],
            })
          ),
      'GET ${ApiConstants.billingPlans}': (_) => (
            200,
            ok({
              'institution': [
                {
                  'tier': 'FREE',
                  'priceMonthly': 0,
                  'features': [],
                  'ai': {'modelLabel': null, 'monthlyRequests': 0}
                },
                {
                  'tier': 'BASIC',
                  'priceMonthly': 3111,
                  'features': ['AI_TEACHER'],
                  'ai': {'modelLabel': 'Basic AI', 'monthlyRequests': 800}
                },
                {
                  'tier': 'PREMIUM',
                  'priceMonthly': 15333,
                  'features': ['AI_TEACHER', 'SMS'],
                  'ai': {'modelLabel': 'Premium AI', 'monthlyRequests': 4000}
                },
              ],
              'student': {'priceMonthly': 199, 'dailyLimit': 20, 'fallbackAfterLimit': true, 'enabled': true},
            })
          ),
    });
    await tester.pumpWidget(testApp(const _SignedIn(child: PlanBillingScreen()), adapter: adapter));
    await _settle(tester);
    expect(find.byKey(const Key('free-banner')), findsOneWidget);
    expect(find.text('Normal use of Acadivo is free'), findsOneWidget);
    expect(find.text('200 of 800 requests'), findsOneWidget);
    await tester.scrollUntilVisible(find.byKey(const Key('plan-PREMIUM')), 300);
    expect(findPlain('Rs 15,333 / month'), findsOneWidget);
    expect(find.text('Premium AI'), findsOneWidget);
    expect(find.byKey(const Key('choose-PREMIUM')), findsOneWidget);
    expect(find.byKey(const Key('choose-BASIC')), findsNothing); // current plan
  });

  testWidgets('Plan & billing: while the plan list is still loading, or fails, the rest of the page shows', (tester) async {
    await _tall(tester);
    final plans = Completer<Plans>();
    final adapter = _adapter('PRINCIPAL', {
      'GET ${ApiConstants.billingSubscription}': (_) => (
            200,
            ok({'tier': 'FREE', 'status': 'ACTIVE', 'history': <Object>[], 'payments': <Object>[]})
          ),
    });
    await tester.pumpWidget(testApp(const _SignedIn(child: PlanBillingScreen()),
        adapter: adapter, overrides: [plansProvider.overrideWith((ref) => plans.future)]));
    await _settle(tester);
    expect(tester.takeException(), isNull);
    expect(find.byKey(const Key('free-banner')), findsOneWidget);
    expect(find.byType(SkeletonList), findsOneWidget);

    plans.completeError(Exception('no answer'));
    await _settle(tester);
    expect(tester.takeException(), isNull);
    expect(find.byType(ErrorState), findsOneWidget);
  });

  testWidgets('super admin: daily limit, safety cap and fallback model are edited and saved (no monthly count)', (tester) async {
    await _tall(tester);
    final settings = {
      'premiumFeatures': ['AI_TEACHER', 'AI_STUDENT_VERIFY', 'SMS', 'ONLINE_CLASSES'],
      'teacherAiEnabled': true,
      'providersEnabled': {'MOCK': true, 'DEEPSEEK': true, 'GROQ': true},
      'tiers': {
        for (final t in ['BASIC', 'STANDARD', 'PREMIUM'])
          t: {'provider': 'DEEPSEEK', 'model': 'deepseek-chat', 'label': '$t AI', 'monthlyRequests': 1000, 'features': ['AI_TEACHER']},
      },
      'student': {
        'enabled': true,
        'priceMonthly': 199,
        'provider': 'DEEPSEEK',
        'model': 'deepseek-chat',
        'label': 'Student AI',
        'dailySoftLimit': 20,
        'dailyHardCap': 200,
        'fallbackProvider': 'DEEPSEEK',
        'fallbackModel': 'deepseek-chat',
      },
      'mode': 'mock',
      'providers': [
        {'id': 'MOCK', 'label': 'Test', 'configured': true},
        {'id': 'DEEPSEEK', 'label': 'DeepSeek', 'configured': true},
        {'id': 'GROQ', 'label': 'Groq', 'configured': true},
      ],
    };
    final adapter = _adapter('SUPER_ADMIN', {
      'GET ${ApiConstants.superAiSettings}': (_) => (200, ok(settings)),
      'PUT ${ApiConstants.superAiSettings}': (_) => (200, ok(settings)),
    });
    await tester.pumpWidget(testApp(const _SignedIn(child: SuperAiSettingsScreen()), adapter: adapter));
    await _settle(tester);
    expect(find.text('Checks a month'), findsNothing);
    final daily = find.byKey(const Key('ai-student-daily'));
    await tester.dragUntilVisible(daily, find.byType(ListView).first, const Offset(0, -300));
    expect(tester.widget<TextField>(daily).controller!.text, '20');
    await tester.dragUntilVisible(find.byKey(const Key('ai-student-cap')), find.byType(ListView).first, const Offset(0, -300));
    expect(tester.widget<TextField>(find.byKey(const Key('ai-student-cap'))).controller!.text, '200');

    // A cap below the daily limit is refused before anything is sent.
    await tester.enterText(daily, '250');
    await tester.ensureVisible(find.byKey(const Key('ai-settings-save')));
    await tester.tap(find.byKey(const Key('ai-settings-save')));
    await tester.pump();
    expect(find.text('The safety cap must be at least the daily limit.'), findsOneWidget);
    expect(adapter.to(ApiConstants.superAiSettings).where((r) => r.method == 'PUT'), isEmpty);

    await tester.enterText(daily, '25');
    await tester.enterText(find.byKey(const Key('ai-student-cap')), '150');
    await tester.enterText(find.byKey(const Key('ai-student-fallback-model')), 'llama-small-1');
    await tester.ensureVisible(find.byKey(const Key('ai-settings-save')));
    await tester.tap(find.byKey(const Key('ai-settings-save')));
    await _settle(tester);
    final put = adapter.to(ApiConstants.superAiSettings).where((r) => r.method == 'PUT').single;
    final student = (put.data as Map)['student'] as Map;
    expect(student['dailySoftLimit'], 25);
    expect(student['dailyHardCap'], 150);
    expect(student['fallbackProvider'], 'DEEPSEEK');
    expect(student['fallbackModel'], 'llama-small-1');
    expect(student.containsKey('monthlyVerifications'), isFalse);
  });
}
