/// Canteen / lunch orders (Phase 2, free).
///  - Families (parent for a child, student for self): wallet, online top-up,
///    daily limit (parent), order lunch for today (before the cutoff) or the
///    coming days, cancel before preparation (refund to the wallet).
///  - Canteen counter (principal, administration, canteen managers): the day's
///    orders by item, move orders preparing → ready → collected, cash top-ups.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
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

class _OrderCard extends StatelessWidget {
  const _OrderCard({required this.order, this.actions = const []});
  final Json order;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final o = order;
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: AppCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('${fmtDate(jDate(o, ['forDate']), context.lang)} · ${ltrIsolate(jStr(o, ['orderNumber']))}', style: t.textTheme.titleSmall),
                Text([jStr(o, ['student.name']), jStr(o, ['className'])].where((x) => x.isNotEmpty).join(' · '), style: t.textTheme.bodySmall),
              ]),
            ),
            StatusChip(jStr(o, ['status']), tone: orderTone(jStr(o, ['status']))),
          ]),
          const SizedBox(height: 6),
          for (final i in jList(o['items'])) Text('${jInt(i, ['quantity'])}× ${dishName(context, i)}'),
          InfoRow(context.tr('Total'), fmtMoney(jNum(o, ['total'])), bold: true),
          if (actions.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 8), child: Wrap(spacing: 8, runSpacing: 8, children: actions)),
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
        appBar: AppBar(
          title: Text(childName.isEmpty ? context.tr('Canteen') : '${context.tr('Canteen')} · $childName'),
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

  Future<void> _place(Map<String, Json> byId) async {
    setState(() => _busy = true);
    final ok = await guard(
        context,
        () => ref.read(actionsProvider).placeLunchOrder(
              studentId: widget.isStudent ? null : widget.studentId,
              forDate: _day,
              items: _cart,
            ),
        success: context.tr('Order placed'));
    if (!mounted) return;
    setState(() {
      _busy = false;
      if (ok) _cart.clear();
    });
    if (ok) _wallet.currentState?.reload();
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Column(children: [
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
        child: _WalletHeader(key: _wallet, studentId: widget.studentId, canSetLimit: !widget.isStudent),
      ),
      SizedBox(
        height: 56,
        child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8), children: [
          for (var i = 0; i < 7; i++)
            Padding(
              padding: const EdgeInsetsDirectional.only(end: 8),
              child: ChoiceChip(
                label: Text(i == 0 ? context.tr('Today') : fmtDate(DateTime.parse(pkDay(i)), context.lang)),
                selected: _day == pkDay(i),
                onSelected: (_) => setState(() {
                  _day = pkDay(i);
                  _cart.clear();
                }),
              ),
            ),
        ]),
      ),
      Expanded(
        child: ResourceView(
          path: ApiConstants.canteenMenu,
          query: {'date': _day},
          builder: (context, d, _) {
            final m = d.map;
            final items = jList(m['items']);
            final open = jBool(m, ['orderingOpen']);
            final byId = {for (final i in items) jId(i): i};
            final total = _cart.entries.fold<num>(0, (a, e) => a + (jNum(byId[e.key], ['price']) ?? 0) * e.value);
            final count = _cart.values.fold<int>(0, (a, n) => a + n);
            final list = ListView(padding: kPagePadding, children: [
              Text(
                open ? context.tr('Orders open until {time}', {'time': jStr(m, ['cutoff'])}) : context.tr('Ordering is closed for this day'),
                style: t.textTheme.bodySmall?.copyWith(color: open ? AppTheme.success : AppTheme.danger),
              ),
              const SizedBox(height: 8),
              if (items.isEmpty) EmptyState(message: context.tr('Nothing on the menu for this day'), icon: Icons.restaurant_outlined),
              for (final i in items)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: AppCard(
                    child: Row(children: [
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(dishName(context, i), style: t.textTheme.titleSmall),
                          Text(fmtMoney(jNum(i, ['price'])), textDirection: TextDirection.ltr, style: t.textTheme.bodySmall),
                          if (i['remaining'] != null)
                            Text(
                              jInt(i, ['remaining']) == 0 ? context.tr('Sold out') : context.tr('{n} left', {'n': jInt(i, ['remaining'])}),
                              style: t.textTheme.labelSmall?.copyWith(color: AppTheme.warning),
                            ),
                        ]),
                      ),
                      IconButton(
                        tooltip: context.tr('Remove one'),
                        onPressed: (_cart[jId(i)] ?? 0) == 0 ? null : () => setState(() => _cart[jId(i)] = (_cart[jId(i)] ?? 0) - 1),
                        icon: const Icon(Icons.remove_circle_outline_rounded),
                      ),
                      Text('${_cart[jId(i)] ?? 0}', style: t.textTheme.titleMedium),
                      IconButton(
                        tooltip: context.tr('Add'),
                        onPressed: !open || jInt(i, ['remaining'], 99) <= (_cart[jId(i)] ?? 0) || (_cart[jId(i)] ?? 0) >= 10
                            ? null
                            : () => setState(() => _cart[jId(i)] = (_cart[jId(i)] ?? 0) + 1),
                        icon: const Icon(Icons.add_circle_outline_rounded),
                      ),
                    ]),
                  ),
                ),
            ]);
            if (total <= 0) return list;
            // Sticky order bar: the total and "Place order" stay in reach without scrolling.
            return Column(children: [
              Expanded(child: list),
              Material(
                key: const Key('canteen-order-bar'),
                color: t.colorScheme.surfaceContainer,
                elevation: 6,
                child: SafeArea(
                  top: false,
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(16, 10, 16, 10),
                    child: Row(children: [
                      Expanded(
                        child: Semantics(
                          liveRegion: true,
                          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text(context.tr('{n} items', {'n': count}), style: t.textTheme.labelMedium),
                            Text(
                              '${context.tr('Total')}: ${fmtMoney(total)}',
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
                          icon: Icons.shopping_bag_outlined,
                          busy: _busy,
                          onPressed: open ? () => _place(byId) : null,
                        ),
                      ),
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

/// Balance, daily limit and top-up / limit buttons.
class _WalletHeader extends ConsumerStatefulWidget {
  const _WalletHeader({super.key, required this.studentId, required this.canSetLimit});
  final String studentId;
  final bool canSetLimit;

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
      }
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final w = _w;
    if (w == null) {
      return _error == null ? const LinearProgressIndicator() : Text(errorText(context, _error!), style: t.textTheme.bodySmall);
    }
    final low = jBool(w, ['lowBalance']);
    return AppCard(
      color: (low ? AppTheme.warning : AppTheme.success).withValues(alpha: 0.12),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text(context.tr('Wallet balance'), style: t.textTheme.bodyMedium)),
          if (low) StatusChip(context.tr('Low balance'), tone: Tone.warn),
        ]),
        Text(fmtMoney(jNum(w, ['balance'])), textDirection: TextDirection.ltr, style: t.textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w800)),
        Text(
          '${context.tr('Daily spend limit')}: ${w['dailyLimit'] == null ? context.tr('No limit') : fmtMoney(jNum(w, ['dailyLimit']))}',
          style: t.textTheme.bodySmall,
        ),
        Wrap(spacing: 8, children: [
          TextButton.icon(
            icon: const Icon(Icons.add_card_rounded),
            label: Text(context.tr('Top up online')),
            onPressed: () async {
              if (await push<bool>(context, CanteenTopUpScreen(studentId: widget.studentId)) == true) reload();
            },
          ),
          if (widget.canSetLimit)
            TextButton(
              onPressed: () async {
                if (await _editLimit(context, ref, widget.studentId, jNum(w, ['dailyLimit'])) == true) reload();
              },
              child: Text(context.tr('Set limit')),
            ),
        ]),
      ]),
    );
  }
}

Future<bool?> _editLimit(BuildContext context, WidgetRef ref, String studentId, num? current) async {
  final c = TextEditingController(text: current == null ? '' : '${current.toInt()}');
  final r = await showDialog<bool>(
    context: context,
    builder: (d) => AlertDialog(
      title: Text(d.tr('Daily spend limit')),
      content: TextField(
        controller: c,
        keyboardType: TextInputType.number,
        decoration: InputDecoration(hintText: d.tr('Leave empty for no limit')),
      ),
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
  c.dispose();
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
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('Top up online'))),
      body: ListView(padding: kPagePadding, children: [
        if (s == null) ...[
          TextField(controller: _amount, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: context.tr('Amount (Rs)'))),
          const SizedBox(height: 12),
          Wrap(spacing: 8, children: [
            for (final m in const ['JAZZCASH', 'EASYPAYSA', 'CARD'])
              ChoiceChip(label: Text(context.tr(statusLabel(m))), selected: _method == m, onSelected: (_) => setState(() => _method = m)),
          ]),
          const SizedBox(height: 16),
          BusyButton(label: context.tr('Continue'), busy: _busy, onPressed: _start),
        ] else if (jBool(s, ['isTestMode'])) ...[
          AppCard(child: Text(context.tr('Test mode: no money moves. Confirm to add the amount.'))),
          const SizedBox(height: 16),
          BusyButton(label: context.tr('Confirm payment'), busy: _busy, onPressed: () => _confirm(true)),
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
          if (orders.isEmpty) EmptyState(message: context.tr('No orders yet'), icon: Icons.shopping_bag_outlined),
          for (final o in orders)
            _OrderCard(order: o, actions: [
              if (jStr(o, ['status']) == 'PLACED')
                TextButton.icon(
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
    if (manage == null) return Scaffold(appBar: AppBar(title: Text(context.tr('Canteen'))), body: const SkeletonList());
    if (!manage) {
      return Scaffold(
        appBar: AppBar(title: Text(context.tr('Canteen'))),
        body: EmptyState(message: context.tr('The canteen counter is run by the administration and the canteen managers they choose.'), icon: Icons.restaurant_outlined),
      );
    }
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AppBar(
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
        return ListView(padding: kPagePadding, children: [
          TileGrid(minTileWidth: 160, aspect: 1.15, children: [
            StatTile(label: context.tr('Orders'), value: '${jInt(p, ['totals.orders'])}', icon: Icons.receipt_long_outlined),
            StatTile(label: context.tr('Ready'), value: '${jInt(p, ['totals.READY'])}', icon: Icons.check_circle_outline_rounded, color: AppTheme.success),
            StatTile(label: context.tr('Revenue'), value: fmtMoney(jNum(p, ['totals.revenue'])), icon: Icons.payments_outlined, color: AppTheme.info),
          ]),
          SectionTitle(context.tr('To prepare')),
          if (byItem.isEmpty) EmptyState(message: context.tr('No orders yet'), icon: Icons.restaurant_outlined),
          for (final i in byItem) InfoRow(dishName(context, i), '${jInt(i, ['quantity'])}', bold: true),
          SectionTitle(context.tr('Orders')),
          for (final o in orders)
            _OrderCard(order: o, actions: [
              if (next[jStr(o, ['status'])] != null)
                FilledButton(
                  onPressed: () async {
                    final to = next[jStr(o, ['status'])]!;
                    if (await guard(context, () => ref.read(actionsProvider).setLunchOrderStatus(jId(o), to))) reload();
                  },
                  child: Text(context.tr(label[next[jStr(o, ['status'])]]!)),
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
        title: Text(d.tr('Record a cash top-up')),
        content: TextField(controller: c, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: d.tr('Amount (Rs)'))),
        actions: [
          TextButton(onPressed: () => Navigator.pop(d, false), child: Text(d.tr('Cancel'))),
          FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(88, 44)), onPressed: () => Navigator.pop(d, true), child: Text(d.tr('Save'))),
        ],
      ),
    );
    final amount = num.tryParse(c.text.trim()) ?? 0;
    c.dispose();
    if (ok != true || amount <= 0 || !mounted) return;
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
              if (rows.isEmpty) EmptyState(message: context.tr('No students found'), icon: Icons.account_balance_wallet_outlined),
              for (final w in rows)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: AppCard(
                    onTap: () => _topUp(w, reload),
                    child: Row(children: [
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(jStr(w, ['name']), style: Theme.of(context).textTheme.titleSmall),
                          Text('${jStr(w, ['uniqueId'])} · ${jStr(w, ['className'])}', style: Theme.of(context).textTheme.bodySmall),
                        ]),
                      ),
                      if (jBool(w, ['lowBalance'])) StatusChip(context.tr('Low balance'), tone: Tone.warn),
                      const SizedBox(width: 8),
                      Text(fmtMoney(jNum(w, ['balance'])), textDirection: TextDirection.ltr),
                    ]),
                  ),
                ),
            ]);
          },
        ),
      ),
    ]);
  }
}
