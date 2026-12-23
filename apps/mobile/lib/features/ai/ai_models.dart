/// AI help + plans (wave 4): response readers, error kinds and shared data providers.
/// Prices, quotas and model names always come from the API — nothing is hardcoded.
library;

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/repo.dart';
import '../../models/user.dart';
import '../auth/auth_controller.dart';

const tiers = ['FREE', 'BASIC', 'STANDARD', 'PREMIUM'];
const premiumFeatures = ['AI_TEACHER', 'AI_STUDENT_VERIFY', 'SMS', 'ONLINE_CLASSES'];

/// What went wrong with an AI / billing call, in words a teacher or parent understands.
enum AiProblemKind { notInPlan, studentNotSubscribed, quota, tooFast, unavailable, blocked, other }

class AiProblem {
  const AiProblem(this.kind, {this.resetsAt, this.message = ''});
  final AiProblemKind kind;
  final DateTime? resetsAt;
  final String message;

  factory AiProblem.from(Object e) {
    if (e is! ApiException) return const AiProblem(AiProblemKind.other);
    final resets = jDate(e.details, ['resetsAt']);
    switch (e.code) {
      case 'FEATURE_NOT_IN_PLAN':
        return const AiProblem(AiProblemKind.notInPlan);
      case 'STUDENT_AI_NOT_SUBSCRIBED':
        return const AiProblem(AiProblemKind.studentNotSubscribed);
      case 'AI_QUOTA_EXCEEDED':
        return AiProblem(AiProblemKind.quota, resetsAt: resets);
      case 'AI_RATE_LIMITED':
      case 'RATE_LIMITED':
      case 'RATE_LIMIT_EXCEEDED':
        return const AiProblem(AiProblemKind.tooFast);
      case 'AI_PROVIDER_UNAVAILABLE':
        return const AiProblem(AiProblemKind.unavailable);
      case 'AI_CONTENT_BLOCKED':
        return const AiProblem(AiProblemKind.blocked);
    }
    return switch (e.statusCode) {
      402 => const AiProblem(AiProblemKind.notInPlan),
      429 => AiProblem(AiProblemKind.quota, resetsAt: resets),
      503 => const AiProblem(AiProblemKind.unavailable),
      422 => const AiProblem(AiProblemKind.blocked),
      _ => AiProblem(AiProblemKind.other, message: e.message),
    };
  }
}

class Entitlements {
  const Entitlements({required this.tier, required this.features, this.studentAiActive, this.studentAiRemaining = 0});
  final String tier;
  final Map<String, bool> features;

  /// Students only: null when the API did not say.
  final bool? studentAiActive;
  final int studentAiRemaining;

  bool has(String feature) => features[feature] ?? false;

  factory Entitlements.fromJson(Json j) {
    final f = j['features'];
    final features = <String, bool>{
      for (final k in premiumFeatures) k: f is List ? f.contains(k) : jBool(f, [k]),
    };
    final sa = j['studentAi'];
    return Entitlements(
      tier: tiers.contains(jStr(j, ['tier'])) ? jStr(j, ['tier']) : 'FREE',
      features: features,
      studentAiActive: sa is Map ? jBool(sa, ['active']) : null,
      studentAiRemaining: jInt(sa, ['remaining']),
    );
  }
}

class InstitutionPlan {
  const InstitutionPlan(
      {required this.tier, required this.priceMonthly, required this.features, required this.modelLabel, required this.monthlyRequests});
  final String tier;
  final num priceMonthly;
  final List<String> features;
  final String modelLabel;
  final int monthlyRequests;
}

class Plans {
  const Plans({required this.institution, required this.studentPrice, required this.studentChecks, required this.studentEnabled});
  final List<InstitutionPlan> institution;
  final num studentPrice;
  final int studentChecks;
  final bool studentEnabled;

  factory Plans.fromJson(Json j) {
    final list = jList(j['institution'])
        .map((p) => InstitutionPlan(
              tier: jStr(p, ['tier'], 'FREE'),
              priceMonthly: jNum(p, ['priceMonthly']) ?? 0,
              features: [for (final f in (p['features'] is List ? p['features'] as List : const [])) '$f'],
              modelLabel: jStr(p, ['ai.modelLabel']),
              monthlyRequests: jInt(p, ['ai.monthlyRequests']),
            ))
        .toList()
      ..sort((a, b) => tiers.indexOf(a.tier).compareTo(tiers.indexOf(b.tier)));
    return Plans(
      institution: list,
      studentPrice: jNum(j, ['student.priceMonthly']) ?? 0,
      studentChecks: jInt(j, ['student.monthlyVerifications']),
      studentEnabled: jAt(j, 'student.enabled') != false,
    );
  }
}

class VerifyResult {
  const VerifyResult(
      {required this.verdict,
      required this.explanation,
      required this.keyPoints,
      required this.disclaimer,
      required this.remaining,
      this.createdAt});
  final String verdict;
  final String explanation;
  final List<String> keyPoints;
  final String disclaimer;
  final int remaining;
  final DateTime? createdAt;

  factory VerifyResult.fromJson(Json j) {
    final v = jStr(j, ['verdict']).toUpperCase();
    final points = j['keyPoints'];
    return VerifyResult(
      // Unknown verdicts never read as "wrong": the teacher takes another look.
      verdict: v == 'CORRECT' || v == 'PARTIALLY_CORRECT' ? v : 'NEEDS_REVIEW',
      explanation: jStr(j, ['explanation']),
      keyPoints: [
        for (final p in (points is List ? points : const []))
          if ('$p'.trim().isNotEmpty) '$p'
      ],
      disclaimer: jStr(j, ['disclaimer']),
      remaining: jInt(j, ['remaining']),
      createdAt: jDate(j, ['createdAt']),
    );
  }
}

/// True when the teacher used AI to help write the stored answer.
bool isAiAssisted(Json q) => jBool(q, ['aiAssisted', 'answerAiAssisted']);

/// The school's entitlements (null for super admins / signed-out). Errors read as "unknown" (null).
final entitlementsProvider = FutureProvider.autoDispose<Entitlements?>((ref) async {
  final user = ref.watch(currentUserProvider);
  if (user == null || user.role == UserRole.superAdmin) return null;
  try {
    final c = await ref.read(repoProvider).fetch(ApiConstants.billingEntitlements);
    return Entitlements.fromJson(asJson(c.data));
  } catch (_) {
    return null;
  }
});

final plansProvider = FutureProvider.autoDispose<Plans>((ref) async {
  final c = await ref.read(repoProvider).fetch(ApiConstants.billingPlans);
  return Plans.fromJson(asJson(c.data));
});
