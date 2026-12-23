/// Alumni network (Phase 2, free).
///  - Alumni (role ALUMNI): events and news with RSVP and comments, the opt-in directory,
///    jobs and internships (their own posts are reviewed by the school), mentorship requests
///    from students, and their profile with privacy switches.
///  - Students: mentors, the job board (read-only) and their own requests.
///  - Principal / administration: review alumni job posts and mentorship requests.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../constants/api_constants.dart';
import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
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
      'EVENT' => Icons.event_outlined,
      'NEWS' => Icons.newspaper_outlined,
      'INTERNSHIP' => Icons.school_outlined,
      _ => Icons.work_outline_rounded,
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
    final meta = [
      if (jDate(p, ['eventAt']) != null) fmtDateTime(jDate(p, ['eventAt']), context.lang),
      jStr(p, ['location']),
      jStr(p, ['company']),
    ].where((x) => x.isNotEmpty).join(' · ');
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: AppCard(
        onTap: canDiscuss && status == 'APPROVED' ? () => push(context, AlumniPostScreen(id: jId(p))).then((_) => reload()) : null,
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Icon(_kindIcon(kind), color: t.colorScheme.primary),
            const SizedBox(width: 8),
            Expanded(child: Text(context.tr(postKindLabel(kind)), style: t.textTheme.labelLarge)),
            if (status != 'APPROVED') StatusChip(postStatusLabel(status), tone: postTone(status)),
          ]),
          const SizedBox(height: 6),
          Text(jStr(p, ['title']), style: t.textTheme.titleMedium, textDirection: textDirectionOf(jStr(p, ['title']))),
          Text([jStr(p, ['author.name']), fmtAgo(jDate(p, ['createdAt']), context.lang)].where((x) => x.isNotEmpty).join(' · '), style: t.textTheme.bodySmall),
          if (meta.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4), child: Text(meta, style: t.textTheme.bodyMedium)),
          const SizedBox(height: 6),
          Text(jStr(p, ['content']), textDirection: textDirectionOf(jStr(p, ['content']))),
          if (jStr(p, ['moderationNote']).isNotEmpty)
            Padding(padding: const EdgeInsets.only(top: 6), child: Text('${context.tr('Note')}: ${jStr(p, ['moderationNote'])}', style: t.textTheme.bodySmall)),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
            if (link != null)
              OutlinedButton.icon(
                  onPressed: () => launchUrl(link, mode: LaunchMode.externalApplication),
                  icon: const Icon(Icons.open_in_new_rounded, size: 18),
                  label: Text(context.tr('Apply / learn more'))),
            if (kind == 'EVENT' && status == 'APPROVED') ...[
              if (canRsvp)
                for (final (value, label) in const [('GOING', 'Going'), ('MAYBE', 'Maybe'), ('NOT_GOING', "Can't go")])
                  ChoiceChip(
                    key: Key('rsvp-${jId(p)}-$value'),
                    label: Text(context.tr(label)),
                    selected: my == value,
                    onSelected: (_) async {
                      if (await guard(context, () => ref.read(actionsProvider).rsvpAlumniEvent(jId(p), value))) reload();
                    },
                  ),
              Text(context.tr('{n} going', {'n': jInt(p, ['goingCount'])}), style: t.textTheme.bodySmall),
            ],
            if (canDiscuss && status == 'APPROVED') Text(context.tr('{n} comments', {'n': jInt(p, ['commentCount'])}), style: t.textTheme.bodySmall),
            ...actions,
          ]),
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
      appBar: AppBar(title: Text(context.tr('Discussion'))),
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
                if (comments.isEmpty) Text(context.tr('No comments yet'), style: t.textTheme.bodySmall),
                for (final c in comments)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    leading: Avatar(name: jStr(c, ['author.name']), url: jStr(c, ['author.avatar']), radius: 16),
                    title: Text(jStr(c, ['content']), textDirection: textDirectionOf(jStr(c, ['content']))),
                    subtitle: Text('${jStr(c, ['author.name'])} · ${fmtAgo(jDate(c, ['createdAt']), context.lang)}'),
                  ),
              ]);
            },
          ),
        ),
        SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(12, 6, 12, 10),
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
        ),
      ]),
    );
  }
}

/// A list of posts of one or more kinds.
class _PostList extends StatelessWidget {
  const _PostList({super.key, required this.query, this.canRsvp = false, this.canDiscuss = false, this.empty = 'No posts yet', this.actionsFor, this.jobsOnly = false});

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
        emptyMessage: context.tr(empty),
        emptyIcon: jobsOnly ? Icons.work_outline_rounded : Icons.feed_outlined,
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
          : Scaffold(appBar: AppBar(title: Text(context.tr('Events & news')), bottom: tabs), body: views),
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
        key: ValueKey('board-$_version'), query: const {'status': 'APPROVED'}, canDiscuss: widget.canPost, empty: 'No jobs or internships right now', jobsOnly: true);
    if (!widget.canPost) {
      return Scaffold(appBar: AppBar(title: Text(context.tr('Jobs & internships'))), body: board);
    }
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AppBar(
          title: Text(context.tr('Jobs & internships')),
          bottom: TabBar(tabs: [Tab(text: context.tr('Jobs')), Tab(text: context.tr('My posts'))]),
        ),
        floatingActionButton: FloatingActionButton.extended(
            key: const Key('share-job'), onPressed: _share, icon: const Icon(Icons.add_rounded), label: Text(context.tr('Share a job'))),
        body: TabBarView(children: [
          board,
          _PostList(
            key: ValueKey('mine-$_version'),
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
    final work = [jStr(p, ['occupation']), jStr(p, ['organization'])].where((x) => x.isNotEmpty).join(' · ');
    final link = safeHttps(jStr(p, ['linkedinUrl']));
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: AppCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Avatar(name: jStr(p, ['name']), url: jStr(p, ['avatar']), radius: 22),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(jStr(p, ['name']), style: t.textTheme.titleSmall),
                Text(context.tr('Batch of {year}', {'year': jInt(p, ['batchYear'])}), style: t.textTheme.bodySmall),
              ]),
            ),
            if (jBool(p, ['mentorshipOptIn'])) const Icon(Icons.volunteer_activism_outlined, color: AppTheme.info),
          ]),
          if (work.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 6), child: Text(work)),
          if (jStr(p, ['university']).isNotEmpty) Text(jStr(p, ['university']), style: t.textTheme.bodySmall),
          if (jStr(p, ['currentCity']).isNotEmpty) Text(jStr(p, ['currentCity']), style: t.textTheme.bodySmall),
          if (jStr(p, ['mentorshipTopics']).isNotEmpty)
            Padding(padding: const EdgeInsets.only(top: 4), child: Text('${context.tr('Can help with')}: ${jStr(p, ['mentorshipTopics'])}', style: t.textTheme.bodySmall)),
          if (link != null || action != null)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Wrap(spacing: 8, children: [
                if (link != null)
                  OutlinedButton.icon(
                      onPressed: () => launchUrl(link, mode: LaunchMode.externalApplication),
                      icon: const Icon(Icons.open_in_new_rounded, size: 18),
                      label: const Text('LinkedIn')),
                if (action != null) action!,
              ]),
            ),
        ]),
      ),
    );
  }
}

class AlumniDirectoryScreen extends StatefulWidget {
  const AlumniDirectoryScreen({super.key});
  @override
  State<AlumniDirectoryScreen> createState() => _AlumniDirectoryScreenState();
}

class _AlumniDirectoryScreenState extends State<AlumniDirectoryScreen> {
  String _q = '';
  String _city = '';
  String _batch = '';

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('Alumni directory'))),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
          child: Column(children: [
            TextField(
              key: const Key('directory-search'),
              textInputAction: TextInputAction.search,
              decoration: InputDecoration(prefixIcon: const Icon(Icons.search_rounded), hintText: context.tr('Search by name')),
              onSubmitted: (v) => setState(() => _q = v.trim()),
            ),
            const SizedBox(height: 8),
            Row(children: [
              Expanded(
                child: TextField(
                  textInputAction: TextInputAction.search,
                  decoration: InputDecoration(hintText: context.tr('City')),
                  onSubmitted: (v) => setState(() => _city = v.trim()),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: TextField(
                  keyboardType: TextInputType.number,
                  textInputAction: TextInputAction.search,
                  decoration: InputDecoration(hintText: context.tr('Batch year')),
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
            emptyMessage: context.tr('Nobody to show yet. Alumni appear here once they switch the directory on in their profile.'),
            emptyIcon: Icons.groups_2_outlined,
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
      if (viewer != 'STUDENT') context.tr('From {name}', {'name': [jStr(r, ['student.name']), jStr(r, ['student.className'])].where((x) => x.isNotEmpty).join(' · ')}),
      if (viewer != 'ALUMNI') context.tr('To {name}', {'name': jStr(r, ['mentor.name'])}),
    ].join('\n');
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: AppCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(child: Text(jStr(r, ['topic']), style: t.textTheme.titleSmall)),
            StatusChip(requestStatusLabel(status), tone: requestTone(status)),
          ]),
          Text(who, style: t.textTheme.bodySmall),
          const SizedBox(height: 6),
          Text(jStr(r, ['message']), textDirection: textDirectionOf(jStr(r, ['message']))),
          if (jStr(r, ['adminNote']).isNotEmpty)
            Padding(padding: const EdgeInsets.only(top: 6), child: Text('${context.tr('Note from the school')}: ${jStr(r, ['adminNote'])}', style: t.textTheme.bodySmall)),
          if (jStr(r, ['mentorReply']).isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text('${context.tr("Mentor's reply")}: ${jStr(r, ['mentorReply'])}', key: const Key('mentor-reply'), style: t.textTheme.bodyMedium),
            ),
          if (actions.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 8), child: Wrap(spacing: 8, runSpacing: 8, children: actions)),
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

/// Mentor inbox: requests the school already approved.
class MentorInboxScreen extends ConsumerWidget {
  const MentorInboxScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) => Scaffold(
        appBar: AppBar(title: Text(context.tr('Mentorship'))),
        body: PagedList(
          path: ApiConstants.alumniRequests,
          emptyMessage: context.tr('No requests yet. Switch mentorship on in your profile to hear from students.'),
          emptyIcon: Icons.volunteer_activism_outlined,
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
          appBar: AppBar(
            title: Text(context.tr('Alumni & careers')),
            bottom: TabBar(tabs: [Tab(text: context.tr('Mentors')), Tab(text: context.tr('Jobs')), Tab(text: context.tr('My requests'))]),
          ),
          body: TabBarView(children: [
            PagedList(
              path: ApiConstants.alumniMentors,
              emptyMessage: context.tr('No mentors yet. Alumni who offer guidance appear here.'),
              emptyIcon: Icons.volunteer_activism_outlined,
              itemBuilder: (c, p, _) => AlumnusCard(
                person: p,
                action: FilledButton(key: Key('ask-${jId(p)}'), onPressed: () => _ask(c, ref, p), child: Text(c.tr('Ask for guidance'))),
              ),
            ),
            const _PostList(query: {'status': 'APPROVED'}, empty: 'No jobs or internships right now', jobsOnly: true),
            PagedList(
              path: ApiConstants.alumniRequests,
              emptyMessage: context.tr('You have not asked a mentor yet'),
              emptyIcon: Icons.forum_outlined,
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
          appBar: AppBar(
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
              emptyMessage: context.tr('No mentorship requests yet'),
              emptyIcon: Icons.volunteer_activism_outlined,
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
      _loadedFor = '';
      await _view.currentState?.reload();
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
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
      appBar: AppBar(title: Text(context.tr('My alumni profile'))),
      body: ResourceView(
        key: _view,
        path: ApiConstants.alumniMe,
        builder: (context, data, _) {
          _fill(data.map);
          final listed = _flags['showInDirectory'] == true;
          return ListView(padding: kPagePadding, children: [
            AppCard(
              child: Text(
                  context.tr('Your ID is now {id}. Your old ID {old} still signs in.', {'id': ltrIsolate(jStr(data.map, ['uniqueId'])), 'old': ltrIsolate(jStr(data.map, ['formerStudentId']))}),
                  style: t.textTheme.bodySmall),
            ),
            const SizedBox(height: 12),
            field('currentCity', 'Current city'),
            field('occupation', 'Occupation'),
            field('organization', 'Company / organisation'),
            field('university', 'University'),
            field('linkedinUrl', 'LinkedIn link', keyboard: TextInputType.url, error: _linkError, hint: context.tr('Must start with https:// and be on linkedin.com')),
            field('bio', 'About you', lines: 3),
            SectionTitle(context.tr('What other alumni can see')),
            Text(context.tr('Nothing is shown until you switch the directory on. Your phone, email and address are never shown.'), style: t.textTheme.bodySmall),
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
            BusyButton(key: const Key('profile-save'), label: context.tr('Save'), busy: _saving, onPressed: _save, icon: Icons.check_rounded),
          ]);
        },
      ),
    );
  }
}
