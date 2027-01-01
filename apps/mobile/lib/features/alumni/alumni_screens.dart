/// Alumni network (Phase 2, free).
///  - Alumni (role ALUMNI): events and news with RSVP and comments, the opt-in directory,
///    jobs and internships (their own posts are reviewed by the school), mentorship requests
///    from students, and their profile with privacy switches.
///  - Students: mentors, the job board (read-only) and their own requests.
///  - Principal / administration: review alumni job posts and mentorship requests.
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../constants/api_constants.dart';
import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../attendance/class_life.dart';
import '../common/form_page.dart';
import '../common/resource.dart';
import '../common/widgets.dart';

/// Only https links are ever opened (the API validates too).
Uri? safeHttps(String url) {
  final u = Uri.tryParse(url.trim());
  if (u == null || u.scheme != 'https' || u.host.isEmpty || u.userInfo.isNotEmpty) return null;
  return u;
}

String postKindLabel(String kind) => switch (kind) {
      'EVENT' => 'Event',
      'NEWS' => 'News',
      'INTERNSHIP' => 'Internship',
      _ => 'Job',
    };

String postStatusLabel(String s) => switch (s) {
      'PENDING' => 'Waiting for review',
      'REJECTED' => 'Not approved',
      _ => 'Published',
    };

Tone postTone(String s) => switch (s) {
      'APPROVED' => Tone.good,
      'REJECTED' => Tone.bad,
      _ => Tone.warn,
    };

String requestStatusLabel(String s) => switch (s) {
      'PENDING_ADMIN' => 'Waiting for the school',
      'PENDING_MENTOR' => 'Waiting for the mentor',
      'ACCEPTED' => 'Accepted',
      'DECLINED' => 'Declined',
      'REJECTED' => 'Not approved',
      _ => 'Cancelled',
    };

Tone requestTone(String s) => switch (s) {
      'ACCEPTED' => Tone.good,
      'DECLINED' || 'REJECTED' => Tone.bad,
      'CANCELLED' => Tone.neutral,
      _ => Tone.warn,
    };

IconData _kindIcon(String kind) => switch (kind) {
      'EVENT' => Icons.event_rounded,
      'NEWS' => Icons.newspaper_rounded,
      'INTERNSHIP' => Icons.school_rounded,
      _ => Icons.work_rounded,
    };

Area _kindArea(String kind) => switch (kind) {
      'EVENT' => Area.indigo,
      'NEWS' => Area.rose,
      'INTERNSHIP' => Area.sky,
      _ => Area.clay,
    };

// ── Posts ──────────────────────────────────────────────────────────────────

class AlumniPostCard extends ConsumerWidget {
  const AlumniPostCard({super.key, required this.post, required this.reload, this.canRsvp = false, this.canDiscuss = false, this.actions = const []});
  final Json post;
  final VoidCallback reload;

  /// Alumni answer event invitations.
  final bool canRsvp;

  /// Alumni and staff open the discussion; students only read the job board.
  final bool canDiscuss;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = Theme.of(context);
    final p = post;
    final kind = jStr(p, ['kind']);
    final status = jStr(p, ['status'], 'APPROVED');
    final link = safeHttps(jStr(p, ['applyUrl']));
    final my = jStr(p, ['myRsvp']);
    final s = t.colorScheme;
    final at = jDate(p, ['eventAt']);
    final area = _kindArea(kind);
    final open = canDiscuss && status == 'APPROVED';
    final content = jStr(p, ['content']);
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: AppCard(
        onTap: open ? () => push(context, AlumniPostScreen(id: jId(p))).then((_) => reload()) : null,
        padding: const EdgeInsets.fromLTRB(14, 14, 14, 12),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (kind == 'EVENT' && at != null) DateTile(at, area: area, size: 52) else AreaIcon(area, _kindIcon(kind), size: 48, solid: false),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(context.tr(postKindLabel(kind)), style: t.textTheme.labelSmall?.copyWith(color: context.area(area).text, fontWeight: FontWeight.w700)),
                Text(jStr(p, ['title']),
                    style: writtenStyle(context, t.textTheme.titleMedium, jStr(p, ['title'])), maxLines: 3, overflow: TextOverflow.ellipsis, textDirection: textDirectionOf(jStr(p, ['title'])), textAlign: appStart(context)),
                Text([jStr(p, ['author.name']), fmtAgo(jDate(p, ['createdAt']), context.lang)].where((x) => x.isNotEmpty).dots(context.isUrdu),
                    style: t.textTheme.bodySmall),
              ]),
            ),
          ]),
          if (status != 'APPROVED') ...[const SizedBox(height: 8), StatusChip(postStatusLabel(status), tone: postTone(status))],
          if (at != null || jStr(p, ['location']).isNotEmpty || jStr(p, ['company']).isNotEmpty) ...[
            const SizedBox(height: 10),
            Wrap(spacing: 14, runSpacing: 4, children: [
              if (at != null) IconWords(Icons.schedule_rounded, context.dayTimeWords(at), bold: true),
              if (jStr(p, ['company']).isNotEmpty) IconWords(Icons.apartment_rounded, _own(context, jStr(p, ['company'])), bold: true),
              if (jStr(p, ['location']).isNotEmpty) IconWords(Icons.place_rounded, _own(context, jStr(p, ['location']))),
            ]),
          ],
          if (content.isNotEmpty) ...[
            const SizedBox(height: 8),
            Text(content, textDirection: textDirectionOf(content), textAlign: appStart(context), style: writtenStyle(context, t.textTheme.bodyMedium, content), maxLines: open ? 4 : null, overflow: open ? TextOverflow.ellipsis : null),
          ],
          if (jStr(p, ['moderationNote']).isNotEmpty)
            Padding(
                padding: const EdgeInsets.only(top: 8),
                child: HintStrip('${context.tr('Note')}: ${bidiIsolate(jStr(p, ['moderationNote']))}', tone: status == 'REJECTED' ? Tone.bad : Tone.info)),
          if (kind == 'EVENT' && status == 'APPROVED' && canRsvp) ...[
            const SizedBox(height: 12),
            Text(context.tr('Will you come?'), style: t.textTheme.labelMedium?.copyWith(color: s.onSurfaceVariant)),
            const SizedBox(height: 6),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final (value, label, icon, tone) in const [
                ('GOING', 'Going', Icons.check_circle_rounded, Area.leaf),
                ('MAYBE', 'Maybe', Icons.help_rounded, Area.marigold),
                ('NOT_GOING', "Can't go", Icons.cancel_rounded, Area.slate),
              ])
                PickChip(
                  key: Key('rsvp-${jId(p)}-$value'),
                  label: context.tr(label),
                  icon: icon,
                  area: tone,
                  selected: my == value,
                  onTap: () async {
                    if (await guard(context, () => ref.read(actionsProvider).rsvpAlumniEvent(jId(p), value))) reload();
                  },
                ),
            ]),
          ],
          if (link != null) ...[
            const SizedBox(height: 12),
            FilledButton.tonalIcon(
                style: FilledButton.styleFrom(minimumSize: const Size(double.infinity, 48)),
                onPressed: () => launchUrl(link, mode: LaunchMode.externalApplication),
                icon: const Icon(Icons.open_in_new_rounded, size: 18),
                label: Text(context.tr('Apply / learn more'))),
          ],
          if ((kind == 'EVENT' && status == 'APPROVED') || open || actions.isNotEmpty) ...[
            const SizedBox(height: 10),
            Wrap(spacing: 14, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
              if (kind == 'EVENT' && status == 'APPROVED') IconWords(Icons.groups_rounded, context.tr('{n} going', {'n': jInt(p, ['goingCount'])})),
              if (open) IconWords(Icons.chat_bubble_outline_rounded, context.tr('{n} comments', {'n': jInt(p, ['commentCount'])})),
              ...actions,
            ]),
          ],
        ]),
      ),
    );
  }
}

/// One post with its discussion.
class AlumniPostScreen extends ConsumerStatefulWidget {
  const AlumniPostScreen({super.key, required this.id});
  final String id;
  @override
  ConsumerState<AlumniPostScreen> createState() => _AlumniPostScreenState();
}

class _AlumniPostScreenState extends ConsumerState<AlumniPostScreen> {
  final _text = TextEditingController();
  final _view = GlobalKey<ResourceViewState>();
  bool _sending = false;

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final v = _text.text.trim();
    if (v.isEmpty || _sending) return;
    setState(() => _sending = true);
    final ok = await guard(context, () => ref.read(actionsProvider).commentOnAlumniPost(widget.id, v));
    if (!mounted) return;
    setState(() => _sending = false);
    if (ok) {
      _text.clear();
      await _view.currentState?.reload();
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Discussion'))),
      body: Column(children: [
        Expanded(
          child: ResourceView(
            key: _view,
            path: ApiConstants.alumniPost(widget.id),
            builder: (context, data, refresh) {
              final comments = jList(data.map['comments']);
              return ListView(padding: kPagePadding, children: [
                AlumniPostCard(post: data.map, reload: refresh),
                SectionTitle(context.tr('Comments')),
                if (comments.isEmpty)
                  HintStrip(context.tr('No comments yet'), area: Area.indigo, icon: Icons.chat_bubble_outline_rounded)
                else
                  AppCard(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
                    child: Column(children: [
                      for (var i = 0; i < comments.length; i++) ...[
                        if (i > 0) const Divider(height: 1),
                        Padding(
                          padding: const EdgeInsets.symmetric(vertical: 10),
                          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Avatar(name: jStr(comments[i], ['author.name']), url: jStr(comments[i], ['author.avatar']), radius: 16),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                Text(context.dot([jStr(comments[i], ['author.name']), fmtAgo(jDate(comments[i], ['createdAt']), context.lang)]),
                                    style: t.textTheme.bodySmall),
                                Text(jStr(comments[i], ['content']),
                                    textDirection: textDirectionOf(jStr(comments[i], ['content'])),
                                    textAlign: appStart(context),
                                    style: writtenStyle(context, t.textTheme.bodyMedium, jStr(comments[i], ['content']))),
                              ]),
                            ),
                          ]),
                        ),
                      ],
                    ]),
                  ),
              ]);
            },
          ),
        ),
        StickyBar(
          child: Row(children: [
              Expanded(
                child: TextField(
                  key: const Key('comment-field'),
                  controller: _text,
                  maxLength: 1000,
                  minLines: 1,
                  maxLines: 4,
                  decoration: InputDecoration(hintText: context.tr('Write a comment'), counterText: ''),
                ),
              ),
              const SizedBox(width: 8),
              IconButton.filled(
                  key: const Key('comment-send'), tooltip: context.tr('Send'), onPressed: _sending ? null : _send, icon: const Icon(Icons.send_rounded)),
          ]),
        ),
      ]),
    );
  }
}

/// A list of posts of one or more kinds.
class _PostList extends StatelessWidget {
  const _PostList({super.key, required this.query, this.canRsvp = false, this.canDiscuss = false, this.empty = 'No posts yet', this.actionsFor, this.jobsOnly = false, this.fab = false});

  /// The screen has a floating button: the list keeps room under it.
  final bool fab;

  /// The job board shows jobs and internships only (events / news have their own screen).
  final bool jobsOnly;
  final Map<String, dynamic> query;
  final bool canRsvp;
  final bool canDiscuss;
  final String empty;
  final List<Widget> Function(BuildContext context, Json post, VoidCallback reload)? actionsFor;
  @override
  Widget build(BuildContext context) => PagedList(
        path: ApiConstants.alumniPosts,
        query: query,
        pageSize: 15,
        padding: fab ? underFab(context) : kPagePadding,
        emptyBuilder: (context) => FriendlyEmpty(area: jobsOnly ? Area.clay : Area.indigo, message: context.tr(empty)),
        filter: jobsOnly ? (p) => const ['JOB', 'INTERNSHIP'].contains(jStr(p, ['kind'])) : null,
        itemBuilder: (c, p, reload) =>
            AlumniPostCard(post: p, reload: reload, canRsvp: canRsvp, canDiscuss: canDiscuss, actions: actionsFor?.call(c, p, reload) ?? const []),
      );
}

/// Alumni home: events and news from the institution.
class AlumniFeedScreen extends StatelessWidget {
  const AlumniFeedScreen({super.key, this.embedded = false});

  /// true = shown inside the home tab (no own app bar).
  final bool embedded;
  @override
  Widget build(BuildContext context) {
    final tabs = TabBar(tabs: [Tab(text: context.tr('Events')), Tab(text: context.tr('News'))]);
    const views = TabBarView(children: [
      _PostList(query: {'kind': 'EVENT'}, canRsvp: true, canDiscuss: true, empty: 'No events yet'),
      _PostList(query: {'kind': 'NEWS'}, canDiscuss: true, empty: 'No news yet'),
    ]);
    return DefaultTabController(
      length: 2,
      child: embedded
          ? Column(children: [tabs, const Expanded(child: views)])
          : Scaffold(appBar: AreaAppBar(title: Text(context.tr('Events & news')), bottom: tabs), body: views),
    );
  }
}

/// Jobs and internships. Alumni may share one (reviewed by the school) and see their own posts.
class AlumniJobsScreen extends ConsumerStatefulWidget {
  const AlumniJobsScreen({super.key, this.canPost = false});
  final bool canPost;
  @override
  ConsumerState<AlumniJobsScreen> createState() => _AlumniJobsScreenState();
}

class _AlumniJobsScreenState extends ConsumerState<AlumniJobsScreen> {
  int _version = 0;

  Future<void> _share() async {
    await push(
      context,
      FormPage(
        title: context.tr('Share a job or internship'),
        intro: context.tr('The school reviews your post before others can see it.'),
        submitLabel: 'Send for review',
        successMessage: context.tr('Sent to the school for review'),
        fields: const [
          FieldSpec('kind', 'Kind of post', type: FieldType.choice, options: [Choice('JOB', 'Job'), Choice('INTERNSHIP', 'Internship')], initial: 'JOB'),
          FieldSpec('title', 'Title', minLength: 3),
          FieldSpec('company', 'Company', required: false),
          FieldSpec('location', 'Place', required: false),
          FieldSpec('content', 'Details', type: FieldType.multiline),
          FieldSpec('applyUrl', 'Link to apply', required: false, hint: 'https://'),
        ],
        onSubmit: (v, _) async {
          final url = '${v['applyUrl'] ?? ''}'.trim();
          if (url.isNotEmpty && safeHttps(url) == null) throw ApiException('The link must start with https://');
          await ref.read(actionsProvider).createAlumniPost(
                kind: '${v['kind'] ?? 'JOB'}',
                title: '${v['title']}',
                content: '${v['content']}',
                company: '${v['company'] ?? ''}',
                location: '${v['location'] ?? ''}',
                applyUrl: url,
              );
        },
      ),
    );
    if (mounted) setState(() => _version++);
  }

  @override
  Widget build(BuildContext context) {
    final board = _PostList(
        key: ValueKey('board-$_version'),
        query: const {'status': 'APPROVED'},
        canDiscuss: widget.canPost,
        empty: 'No jobs or internships right now',
        jobsOnly: true,
        fab: widget.canPost);
    if (!widget.canPost) {
      return Scaffold(appBar: AreaAppBar(title: Text(context.tr('Jobs & internships'))), body: board);
    }
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AreaAppBar(
          title: Text(context.tr('Jobs & internships')),
          bottom: TabBar(tabs: [Tab(text: context.tr('Jobs')), Tab(text: context.tr('My posts'))]),
        ),
        floatingActionButton: FloatingActionButton.extended(
            key: const Key('share-job'), onPressed: _share, icon: const Icon(Icons.add_rounded), label: Text(context.tr('Share a job'))),
        body: TabBarView(children: [
          board,
          _PostList(
            key: ValueKey('mine-$_version'),
            fab: true,
            query: const {'mine': 'true'},
            empty: 'You have not shared anything yet',
            actionsFor: (c, p, reload) => [
              TextButton(
                onPressed: () async {
                  if (!await confirm(c, c.tr('Delete this post?'), danger: true)) return;
                  if (!c.mounted) return;
                  if (await guard(c, () => ref.read(actionsProvider).deleteAlumniPost(jId(p)))) reload();
                },
                child: Text(c.tr('Delete')),
              ),
            ],
          ),
        ]),
      ),
    );
  }
}

// ── Directory + mentors ────────────────────────────────────────────────────

/// What an alumnus chose to share — nothing else is ever sent by the server.
class AlumnusCard extends StatelessWidget {
  const AlumnusCard({super.key, required this.person, this.action});
  final Json person;
  final Widget? action;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final p = person;
    final work = [jStr(p, ['occupation']), jStr(p, ['organization'])].where((x) => x.isNotEmpty).dots(context.isUrdu);
    final link = safeHttps(jStr(p, ['linkedinUrl']));
    final mentor = jBool(p, ['mentorshipOptIn']);
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: AppCard(
        padding: const EdgeInsets.fromLTRB(14, 14, 14, 12),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Avatar(name: jStr(p, ['name']), url: jStr(p, ['avatar']), radius: 26),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(jStr(p, ['name']), maxLines: 2, overflow: TextOverflow.ellipsis, style: t.textTheme.titleMedium),
                const SizedBox(height: 4),
                Wrap(spacing: 6, runSpacing: 6, children: [
                  StatusChip(context.tr('Batch of {year}', {'year': jInt(p, ['batchYear'])}), tone: Tone.neutral, icon: Icons.school_rounded),
                  if (mentor) StatusChip(context.tr('Mentor'), tone: Tone.info, icon: Icons.volunteer_activism_rounded),
                ]),
              ]),
            ),
          ]),
          if (work.isNotEmpty || jStr(p, ['university']).isNotEmpty || jStr(p, ['currentCity']).isNotEmpty) ...[
            const SizedBox(height: 10),
            if (work.isNotEmpty) Padding(padding: const EdgeInsets.only(bottom: 4), child: IconWords(Icons.work_rounded, work, color: t.colorScheme.onSurface, bold: true)),
            if (jStr(p, ['university']).isNotEmpty)
              Padding(padding: const EdgeInsets.only(bottom: 4), child: IconWords(Icons.account_balance_rounded, _own(context, jStr(p, ['university'])))),
            if (jStr(p, ['currentCity']).isNotEmpty) IconWords(Icons.place_rounded, _own(context, jStr(p, ['currentCity']))),
          ],
          if (jStr(p, ['mentorshipTopics']).isNotEmpty)
            Padding(
                padding: const EdgeInsets.only(top: 10),
                child: HintStrip('${context.tr('Can help with')}: ${bidiIsolate(jStr(p, ['mentorshipTopics']))}', area: Area.coral, icon: Icons.lightbulb_rounded)),
          if (link != null || action != null)
            Padding(
              padding: const EdgeInsets.only(top: 12),
              child: Row(children: [
                if (link != null)
                  OutlinedButton.icon(
                      style: compactOutlined,
                      onPressed: () => launchUrl(link, mode: LaunchMode.externalApplication),
                      icon: const Icon(Icons.open_in_new_rounded, size: 18),
                      label: const Text('LinkedIn')),
                if (link != null && action != null) const SizedBox(width: 8),
                if (action != null) Expanded(child: action!),
              ]),
            ),
        ]),
      ),
    );
  }
}

/// A side button inside a card (the theme's buttons are full width).
final ButtonStyle compactOutlined = OutlinedButton.styleFrom(minimumSize: const Size(64, 48), padding: const EdgeInsets.symmetric(horizontal: 14));

class AlumniDirectoryScreen extends StatefulWidget {
  const AlumniDirectoryScreen({super.key});
  @override
  State<AlumniDirectoryScreen> createState() => _AlumniDirectoryScreenState();
}

class _AlumniDirectoryScreenState extends State<AlumniDirectoryScreen> {
  String _q = '';
  String _city = '';
  String _batch = '';
  Timer? _typing;

  /// The list follows the typing (after a short pause), like every other search box of the app;
  /// before, nothing happened until the keyboard's search key was pressed.
  void _soon(VoidCallback apply) {
    _typing?.cancel();
    _typing = Timer(const Duration(milliseconds: 450), () {
      if (mounted) setState(apply);
    });
  }

  @override
  void dispose() {
    _typing?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Alumni directory'))),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
          child: Column(children: [
            TextField(
              key: const Key('directory-search'),
              textInputAction: TextInputAction.search,
              decoration: InputDecoration(prefixIcon: const Icon(Icons.search_rounded), hintText: context.tr('Search by name')),
              onChanged: (v) => _soon(() => _q = v.trim()),
              onSubmitted: (v) => setState(() => _q = v.trim()),
            ),
            const SizedBox(height: 8),
            Row(children: [
              Expanded(
                child: TextField(
                  textInputAction: TextInputAction.search,
                  decoration: InputDecoration(prefixIcon: const Icon(Icons.place_outlined, size: 20), hintText: context.tr('City')),
                  onChanged: (v) => _soon(() => _city = v.trim()),
                  onSubmitted: (v) => setState(() => _city = v.trim()),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: TextField(
                  keyboardType: TextInputType.number,
                  textInputAction: TextInputAction.search,
                  decoration: InputDecoration(prefixIcon: const Icon(Icons.school_outlined, size: 20), hintText: context.tr('Batch year')),
                  onChanged: (v) => _soon(() => _batch = RegExp(r'^\d{4}$').hasMatch(v.trim()) ? v.trim() : ''),
                  onSubmitted: (v) => setState(() => _batch = RegExp(r'^\d{4}$').hasMatch(v.trim()) ? v.trim() : ''),
                ),
              ),
            ]),
          ]),
        ),
        Expanded(
          child: PagedList(
            path: ApiConstants.alumniDirectory,
            query: {if (_q.isNotEmpty) 'q': _q, if (_city.isNotEmpty) 'city': _city, if (_batch.isNotEmpty) 'batch': _batch},
            emptyBuilder: (context) => FriendlyEmpty(
              area: Area.slate,
              title: context.tr(_q.isEmpty && _city.isEmpty && _batch.isEmpty ? 'Nobody to show yet' : 'Nobody found'),
              message: context.tr(_q.isEmpty && _city.isEmpty && _batch.isEmpty
                  ? 'Nobody to show yet. Alumni appear here once they switch the directory on in their profile.'
                  : 'Try another name, city or batch year.'),
            ),
            itemBuilder: (c, p, _) => AlumnusCard(person: p),
          ),
        ),
      ]),
    );
  }
}

// ── Mentorship ─────────────────────────────────────────────────────────────

class _RequestCard extends StatelessWidget {
  const _RequestCard({required this.request, required this.viewer, this.actions = const []});
  final Json request;

  /// STUDENT | ALUMNI | STAFF: decides whose name is shown.
  final String viewer;
  final List<Widget> actions;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final r = request;
    final status = jStr(r, ['status']);
    final who = [
      if (viewer != 'STUDENT') context.tr('From {name}', {'name': [jStr(r, ['student.name']), context.cls(jStr(r, ['student.className']))].where((x) => x.isNotEmpty).dots(context.isUrdu)}),
      if (viewer != 'ALUMNI') context.tr('To {name}', {'name': jStr(r, ['mentor.name'])}),
    ].join('\n');
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: AppCard(
        padding: const EdgeInsets.fromLTRB(14, 14, 14, 12),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const AreaIcon(Area.coral, Icons.volunteer_activism_rounded, size: 44, solid: false),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(jStr(r, ['topic']),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    textDirection: textDirectionOf(jStr(r, ['topic'])),
                    textAlign: appStart(context),
                    style: writtenStyle(context, t.textTheme.titleMedium, jStr(r, ['topic']))),
                Text(who, style: t.textTheme.bodySmall),
              ]),
            ),
          ]),
          const SizedBox(height: 8),
          StatusChip(requestStatusLabel(status), tone: requestTone(status)),
          const SizedBox(height: 8),
          Text(jStr(r, ['message']),
              textDirection: textDirectionOf(jStr(r, ['message'])), textAlign: appStart(context), style: writtenStyle(context, t.textTheme.bodyMedium, jStr(r, ['message']))),
          if (jStr(r, ['adminNote']).isNotEmpty)
            Padding(padding: const EdgeInsets.only(top: 8), child: HintStrip('${context.tr('Note from the school')}: ${bidiIsolate(jStr(r, ['adminNote']))}', tone: Tone.info)),
          if (jStr(r, ['mentorReply']).isNotEmpty)
            Container(
              width: double.infinity,
              margin: const EdgeInsets.only(top: 8),
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(color: Tone.good.soft(t.colorScheme), borderRadius: BorderRadius.circular(12)),
              child: Text('${context.tr("Mentor's reply")}: ${bidiIsolate(jStr(r, ['mentorReply']))}', key: const Key('mentor-reply'), style: t.textTheme.bodyMedium),
            ),
          if (actions.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 12),
              child: Row(children: [
                for (var i = 0; i < actions.length; i++) ...[if (i > 0) const SizedBox(width: 8), Expanded(child: actions[i])],
              ]),
            ),
        ]),
      ),
    );
  }
}

/// Asks for an optional note, returns it ('' = none) or null when cancelled.
Future<String?> _askNote(BuildContext context, String title, String label, {String? hint}) {
  final ctrl = TextEditingController();
  return showDialog<String>(
    context: context,
    builder: (c) => AlertDialog(
      scrollable: true, // with the keyboard open little room is left
      title: Text(title),
      content: TextField(
        key: const Key('note-field'),
        controller: ctrl,
        maxLines: 3,
        maxLength: 300,
        decoration: InputDecoration(labelText: '$label (${c.tr('optional')})', helperText: hint, helperMaxLines: 3),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(c), child: Text(c.tr('Cancel'))),
        FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(88, 44)), key: const Key('note-ok'), onPressed: () => Navigator.pop(c, ctrl.text.trim()), child: Text(title)),
      ],
    ),
  );
}

/// A name a person typed (a company, a city) shown alone on a line: sealed in its own direction
/// when that differs from the app's, so "Lahore, Pakistan." keeps its full stop at the end in Urdu.
String _own(BuildContext context, String text) {
  final rtl = startsRtl(text);
  return rtl == null || rtl == (Directionality.of(context) == TextDirection.rtl) ? text : bidiIsolate(text);
}

/// Mentor inbox: requests the school already approved.
class MentorInboxScreen extends ConsumerWidget {
  const MentorInboxScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) => Scaffold(
        appBar: AreaAppBar(title: Text(context.tr('Mentorship'))),
        body: PagedList(
          path: ApiConstants.alumniRequests,
          emptyBuilder: (context) => FriendlyEmpty(
            area: Area.coral,
            title: context.tr('No requests yet'),
            message: context.tr('No requests yet. Switch mentorship on in your profile to hear from students.'),
            examples: [
              context.tr('How did you choose your field?'),
              context.tr('How should I prepare for university admission?'),
              context.tr('What is a working day like in your job?'),
            ],
            actionLabel: context.tr('My alumni profile'),
            actionIcon: Icons.badge_rounded,
            onAction: () => push(context, const AlumniProfileScreen()),
          ),
          itemBuilder: (c, r, reload) {
            Future<void> answer(bool accept) async {
              final reply = await _askNote(c, c.tr(accept ? 'Accept' : 'Decline'), c.tr('Your reply to the student'),
                  hint: accept ? c.tr('Share how the student can reach you. Only this student will see it.') : null);
              if (reply == null || !c.mounted) return;
              if (await guard(c, () => ref.read(actionsProvider).respondMentorship(jId(r), accept, reply: reply), success: c.tr('Answer sent'))) reload();
            }

            return _RequestCard(request: r, viewer: 'ALUMNI', actions: [
              if (jStr(r, ['status']) == 'PENDING_MENTOR') ...[
                FilledButton(key: Key('accept-${jId(r)}'), onPressed: () => answer(true), child: Text(c.tr('Accept'))),
                OutlinedButton(onPressed: () => answer(false), child: Text(c.tr('Decline'))),
              ],
            ]);
          },
        ),
      );
}

/// Students: mentors, the job board and their own requests.
class StudentAlumniScreen extends ConsumerWidget {
  const StudentAlumniScreen({super.key});

  Future<void> _ask(BuildContext context, WidgetRef ref, Json mentor) => push(
        context,
        FormPage(
          title: context.tr('Ask {name} for guidance', {'name': jStr(mentor, ['name'])}),
          intro: context.tr('Your school reviews the request first. If the mentor accepts, you will see their reply here.'),
          submitLabel: 'Send request',
          successMessage: context.tr('Request sent to your school for approval'),
          fields: const [
            FieldSpec('topic', 'Topic', minLength: 3),
            FieldSpec('message', 'Your message', type: FieldType.multiline, minLength: 10, hint: 'Say who you are and what you want to know'),
          ],
          onSubmit: (v, _) => ref.read(actionsProvider).requestMentorship(mentorId: jId(mentor), topic: '${v['topic']}', message: '${v['message']}'),
        ),
      );

  @override
  Widget build(BuildContext context, WidgetRef ref) => DefaultTabController(
        length: 3,
        child: Scaffold(
          appBar: AreaAppBar(
            title: Text(context.tr('Alumni & careers')),
            bottom: TabBar(tabs: [Tab(text: context.tr('Mentors')), Tab(text: context.tr('Jobs')), Tab(text: context.tr('My requests'))]),
          ),
          body: TabBarView(children: [
            PagedList(
              path: ApiConstants.alumniMentors,
              emptyBuilder: (context) =>
                  FriendlyEmpty(
                area: Area.coral,
                title: context.tr('No mentors yet'),
                message: context.tr('Alumni who offer guidance appear here.'),
                examples: [
                  context.tr('How did you choose your field?'),
                  context.tr('How should I prepare for university admission?'),
                ],
              ),
              itemBuilder: (c, p, _) => AlumnusCard(
                person: p,
                action: FilledButton(key: Key('ask-${jId(p)}'), onPressed: () => _ask(c, ref, p), child: Text(c.tr('Ask for guidance'))),
              ),
            ),
            const _PostList(query: {'status': 'APPROVED'}, empty: 'No jobs or internships right now', jobsOnly: true),
            PagedList(
              path: ApiConstants.alumniRequests,
              emptyBuilder: (context) => FriendlyEmpty(
                area: Area.coral,
                title: context.tr('You have not asked a mentor yet'),
                message: context.tr('Pick a former student of your school and ask about studies or work. The school checks every request first.'),
                actionLabel: context.tr('Mentors'),
                actionIcon: Icons.volunteer_activism_rounded,
                onAction: () => DefaultTabController.of(context).animateTo(0),
              ),
              itemBuilder: (c, r, reload) => _RequestCard(request: r, viewer: 'STUDENT', actions: [
                if (const ['PENDING_ADMIN', 'PENDING_MENTOR'].contains(jStr(r, ['status'])))
                  OutlinedButton(
                    onPressed: () async {
                      if (await guard(c, () => ref.read(actionsProvider).cancelMentorshipRequest(jId(r)))) reload();
                    },
                    child: Text(c.tr('Cancel request')),
                  ),
              ]),
            ),
          ]),
        ),
      );
}

/// Principal / administration: alumni job posts and mentorship requests waiting for a decision.
class AlumniReviewScreen extends ConsumerWidget {
  const AlumniReviewScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) => DefaultTabController(
        length: 2,
        child: Scaffold(
          appBar: AreaAppBar(
            title: Text(context.tr('Alumni network')),
            bottom: TabBar(tabs: [Tab(text: context.tr('Posts to review')), Tab(text: context.tr('Mentorship requests'))]),
          ),
          body: TabBarView(children: [
            _PostList(
              query: const {'status': 'PENDING'},
              empty: 'Nothing is waiting for review',
              actionsFor: (c, p, reload) {
                Future<void> decide(bool approve) async {
                  final note = await _askNote(c, c.tr(approve ? 'Approve' : 'Reject'), c.tr('Note to the author'));
                  if (note == null || !c.mounted) return;
                  if (await guard(c, () => ref.read(actionsProvider).moderateAlumniPost(jId(p), approve, note: note))) reload();
                }

                return [
                  FilledButton(key: Key('approve-${jId(p)}'), onPressed: () => decide(true), child: Text(c.tr('Approve'))),
                  OutlinedButton(onPressed: () => decide(false), child: Text(c.tr('Reject'))),
                ];
              },
            ),
            PagedList(
              path: ApiConstants.alumniRequests,
              emptyBuilder: (context) => FriendlyEmpty(
                area: Area.coral,
                title: context.tr('No mentorship requests yet'),
                message: context.tr('When a student asks a former student for guidance, the request comes here first for your approval.'),
              ),
              itemBuilder: (c, r, reload) {
                Future<void> decide(bool approve) async {
                  final note = await _askNote(c, c.tr(approve ? 'Approve' : 'Reject'), c.tr('Note to the student'));
                  if (note == null || !c.mounted) return;
                  if (await guard(c, () => ref.read(actionsProvider).decideMentorship(jId(r), approve, note: note))) reload();
                }

                return _RequestCard(request: r, viewer: 'STAFF', actions: [
                  if (jStr(r, ['status']) == 'PENDING_ADMIN') ...[
                    FilledButton(key: Key('approve-request-${jId(r)}'), onPressed: () => decide(true), child: Text(c.tr('Approve'))),
                    OutlinedButton(onPressed: () => decide(false), child: Text(c.tr('Reject'))),
                  ],
                ]);
              },
            ),
          ]),
        ),
      );
}

// ── Own profile + privacy ──────────────────────────────────────────────────

class AlumniProfileScreen extends ConsumerStatefulWidget {
  const AlumniProfileScreen({super.key});
  @override
  ConsumerState<AlumniProfileScreen> createState() => _AlumniProfileScreenState();
}

class _AlumniProfileScreenState extends ConsumerState<AlumniProfileScreen> {
  static const _textKeys = ['currentCity', 'occupation', 'organization', 'university', 'linkedinUrl', 'bio', 'mentorshipTopics'];
  static const _switches = [
    ('showInDirectory', 'List me in the alumni directory (name and batch)'),
    ('showCity', 'Show my city'),
    ('showOccupation', 'Show my occupation'),
    ('showOrganization', 'Show my company / organisation'),
    ('showUniversity', 'Show my university'),
    ('showLinkedin', 'Show my LinkedIn link'),
  ];
  final _ctrl = {for (final k in _textKeys) k: TextEditingController()};
  final _flags = <String, bool>{};
  final _view = GlobalKey<ResourceViewState>();
  String _loadedFor = '';
  bool _saving = false;
  String? _linkError;

  @override
  void dispose() {
    for (final c in _ctrl.values) {
      c.dispose();
    }
    super.dispose();
  }

  void _fill(Json p) {
    final stamp = '${jStr(p, ['id'])}|${jStr(p, ['uniqueId'])}';
    if (_loadedFor == stamp) return;
    _loadedFor = stamp;
    for (final k in _textKeys) {
      _ctrl[k]!.text = jStr(p, [k]);
    }
    for (final (k, _) in _switches) {
      _flags[k] = jBool(p, ['privacy.$k']);
    }
    _flags['mentorshipOptIn'] = jBool(p, ['mentorshipOptIn']);
  }

  Future<void> _save() async {
    final link = _ctrl['linkedinUrl']!.text.trim();
    final u = link.isEmpty ? null : safeHttps(link);
    final badLink = link.isNotEmpty && (u == null || !(u.host == 'linkedin.com' || u.host.endsWith('.linkedin.com')));
    setState(() => _linkError = badLink ? context.tr('Must start with https:// and be on linkedin.com') : null);
    if (badLink) return;
    setState(() => _saving = true);
    final saved = context.tr('Profile saved');
    final ok = await guard(
        context,
        () => ref.read(actionsProvider).saveAlumniProfile({
              for (final k in _textKeys) k: _ctrl[k]!.text.trim(),
              ..._flags,
            }),
        success: saved);
    if (!mounted) return;
    setState(() => _saving = false);
    if (ok) {
      // First the fresh profile, then the refill. (Clearing `_loadedFor` before the reload let the
      // very next frame refill the boxes and switches from the OLD profile: after every save the
      // screen jumped back to the values from before it, and the next save sent those again.)
      await _view.currentState?.reload();
      if (mounted) setState(() => _loadedFor = '');
    }
  }

  @override
  Widget build(BuildContext context) {
    Widget field(String key, String label, {int lines = 1, TextInputType? keyboard, String? error, String? hint}) => Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: TextField(
            key: Key('profile-$key'),
            controller: _ctrl[key],
            maxLines: lines,
            keyboardType: keyboard,
            // Written text keeps its own direction (English 'about me' in the Urdu app, and the reverse).
            textDirection: keyboard == TextInputType.url ? TextDirection.ltr : textDirectionOf(_ctrl[key]!.text),
            decoration: InputDecoration(labelText: '${context.tr(label)} (${context.tr('optional')})', errorText: error, helperText: hint, helperMaxLines: 2),
          ),
        );
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('My alumni profile'))),
      body: ResourceView(
        key: _view,
        path: ApiConstants.alumniMe,
        refreshOnShow: false, // a form: what was typed stays
        builder: (context, data, _) {
          _fill(data.map);
          final listed = _flags['showInDirectory'] == true;
          return ListView(padding: kPagePadding, children: [
            HintStrip(
                context.tr('Your ID is now {id}. Your old ID {old} still signs in.',
                    {'id': idText(jStr(data.map, ['uniqueId'])), 'old': idText(jStr(data.map, ['formerStudentId']))}),
                area: Area.slate,
                icon: Icons.badge_rounded),
            const SizedBox(height: 16),
            field('currentCity', 'Current city'),
            field('occupation', 'Occupation'),
            field('organization', 'Company / organisation'),
            field('university', 'University'),
            field('linkedinUrl', 'LinkedIn link', keyboard: TextInputType.url, error: _linkError, hint: context.tr('Must start with https:// and be on linkedin.com')),
            field('bio', 'About you', lines: 3),
            SectionTitle(context.tr('What other alumni can see')),
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: HintStrip(context.tr('Nothing is shown until you switch the directory on. Your phone, email and address are never shown.'),
                  tone: Tone.good, icon: Icons.lock_rounded),
            ),
            AppCard(
              padding: EdgeInsets.zero,
              child: Column(children: [
                for (final (k, label) in _switches)
                  SwitchListTile(
                    key: Key('switch-$k'),
                    title: Text(context.tr(label)),
                    value: _flags[k] ?? false,
                    onChanged: k != 'showInDirectory' && !listed && _flags['mentorshipOptIn'] != true ? null : (v) => setState(() => _flags[k] = v),
                  ),
              ]),
            ),
            SectionTitle(context.tr('Mentorship')),
            AppCard(
              padding: EdgeInsets.zero,
              child: SwitchListTile(
                key: const Key('switch-mentorshipOptIn'),
                title: Text(context.tr('I am happy to guide current students')),
                subtitle: Text(context.tr('Students see your name, batch and topics. Every request is approved by the school before it reaches you.')),
                value: _flags['mentorshipOptIn'] ?? false,
                onChanged: (v) => setState(() => _flags['mentorshipOptIn'] = v),
              ),
            ),
            const SizedBox(height: 12),
            if (_flags['mentorshipOptIn'] == true) field('mentorshipTopics', 'Topics you can help with'),
          ]);
        },
      ),
      bottomNavigationBar: StickyBar(
        child: BusyButton(key: const Key('profile-save'), label: context.tr('Save'), busy: _saving, onPressed: _save, icon: Icons.check_rounded),
      ),
    );
  }
}
