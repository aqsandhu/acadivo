/// Data-loading widgets with offline cache, pull-to-refresh and pagination.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/json.dart';
import '../../core/repo.dart';
import '../../l10n/l10n.dart';
import 'widgets.dart';

/// Keeps what a tab shows fresh. The pages of the bottom bar stay alive behind each other: coming
/// back to one (its saved rows are shown at once) asks the server again, quietly. The same when
/// [refreshOn] says that something changed.
mixin _StaysFresh<T extends ConsumerStatefulWidget> on ConsumerState<T> {
  bool _shown = true;
  Listenable? _signal;

  Listenable? get refreshOn;

  /// Also when a page or sheet that lay on top is closed (home screens).
  bool get refreshOnReturn;
  bool get refreshOnShow;
  Future<void> reload();

  void _changed() {
    if (mounted) reload();
  }

  void _listen() {
    if (identical(_signal, refreshOn)) return;
    _signal?.removeListener(_changed);
    _signal = refreshOn?..addListener(_changed);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _listen();
    if (!refreshOnShow) return;
    final shown = Visibility.of(context) && (!refreshOnReturn || (ModalRoute.isCurrentOf(context) ?? true));
    final again = shown && !_shown;
    _shown = shown;
    if (again) WidgetsBinding.instance.addPostFrameCallback((_) => _changed());
  }

  @override
  void didUpdateWidget(T oldWidget) {
    super.didUpdateWidget(oldWidget);
    _listen();
  }

  @override
  void dispose() {
    _signal?.removeListener(_changed);
    super.dispose();
  }
}

/// Loads one API resource. Paints the last saved answer instantly, then
/// replaces it with the fresh one. The [builder] must return a scrollable
/// (e.g. ListView) so pull-to-refresh works.
class ResourceView extends ConsumerStatefulWidget {
  const ResourceView({
    super.key,
    required this.path,
    this.query,
    required this.builder,
    this.loadingBuilder,
    this.errorBuilder,
    this.showSavedStrip = true,
    this.refreshOn,
    this.refreshOnReturn = false,
    this.refreshOnShow = true,
  });
  final String path;
  final Map<String, dynamic>? query;
  final Widget Function(BuildContext context, Cached data, Future<void> Function() refresh) builder;

  /// Shown while the first answer loads (default: [SkeletonList]).
  final WidgetBuilder? loadingBuilder;

  /// Shown when the first load fails and nothing is saved (default: [ErrorState]).
  final Widget Function(BuildContext context, Object error, VoidCallback retry)? errorBuilder;

  /// `false` when the page shows [SavedDataStrip] itself (e.g. under its own header;
  /// check `data.fromCache`).
  final bool showSavedStrip;

  /// Loads again whenever this notifies (e.g. `AppActions.moneyMoved`).
  final Listenable? refreshOn;

  /// Loads again when the page that lay on top of this one is closed.
  final bool refreshOnReturn;

  /// Loads again when its tab is chosen again. `false` for a page with a form (typed words stay).
  final bool refreshOnShow;

  @override
  ConsumerState<ResourceView> createState() => ResourceViewState();
}

class ResourceViewState extends ConsumerState<ResourceView> with _StaysFresh<ResourceView> {
  @override
  Listenable? get refreshOn => widget.refreshOn;
  @override
  bool get refreshOnReturn => widget.refreshOnReturn;
  @override
  bool get refreshOnShow => widget.refreshOnShow;

  Cached? _data;
  Object? _error;
  int _seq = 0;

  @override
  void initState() {
    super.initState();
    _data = ref.read(repoProvider).peek(widget.path, query: widget.query);
    reload();
  }

  @override
  void didUpdateWidget(ResourceView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.path != widget.path || '${oldWidget.query}' != '${widget.query}') {
      _data = ref.read(repoProvider).peek(widget.path, query: widget.query);
      reload();
    }
  }

  @override
  Future<void> reload() async {
    final seq = ++_seq;
    try {
      final d = await ref.read(repoProvider).fetch(widget.path, query: widget.query);
      if (!mounted || seq != _seq) return;
      setState(() {
        _data = d;
        _error = null;
      });
    } catch (e) {
      if (!mounted || seq != _seq) return;
      setState(() => _error = e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final d = _data;
    if (d == null) {
      if (_error != null) {
        return widget.errorBuilder?.call(context, _error!, reload) ?? ErrorState(error: _error!, onRetry: reload);
      }
      return widget.loadingBuilder?.call(context) ?? const SkeletonList();
    }
    return Column(children: [
      if (d.fromCache && widget.showSavedStrip) const SavedDataStrip(),
      Expanded(child: RefreshIndicator(onRefresh: reload, child: widget.builder(context, d, reload))),
    ]);
  }
}

typedef ItemBuilder = Widget Function(BuildContext context, Json item, VoidCallback reload);

/// Paginated list (`?page=&limit=` → `meta.totalPages`). First page is cached
/// for offline use; more pages load as the user scrolls.
class PagedList extends ConsumerStatefulWidget {
  const PagedList({
    super.key,
    required this.path,
    required this.itemBuilder,
    this.query,
    this.hints = const [],
    this.emptyMessage,
    this.emptyIcon = Icons.inbox_outlined,
    this.header,
    this.pageSize = 20,
    this.padding = kPagePadding,
    this.filter,
    this.sort,
    this.emptyBuilder,
    this.groupHeader,
    this.headerBuilder,
    this.refreshOn,
  });

  final String path;
  final Map<String, dynamic>? query;

  /// Loads the first page again whenever this notifies (e.g. `AppActions.moneyMoved`).
  final Listenable? refreshOn;
  final List<String> hints;
  final ItemBuilder itemBuilder;
  final String? emptyMessage;
  final IconData emptyIcon;

  /// Optional widget rendered above the items (scrolls with them).
  final Widget? header;

  /// Like [header], but told how many rows the server has in all (the count of loaded rows when it does not say).
  final Widget Function(BuildContext context, int total)? headerBuilder;
  final int pageSize;
  final EdgeInsets padding;

  /// Optional client-side filter (e.g. quick search on loaded rows).
  final bool Function(Json item)? filter;
  final int Function(Json a, Json b)? sort;

  /// Replaces the default empty state (e.g. a `FriendlyEmpty` with a first step).
  final WidgetBuilder? emptyBuilder;

  /// A heading above [item] when it starts a new group ("Today", "Teachers");
  /// [previous] is the row before it (null for the first). Return null for none.
  final Widget? Function(BuildContext context, Json? previous, Json item)? groupHeader;

  @override
  ConsumerState<PagedList> createState() => PagedListState();
}

class PagedListState extends ConsumerState<PagedList> with _StaysFresh<PagedList> {
  @override
  Listenable? get refreshOn => widget.refreshOn;
  @override
  bool get refreshOnReturn => false;
  @override
  bool get refreshOnShow => true;

  final _items = <Json>[];
  final _scroll = ScrollController();
  Object? _error;
  bool _loading = false;
  bool _loadedOnce = false;
  bool _fromCache = false;
  bool _hasMore = false;
  int _page = 0;
  int _seq = 0;
  int _total = -1;

  Map<String, dynamic> _q(int page) => {...?widget.query, 'page': page, 'limit': widget.pageSize};

  @override
  void initState() {
    super.initState();
    final c = ref.read(repoProvider).peek(widget.path, query: _q(1));
    if (c != null) {
      _items.addAll(c.list(widget.hints));
      _loadedOnce = true;
      _fromCache = true;
    }
    _scroll.addListener(_onScroll);
    reload();
  }

  @override
  void didUpdateWidget(PagedList oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.path != widget.path || '${oldWidget.query}' != '${widget.query}') {
      _items.clear();
      _loadedOnce = false;
      reload();
    }
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  void _onScroll() {
    if (_hasMore && !_loading && _scroll.position.extentAfter < 400) _load(_page + 1);
  }

  @override
  Future<void> reload() => _load(1);

  Future<void> _load(int page) async {
    final seq = ++_seq;
    setState(() => _loading = true);
    try {
      final d = await ref.read(repoProvider).fetch(widget.path, query: _q(page), cache: page == 1);
      if (!mounted || seq != _seq) return;
      var rows = d.list(widget.hints);
      if (page > 1) {
        // Endpoints without pagination return everything again: keep only new rows.
        final known = _items.map(jId).where((id) => id.isNotEmpty).toSet();
        rows = rows.where((r) => !known.contains(jId(r))).toList();
      }
      setState(() {
        if (page == 1) _items.clear();
        _items.addAll(rows);
        _page = page;
        _total = jInt(d.meta, ['total'], -1);
        _fromCache = d.fromCache;
        _hasMore = !d.fromCache &&
            rows.isNotEmpty &&
            (d.meta.isNotEmpty ? page < d.totalPages : rows.length >= widget.pageSize);
        _error = null;
        _loadedOnce = true;
        _loading = false;
      });
    } catch (e) {
      if (!mounted || seq != _seq) return;
      setState(() {
        _error = e;
        _loading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    if (!_loadedOnce) {
      return _error != null ? ErrorState(error: _error!, onRetry: reload) : const SkeletonList();
    }
    var rows = widget.filter == null ? _items : _items.where(widget.filter!).toList();
    if (widget.sort != null) rows = [...rows]..sort(widget.sort);
    final empty = rows.isEmpty;
    // No counting header over an empty list: the empty state speaks for itself.
    final header = widget.header ?? (widget.headerBuilder == null || empty ? null : widget.headerBuilder!(context, widget.filter != null || _total < rows.length ? rows.length : _total));
    final head = header == null ? 0 : 1;
    return Column(children: [
      if (_fromCache) const SavedDataStrip(),
      Expanded(
        child: RefreshIndicator(
          onRefresh: reload,
          child: ListView.separated(
            controller: _scroll,
            physics: const AlwaysScrollableScrollPhysics(),
            padding: widget.padding,
            itemCount: head + (empty ? 1 : rows.length) + (_hasMore ? 1 : 0),
            separatorBuilder: (_, __) => const SizedBox(height: 10),
            itemBuilder: (context, i) {
              if (head == 1 && i == 0) return header!;
              final idx = i - head;
              if (empty && widget.emptyBuilder != null) return widget.emptyBuilder!(context);
              if (empty) {
                return Padding(
                  padding: const EdgeInsets.only(top: 48),
                  child: EmptyState(
                    message: widget.emptyMessage ?? context.tr('Nothing here yet'),
                    icon: widget.emptyIcon,
                  ),
                );
              }
              if (idx >= rows.length) {
                return const Padding(
                  padding: EdgeInsets.all(16),
                  child: Center(child: SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2.4))),
                );
              }
              final item = widget.itemBuilder(context, rows[idx], reload);
              final group = widget.groupHeader?.call(context, idx == 0 ? null : rows[idx - 1], rows[idx]);
              if (group == null) return item;
              return Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [group, item]);
            },
          ),
        ),
      ),
    ]);
  }
}
