/// The office's side of the cash office: principal and administration for their school, a
/// super admin (SUBSCRIPTIONS_MANAGE) for the platform's plan money.
///
/// * Today — the day book: what came in, by whom and how.
/// * Drawers — closed drawers to confirm (what the office really received), open and past ones.
/// * Take-backs — a cashier's request to take a wrong receipt back: approve or keep.
/// * Cashiers — the cashier accounts: add one (ID + temporary password to hand over), a new
///   temporary password, switch off. (Platform: needs SUPER_ADMINS_MANAGE.)
///
/// Separation of duties: the cashier counts, the office confirms; never the same person.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/repo.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../models/user.dart';
import '../../services/app_actions.dart';
import '../auth/auth_controller.dart';
import '../common/form_page.dart';
import '../common/report_charts.dart' show moneyInText;
import '../common/resource.dart';
import '../common/widgets.dart';
import '../school/admin_parts.dart';
import 'cash_common.dart';
import 'cash_desk.dart' show ReversalsView;
import 'cash_drawer.dart';

class CashOfficeScreen extends ConsumerWidget {
  const CashOfficeScreen({super.key, this.initialTab = 0, this.canManageAccounts = true});
  final int initialTab;

  /// Super admin: only with SUPER_ADMINS_MANAGE (the owner always).
  final bool canManageAccounts;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final platform = ref.watch(currentUserProvider)?.role.isPlatformCash ?? false;
    final tabs = <(String, Widget)>[
      (context.tr('Today'), _DayBookView(platform: platform)),
      (context.tr('Drawers'), const _DrawersView()),
      (context.tr('Take-backs'), ReversalsView(onDecide: decideReversal)),
      if (canManageAccounts) (context.tr('Cashiers'), _CashiersView(platform: platform)),
    ];
    return DefaultTabController(
      length: tabs.length,
      initialIndex: initialTab.clamp(0, tabs.length - 1),
      child: Scaffold(
        appBar: AreaAppBar(
          title: Text(context.tr('Cash office')),
          bottom: TabBar(isScrollable: true, tabAlignment: TabAlignment.start, tabs: [for (final t in tabs) Tab(key: Key('office-tab-${tabs.indexOf(t)}'), text: t.$1)]),
        ),
        body: TabBarView(children: [for (final t in tabs) t.$2]),
      ),
    );
  }
}

// ── Today: the day book ───────────────────────────────────────────────────

class _DayBookView extends StatefulWidget {
  const _DayBookView({required this.platform});
  final bool platform;
  @override
  State<_DayBookView> createState() => _DayBookViewState();
}

class _DayBookViewState extends State<_DayBookView> with AutomaticKeepAliveClientMixin {
  DateTime _day = DateUtils.dateOnly(DateTime.now());
  final _view = GlobalKey<ResourceViewState>();
  @override
  bool get wantKeepAlive => true;

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final t = Theme.of(context);
    final s = t.colorScheme;
    return Column(children: [
      DayPicker(day: _day, onChanged: (d) => setState(() => _day = d)),
      Expanded(
        child: ResourceView(
          key: _view,
          path: ApiConstants.cashDaybook,
          refreshOn: AppActions.moneyMoved,
          query: {'date': fmtApiDate(_day)},
          builder: (context, d, refresh) {
            final x = d.map;
            final totals = asJson(x['totals']);
            final receipts = jList(x['receipts']);
            final byMethod = jList(x['byMethod']);
            final byReceiver = jList(x['byReceiver']);
            final out = (jNum(totals, ['expenses']) ?? 0) + (jNum(totals, ['deposits']) ?? 0) + (jNum(totals, ['refunds']) ?? 0);
            return RefreshIndicator(
              onRefresh: refresh,
              child: ListView(padding: const EdgeInsets.fromLTRB(16, 0, 16, 24), children: [
                CashPanel(
                  key: const Key('daybook-totals'),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(context.tr('Received'), style: t.textTheme.labelLarge),
                    Money(jNum(totals, ['received']), size: 30, key: const Key('daybook-received')),
                    const Divider(height: 20),
                    SumRow(context.tr('In cash'), jNum(totals, ['cash'])),
                    SumRow(context.tr('Bank and mobile'), jNum(totals, ['nonCash'])),
                    if ((jNum(totals, ['otherIncome']) ?? 0) > 0) SumRow(context.tr('Other income'), jNum(totals, ['otherIncome']), sign: '+', color: Tone.good.color(s)),
                    if (out > 0) ...[
                      if ((jNum(totals, ['expenses']) ?? 0) > 0) SumRow(context.tr('Expenses paid from cash'), jNum(totals, ['expenses']), sign: '−', color: Tone.bad.color(s)),
                      if ((jNum(totals, ['deposits']) ?? 0) > 0) SumRow(context.tr('Deposited in the bank'), jNum(totals, ['deposits']), sign: '−', color: Tone.bad.color(s)),
                      if ((jNum(totals, ['refunds']) ?? 0) > 0) SumRow(context.tr('Refunds'), jNum(totals, ['refunds']), sign: '−', color: Tone.bad.color(s)),
                    ],
                    if ((jNum(totals, ['reversed']) ?? 0) > 0) SumRow(context.tr('Receipts taken back'), jNum(totals, ['reversed']), color: s.onSurfaceVariant),
                  ]),
                ),
                if (byMethod.isNotEmpty) ...[
                  SectionTitle(context.tr('How it was paid')),
                  AppCard(
                    child: Column(children: [
                      for (final m in byMethod) SumRow('${context.tr(payMethodLabel(jStr(m, ['method'])))} (${jInt(m, ['count'])})', jNum(m, ['amount'])),
                    ]),
                  ),
                ],
                if (byReceiver.isNotEmpty) ...[
                  SectionTitle(context.tr('Who received it')),
                  RowGroup(children: [
                    for (final r in byReceiver)
                      jStr(r, ['userId']).isEmpty
                          ? ListRow(
                              area: Area.marigold,
                              icon: Icons.language_rounded,
                              title: context.tr('Paid online'),
                              subtitle: jInt(r, ['count']) == 1 ? context.tr('1 receipt') : context.tr('{n} receipts', {'n': jInt(r, ['count'])}),
                              trailing: Money(jNum(r, ['amount'])),
                            )
                          : PersonRow(
                              name: jStr(r, ['name']),
                              subtitle: context.dot([context.tr(UserRole.fromApi(r['role']).label), jInt(r, ['count']) == 1 ? context.tr('1 receipt') : context.tr('{n} receipts', {'n': jInt(r, ['count'])})]),
                              trailing: Money(jNum(r, ['amount'])),
                            ),
                  ]),
                ],
                SectionTitle(context.tr('Receipts')),
                if (receipts.isEmpty)
                  FriendlyEmpty(
                    compact: true,
                    area: Area.marigold,
                    message: widget.platform ? context.tr('No plan payment was received on this day.') : context.tr('No money was received on this day.'),
                  )
                else
                  RowGroup(children: [
                    for (final r in receipts) ReceiptRow(receipt: r, onTap: () => showReceiptSheet(context, r, onChanged: () => _view.currentState?.reload())),
                  ]),
              ]),
            );
          },
        ),
      ),
    ]);
  }
}

// ── Drawers ───────────────────────────────────────────────────────────────

/// Asks what was really received from a closed drawer and confirms it. A different amount than
/// the cashier counted needs a note. Returns true when confirmed.
Future<bool> confirmDrawerFlow(BuildContext context, Json session) async {
  final done = await showModalBottomSheet<bool>(context: context, isScrollControlled: true, showDragHandle: true, builder: (_) => _ConfirmDrawerSheet(session: session));
  return done == true;
}

class _ConfirmDrawerSheet extends ConsumerStatefulWidget {
  const _ConfirmDrawerSheet({required this.session});
  final Json session;
  @override
  ConsumerState<_ConfirmDrawerSheet> createState() => _ConfirmDrawerSheetState();
}

class _ConfirmDrawerSheetState extends ConsumerState<_ConfirmDrawerSheet> {
  late final num _counted = jNum(widget.session, ['counted']) ?? 0;
  late final _received = TextEditingController(text: plainAmount(_counted));
  final _note = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _received.dispose();
    _note.dispose();
    super.dispose();
  }

  num? get _amount => num.tryParse(_received.text.trim());

  Future<void> _save() async {
    if (_busy) return;
    final amount = _amount;
    if (amount == null || amount < 0) return setState(() => _error = context.tr('Enter the cash you received.'));
    if (amount != _counted && _note.text.trim().length < 3) {
      return setState(() => _error = context.tr('This is not what the cashier counted. Write a few words about the difference.'));
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    final ok = await guard(context, () => ref.read(actionsProvider).confirmCashDrawer(jId(widget.session), amount, note: _note.text));
    if (!mounted) return;
    setState(() => _busy = false);
    if (!ok) return;
    Navigator.pop(context, true);
    await showSuccessSheet(
      context,
      area: Area.leaf,
      title: context.tr('{amount} received from {name}', {'amount': moneyInText(amount), 'name': jStr(widget.session, ['cashier.name'])}),
      message: context.tr('The drawer is confirmed. The cashier has been told.'),
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final x = widget.session;
    final differs = _amount != null && _amount != _counted;
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(20, 0, 20, 16 + MediaQuery.viewInsetsOf(context).bottom),
        child: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(context.tr('Confirm the cash from {name}', {'name': jStr(x, ['cashier.name'])}), style: t.textTheme.titleLarge),
            const SizedBox(height: 4),
            Text(context.tr('Count the cash the cashier handed over, then write what you received.'), style: t.textTheme.bodyMedium),
            const SizedBox(height: 12),
            AppCard(
              child: Column(children: [
                SumRow(context.tr('The cashier counted'), _counted, bold: true),
                SumRow(context.tr('Should be'), jNum(x, ['expected'])),
              ]),
            ),
            const SizedBox(height: 14),
            Text(context.tr('Cash you received'), style: t.textTheme.labelLarge),
            const SizedBox(height: 6),
            AmountField(key: const Key('confirm-received'), controller: _received, onChanged: (_) => setState(() {})),
            if (differs) ...[
              const SizedBox(height: 12),
              TextField(
                key: const Key('confirm-note'),
                controller: _note,
                maxLength: 300,
                decoration: InputDecoration(labelText: context.tr('Why is it different?'), counterText: ''),
              ),
            ],
            if (_error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_error!, key: const Key('confirm-error'), style: t.textTheme.bodySmall?.copyWith(color: t.colorScheme.error))),
            const SizedBox(height: 16),
            FilledButton.icon(
              key: const Key('confirm-save'),
              style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(52)),
              onPressed: _busy ? null : _save,
              icon: const Icon(Icons.verified_rounded, size: 20),
              label: Text(context.tr('Yes, I received this cash')),
            ),
          ]),
        ),
      ),
    );
  }
}

class _DrawersView extends ConsumerStatefulWidget {
  const _DrawersView();
  @override
  ConsumerState<_DrawersView> createState() => _DrawersViewState();
}

class _DrawersViewState extends ConsumerState<_DrawersView> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;

  static int _rank(Json x) => switch (jStr(x, ['status'])) { 'CLOSED' => 0, 'OPEN' => 1, _ => 2 };

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final myId = ref.watch(currentUserProvider)?.id;
    return PagedList(
      path: ApiConstants.cashSessions,
      refreshOn: AppActions.moneyMoved,
      hints: const ['sessions', 'items'],
      sort: (a, b) => _rank(a) != _rank(b) ? _rank(a) - _rank(b) : jStr(b, ['openedAt']).compareTo(jStr(a, ['openedAt'])),
      emptyBuilder: (context) => FriendlyEmpty(
        area: Area.marigold,
        title: context.tr('No drawers yet'),
        message: context.tr('When a cashier opens the drawer for the day it appears here. After they close it, you confirm the cash.'),
      ),
      groupHeader: (context, prev, x) {
        if (prev != null && _rank(prev) == _rank(x)) return null;
        return SectionTitle(context.tr(switch (_rank(x)) { 0 => 'Waiting for you to confirm', 1 => 'Open now', _ => 'Confirmed' }));
      },
      itemBuilder: (context, x, reload) {
        final waiting = jStr(x, ['status']) == 'CLOSED' && jStr(x, ['cashier.id']) != myId;
        Widget? button(BuildContext c, Json session, Future<void> Function() again) => jStr(session, ['status']) == 'CLOSED' && jStr(session, ['cashier.id']) != myId
            ? FilledButton.icon(
                key: Key('drawer-confirm-${jId(session)}'),
                style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(46)),
                onPressed: () async {
                  if (await confirmDrawerFlow(c, session)) {
                    reload();
                    await again();
                  }
                },
                icon: const Icon(Icons.verified_rounded, size: 20),
                label: Text(c.tr('Confirm cash received')),
              )
            : null;
        return DrawerSummaryCard(
          session: x,
          showCashier: true,
          onTap: () => push(context, DrawerDetailScreen(sessionId: jId(x), action: button)),
          action: waiting ? button(context, x, () async {}) : null,
        );
      },
    );
  }
}

// ── Take-backs ────────────────────────────────────────────────────────────

/// The office decides a take-back request. Approving puts the amount back on the fee (or takes
/// the plan period back); rejecting needs a reason. Returns true when decided.
Future<bool> decideReversal(BuildContext context, Json reversal, bool approve) async {
  final amount = moneyInText(jNum(reversal, ['amount']));
  final note = await askForNote(
    context,
    title: approve ? context.tr('Take this receipt back?') : context.tr('Keep this receipt?'),
    message: approve
        ? context.tr('{amount} from {name} will be owed again. If the cashier\'s drawer is still open, the cash is taken out of it.', {'amount': amount, 'name': jStr(reversal, ['payer.name'])})
        : context.tr('The receipt stays as it is. Tell the cashier why.'),
    label: approve ? context.tr('Note') : context.tr('Reason'),
    yes: approve ? context.tr('Take it back') : context.tr('Keep the receipt'),
    required: !approve,
    danger: approve,
  );
  if (note == null || !context.mounted) return false;
  final actions = ProviderScope.containerOf(context, listen: false).read(actionsProvider);
  return guard(context, () => actions.decideReversal(jId(reversal), approve: approve, note: note),
      success: approve ? context.tr('The receipt was taken back') : context.tr('The receipt stays. The cashier has been told.'));
}

// ── Cashier accounts ──────────────────────────────────────────────────────

class _CashiersView extends ConsumerStatefulWidget {
  const _CashiersView({required this.platform});
  final bool platform;
  @override
  ConsumerState<_CashiersView> createState() => _CashiersViewState();
}

class _CashiersViewState extends ConsumerState<_CashiersView> with AutomaticKeepAliveClientMixin {
  final _view = GlobalKey<ResourceViewState>();
  @override
  bool get wantKeepAlive => true;

  Future<void> _add() async {
    if (await push<bool>(context, CreateCashierScreen(platform: widget.platform)) == true) _view.currentState?.reload();
  }

  Future<void> _setActive(Json c, bool active) async {
    final name = jStr(c, ['name'], jName(c));
    if (!active &&
        !await confirm(context, context.tr('Switch off the account of {name}?', {'name': name}),
            message: context.tr('They cannot sign in until you switch it on again. Their receipts and drawers stay.'), yes: context.tr('Switch off'), danger: true)) {
      return;
    }
    if (!mounted) return;
    final ok = await guard(context, () => ref.read(actionsProvider).updateCashier(jId(c), {'isActive': active}),
        success: active ? context.tr('The account is on again') : context.tr('The account is switched off'));
    if (ok) _view.currentState?.reload();
  }

  Future<void> _newPassword(Json c) async {
    final name = jStr(c, ['name'], jName(c));
    final pw = await _askTemporaryPassword(context, name);
    if (pw == null || !mounted) return;
    final ok = await guard(context, () => ref.read(actionsProvider).updateCashier(jId(c), {'password': pw}));
    if (!ok || !mounted) return;
    await showHandOver(
      context,
      title: context.tr('New temporary password'),
      message: context.tr('Give these to {name}. They must choose their own password at the first sign-in.', {'name': name}),
      lines: [(label: context.tr('Login ID'), value: jStr(c, ['uniqueId'])), (label: context.tr('Temporary password'), value: pw)],
      area: Area.marigold,
    );
    _view.currentState?.reload();
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final t = Theme.of(context);
    return Scaffold(
      backgroundColor: Colors.transparent,
      floatingActionButton: FloatingActionButton.extended(
        key: const Key('cashier-add'),
        heroTag: 'cashier-add',
        backgroundColor: context.area(Area.marigold).solid,
        foregroundColor: context.area(Area.marigold).on,
        onPressed: _add,
        icon: const Icon(Icons.person_add_alt_1_rounded),
        label: Text(context.tr('Add cashier')),
      ),
      body: ResourceView(
        key: _view,
        path: ApiConstants.cashCashiers,
        refreshOn: AppActions.moneyMoved,
        builder: (context, d, refresh) {
          final rows = d.list(const ['cashiers', 'items']);
          if (rows.isEmpty) {
            return FriendlyEmpty(
              area: Area.marigold,
              title: context.tr('No cashier yet'),
              message: widget.platform
                  ? context.tr('A super cashier keeps the accounts of the plans schools and students buy from Acadivo.')
                  : context.tr('A cashier takes the fees at the counter, gives receipts and counts the cash every day.'),
              actionLabel: context.tr('Add cashier'),
              onAction: _add,
            );
          }
          return ListView.separated(
            padding: underFab(context),
            itemCount: rows.length,
            separatorBuilder: (_, __) => const SizedBox(height: 10),
            itemBuilder: (context, i) {
              final c = rows[i];
              final active = jBool(c, ['isActive'], true);
              final open = asJson(c['openSession']);
              final waiting = jBool(c, ['passwordSetupRequired']) || jBool(c, ['mustChangePassword']);
              final last = jDate(c, ['lastLoginAt']);
              return AppCard(
                key: Key('cashier-${jId(c)}'),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  PersonRowPlain(name: jStr(c, ['name'], jName(c)), uniqueId: jStr(c, ['uniqueId']), phone: jStr(c, ['phone'])),
                  const SizedBox(height: 8),
                  Wrap(spacing: 6, runSpacing: 6, children: [
                    StatusChip(active ? context.tr('Account on') : context.tr('Switched off'), tone: active ? Tone.good : Tone.neutral),
                    if (open.isNotEmpty) StatusChip(context.tr('Drawer open: {amount}', {'amount': moneyInText(jNum(open, ['expected']))}), tone: Tone.warn),
                    if (waiting) StatusChip(context.tr('Has not chosen a password yet'), tone: Tone.info),
                  ]),
                  const SizedBox(height: 4),
                  Text(last == null ? context.tr('Has never signed in') : context.tr('Last signed in {when}', {'when': context.dayTimeWords(last)}), style: t.textTheme.bodySmall),
                  const Divider(height: 18),
                  Row(children: [
                    Expanded(
                      child: TextButton.icon(
                        key: Key('cashier-password-${jId(c)}'),
                        onPressed: () => _newPassword(c),
                        icon: const Icon(Icons.key_rounded, size: 18),
                        label: FittedBox(fit: BoxFit.scaleDown, child: Text(context.tr('New password'))),
                      ),
                    ),
                    Expanded(
                      child: TextButton.icon(
                        key: Key('cashier-active-${jId(c)}'),
                        style: active ? TextButton.styleFrom(foregroundColor: Tone.bad.color(t.colorScheme)) : null,
                        onPressed: () => _setActive(c, !active),
                        icon: Icon(active ? Icons.block_rounded : Icons.check_circle_rounded, size: 18),
                        label: FittedBox(fit: BoxFit.scaleDown, child: Text(active ? context.tr('Switch off') : context.tr('Switch on'))),
                      ),
                    ),
                  ]),
                ]),
              );
            },
          );
        },
      ),
    );
  }
}

/// Name, login ID and phone of an account, without a trailing widget.
class PersonRowPlain extends StatelessWidget {
  const PersonRowPlain({super.key, required this.name, required this.uniqueId, this.phone = ''});
  final String name;
  final String uniqueId;
  final String phone;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Row(children: [
      Avatar(name: name, radius: 22),
      const SizedBox(width: 12),
      Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.titleMedium),
          Text(idText(uniqueId), style: t.textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w600, color: t.colorScheme.primary)),
          if (phone.isNotEmpty) Text(ltrIsolate(phone), style: t.textTheme.bodySmall),
        ]),
      ),
    ]);
  }
}

Future<String?> _askTemporaryPassword(BuildContext context, String name) {
  final c = TextEditingController();
  String? error;
  return showDialog<String>(
    context: context,
    builder: (d) => StatefulBuilder(
      builder: (d, set) => AlertDialog(
        scrollable: true, // with the keyboard open little room is left
        title: Text(d.tr('New temporary password for {name}', {'name': name})),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(d.tr('They must replace it with their own at the first sign-in.')),
          const SizedBox(height: 12),
          TextField(
            key: const Key('temp-password'),
            controller: c,
            autofocus: true,
            textDirection: TextDirection.ltr,
            decoration: InputDecoration(labelText: d.tr('Temporary password'), helperText: d.tr('At least 8 characters with a letter and a number.'), helperMaxLines: 2, errorText: error, errorMaxLines: 2),
          ),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(d), child: Text(d.tr('Cancel'))),
          FilledButton(
            key: const Key('temp-password-save'),
            style: FilledButton.styleFrom(minimumSize: const Size(88, 44)),
            onPressed: () {
              final p = passwordProblem(c.text);
              if (p != null) {
                set(() => error = d.tr(p));
                return;
              }
              Navigator.pop(d, c.text);
            },
            child: Text(d.tr('Save')),
          ),
        ],
      ),
    ),
  );
}

/// Add a cashier. The server makes the login ID; the password set here is temporary (the
/// cashier replaces it at first sign-in). The super cashier needs an email and a password.
class CreateCashierScreen extends ConsumerWidget {
  const CreateCashierScreen({super.key, required this.platform});
  final bool platform;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    Json? created;
    String password = '';
    return FormPage(
      title: context.tr(platform ? 'Add super cashier' : 'Add cashier'),
      intro: platform
          ? context.tr('This person keeps the accounts of plan payments only. They never see a school\'s own fees.')
          : context.tr('This person takes fees at the counter and counts the cash every day. They cannot change what is owed.'),
      submitLabel: 'Create account',
      submitIcon: Icons.person_add_alt_1_rounded,
      fields: [
        const FieldSpec('firstName', 'First name', minLength: 2),
        const FieldSpec('lastName', 'Last name', required: false),
        const FieldSpec('phone', 'Mobile number', type: FieldType.phone, hint: '03001234567'),
        FieldSpec('email', 'Email', required: platform),
        FieldSpec('password', 'Temporary password',
            type: FieldType.password, required: platform, help: 'They must replace it with their own at the first sign-in.'),
      ],
      onSubmit: (v, _) async {
        password = '${v['password'] ?? ''}';
        created = await ref.read(actionsProvider).createCashier({
          'firstName': '${v['firstName']}'.trim(),
          if ('${v['lastName'] ?? ''}'.trim().isNotEmpty) 'lastName': '${v['lastName']}'.trim(),
          'phone': '${v['phone']}'.trim(),
          if ('${v['email'] ?? ''}'.trim().isNotEmpty) 'email': '${v['email']}'.trim(),
          if (password.isNotEmpty) 'password': password,
        });
      },
      onSaved: (context, v, _) async {
        final id = jStr(created, ['uniqueId', 'user.uniqueId', 'cashier.uniqueId']);
        final temp = password.isNotEmpty ? password : jStr(created, ['temporaryPassword', 'account.temporaryPassword']);
        await showHandOver(
          context,
          title: context.tr('Cashier account created'),
          message: temp.isEmpty
              ? context.tr('Give this ID to {name}. At the first sign-in they tap "First login / Set password" and choose a password.', {'name': '${v['firstName']}'})
              : context.tr('Give these to {name}. They must choose their own password at the first sign-in.', {'name': '${v['firstName']}'}),
          lines: [(label: context.tr('Login ID'), value: id), (label: context.tr('Temporary password'), value: temp)],
          area: Area.marigold,
        );
      },
    );
  }
}

// ── What waits for the office (home screens) ──────────────────────────────

/// How many closed drawers wait for a confirmation and how many take-backs wait for a decision.
final cashOfficeWaitingProvider = FutureProvider.autoDispose<({int drawers, int reversals})>((ref) async {
  final repo = ref.watch(repoProvider);
  Future<int> count(String path, Map<String, dynamic> query) async {
    try {
      final c = await repo.fetch(path, query: {...query, 'limit': 1}, cache: false);
      return jInt(c.meta, ['total'], c.list().length);
    } on ApiException {
      return 0;
    }
  }

  final r = await Future.wait([count(ApiConstants.cashSessions, {'status': 'CLOSED'}), count(ApiConstants.cashReversals, {'status': 'PENDING'})]);
  return (drawers: r[0], reversals: r[1]);
});

/// On the office's home screens: one card per kind of thing that waits in the cash office.
/// Takes no room when nothing waits (or while it is not known).
class CashOfficeWaiting extends ConsumerWidget {
  const CashOfficeWaiting({super.key, this.canManageAccounts = true});
  final bool canManageAccounts;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final w = ref.watch(cashOfficeWaitingProvider).valueOrNull;
    if (w == null || (w.drawers == 0 && w.reversals == 0)) return const SizedBox.shrink();
    void open(int tab) => push(context, AreaScope(area: Area.marigold, icon: Icons.account_balance_rounded, child: CashOfficeScreen(initialTab: tab, canManageAccounts: canManageAccounts)))
        .then((_) => ref.invalidate(cashOfficeWaitingProvider));
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: RowGroup(key: const Key('cash-office-waiting'), children: [
        if (w.drawers > 0)
          ListRow(
            key: const Key('cash-waiting-drawers'),
            area: Area.marigold,
            icon: Icons.point_of_sale_rounded,
            title: w.drawers == 1 ? context.tr('1 cash drawer is closed and waits for you to confirm') : context.tr('{n} cash drawers are closed and wait for you to confirm', {'n': w.drawers}),
            onTap: () => open(1),
          ),
        if (w.reversals > 0)
          ListRow(
            key: const Key('cash-waiting-reversals'),
            area: Area.marigold,
            icon: Icons.undo_rounded,
            title: w.reversals == 1 ? context.tr('1 receipt: the cashier asks to take it back') : context.tr('{n} receipts: the cashier asks to take them back', {'n': w.reversals}),
            onTap: () => open(2),
          ),
      ]),
    );
  }
}
