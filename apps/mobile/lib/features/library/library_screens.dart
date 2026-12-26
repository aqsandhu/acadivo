/// Library (Phase 2, free): search the catalogue and reserve, see borrowed
/// books / due dates / fines, and — for the principal, administration and
/// librarian teachers — a desk to issue and return books.
library;

import 'dart:async';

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

/// A book cover drawn from the title: one of a few warm shades of the library's
/// clay colour (the same title always gets the same shade), a spine on the
/// start edge and the first letter of the title.
class BookCover extends StatelessWidget {
  const BookCover(this.title, {super.key, this.width = 46});
  final String title;
  final double width;

  /// Which of the cover shades [title] gets (stable for a title).
  static int shadeOf(String title) => title.trim().toLowerCase().runes.fold<int>(7, (a, r) => (a * 31 + r) & 0x7fffffff) % _areas.length;

  static const _areas = [Area.clay, Area.marigold, Area.coral, Area.pine, Area.indigo, Area.rose];

  @override
  Widget build(BuildContext context) {
    final clay = context.area(Area.clay);
    final pick = context.area(_areas[shadeOf(title)]);
    // Every cover stays in the library's family: the picked hue is pulled half-way to clay.
    final base = Color.lerp(pick.solid, clay.solid, 0.45)!;
    final on = clay.on;
    final letter = title.trim().isEmpty ? '' : title.trim().characters.first.toUpperCase();
    return ExcludeSemantics(
      child: Container(
        width: width,
        height: width * 1.36,
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(
          borderRadius: BorderRadiusDirectional.horizontal(start: Radius.circular(width * 0.08), end: Radius.circular(width * 0.2)),
          gradient: LinearGradient(
            begin: AlignmentDirectional.topStart,
            end: AlignmentDirectional.bottomEnd,
            colors: [Color.lerp(base, Colors.white, 0.18)!, base, Color.lerp(base, Colors.black, 0.12)!],
          ),
          boxShadow: Theme.of(context).brightness == Brightness.dark
              ? null
              : [BoxShadow(color: base.withValues(alpha: 0.3), blurRadius: 6, offset: const Offset(0, 3))],
        ),
        child: Stack(children: [
          // Spine.
          PositionedDirectional(start: width * 0.1, top: 0, bottom: 0, child: Container(width: 1.5, color: on.withValues(alpha: 0.28))),
          // Title band.
          PositionedDirectional(
            start: width * 0.24,
            end: width * 0.14,
            top: width * 0.2,
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Container(height: 2, color: on.withValues(alpha: 0.75)),
              const SizedBox(height: 3),
              FractionallySizedBox(widthFactor: 0.6, child: Container(height: 2, color: on.withValues(alpha: 0.45))),
            ]),
          ),
          PositionedDirectional(
            start: width * 0.2,
            end: width * 0.08,
            bottom: width * 0.1,
            child: Text(
              letter,
              textAlign: TextAlign.center,
              style: TextStyle(
                fontFamily: AppTheme.headingFont,
                fontFamilyFallback: const [AppTheme.urduFont],
                fontSize: width * 0.44,
                height: 1.25,
                fontWeight: FontWeight.w600,
                color: on.withValues(alpha: 0.95),
              ),
            ),
          ),
        ]),
      ),
    );
  }
}

/// Asks the Catalogue tab to open its search (from the "Find a book" box on My books).
final _findBook = ValueNotifier<int>(0);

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
      return Scaffold(appBar: AreaAppBar(title: Text(context.tr('Library'))), body: const SkeletonList());
    }
    final tabs = <(String, Widget)>[
      if (widget.reader) (context.tr('My books'), const ReaderLibraryView(path: ApiConstants.libraryMe, canRenew: true)),
      if (manage) (context.tr('Issue & return'), const LibraryDeskView()),
      (context.tr('Catalogue'), const CatalogueView()),
    ];
    return DefaultTabController(
      length: tabs.length,
      child: Scaffold(
        appBar: AreaAppBar(
          title: Text(context.tr('Library')),
          bottom: TabBar(isScrollable: tabs.length > 2, tabAlignment: tabs.length > 2 ? TabAlignment.start : null, tabs: [for (final t in tabs) Tab(text: t.$1)]),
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
        appBar: AreaAppBar(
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

/// "Due in 3 days" / "Due today" / "4 days late" for a loan that is still out.
String loanDueWords(BuildContext context, Json loan) {
  final due = jDate(loan, ['dueDate']);
  if (due == null) return '';
  if (jBool(loan, ['isOverdue'])) {
    final days = jInt(loan, ['overdueDays']);
    if (days == 1) return context.tr('1 day late');
    if (days > 1) return context.tr('{n} days late', {'n': days});
  }
  return context.dueWords(due);
}

class _LoanCard extends StatelessWidget {
  const _LoanCard({required this.loan, this.showReader = false, this.actions = const []});
  final Json loan;
  final bool showReader;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final l = loan;
    final overdue = jBool(l, ['isOverdue']);
    final active = jStr(l, ['status']) == 'ACTIVE';
    final title = jStr(l, ['book.title']);
    final due = jDate(l, ['dueDate']);
    final soon = active && !overdue && due != null && daysFromToday(due) <= 2;
    final tone = overdue ? Tone.bad : (soon ? Tone.warn : Tone.info);
    final accruing = jNum(l, ['accruingFine']) ?? 0;
    final fine = jNum(l, ['fineAmount']) ?? 0;
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: AppCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            BookCover(title),
            const SizedBox(width: 14),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, maxLines: 2, overflow: TextOverflow.ellipsis, style: writtenStyle(context, t.textTheme.titleSmall, title), textDirection: textDirectionOf(title), textAlign: appStart(context)),
                if (showReader) ...[
                  Text(jStr(l, ['borrower.name']), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodyMedium),
                  Text(jStr(l, ['borrower.uniqueId']), textDirection: TextDirection.ltr, style: t.textTheme.labelSmall),
                ],
                const SizedBox(height: 4),
                if (active) ...[
                  // The sentence a reader needs ("Due in 3 days"); the exact date sits quietly under it.
                  Row(children: [
                    Icon(overdue ? Icons.error_rounded : Icons.event_rounded, size: 16, color: tone.color(s)),
                    const SizedBox(width: 5),
                    Flexible(
                      child: Text(loanDueWords(context, l),
                          key: const Key('loan-due-words'),
                          style: t.textTheme.bodyMedium?.copyWith(color: tone.color(s), fontWeight: FontWeight.w700)),
                    ),
                  ]),
                  Text(context.tr('Due {date}', {'date': fmtDate(due, context.lang)}), style: t.textTheme.bodySmall),
                ] else
                  Text(context.tr('Returned {date}', {'date': fmtDate(jDate(l, ['returnedAt']), context.lang)}), style: t.textTheme.bodySmall),
              ]),
            ),
            const SizedBox(width: 8),
            StatusChip(overdue ? context.tr('Overdue') : (active ? context.tr('On loan') : statusLabel(jStr(l, ['status']))), tone: _loanTone(l)),
          ]),
          if (accruing > 0 || fine > 0) ...[
            const SizedBox(height: 10),
            HintStrip(
              accruing > 0
                  ? '${context.tr('Fine so far')}: ${ltrIsolate(fmtMoney(accruing))}'
                  : '${context.tr('Fine')}: ${ltrIsolate(fmtMoney(fine))} · ${context.tr(statusLabel(jStr(l, ['fineStatus'])))}',
              icon: Icons.payments_rounded,
              tone: accruing > 0 || jStr(l, ['fineStatus']) != 'PAID' ? Tone.warn : Tone.good,
            ),
          ],
          if (actions.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 10), child: Wrap(spacing: 8, runSpacing: 8, children: actions)),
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

  void _find(BuildContext context) {
    final tabs = DefaultTabController.maybeOf(context);
    if (tabs == null) return;
    tabs.animateTo(tabs.length - 1);
    _findBook.value++;
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = Theme.of(context);
    return ResourceView(
      path: path,
      builder: (context, d, reload) {
        final totals = asJson(jAt(d.data, 'totals'));
        final active = jList(jAt(d.data, 'active'));
        final holds = jList(jAt(d.data, 'holds'));
        final history = jList(jAt(d.data, 'history'));
        final overdue = jInt(totals, ['overdue']);
        final accruing = jNum(totals, ['accruingFines']) ?? 0;
        final unpaid = jNum(totals, ['unpaidFines']) ?? 0;
        return ListView(padding: kPagePadding, children: [
          // Search first: one tap opens the catalogue with the keyboard ready.
          Semantics(
            button: true,
            label: context.tr('Find a book'),
            excludeSemantics: true,
            child: AppCard(
              key: const Key('library-find'),
              onTap: () => _find(context),
              radius: 14,
              padding: const EdgeInsetsDirectional.fromSTEB(14, 13, 14, 13),
              child: Row(children: [
                Icon(Icons.search_rounded, color: context.area(Area.clay).solid),
                const SizedBox(width: 10),
                Expanded(child: Text(context.tr('Find a book'), style: t.textTheme.bodyLarge?.copyWith(color: t.colorScheme.onSurfaceVariant))),
                const Chevron(),
              ]),
            ),
          ),
          const SizedBox(height: 12),
          StatGrid([
            StatTile(
                label: context.tr('On loan'),
                value: '${jInt(totals, ['onLoan'])} / ${jInt(totals, ['limit'])}',
                icon: Icons.menu_book_rounded,
                area: Area.clay),
            StatTile(
                label: context.tr('Overdue'),
                value: '$overdue',
                icon: Icons.schedule_rounded,
                color: overdue > 0 ? Tone.bad.color(t.colorScheme) : null,
                area: overdue > 0 ? null : Area.clay),
            // Fines only take room when there is one.
            if (accruing > 0 || unpaid > 0) ...[
              StatTile(label: context.tr('Fine so far'), value: fmtMoney(accruing), icon: Icons.timelapse_rounded, color: Tone.warn.color(t.colorScheme)),
              StatTile(label: context.tr('Unpaid fines'), value: fmtMoney(unpaid), icon: Icons.payments_rounded, area: Area.marigold),
            ],
          ]),
          SectionTitle(context.tr('Borrowed now')),
          if (active.isEmpty)
            FriendlyEmpty(
              compact: true,
              area: Area.clay,
              message: context.tr('No library books right now'),
              actionLabel: context.tr('Find a book'),
              actionIcon: Icons.search_rounded,
              onAction: () => _find(context),
            ),
          for (final l in active)
            _LoanCard(loan: l, actions: [
              if (canRenew && !jBool(l, ['isOverdue']))
                OutlinedButton.icon(
                  style: OutlinedButton.styleFrom(minimumSize: const Size(120, 44)),
                  icon: const Icon(Icons.autorenew_rounded, size: 18),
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
                  padding: const EdgeInsetsDirectional.fromSTEB(14, 10, 4, 10),
                  child: Row(children: [
                    BookCover(jStr(h, ['book.title']), width: 36),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(jStr(h, ['book.title']),
                            textDirection: textDirectionOf(jStr(h, ['book.title'])), textAlign: appStart(context),
                            style: writtenStyle(context, t.textTheme.titleSmall, jStr(h, ['book.title']))),
                        Text(
                          jStr(h, ['status']) == 'READY'
                              ? context.tr('Collect by {date}', {'date': fmtDate(jDate(h, ['expiresAt']), context.lang)})
                              : context.tr('#{n} in line', {'n': jInt(h, ['position'])}),
                          style: t.textTheme.bodySmall,
                        ),
                      ]),
                    ),
                    StatusChip(jStr(h, ['status']), tone: jStr(h, ['status']) == 'READY' ? Tone.good : Tone.neutral),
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
          if (history.isNotEmpty) ...[
            SectionTitle(context.tr('History')),
            for (final l in history) _LoanCard(loan: l),
          ],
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
  final _focus = FocusNode();
  Timer? _debounce;
  String _q = '';

  @override
  void initState() {
    super.initState();
    _findBook.addListener(_onFind);
  }

  void _onFind() {
    if (mounted) _focus.requestFocus();
  }

  @override
  void dispose() {
    _findBook.removeListener(_onFind);
    _debounce?.cancel();
    _focus.dispose();
    _search.dispose();
    super.dispose();
  }

  void _set(String v) {
    _debounce?.cancel();
    if (mounted && _q != v.trim()) setState(() => _q = v.trim());
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Column(children: [
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
        child: TextField(
          key: const Key('catalogue-search'),
          controller: _search,
          focusNode: _focus,
          textInputAction: TextInputAction.search,
          decoration: InputDecoration(
            prefixIcon: const Icon(Icons.search_rounded),
            hintText: context.tr('Search title, author or ISBN'),
            suffixIcon: _search.text.isEmpty
                ? null
                : IconButton(
                    tooltip: context.tr('Clear'),
                    icon: const Icon(Icons.close_rounded),
                    onPressed: () {
                      _search.clear();
                      _set('');
                    },
                  ),
          ),
          // Results follow the typing (after a short pause); the keyboard's search key works too.
          onChanged: (v) {
            _debounce?.cancel();
            _debounce = Timer(const Duration(milliseconds: 500), () => _set(v));
            setState(() {});
          },
          onSubmitted: _set,
        ),
      ),
      Expanded(
        child: ResourceView(
          path: ApiConstants.libraryBooks,
          query: {'q': _q.isEmpty ? null : _q, 'limit': 50},
          builder: (context, d, reload) {
            final books = d.list();
            if (books.isEmpty) {
              return ListView(padding: kPagePadding, children: [
                FriendlyEmpty(
                  area: Area.clay,
                  title: context.tr('No books found'),
                  message: context.tr(_q.isEmpty ? 'The school has not added books yet.' : 'Try another word, or a part of the title.'),
                ),
              ]);
            }
            return ListView(padding: kPagePadding, children: [
              for (final b in books)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: AppCard(
                    padding: const EdgeInsetsDirectional.fromSTEB(14, 12, 10, 12),
                    child: Row(children: [
                      BookCover(jStr(b, ['title'])),
                      const SizedBox(width: 14),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(jStr(b, ['title']),
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              style: writtenStyle(context, t.textTheme.titleSmall, jStr(b, ['title'])),
                              textDirection: textDirectionOf(jStr(b, ['title'])), textAlign: appStart(context)),
                          Text([jStr(b, ['author']), jStr(b, ['language']), jStr(b, ['category'])].where((x) => x.isNotEmpty).dots(context.isUrdu),
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              textDirection: textDirectionOf(jStr(b, ['author'])),
                              textAlign: appStart(context),
                              style: writtenStyle(context, t.textTheme.bodySmall, jStr(b, ['author']))),
                          const SizedBox(height: 6),
                          StatusChip(
                            jInt(b, ['available']) > 0
                                ? context.tr('{n} of {total} available', {'n': jInt(b, ['available']), 'total': jInt(b, ['total'])})
                                : context.tr('All copies are out'),
                            tone: jInt(b, ['available']) > 0 ? Tone.good : Tone.warn,
                            icon: jInt(b, ['available']) > 0 ? Icons.check_circle_rounded : Icons.hourglass_bottom_rounded,
                          ),
                        ]),
                      ),
                      if (jInt(b, ['total']) > 0) ...[
                        const SizedBox(width: 8),
                        FilledButton.tonal(
                          style: FilledButton.styleFrom(minimumSize: const Size(72, 44), padding: const EdgeInsets.symmetric(horizontal: 14)),
                          onPressed: () async {
                            if (await guard(context, () => ref.read(actionsProvider).reserveBook(jId(b), studentId: widget.reserveForStudentId),
                                success: context.tr('Book reserved'))) {
                              reload();
                            }
                          },
                          child: Text(context.tr('Reserve')),
                        ),
                      ],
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
    // The button stays enabled and says what is missing.
    if (_copy.text.trim().isEmpty) return showToast(context, context.tr('Enter the barcode or accession no. of the book.'), error: true);
    if (_reader.text.trim().isEmpty) return showToast(context, context.tr('Enter the ID of the reader.'), error: true);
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
    final t = Theme.of(context);
    // One scroll view: the issue form scrolls away so the list of loans gets the whole screen.
    return ResourceView(
      key: _list,
      path: ApiConstants.libraryLoans,
      query: {'status': _overdueOnly ? 'OVERDUE' : 'ACTIVE', 'limit': 100},
      builder: (context, d, reload) {
        final loans = d.list();
        return ListView(padding: kPagePadding, children: [
          AppCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Row(children: [
                const AreaIcon.soft(Area.clay, Icons.library_add_rounded, size: 36),
                const SizedBox(width: 10),
                Text(context.tr('Issue a book'), style: t.textTheme.titleSmall),
              ]),
              const SizedBox(height: 12),
              TextField(controller: _copy, decoration: InputDecoration(labelText: context.tr('Barcode or accession no.'))),
              const SizedBox(height: 10),
              TextField(
                controller: _reader,
                textCapitalization: TextCapitalization.characters,
                decoration: InputDecoration(labelText: context.tr('Reader ID'), hintText: 'STD-…'),
              ),
              const SizedBox(height: 12),
              BusyButton(label: context.tr('Issue book'), icon: Icons.library_add_rounded, busy: _busy, onPressed: _issue),
            ]),
          ),
          SectionTitle(context.tr('Books out now')),
          Wrap(spacing: 8, children: [
            ChoiceChip(showCheckmark: false, label: Text(context.tr('All on loan')), selected: !_overdueOnly, onSelected: (_) => setState(() => _overdueOnly = false)),
            ChoiceChip(
                key: const Key('desk-overdue-only'),
                showCheckmark: false,
                label: Text(context.tr('Overdue only')),
                selected: _overdueOnly,
                onSelected: (_) => setState(() => _overdueOnly = true)),
          ]),
          const SizedBox(height: 10),
          if (loans.isEmpty) FriendlyEmpty(compact: true, area: Area.clay, message: context.tr(_overdueOnly ? 'No overdue books. Well done!' : 'No books on loan')),
          for (final l in loans)
            _LoanCard(loan: l, showReader: true, actions: [
              FilledButton.icon(
                style: FilledButton.styleFrom(minimumSize: const Size(120, 44)),
                icon: const Icon(Icons.assignment_return_rounded, size: 18),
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
                  style: OutlinedButton.styleFrom(minimumSize: const Size(96, 44)),
                  onPressed: () async {
                    if (await guard(context, () => ref.read(actionsProvider).renewBook(jId(l)), success: context.tr('Loan renewed'))) reload();
                  },
                  child: Text(context.tr('Renew')),
                ),
            ]),
        ]);
      },
    );
  }
}
