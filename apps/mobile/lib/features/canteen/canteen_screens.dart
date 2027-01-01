/// Canteen / lunch orders (Phase 2, free).
///  - Families (parent for a child, student for self): wallet, online top-up,
///    daily limit (parent), order lunch for today (before the cutoff) or the
///    coming days, cancel before preparation (refund to the wallet).
///  - Canteen counter (principal, administration, canteen managers): the day's
///    orders by item, move orders preparing → ready → collected, cash top-ups.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart' show DateFormat;

import '../../constants/api_constants.dart';
import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../core/repo.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../common/resource.dart';
import '../common/widgets.dart';

/// yyyy-MM-dd of a day in Pakistan time (UTC+5).
String pkDay([int offset = 0]) => fmtApiDate(DateTime.now().toUtc().add(Duration(hours: 5, days: offset)));

String dishName(BuildContext context, Json item) {
  final ur = jStr(item, ['nameUr']);
  return context.lang == 'ur' && ur.isNotEmpty ? ur : jStr(item, ['nameEn']);
}

Tone orderTone(String s) => switch (s) {
      'READY' => Tone.good,
      'PREPARING' => Tone.warn,
      'CANCELLED' => Tone.bad,
      'COLLECTED' => Tone.neutral,
      _ => Tone.info,
    };

/// A simple picture for a dish, guessed from its English name (rice bowl, drink, sandwich …).
IconData dishIcon(Json item) {
  final n = '${jStr(item, ['nameEn'])} ${jStr(item, ['category'])}'.toLowerCase();
  bool has(List<String> words) => words.any(n.contains);
  if (has(['juice', 'water', 'lassi', 'milk', 'shake', 'drink', 'cola', 'sharbat'])) return Icons.local_drink_rounded;
  if (has(['tea', 'chai', 'coffee'])) return Icons.emoji_food_beverage_rounded;
  if (has(['biryani', 'rice', 'pulao', 'daal', 'dal', 'chawal', 'qorma', 'korma', 'karahi', 'curry', 'haleem', 'nihari'])) return Icons.rice_bowl_rounded;
  if (has(['burger', 'shawarma'])) return Icons.lunch_dining_rounded;
  if (has(['sandwich', 'roti', 'naan', 'paratha', 'bread', 'bun'])) return Icons.bakery_dining_rounded;
  if (has(['pizza'])) return Icons.local_pizza_rounded;
  if (has(['noodle', 'soup', 'pasta', 'chowmein'])) return Icons.ramen_dining_rounded;
  if (has(['ice cream', 'icecream', 'kulfi'])) return Icons.icecream_rounded;
  if (has(['cake', 'biscuit', 'cookie', 'sweet', 'halwa', 'kheer'])) return Icons.cake_rounded;
  if (has(['egg', 'omelette'])) return Icons.egg_alt_rounded;
  if (has(['fruit', 'apple', 'banana', 'salad', 'chaat'])) return Icons.eco_rounded;
  if (has(['samosa', 'roll', 'pakora', 'fries', 'chips', 'nugget', 'kabab', 'kebab', 'tikka'])) return Icons.fastfood_rounded;
  return Icons.restaurant_rounded;
}

/// "Today", "Tomorrow" or the weekday of a `yyyy-MM-dd` day.
/// A day that can be ordered for: ordering is open and the menu has at least one dish.
bool canOrderOn(Json menu) => jBool(menu, ['orderingOpen']) && jList(menu['items']).isNotEmpty;

/// Rupees already ordered per day (`yyyy-MM-dd`), cancelled orders left out.
Map<String, num> orderedPerDay(List<Json> orders) {
  final out = <String, num>{};
  for (final o in orders) {
    if (jStr(o, ['status']).toUpperCase() == 'CANCELLED') continue;
    final raw = jStr(o, ['forDate', 'date']);
    if (raw.length < 10) continue;
    final day = raw.substring(0, 10);
    out[day] = (out[day] ?? 0) + (jNum(o, ['total', 'totalAmount']) ?? 0);
  }
  return out;
}

String _dayChip(BuildContext context, int offset) {
  if (offset == 0) return context.tr('Today');
  if (offset == 1) return context.tr('Tomorrow');
  final d = DateTime.parse(pkDay(offset));
  return '${DateFormat('EEE', context.isUrdu ? 'ur' : 'en').format(d)} ${ltrIsolate('${d.day}')}';
}

class _OrderCard extends StatelessWidget {
  const _OrderCard({required this.order, this.actions = const []});
  final Json order;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final o = order;
    final who = [jStr(o, ['student.name']), context.cls(jStr(o, ['className']))].where((x) => x.isNotEmpty).dots(context.isUrdu);
    final items = jList(o['items']);
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: AppCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            AreaIcon.soft(Area.clay, items.isEmpty ? Icons.restaurant_rounded : dishIcon(items.first), size: 44),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(context.dayWords(jDate(o, ['forDate'])), style: t.textTheme.titleSmall),
                if (who.isNotEmpty) Text(who, style: t.textTheme.bodySmall),
                Text(ltrIsolate(jStr(o, ['orderNumber'])), style: t.textTheme.labelSmall),
              ]),
            ),
            StatusChip(jStr(o, ['status']), tone: orderTone(jStr(o, ['status']))),
          ]),
          const SizedBox(height: 10),
          for (final i in items)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 2),
              child: Row(children: [
                Text('${jInt(i, ['quantity'])} ×', textDirection: TextDirection.ltr, style: t.textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w700)),
                const SizedBox(width: 8),
                Expanded(child: Text(dishName(context, i), style: t.textTheme.bodyMedium)),
              ]),
            ),
          const Divider(height: 18),
          Row(children: [
            Expanded(child: Text(context.tr('Total'), style: t.textTheme.bodyMedium?.copyWith(color: t.colorScheme.onSurfaceVariant))),
            Text(fmtMoney(jNum(o, ['total'])), textDirection: TextDirection.ltr, style: t.textTheme.titleSmall),
          ]),
          if (actions.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 10), child: Wrap(spacing: 8, runSpacing: 8, children: actions)),
        ]),
      ),
    );
  }
}

/// Wallet + order lunch + my orders for one student.
class CanteenFamilyScreen extends StatelessWidget {
  const CanteenFamilyScreen({super.key, required this.studentId, this.isStudent = false, this.childName = ''});
  final String studentId;
  final bool isStudent;
  final String childName;

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AreaAppBar(
          title: Text(context.dot([context.tr('Canteen'), childName])),
          bottom: TabBar(tabs: [Tab(text: context.tr('Order lunch')), Tab(text: context.tr('My orders'))]),
        ),
        body: TabBarView(children: [
          _OrderLunchView(studentId: studentId, isStudent: isStudent),
          _FamilyOrdersView(studentId: studentId),
        ]),
      ),
    );
  }
}

class _OrderLunchView extends ConsumerStatefulWidget {
  const _OrderLunchView({required this.studentId, required this.isStudent});
  final String studentId;
  final bool isStudent;

  @override
  ConsumerState<_OrderLunchView> createState() => _OrderLunchViewState();
}

class _OrderLunchViewState extends ConsumerState<_OrderLunchView> {
  String _day = pkDay();
  final Map<String, int> _cart = {};
  final _wallet = GlobalKey<_WalletHeaderState>();
  bool _busy = false;

  /// The person chose a day themselves: the screen stops looking for a better one.
  bool _dayPicked = false;

  /// What is already ordered per day (`yyyy-MM-dd` → rupees), for the line beside the limit.
  Map<String, num> _ordered = const {};

  @override
  void initState() {
    super.initState();
    _openOnFirstOpenDay();
    _loadOrdered();
  }

  /// Never open on a closed day: jump to the first day of this week that still takes orders
  /// and has something on its menu (today after the cut-off, a Sunday … are skipped).
  Future<void> _openOnFirstOpenDay() async {
    final repo = ref.read(repoProvider);
    for (var i = 0; i < 7; i++) {
      try {
        final d = await repo.fetch(ApiConstants.canteenMenu, query: {'date': pkDay(i)});
        if (!mounted || _dayPicked) return;
        if (canOrderOn(d.map)) {
          if (_day != pkDay(i)) setState(() => _day = pkDay(i));
          return;
        }
      } catch (_) {
        return; // offline or an error: stay on today, the page shows what it has
      }
    }
  }

  Future<void> _loadOrdered() async {
    try {
      final d = await ref.read(repoProvider).fetch(ApiConstants.canteenOrders, query: {'studentId': widget.studentId, 'limit': 50}, cache: false);
      if (mounted) setState(() => _ordered = orderedPerDay(d.list()));
    } catch (_) {/* the line is simply not shown */}
  }

  Future<void> _place(Map<String, Json> byId) async {
    setState(() => _busy = true);
    final count = _cart.values.fold<int>(0, (a, n) => a + n);
    final total = _cart.entries.fold<num>(0, (a, e) => a + (jNum(byId[e.key], ['price']) ?? 0) * e.value);
    final day = _day;
    final ok = await guard(
        context,
        () => ref.read(actionsProvider).placeLunchOrder(
              studentId: widget.isStudent ? null : widget.studentId,
              forDate: day,
              items: _cart,
            ));
    if (!mounted) return;
    setState(() {
      _busy = false;
      if (ok) _cart.clear();
    });
    if (!ok) return;
    await Future.wait([_wallet.currentState?.reload() ?? Future<void>.value(), _loadOrdered()]);
    if (!mounted) return;
    final balance = jNum(_wallet.currentState?._w, ['balance']);
    // Says what was ordered, for which day and what is left in the wallet.
    final seeOrders = await showSuccessSheet(
      context,
      title: context.tr('Order placed'),
      message: context.dot([
        '${count == 1 ? context.tr('1 item') : context.tr('{n} items', {'n': count})} (${ltrIsolate(fmtMoney(total))})',
        context.dayWords(DateTime.parse(day)),
        if (balance != null) context.tr('{amount} left in the wallet', {'amount': fmtMoney(balance)}),
      ]),
      nextLabel: context.tr('See my orders'),
      area: Area.clay,
    );
    if (seeOrders && mounted) DefaultTabController.maybeOf(context)?.animateTo(1);
  }

  void _change(String id, int by) {
    Haptics.tick();
    setState(() {
      final n = (_cart[id] ?? 0) + by;
      if (n <= 0) {
        _cart.remove(id);
      } else {
        _cart[id] = n;
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final clay = context.area(Area.clay);
    return ResourceView(
      path: ApiConstants.canteenMenu,
      query: {'date': _day},
      builder: (context, d, _) {
        final m = d.map;
        final items = jList(m['items']);
        final open = jBool(m, ['orderingOpen']);
        final byId = {for (final i in items) jId(i): i};
        final total = _cart.entries.fold<num>(0, (a, e) => a + (jNum(byId[e.key], ['price']) ?? 0) * e.value);
        final count = _cart.values.fold<int>(0, (a, n) => a + n);
        final balance = jNum(_wallet.currentState?._w, ['balance']);
        final short = balance != null && total > balance ? total - balance : 0;
        // "Already ordered Rs 270 · Rs 130 left for this day": why a dish may be refused.
        final limit = jNum(_wallet.currentState?._w, ['dailyLimit']);
        final spent = _ordered[_day] ?? (_day == pkDay() ? (jNum(_wallet.currentState?._w, ['todaySpent']) ?? 0) : 0);
        final spentWords = spent <= 0
            ? null
            : context.dot([
                context.tr('Already ordered for this day: {amount}', {'amount': fmtMoney(spent)}),
                if (limit != null) context.tr('{amount} left of the daily limit', {'amount': fmtMoney(limit - spent < 0 ? 0 : limit - spent)}),
              ]);
        final list = ListView(padding: kPagePadding, children: [
          _WalletHeader(key: _wallet, studentId: widget.studentId, canSetLimit: !widget.isStudent, onLoaded: () => setState(() {})),
          const SizedBox(height: 14),
          Text(context.tr('Lunch for which day?'), style: t.textTheme.labelLarge?.copyWith(color: s.onSurfaceVariant)),
          const SizedBox(height: 6),
          SizedBox(
            height: context.isUrdu ? 46 : 42,
            child: ListView(scrollDirection: Axis.horizontal, children: [
              for (var i = 0; i < 7; i++)
                Padding(
                  padding: const EdgeInsetsDirectional.only(end: 8),
                  child: ChoiceChip(
                    showCheckmark: false,
                    label: Text(_dayChip(context, i)),
                    selected: _day == pkDay(i),
                    onSelected: (_) => setState(() {
                      _dayPicked = true;
                      _day = pkDay(i);
                      _cart.clear();
                    }),
                  ),
                ),
            ]),
          ),
          const SizedBox(height: 12),
          HintStrip(
            open ? context.tr('Orders open until {time}', {'time': ltrIsolate(jStr(m, ['cutoff']))}) : context.tr('Ordering is closed for this day'),
            icon: open ? Icons.schedule_rounded : Icons.lock_clock_rounded,
            tone: open ? Tone.good : Tone.bad,
          ),
          if (spentWords != null) ...[
            const SizedBox(height: 8),
            HintStrip(spentWords, key: const Key('canteen-day-spent'), icon: Icons.receipt_long_rounded, area: Area.clay),
          ],
          const SizedBox(height: 12),
          if (items.isEmpty)
            FriendlyEmpty(compact: true, area: Area.clay, message: context.tr('Nothing on the menu for this day')),
          for (final i in items)
            Builder(builder: (context) {
              final id = jId(i);
              final qty = _cart[id] ?? 0;
              final remaining = i['remaining'] == null ? null : jInt(i, ['remaining']);
              final soldOut = remaining == 0;
              final canAdd = open && !soldOut && (remaining ?? 99) > qty && qty < 10;
              return Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: AppCard(
                  key: Key('dish-$id'),
                  color: qty > 0 ? Color.alphaBlend(clay.soft, AppTheme.cardColor(s)) : null,
                  padding: const EdgeInsetsDirectional.fromSTEB(12, 12, 10, 12),
                  child: Row(children: [
                    Opacity(opacity: soldOut ? 0.45 : 1, child: AreaIcon(Area.clay, dishIcon(i), size: 52, solid: qty > 0)),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(dishName(context, i), maxLines: 2, overflow: TextOverflow.ellipsis, style: t.textTheme.titleSmall),
                        Text(fmtMoney(jNum(i, ['price'])),
                            textDirection: TextDirection.ltr, style: t.textTheme.bodyMedium?.copyWith(color: clay.text, fontWeight: FontWeight.w700)),
                        if (remaining != null)
                          Text(
                            soldOut ? context.tr('Sold out') : context.tr('{n} left', {'n': remaining}),
                            style: t.textTheme.labelSmall?.copyWith(color: (soldOut ? Tone.bad : Tone.warn).color(s), fontWeight: FontWeight.w600),
                          ),
                      ]),
                    ),
                    const SizedBox(width: 6),
                    // − 2 +   (big round buttons; the minus appears once something is in the basket)
                    if (qty > 0) ...[
                      IconButton.outlined(
                        tooltip: context.tr('Remove one'),
                        style: IconButton.styleFrom(minimumSize: const Size(44, 44)),
                        onPressed: () => _change(id, -1),
                        icon: const Icon(Icons.remove_rounded),
                      ),
                      SizedBox(
                        width: 34,
                        child: Text('$qty',
                            key: Key('dish-qty-$id'),
                            textAlign: TextAlign.center,
                            textDirection: TextDirection.ltr,
                            style: TextStyle(fontFamily: AppTheme.headingFont, fontSize: 18, fontWeight: FontWeight.w600, color: s.onSurface)),
                      ),
                    ],
                    IconButton.filled(
                      key: Key('dish-add-$id'),
                      tooltip: context.tr('Add'),
                      style: IconButton.styleFrom(minimumSize: const Size(44, 44), backgroundColor: clay.solid, foregroundColor: clay.on),
                      onPressed: canAdd ? () => _change(id, 1) : null,
                      icon: const Icon(Icons.add_rounded),
                    ),
                  ]),
                ),
              );
            }),
        ]);
        if (total <= 0) return list;
        // Sticky order bar: the total and "Place order" stay in reach without scrolling.
        return Column(children: [
          Expanded(child: list),
          StickyBar(
            key: const Key('canteen-order-bar'),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              if (short > 0)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: HintStrip(context.tr('The wallet is {amount} short. Top up first.', {'amount': ltrIsolate(fmtMoney(short))}),
                      icon: Icons.account_balance_wallet_rounded, tone: Tone.warn),
                ),
              Row(children: [
                Expanded(
                  child: Semantics(
                    liveRegion: true,
                    child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(count == 1 ? context.tr('1 item') : context.tr('{n} items', {'n': count}), style: t.textTheme.labelMedium),
                      Text(
                        '${context.tr('Total')}: ${ltrIsolate(fmtMoney(total))}',
                        style: t.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ]),
                  ),
                ),
                const SizedBox(width: 12),
                Flexible(
                  child: BusyButton(
                    label: context.tr('Place order'),
                    icon: Icons.shopping_bag_rounded,
                    busy: _busy,
                    onPressed: open ? () => _place(byId) : null,
                  ),
                ),
              ]),
            ]),
          ),
        ]);
      },
    );
  }
}

/// The wallet as a card: the balance big, the daily limit in words, top-up and limit buttons.
class _WalletHeader extends ConsumerStatefulWidget {
  const _WalletHeader({super.key, required this.studentId, required this.canSetLimit, this.onLoaded});
  final String studentId;
  final bool canSetLimit;
  final VoidCallback? onLoaded;

  @override
  ConsumerState<_WalletHeader> createState() => _WalletHeaderState();
}

class _WalletHeaderState extends ConsumerState<_WalletHeader> {
  Json? _w;
  Object? _error;

  @override
  void initState() {
    super.initState();
    reload();
  }

  Future<void> reload() async {
    try {
      final r = await ref.read(apiProvider).get(ApiConstants.canteenWallet(widget.studentId));
      if (mounted) {
        setState(() {
          _w = asJson(r.data);
          _error = null;
        });
        widget.onLoaded?.call();
      }
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final w = _w;
    if (w == null) {
      return _error == null
          ? const Shimmer(child: SkeletonBox(height: 150, radius: 20))
          : HintStrip(errorText(context, _error!), icon: Icons.error_outline_rounded, tone: Tone.bad);
    }
    final low = jBool(w, ['lowBalance']);
    final tone = context.area(Area.clay);
    final dark = s.brightness == Brightness.dark;
    final on = dark ? s.onSurface : Colors.white;
    return Container(
      key: const Key('canteen-wallet'),
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(AppTheme.cardRadius),
        gradient: dark
            ? LinearGradient(colors: [Color.alphaBlend(tone.solid.withValues(alpha: 0.30), AppTheme.cardColor(s)), Color.alphaBlend(tone.solid.withValues(alpha: 0.16), AppTheme.cardColor(s))])
            : LinearGradient(
                begin: AlignmentDirectional.topStart,
                end: AlignmentDirectional.bottomEnd,
                colors: [Color.lerp(tone.solid, Colors.white, 0.12)!, Color.lerp(tone.solid, Colors.black, 0.12)!]),
        border: dark ? Border.all(color: s.outlineVariant) : null,
        boxShadow: dark ? null : [BoxShadow(color: tone.solid.withValues(alpha: 0.28), blurRadius: 16, offset: const Offset(0, 6))],
      ),
      child: Stack(children: [
        PositionedDirectional(
          end: -18,
          top: -22,
          child: Icon(Icons.account_balance_wallet_rounded, size: 120, color: on.withValues(alpha: 0.10)),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 12),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Expanded(child: Text(context.tr('Wallet balance'), style: t.textTheme.bodyMedium?.copyWith(color: on.withValues(alpha: 0.9)))),
              if (low)
                Container(
                  padding: EdgeInsets.symmetric(horizontal: 10, vertical: context.isUrdu ? 0 : 3),
                  decoration: BoxDecoration(color: AppTheme.marigold, borderRadius: BorderRadius.circular(999)),
                  child: Text(context.tr('Low balance'),
                      style: t.textTheme.labelSmall?.copyWith(color: const Color(0xFF3B2503), fontWeight: FontWeight.w700)),
                ),
            ]),
            Text(fmtMoney(jNum(w, ['balance'])),
                textDirection: TextDirection.ltr,
                style: TextStyle(fontFamily: AppTheme.headingFont, fontSize: 30, height: 1.25, fontWeight: FontWeight.w600, color: on)),
            Text(
              w['dailyLimit'] == null
                  ? context.tr('No daily limit')
                  : context.tr('Can spend up to {amount} a day', {'amount': ltrIsolate(fmtMoney(jNum(w, ['dailyLimit'])))}),
              key: const Key('canteen-limit-words'),
              style: t.textTheme.bodySmall?.copyWith(color: on.withValues(alpha: 0.9)),
            ),
            const SizedBox(height: 10),
            Row(children: [
              Expanded(
                child: FilledButton.icon(
                  style: FilledButton.styleFrom(
                      minimumSize: const Size(0, 44),
                      backgroundColor: dark ? tone.solid : Colors.white,
                      foregroundColor: dark ? tone.on : tone.text,
                      padding: const EdgeInsets.symmetric(horizontal: 10)),
                  icon: const Icon(Icons.add_card_rounded, size: 18),
                  label: FittedBox(fit: BoxFit.scaleDown, child: Text(context.tr('Top up online'), maxLines: 1)),
                  onPressed: () async {
                    if (await push<bool>(context, CanteenTopUpScreen(studentId: widget.studentId)) == true) reload();
                  },
                ),
              ),
              if (widget.canSetLimit) ...[
                const SizedBox(width: 8),
                Expanded(
                  child: OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(
                        minimumSize: const Size(0, 44),
                        foregroundColor: on,
                        backgroundColor: Colors.transparent,
                        side: BorderSide(color: on.withValues(alpha: 0.6)),
                        padding: const EdgeInsets.symmetric(horizontal: 10)),
                    icon: const Icon(Icons.tune_rounded, size: 18),
                    onPressed: () async {
                      if (await _editLimit(context, ref, widget.studentId, jNum(w, ['dailyLimit'])) == true) reload();
                    },
                    label: FittedBox(fit: BoxFit.scaleDown, child: Text(context.tr('Set limit'), maxLines: 1)),
                  ),
                ),
              ],
            ]),
          ]),
        ),
      ]),
    );
  }
}

Future<bool?> _editLimit(BuildContext context, WidgetRef ref, String studentId, num? current) async {
  final c = TextEditingController(text: current == null ? '' : '${current.toInt()}');
  final r = await showDialog<bool>(
    context: context,
    builder: (d) => AlertDialog(
      scrollable: true, // with the keyboard open little room is left
      title: Text(d.tr('Daily spend limit')),
      content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(d.tr('The most that can be spent at the canteen in one day.'), style: Theme.of(d).textTheme.bodyMedium),
        const SizedBox(height: 12),
        TextField(
          controller: c,
          keyboardType: TextInputType.number,
          decoration: InputDecoration(labelText: d.tr('Amount (Rs)'), hintText: d.tr('Leave empty for no limit')),
        ),
        const SizedBox(height: 10),
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final v in const [100, 200, 300, 500]) ActionChip(label: Text(fmtMoney(v), textDirection: TextDirection.ltr), onPressed: () => c.text = '$v'),
          ActionChip(label: Text(d.tr('No limit')), onPressed: () => c.clear()),
        ]),
      ]),
      actions: [
        TextButton(onPressed: () => Navigator.pop(d, false), child: Text(d.tr('Cancel'))),
        FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(88, 44)), 
          onPressed: () async {
            final v = num.tryParse(c.text.trim());
            final ok = await guard(d, () => ref.read(actionsProvider).setCanteenLimit(studentId, v));
            if (ok && d.mounted) Navigator.pop(d, true);
          },
          child: Text(d.tr('Save')),
        ),
      ],
    ),
  );
  // Not disposed here: the dialog still draws its text box while it fades out (disposing at once
  // threw "used after being disposed" on every save). It is freed with the dialog.
  return r;
}

/// Online top-up (JazzCash / Easypaisa / card). In test mode the payer confirms here.
class CanteenTopUpScreen extends ConsumerStatefulWidget {
  const CanteenTopUpScreen({super.key, required this.studentId});
  final String studentId;

  @override
  ConsumerState<CanteenTopUpScreen> createState() => _CanteenTopUpScreenState();
}

class _CanteenTopUpScreenState extends ConsumerState<CanteenTopUpScreen> {
  final _amount = TextEditingController(text: '500');
  String _method = 'JAZZCASH';
  Json? _session;
  bool _busy = false;

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  Future<void> _start() async {
    final amount = num.tryParse(_amount.text.trim()) ?? 0;
    if (amount < 50) return showToast(context, context.tr('Enter at least Rs 50'), error: true);
    setState(() => _busy = true);
    Json? s;
    await guard(context, () async => s = await ref.read(actionsProvider).startCanteenTopUp(widget.studentId, amount, _method));
    if (!mounted) return;
    setState(() {
      _busy = false;
      _session = s;
    });
  }

  Future<void> _confirm(bool success) async {
    setState(() => _busy = true);
    final ok = await guard(context, () => ref.read(actionsProvider).confirmCanteenTopUp(jStr(_session, ['transactionId']), success: success),
        success: success ? context.tr('Wallet topped up') : null);
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) Navigator.pop(context, success);
  }

  @override
  Widget build(BuildContext context) {
    final s = _session;
    final t = Theme.of(context);
    const methods = {'JAZZCASH': Icons.phone_android_rounded, 'EASYPAYSA': Icons.phone_iphone_rounded, 'CARD': Icons.credit_card_rounded};
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Top up online'))),
      bottomNavigationBar: s == null
          ? StickyBar(child: BusyButton(label: context.tr('Continue'), icon: Icons.arrow_forward_rounded, busy: _busy, onPressed: _start))
          : null,
      body: ListView(padding: kPagePadding, children: [
        if (s == null) ...[
          Text(context.tr('How much?'), style: t.textTheme.titleMedium),
          const SizedBox(height: 10),
          // The usual amounts are one tap; any other amount can be typed.
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final v in const [200, 500, 1000, 2000])
              ChoiceChip(
                showCheckmark: false,
                label: Text(fmtMoney(v), textDirection: TextDirection.ltr),
                selected: _amount.text.trim() == '$v',
                onSelected: (_) => setState(() => _amount.text = '$v'),
              ),
          ]),
          const SizedBox(height: 12),
          TextField(
              controller: _amount,
              keyboardType: TextInputType.number,
              onChanged: (_) => setState(() {}),
              decoration: InputDecoration(labelText: context.tr('Amount (Rs)'))),
          const SizedBox(height: 20),
          Text(context.tr('Pay with'), style: t.textTheme.titleMedium),
          const SizedBox(height: 10),
          for (final m in methods.entries)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: AppCard(
                key: Key('topup-${m.key}'),
                radius: 14,
                padding: EdgeInsets.zero,
                color: _method == m.key ? Color.alphaBlend(context.area(Area.marigold).soft, AppTheme.cardColor(t.colorScheme)) : null,
                onTap: () => setState(() => _method = m.key),
                child: ListRow(
                  title: context.tr(statusLabel(m.key)),
                  area: Area.marigold,
                  icon: m.value,
                  trailing: Icon(_method == m.key ? Icons.radio_button_checked_rounded : Icons.radio_button_off_rounded,
                      color: _method == m.key ? context.area(Area.marigold).solid : t.colorScheme.outline),
                ),
              ),
            ),
        ] else if (jBool(s, ['isTestMode'])) ...[
          HintStrip(context.tr('Test mode: no money moves. Confirm to add the amount.'), icon: Icons.science_rounded, tone: Tone.info),
          const SizedBox(height: 16),
          BusyButton(label: context.tr('Confirm payment'), icon: Icons.check_rounded, busy: _busy, onPressed: () => _confirm(true)),
          const SizedBox(height: 4),
          TextButton(onPressed: _busy ? null : () => _confirm(false), child: Text(context.tr('Cancel'))),
        ] else
          AppCard(child: SelectableText(jStr(s, ['instructions'], jStr(s, ['checkoutUrl'])))),
      ]),
    );
  }
}

class _FamilyOrdersView extends ConsumerWidget {
  const _FamilyOrdersView({required this.studentId});
  final String studentId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return ResourceView(
      path: ApiConstants.canteenOrders,
      query: {'studentId': studentId, 'limit': 50},
      builder: (context, d, reload) {
        final orders = d.list();
        return ListView(padding: kPagePadding, children: [
          if (orders.isEmpty)
            FriendlyEmpty(
              area: Area.clay,
              title: context.tr('No orders yet'),
              message: context.tr('Lunch you order will appear here, with its status.'),
              actionLabel: context.tr('Order lunch'),
              actionIcon: Icons.restaurant_rounded,
              onAction: () => DefaultTabController.maybeOf(context)?.animateTo(0),
            ),
          for (final o in orders)
            _OrderCard(order: o, actions: [
              if (jStr(o, ['status']) == 'PLACED')
                TextButton.icon(
                  style: TextButton.styleFrom(foregroundColor: Tone.bad.color(Theme.of(context).colorScheme), minimumSize: const Size(120, 44)),
                  icon: const Icon(Icons.cancel_outlined),
                  label: Text(context.tr('Cancel order')),
                  onPressed: () async {
                    if (!await confirm(context, context.tr('Cancel order'), message: context.tr('The amount goes back to the canteen wallet.'))) return;
                    if (!context.mounted) return;
                    var kitchenStarted = false;
                    final done = await guard(context, () async {
                      try {
                        await ref.read(actionsProvider).cancelLunchOrder(jId(o));
                      } on ApiException catch (e) {
                        // 409: the kitchen started this order a moment ago — show its new status.
                        kitchenStarted = e.statusCode == 409;
                        rethrow;
                      }
                    }, success: context.tr('Order cancelled'));
                    if (done || kitchenStarted) reload();
                  },
                ),
            ]),
        ]);
      },
    );
  }
}

/// Canteen counter: the day's orders grouped by dish, and each order's state.
class CanteenCounterScreen extends ConsumerStatefulWidget {
  const CanteenCounterScreen({super.key});

  @override
  ConsumerState<CanteenCounterScreen> createState() => _CanteenCounterScreenState();
}

class _CanteenCounterScreenState extends ConsumerState<CanteenCounterScreen> {
  bool? _canManage;

  @override
  void initState() {
    super.initState();
    () async {
      try {
        final r = await ref.read(apiProvider).get(ApiConstants.canteenAccess);
        if (mounted) setState(() => _canManage = jBool(r.data, ['canManage']));
      } catch (_) {
        if (mounted) setState(() => _canManage = false);
      }
    }();
  }

  @override
  Widget build(BuildContext context) {
    final manage = _canManage;
    if (manage == null) return Scaffold(appBar: AreaAppBar(title: Text(context.tr('Canteen'))), body: const SkeletonList());
    if (!manage) {
      return Scaffold(
        appBar: AreaAppBar(title: Text(context.tr('Canteen'))),
        body: FriendlyEmpty(area: Area.clay, message: context.tr('The canteen counter is run by the administration and the canteen managers they choose.')),
      );
    }
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AreaAppBar(
          title: Text(context.tr('Canteen')),
          bottom: TabBar(tabs: [Tab(text: context.tr('Orders')), Tab(text: context.tr('Wallets'))]),
        ),
        body: const TabBarView(children: [_CounterOrdersView(), _CounterWalletsView()]),
      ),
    );
  }
}

class _CounterOrdersView extends ConsumerWidget {
  const _CounterOrdersView();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final day = pkDay();
    return ResourceView(
      path: ApiConstants.canteenPrep,
      query: {'date': day},
      builder: (context, d, reload) {
        final p = d.map;
        final byItem = jList(p['byItem']);
        final orders = [for (final c in jList(p['byClass'])) ...jList(c['orders'])];
        const next = {'PLACED': 'PREPARING', 'PREPARING': 'READY', 'READY': 'COLLECTED'};
        const label = {'PREPARING': 'Start preparing', 'READY': 'Ready', 'COLLECTED': 'Collected'};
        final t = Theme.of(context);
        return ListView(padding: kPagePadding, children: [
          Text(context.fullDateWords(DateTime.parse(day)), style: t.textTheme.labelLarge?.copyWith(color: t.colorScheme.onSurfaceVariant)),
          const SizedBox(height: 8),
          StatGrid([
            StatTile(label: context.tr('Orders'), value: '${jInt(p, ['totals.orders'])}', icon: Icons.receipt_long_rounded, area: Area.clay),
            StatTile(label: context.tr('Ready'), value: '${jInt(p, ['totals.READY'])}', icon: Icons.check_circle_rounded, color: Tone.good.color(t.colorScheme)),
            StatTile(label: context.tr('Revenue'), value: fmtMoney(jNum(p, ['totals.revenue'])), icon: Icons.payments_rounded, area: Area.marigold),
          ]),
          SectionTitle(context.tr('To prepare')),
          if (byItem.isEmpty)
            FriendlyEmpty(compact: true, area: Area.clay, message: context.tr('No orders yet'))
          else
            RowGroup(children: [
              for (final i in byItem)
                ListRow(
                  title: dishName(context, i),
                  area: Area.clay,
                  icon: dishIcon(i),
                  chevron: false,
                  trailing: Text('× ${jInt(i, ['quantity'])}',
                      textDirection: TextDirection.ltr,
                      style: TextStyle(fontFamily: AppTheme.headingFont, fontSize: 18, fontWeight: FontWeight.w600, color: t.colorScheme.onSurface)),
                ),
            ]),
          if (orders.isNotEmpty) SectionTitle(context.tr('Orders')),
          for (final o in orders)
            _OrderCard(order: o, actions: [
              if (next[jStr(o, ['status'])] != null)
                FilledButton.icon(
                  style: FilledButton.styleFrom(minimumSize: const Size(160, 44)),
                  icon: Icon(switch (next[jStr(o, ['status'])]) { 'PREPARING' => Icons.soup_kitchen_rounded, 'READY' => Icons.notifications_active_rounded, _ => Icons.check_rounded }, size: 18),
                  onPressed: () async {
                    final to = next[jStr(o, ['status'])]!;
                    if (await guard(context, () => ref.read(actionsProvider).setLunchOrderStatus(jId(o), to))) reload();
                  },
                  label: Text(context.tr(label[next[jStr(o, ['status'])]]!)),
                ),
            ]),
        ]);
      },
    );
  }
}

class _CounterWalletsView extends ConsumerStatefulWidget {
  const _CounterWalletsView();

  @override
  ConsumerState<_CounterWalletsView> createState() => _CounterWalletsViewState();
}

class _CounterWalletsViewState extends ConsumerState<_CounterWalletsView> {
  String _q = '';

  Future<void> _topUp(Json w, VoidCallback reload) async {
    final c = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (d) => AlertDialog(
        scrollable: true, // with the keyboard open little room is left
        title: Text(d.tr('Record a cash top-up')),
        content: TextField(controller: c, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: d.tr('Amount (Rs)'))),
        actions: [
          TextButton(onPressed: () => Navigator.pop(d, false), child: Text(d.tr('Cancel'))),
          FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(88, 44)), onPressed: () => Navigator.pop(d, true), child: Text(d.tr('Save'))),
        ],
      ),
    );
    final amount = num.tryParse(c.text.trim()) ?? 0; // (the box is still drawn while the dialog fades out: no dispose here)
    if (ok != true || !mounted) return;
    if (amount <= 0) return showToast(context, context.tr('Enter the amount received.'), error: true); // "Save" with no amount must not look like it worked
    if (await guard(context, () => ref.read(actionsProvider).topUpCanteenCash(jStr(w, ['studentId']), amount), success: context.tr('Wallet topped up'))) {
      reload();
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(children: [
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
        child: TextField(
          textInputAction: TextInputAction.search,
          decoration: InputDecoration(prefixIcon: const Icon(Icons.search_rounded), hintText: context.tr('Search student name or ID')),
          onSubmitted: (v) => setState(() => _q = v.trim()),
        ),
      ),
      Expanded(
        child: ResourceView(
          path: ApiConstants.canteenWallets,
          query: {'q': _q.isEmpty ? null : _q, 'limit': 100},
          builder: (context, d, reload) {
            final rows = d.list();
            return ListView(padding: kPagePadding, children: [
              if (rows.isEmpty) FriendlyEmpty(area: Area.clay, message: context.tr('No students found')),
              for (final w in rows)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: AppCard(
                    padding: EdgeInsets.zero,
                    onTap: () => _topUp(w, reload),
                    child: PersonRow(
                      name: jStr(w, ['name']),
                      subtitle: context.cls(jStr(w, ['className'])),
                      uniqueId: jStr(w, ['uniqueId']),
                      avatar: Avatar(name: jStr(w, ['name'])),
                      trailing: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.end, children: [
                        Text(fmtMoney(jNum(w, ['balance'])), textDirection: TextDirection.ltr, style: Theme.of(context).textTheme.titleSmall),
                        if (jBool(w, ['lowBalance'])) StatusChip(context.tr('Low balance'), tone: Tone.warn),
                      ]),
                    ),
                  ),
                ),
            ]);
          },
        ),
      ),
    ]);
  }
}
