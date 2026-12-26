/// Light "today" cards on the student / teacher / parent dashboards:
///  - the next online class (premium: hidden when the school's plan has no online classes)
///  - today's canteen order (parents)
///  - the school van while a trip is running (parents / students)
/// Each card appears only when it has something to say, so the dashboard stays light. These
/// are "right now" facts, so they are never served from the offline cache; joining a class
/// always goes through the online-classes screen, which asks the API for a fresh link.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../canteen/canteen_screens.dart' show pkDay;
import '../common/widgets.dart';
import 'features.dart';

class TodayCards extends ConsumerStatefulWidget {
  const TodayCards({super.key, required this.features, required this.role, this.studentId});

  /// The dashboard's features: a card opens the matching one ('live-classes', 'canteen', 'transport').
  final List<Feature> features;

  /// 'STUDENT', 'TEACHER' or 'PARENT'.
  final String role;

  /// Parent: the selected child.
  final String? studentId;

  @override
  ConsumerState<TodayCards> createState() => _TodayCardsState();
}

class _TodayCardsState extends ConsumerState<TodayCards> {
  Json? _live;
  List<Json> _orders = const [];
  List<Json> _vans = const [];

  bool get _parent => widget.role == 'PARENT';

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(TodayCards old) {
    super.didUpdateWidget(old);
    if (old.studentId != widget.studentId) _load();
  }

  Future<dynamic> _get(String path, [Map<String, dynamic>? query]) async {
    try {
      return (await ref.read(apiProvider).get(path, query: query)).data;
    } catch (_) {
      return null; // feature off (402 / 403), offline …: simply no card
    }
  }

  Future<void> _load() async {
    final kid = _parent ? widget.studentId : null;
    final results = await Future.wait([
      _get(ApiConstants.liveClasses, {'when': 'upcoming', 'limit': 1, 'studentId': kid}),
      _parent ? _get(ApiConstants.canteenOrders, {'date': pkDay(), 'studentId': kid, 'limit': 10}) : Future.value(null),
      widget.role == 'TEACHER' ? Future.value(null) : _get(ApiConstants.transportMy),
    ]);
    if (!mounted) return;
    setState(() {
      final live = jList(results[0], const ['items']);
      _live = live.isEmpty ? null : live.first;
      _orders = jList(results[1], const ['items']).where((o) => jStr(o, ['status']) != 'CANCELLED').toList();
      _vans = jList(results[2])
          .where((r) => jStr(r, ['activeTrip.status']) == 'ACTIVE' && (kid == null || jStr(r, ['studentId']) == kid))
          .toList();
    });
  }

  void _open(String id) {
    for (final f in widget.features) {
      if (f.id == id) return f.open(context);
    }
  }

  Widget _card({required Key key, required String title, required Widget body, required String feature, String? action}) {
    final t = Theme.of(context);
    final st = featureStyle(feature);
    final tone = context.area(st.area);
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: AppCard(
        key: key,
        color: action == null ? null : tone.soft,
        onTap: () => _open(feature),
        padding: const EdgeInsetsDirectional.fromSTEB(14, 10, 10, 10),
        child: Row(children: [
          AreaIcon(st.area, st.icon, size: 44),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title, style: t.textTheme.bodySmall),
              body,
            ]),
          ),
          if (action == null)
            const Chevron()
          else
            // "Happening now": the way in looks like a button.
            Container(
              constraints: const BoxConstraints(minHeight: 40),
              alignment: Alignment.center,
              padding: const EdgeInsets.symmetric(horizontal: 16),
              decoration: BoxDecoration(color: tone.solid, borderRadius: BorderRadius.circular(20)),
              child: Text(action, style: t.textTheme.labelLarge?.copyWith(color: tone.on)),
            ),
        ]),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final liveAt = jDate(_live, ['startAt'])?.toLocal();
    final cards = <Widget>[
      if (_live != null)
        _card(
          key: const Key('today-live-class'),
          title: context.tr('Next online class'),
          feature: 'live-classes',
          action: jStr(_live, ['status']) == 'LIVE' ? context.tr('Join') : null,
          // Title on one line, the date and time on the next: in Urdu a mixed line
          // ("27 دسمبر … 4:00 PM 2026") would be reordered and fall apart.
          body: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(jStr(_live, ['title']),
                textDirection: textDirectionOf(jStr(_live, ['title'])), textAlign: appStart(context),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: writtenStyle(context, t.textTheme.titleSmall, jStr(_live, ['title']))),
            if (jStr(_live, ['status']) == 'LIVE')
              StatusChip(context.tr('Live now'), tone: Tone.bad, icon: Icons.sensors_rounded)
            else
              // "Starts in 20 minutes" / "Tomorrow, 4:00 PM": one sentence with the time isolated,
              // so the Urdu order is always day → time.
              Text(context.startsInWords(liveAt),
                  key: const Key('today-live-when'),
                  style: t.textTheme.bodySmall?.copyWith(color: context.area(Area.teal).text, fontWeight: FontWeight.w600)),
          ]),
        ),
      if (_orders.isNotEmpty)
        _card(
          key: const Key('today-canteen'),
          title: context.tr("Today's lunch order"),
          feature: 'canteen',
          body: Text(
            _orders.map((o) => '${ltrIsolate(jStr(o, ['orderNumber']))} · ${context.tr(statusLabel(jStr(o, ['status'])))}').join('\n'),
            style: t.textTheme.titleSmall,
          ),
        ),
      if (_vans.isNotEmpty)
        _card(
          key: const Key('today-van'),
          title: context.tr('School van on the way'),
          feature: 'transport',
          action: context.tr('See'),
          body: Text(
            _vans.map((r) {
              final eta = jInt(r, ['activeTrip.eta.etaSeconds']);
              return [
                if (_parent || _vans.length > 1) jStr(r, ['studentName']),
                if (eta > 0) context.tr('About {n} min to your stop', {'n': (eta / 60).ceil()}),
              ].where((e) => e.isNotEmpty).dots(context.isUrdu);
            }).where((e) => e.isNotEmpty).join('\n').ifEmpty(context.tr('On a trip now')),
            style: t.textTheme.titleSmall,
          ),
        ),
    ];
    if (cards.isEmpty) return const SizedBox.shrink();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      SectionTitle(context.tr('Today')),
      ...cards,
    ]);
  }
}

extension on String {
  String ifEmpty(String other) => isEmpty ? other : this;
}
