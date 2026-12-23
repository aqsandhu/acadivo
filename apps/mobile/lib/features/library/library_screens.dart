/// Library (Phase 2, free): search the catalogue and reserve, see borrowed
/// books / due dates / fines, and — for the principal, administration and
/// librarian teachers — a desk to issue and return books.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../common/resource.dart';
import '../common/widgets.dart';

/// Library home for staff, teachers and students. Tabs depend on the duty the
/// server reports (`/library/access`).
class LibraryScreen extends ConsumerStatefulWidget {
  const LibraryScreen({super.key, this.reader = true});

  /// Shows "My books" (teachers and students borrow too).
  final bool reader;

  @override
  ConsumerState<LibraryScreen> createState() => _LibraryScreenState();
}

class _LibraryScreenState extends ConsumerState<LibraryScreen> {
  bool? _canManage;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final r = await ref.read(apiProvider).get(ApiConstants.libraryAccess);
      if (mounted) setState(() => _canManage = jBool(r.data, ['canManage']));
    } catch (_) {
      if (mounted) setState(() => _canManage = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final manage = _canManage;
    if (manage == null) {
      return Scaffold(appBar: AppBar(title: Text(context.tr('Library'))), body: const SkeletonList());
    }
    final tabs = <(String, Widget)>[
      if (widget.reader) (context.tr('My books'), const ReaderLibraryView(path: ApiConstants.libraryMe, canRenew: true)),
      if (manage) (context.tr('Issue & return'), const LibraryDeskView()),
      (context.tr('Catalogue'), const CatalogueView()),
    ];
    return DefaultTabController(
      length: tabs.length,
      child: Scaffold(
        appBar: AppBar(
          title: Text(context.tr('Library')),
          bottom: TabBar(isScrollable: tabs.length > 2, tabs: [for (final t in tabs) Tab(text: t.$1)]),
        ),
        body: TabBarView(children: [for (final t in tabs) t.$2]),
      ),
    );
  }
}

/// Parent: one child's library books + catalogue (reserve for the child).
class ChildLibraryScreen extends StatelessWidget {
  const ChildLibraryScreen({super.key, required this.studentId, this.childName = ''});
  final String studentId;
  final String childName;

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AppBar(
          title: Text(childName.isEmpty ? context.tr('Library') : '${context.tr('Library')} · $childName'),
          bottom: TabBar(tabs: [Tab(text: context.tr('Books')), Tab(text: context.tr('Catalogue'))]),
        ),
        body: TabBarView(children: [
          ReaderLibraryView(path: ApiConstants.libraryStudent(studentId)),
          CatalogueView(reserveForStudentId: studentId),
        ]),
      ),
    );
  }
}

Tone _loanTone(Json l) => jBool(l, ['isOverdue'])
    ? Tone.bad
    : jStr(l, ['status']) == 'ACTIVE'
        ? Tone.info
        : Tone.good;

class _LoanCard extends StatelessWidget {
  const _LoanCard({required this.loan, this.showReader = false, this.actions = const []});
  final Json loan;
  final bool showReader;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final l = loan;
    final overdue = jBool(l, ['isOverdue']);
    final active = jStr(l, ['status']) == 'ACTIVE';
    final title = jStr(l, ['book.title']);
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: AppCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Container(
              width: 40,
              height: 52,
              decoration: BoxDecoration(color: AppTheme.seed.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(8)),
              child: const Icon(Icons.menu_book_rounded, color: AppTheme.seed),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, style: t.textTheme.titleSmall, textDirection: textDirectionOf(title)),
                if (showReader) Text('${jStr(l, ['borrower.name'])} · ${jStr(l, ['borrower.uniqueId'])}', style: t.textTheme.bodySmall),
                Text(
                  active
                      ? context.tr('Due {date}', {'date': fmtDate(jDate(l, ['dueDate']), context.lang)})
                      : context.tr('Returned {date}', {'date': fmtDate(jDate(l, ['returnedAt']), context.lang)}),
                  style: t.textTheme.bodySmall?.copyWith(color: overdue ? AppTheme.danger : null, fontWeight: overdue ? FontWeight.w700 : null),
                ),
              ]),
            ),
            StatusChip(overdue ? context.tr('Overdue') : (active ? context.tr('On loan') : statusLabel(jStr(l, ['status']))), tone: _loanTone(l)),
          ]),
          if (overdue) InfoRow(context.tr('Days late'), '${jInt(l, ['overdueDays'])}'),
          if ((jNum(l, ['accruingFine']) ?? 0) > 0) InfoRow(context.tr('Fine so far'), fmtMoney(jNum(l, ['accruingFine']))),
          if ((jNum(l, ['fineAmount']) ?? 0) > 0)
            InfoRow(context.tr('Fine'), '${fmtMoney(jNum(l, ['fineAmount']))} · ${context.tr(statusLabel(jStr(l, ['fineStatus'])))}'),
          if (actions.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 8), child: Wrap(spacing: 8, runSpacing: 8, children: actions)),
        ]),
      ),
    );
  }
}

/// Borrowed books, reservations and history of one reader (self or a child).
class ReaderLibraryView extends ConsumerWidget {
  const ReaderLibraryView({super.key, required this.path, this.canRenew = false});
  final String path;
  final bool canRenew;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return ResourceView(
      path: path,
      builder: (context, d, reload) {
        final totals = asJson(jAt(d.data, 'totals'));
        final active = jList(jAt(d.data, 'active'));
        final holds = jList(jAt(d.data, 'holds'));
        final history = jList(jAt(d.data, 'history'));
        return ListView(padding: kPagePadding, children: [
          TileGrid(minTileWidth: 160, aspect: 1.15, children: [
            StatTile(label: context.tr('On loan'), value: '${jInt(totals, ['onLoan'])} / ${jInt(totals, ['limit'])}', icon: Icons.menu_book_rounded),
            StatTile(label: context.tr('Overdue'), value: '${jInt(totals, ['overdue'])}', icon: Icons.schedule_rounded, color: AppTheme.danger),
            StatTile(label: context.tr('Fine so far'), value: fmtMoney(jNum(totals, ['accruingFines'])), icon: Icons.timelapse_rounded, color: AppTheme.warning),
            StatTile(label: context.tr('Unpaid fines'), value: fmtMoney(jNum(totals, ['unpaidFines'])), icon: Icons.payments_outlined, color: AppTheme.info),
          ]),
          SectionTitle(context.tr('Borrowed now')),
          if (active.isEmpty) EmptyState(message: context.tr('No library books right now'), icon: Icons.menu_book_outlined),
          for (final l in active)
            _LoanCard(loan: l, actions: [
              if (canRenew && !jBool(l, ['isOverdue']))
                OutlinedButton.icon(
                  icon: const Icon(Icons.autorenew_rounded),
                  label: Text(context.tr('Renew')),
                  onPressed: () async {
                    if (await guard(context, () => ref.read(actionsProvider).renewBook(jId(l)), success: context.tr('Loan renewed'))) reload();
                  },
                ),
            ]),
          if (holds.isNotEmpty) ...[
            SectionTitle(context.tr('Reservations')),
            for (final h in holds)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: AppCard(
                  child: Row(children: [
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(jStr(h, ['book.title']), style: Theme.of(context).textTheme.titleSmall),
                        Text(
                          jStr(h, ['status']) == 'READY'
                              ? context.tr('Collect by {date}', {'date': fmtDate(jDate(h, ['expiresAt']), context.lang)})
                              : context.tr('#{n} in line', {'n': jInt(h, ['position'])}),
                          style: Theme.of(context).textTheme.bodySmall,
                        ),
                      ]),
                    ),
                    StatusChip(jStr(h, ['status'])),
                    IconButton(
                      tooltip: context.tr('Cancel reservation'),
                      icon: const Icon(Icons.close_rounded),
                      onPressed: () async {
                        if (await guard(context, () => ref.read(actionsProvider).cancelReservation(jId(h)))) reload();
                      },
                    ),
                  ]),
                ),
              ),
          ],
          SectionTitle(context.tr('History')),
          if (history.isEmpty) EmptyState(message: context.tr('Nothing returned yet'), icon: Icons.history_rounded),
          for (final l in history) _LoanCard(loan: l),
        ]);
      },
    );
  }
}

/// Catalogue search. [reserveForStudentId] = a parent's child.
class CatalogueView extends ConsumerStatefulWidget {
  const CatalogueView({super.key, this.reserveForStudentId});
  final String? reserveForStudentId;

  @override
  ConsumerState<CatalogueView> createState() => _CatalogueViewState();
}

class _CatalogueViewState extends ConsumerState<CatalogueView> {
  final _search = TextEditingController();
  String _q = '';

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Column(children: [
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
        child: TextField(
          controller: _search,
          textInputAction: TextInputAction.search,
          decoration: InputDecoration(prefixIcon: const Icon(Icons.search_rounded), hintText: context.tr('Search title, author or ISBN')),
          onSubmitted: (v) => setState(() => _q = v.trim()),
        ),
      ),
      Expanded(
        child: ResourceView(
          path: ApiConstants.libraryBooks,
          query: {'q': _q.isEmpty ? null : _q, 'limit': 50},
          builder: (context, d, reload) {
            final books = d.list();
            if (books.isEmpty) {
              return ListView(padding: kPagePadding, children: [EmptyState(message: context.tr('No books found'), icon: Icons.menu_book_outlined)]);
            }
            return ListView(padding: kPagePadding, children: [
              for (final b in books)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: AppCard(
                    child: Row(children: [
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(jStr(b, ['title']), style: Theme.of(context).textTheme.titleSmall, textDirection: textDirectionOf(jStr(b, ['title']))),
                          Text([jStr(b, ['author']), jStr(b, ['language']), jStr(b, ['category'])].where((x) => x.isNotEmpty).join(' · '),
                              style: Theme.of(context).textTheme.bodySmall),
                          const SizedBox(height: 4),
                          StatusChip(
                            jInt(b, ['available']) > 0
                                ? context.tr('{n} of {total} available', {'n': jInt(b, ['available']), 'total': jInt(b, ['total'])})
                                : context.tr('All copies are out'),
                            tone: jInt(b, ['available']) > 0 ? Tone.good : Tone.warn,
                          ),
                        ]),
                      ),
                      if (jInt(b, ['total']) > 0)
                        TextButton.icon(
                          icon: const Icon(Icons.bookmark_add_outlined),
                          label: Text(context.tr('Reserve')),
                          onPressed: () async {
                            if (await guard(context, () => ref.read(actionsProvider).reserveBook(jId(b), studentId: widget.reserveForStudentId),
                                success: context.tr('Book reserved'))) {
                              reload();
                            }
                          },
                        ),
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

/// Librarian desk: issue by barcode / accession no. + reader ID, return and renew.
class LibraryDeskView extends ConsumerStatefulWidget {
  const LibraryDeskView({super.key});

  @override
  ConsumerState<LibraryDeskView> createState() => _LibraryDeskViewState();
}

class _LibraryDeskViewState extends ConsumerState<LibraryDeskView> {
  final _copy = TextEditingController();
  final _reader = TextEditingController();
  final _list = GlobalKey<ResourceViewState>();
  bool _busy = false;
  bool _overdueOnly = false;

  @override
  void dispose() {
    _copy.dispose();
    _reader.dispose();
    super.dispose();
  }

  Future<void> _issue() async {
    if (_copy.text.trim().isEmpty || _reader.text.trim().isEmpty) return;
    setState(() => _busy = true);
    final ok = await guard(context, () => ref.read(actionsProvider).issueBook(copyCode: _copy.text, readerId: _reader.text),
        success: context.tr('Book issued'));
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) {
      _copy.clear();
      _list.currentState?.reload();
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(children: [
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
        child: AppCard(
          child: Column(children: [
            TextField(controller: _copy, decoration: InputDecoration(labelText: context.tr('Barcode or accession no.'))),
            const SizedBox(height: 8),
            TextField(
              controller: _reader,
              textCapitalization: TextCapitalization.characters,
              decoration: InputDecoration(labelText: context.tr('Reader ID'), hintText: 'STD-…'),
            ),
            const SizedBox(height: 10),
            BusyButton(label: context.tr('Issue book'), icon: Icons.library_add_rounded, busy: _busy, onPressed: _issue),
          ]),
        ),
      ),
      SwitchListTile(
        value: _overdueOnly,
        title: Text(context.tr('Overdue only')),
        onChanged: (v) => setState(() => _overdueOnly = v),
      ),
      Expanded(
        child: ResourceView(
          key: _list,
          path: ApiConstants.libraryLoans,
          query: {'status': _overdueOnly ? 'OVERDUE' : 'ACTIVE', 'limit': 100},
          builder: (context, d, reload) {
            final loans = d.list();
            return ListView(padding: kPagePadding, children: [
              if (loans.isEmpty) EmptyState(message: context.tr('No books on loan'), icon: Icons.menu_book_outlined),
              for (final l in loans)
                _LoanCard(loan: l, showReader: true, actions: [
                  FilledButton.icon(
                    icon: const Icon(Icons.assignment_return_outlined),
                    label: Text(context.tr('Return')),
                    onPressed: () async {
                      final res = <String, dynamic>{};
                      final ok = await guard(context, () async => res.addAll(await ref.read(actionsProvider).returnBook(jId(l))));
                      if (!context.mounted || !ok) return;
                      final fine = jNum(res, ['fineAmount']) ?? 0;
                      showToast(context, fine > 0 ? context.tr('Returned late · fine {amount}', {'amount': fmtMoney(fine)}) : context.tr('Book returned'));
                      reload();
                    },
                  ),
                  if (!jBool(l, ['isOverdue']))
                    OutlinedButton(
                      onPressed: () async {
                        if (await guard(context, () => ref.read(actionsProvider).renewBook(jId(l)), success: context.tr('Loan renewed'))) reload();
                      },
                      child: Text(context.tr('Renew')),
                    ),
                ]),
            ]);
          },
        ),
      ),
    ]);
  }
}
