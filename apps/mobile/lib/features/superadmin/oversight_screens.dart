/// Super admin: the two "look, don't touch" pages of the website's Platform group.
/// All users (find anybody on the platform and read their profile) and the
/// audit log (who did what, and when), both read-only.
library;

import 'package:flutter/material.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../common/report_charts.dart';
import '../common/resource.dart';
import '../common/widgets.dart';
import '../school/admin_parts.dart';
import 'audit_labels.dart';
import 'person_record.dart';

/// English name of an account role (translated when shown).
const Map<String, String> kRoleWords = {
  'SUPER_ADMIN': 'Super admin',
  'PRINCIPAL': 'Principal',
  'ADMIN': 'Administration',
  'TEACHER': 'Teacher',
  'STUDENT': 'Student',
  'PARENT': 'Parent',
  'DRIVER': 'Driver',
  'ALUMNI': 'Alumni',
};

String roleWord(BuildContext context, String role) => context.tr(kRoleWords[role] ?? statusLabel(role));

// ───────────────────────────── All users ─────────────────────────────

/// Find any principal, office person, teacher, student or parent on the platform.
class AllUsersScreen extends StatefulWidget {
  const AllUsersScreen({super.key});
  @override
  State<AllUsersScreen> createState() => _AllUsersScreenState();
}

class _AllUsersScreenState extends State<AllUsersScreen> {
  String _search = '';
  String _role = '';

  bool get _filtered => _search.isNotEmpty || _role.isNotEmpty;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('All users'))),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
          child: SearchBox(fieldKey: const Key('users-search'), hint: context.tr('Name, ID, phone or email'), onChanged: (v) => setState(() => _search = v)),
        ),
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: FilterBar<String>(
            options: [('', 'Everyone'), for (final r in kRoleWords.entries) (r.key, r.value)],
            value: _role,
            onChanged: (v) => setState(() => _role = v),
          ),
        ),
        Expanded(
          child: PagedList(
            // A new list per filter: the old rows must not stay under a new question.
            key: ValueKey('users-$_search-$_role'),
            path: ApiConstants.superUsers,
            query: {'q': _search, 'role': _role},
            hints: const ['users'],
            pageSize: 25,
            padding: const EdgeInsets.fromLTRB(16, 6, 16, 24),
            headerBuilder: (context, total) => _filtered
                ? Padding(
                    padding: const EdgeInsetsDirectional.only(start: 4, top: 2),
                    child: Text(total == 1 ? context.tr('1 person found') : context.tr('{n} people found', {'n': fmtCount(total)}), style: t.textTheme.bodySmall),
                  )
                : ScreenBanner(
                    key: const Key('users-banner'),
                    area: Area.slate,
                    icon: Icons.groups_rounded,
                    headline: total == 1 ? context.tr('1 person on Acadivo') : context.tr('{n} people on Acadivo', {'n': fmtCount(total)}),
                    detail: context.tr('Search by name, ID or phone. Tap a person to read their details.'),
                  ),
            emptyBuilder: (context) => Padding(
              padding: const EdgeInsets.only(top: 24),
              child: FriendlyEmpty(
                area: Area.slate,
                title: context.tr('No one found'),
                message: context.tr("Check the spelling, or try the person's ID or phone number."),
              ),
            ),
            itemBuilder: (context, u, _) {
              final off = !jBool(u, ['isActive'], true);
              final name = jName(u, jStr(u, ['uniqueId']));
              return Opacity(
                opacity: off ? 0.7 : 1,
                child: AppCard(
                  key: Key('user-${jId(u)}'),
                  padding: EdgeInsets.zero,
                  onTap: () => push(context, UserProfileScreen(id: jId(u), name: name)),
                  child: ListRow(
                    leading: Avatar(name: name, url: jStr(u, ['avatar']), radius: 22),
                    title: name,
                    subtitle: context.dotThenId([roleWord(context, jStr(u, ['role'])), jStr(u, ['tenant.name'])], jStr(u, ['uniqueId'])),
                    trailing: off ? const StatusChip('Switched off', tone: Tone.bad) : null,
                    chevron: true,
                  ),
                ),
              );
            },
          ),
        ),
      ]),
    );
  }
}

/// One person's details, read-only (the website shows the same in a dialog).
class UserProfileScreen extends StatelessWidget {
  const UserProfileScreen({super.key, required this.id, this.name = ''});
  final String id;
  final String name;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AreaAppBar(title: Text(name.isEmpty ? context.tr('User profile') : name)),
      body: ResourceView(
        path: ApiConstants.superUser(id),
        builder: (context, d, _) {
          final u = asJson(jAny(d.data, ['user']) ?? d.data);
          final t = Theme.of(context);
          final lang = context.lang;
          final full = jName(u, name);
          final off = !jBool(u, ['isActive'], true);
          final school = jStr(u, ['tenant.name']);
          final code = jStr(u, ['tenant.code']);
          final lastLogin = jDate(u, ['lastLoginAt']);
          final cls = dotted([jStr(u, ['student.class.name']), jStr(u, ['student.section.name'])], rtl: context.isUrdu);
          final links = [
            for (final l in jList(jAny(u, ['student.parentLinks']))) (person: asJson(jAny(l, ['parent.user'])), relation: jStr(l, ['relation'])),
            for (final c in jList(jAny(u, ['parent.children']))) (person: asJson(jAny(c, ['student.user'])), relation: jStr(c, ['relation'])),
          ].where((l) => l.person.isNotEmpty).toList();
          final facts = <(String, String, bool)>[
            (context.tr('Login ID'), jStr(u, ['uniqueId']), true),
            (context.tr('Role'), roleWord(context, jStr(u, ['role'])), false),
            if (school.isNotEmpty && code != 'SYSTEM') (context.tr('School'), '${bidiIsolate(school)} ${ltrIsolate('($code)')}', false),
            (context.tr('Mobile number'), jStr(u, ['phone']), true),
            (context.tr('Email'), jStr(u, ['email']), true),
            (context.tr('City'), jStr(u, ['city', 'tenant.city']), false),
            if (cls.isNotEmpty) (context.tr('Class'), context.cls(cls), false),
            (context.tr('Last sign-in'), lastLogin == null ? context.tr('Has not signed in yet') : fmtDateTime(lastLogin, lang), false),
            (context.tr('Joined'), fmtDate(jDate(u, ['createdAt']), lang), false),
          ];
          return ListView(padding: kPagePadding, children: [
            AppCard(
              padding: const EdgeInsetsDirectional.fromSTEB(14, 14, 14, 14),
              child: Row(children: [
                Avatar(name: full, url: jStr(u, ['avatar']), radius: 30),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                    Text(full, style: t.textTheme.titleLarge),
                    const SizedBox(height: 6),
                    Wrap(spacing: 6, runSpacing: 4, children: [
                      FactPill(Icons.badge_rounded, roleWord(context, jStr(u, ['role']))),
                      off ? const StatusChip('Switched off', tone: Tone.bad) : const StatusChip('Active', tone: Tone.good),
                    ]),
                  ]),
                ),
              ]),
            ),
            SectionTitle(context.tr('About this person')),
            AppCard(
              padding: const EdgeInsetsDirectional.fromSTEB(14, 6, 14, 6),
              child: Column(children: [
                for (final (label, value, latin) in facts) InfoRow(label, latin && value.isNotEmpty ? ltrIsolate(value) : value),
              ]),
            ),
            if (links.isNotEmpty) ...[
              SectionTitle(context.tr('Linked accounts')),
              RowGroup(children: [
                for (final l in links)
                  PersonRow(
                    name: jName(l.person),
                    uniqueId: jStr(l.person, ['uniqueId']),
                    avatar: Avatar(name: jName(l.person), radius: 20),
                    trailing: l.relation.isEmpty ? null : StatusChip(l.relation, tone: Tone.info),
                    onTap: jId(l.person).isEmpty ? null : () => push(context, UserProfileScreen(id: jId(l.person), name: jName(l.person))),
                  ),
              ]),
            ],
            // The website shows the same record under the profile (plan section 13).
            if (!d.fromCache) PersonRecord(id: id, onOpenPerson: (pid, pname) => push(context, UserProfileScreen(id: pid, name: pname))),
          ]);
        },
      ),
    );
  }
}

// ───────────────────────────── Audit log ─────────────────────────────

typedef _Look = ({IconData icon, Area area});

/// Icon and colour by what happened: adding is green, removing red, signing in quiet.
const Map<String, _Look> _actionLook = {
  'CREATE': (icon: Icons.add_rounded, area: Area.leaf),
  'READ': (icon: Icons.visibility_rounded, area: Area.slate),
  'UPDATE': (icon: Icons.edit_rounded, area: Area.sky),
  'DELETE': (icon: Icons.delete_rounded, area: Area.coral),
  'LOGIN': (icon: Icons.login_rounded, area: Area.slate),
  'LOGOUT': (icon: Icons.logout_rounded, area: Area.slate),
  'EXPORT': (icon: Icons.download_rounded, area: Area.indigo),
  'IMPORT': (icon: Icons.upload_rounded, area: Area.indigo),
  'APPROVE': (icon: Icons.thumb_up_rounded, area: Area.leaf),
  'REJECT': (icon: Icons.thumb_down_rounded, area: Area.coral),
  'SUSPEND': (icon: Icons.power_settings_new_rounded, area: Area.coral),
  'ACTIVATE': (icon: Icons.power_settings_new_rounded, area: Area.leaf),
};

const Map<String, _Look> _eventLook = {
  'LOGIN_FAILED': (icon: Icons.gpp_maybe_rounded, area: Area.marigold),
  'LOGIN_FAILURES': (icon: Icons.gpp_maybe_rounded, area: Area.coral),
  'LOGIN_FAILURES_REPEATED': (icon: Icons.gpp_maybe_rounded, area: Area.coral),
  'TENANT_GUARD_VIOLATION': (icon: Icons.gpp_maybe_rounded, area: Area.coral),
  'PASSWORD_RESET_BY_ADMIN': (icon: Icons.key_rounded, area: Area.sky),
  'PASSWORD_CHANGED': (icon: Icons.key_rounded, area: Area.sky),
};

/// One plain sentence per entry; `{who}` and `{item}` are filled in.
const Map<String, String> _say = {
  'CREATE': '{who} added {item}',
  'READ': '{who} viewed {item}',
  'UPDATE': '{who} changed {item}',
  'DELETE': '{who} deleted {item}',
  'LOGIN': '{who} signed in',
  'LOGOUT': '{who} signed out',
  'EXPORT': '{who} downloaded {item}',
  'IMPORT': '{who} uploaded a file of {item}',
  'APPROVE': '{who} approved {item}',
  'REJECT': '{who} rejected {item}',
  'SUSPEND': '{who} suspended {item}',
  'ACTIVATE': '{who} switched {item} back on',
  'LOGIN_FAILED': '{who} tried to sign in with a wrong password',
  'LOGIN_FAILURES': '{who} failed to sign in several times',
  'LOGIN_FAILURES_REPEATED': '{who} failed to sign in many times, so the account was locked for a while',
  'PASSWORD_RESET_BY_ADMIN': "{who} reset someone's password",
  'PASSWORD_CHANGED': '{who} changed their password',
  'USER_SEARCH': '{who} searched for people',
  'ACCOUNT_UNLOCKED': '{who} unlocked an account',
  'SESSION_REVOKED': '{who} signed a device out',
  'TENANT_GUARD_VIOLATION': "{who} tried to open another school's data and was stopped",
};

/// The sentence for one audit row, in the app's language.
String auditSentence(BuildContext context, Json row) {
  final event = jStr(row, ['newValues.event']);
  final action = jStr(row, ['action']);
  final who = bidiIsolate(jName(row['user'], context.tr('Someone')));
  final item = bidiIsolate(auditItemLabel(row['entityType'], urdu: context.isUrdu));
  final pattern = _say[event] ?? _say[action];
  return pattern == null ? '$who: $item' : context.tr(pattern, {'who': who, 'item': item});
}

/// Who did what, and when: newest first, grouped by day.
class AuditLogScreen extends StatefulWidget {
  const AuditLogScreen({super.key});
  @override
  State<AuditLogScreen> createState() => _AuditLogScreenState();
}

class _AuditLogScreenState extends State<AuditLogScreen> {
  String _action = '';

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final lang = context.lang;
    final filtered = _action.isNotEmpty;
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Audit log'))),
      body: Column(children: [
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: FilterBar<String>(
            options: const [
              ('', 'Everything'),
              ('LOGIN', 'Sign-ins'),
              ('CREATE', 'Added'),
              ('UPDATE', 'Changed'),
              ('DELETE', 'Deleted'),
              ('SUSPEND', 'Suspended'),
            ],
            value: _action,
            onChanged: (v) => setState(() => _action = v),
          ),
        ),
        Expanded(
          child: PagedList(
            key: ValueKey('audit-$_action'),
            path: ApiConstants.superAuditLogs,
            query: {'action': _action},
            hints: const ['logs'],
            pageSize: 30,
            padding: const EdgeInsets.fromLTRB(16, 6, 16, 24),
            headerBuilder: filtered
                ? null
                : (context, total) => ScreenBanner(
                      key: const Key('audit-banner'),
                      area: Area.slate,
                      icon: Icons.receipt_long_rounded,
                      headline: context.tr('Who did what, and when'),
                      detail: total == 1 ? context.tr('1 entry, newest first') : context.tr('{n} entries, newest first', {'n': fmtCount(total)}),
                    ),
            emptyBuilder: (context) => Padding(
              padding: const EdgeInsets.only(top: 24),
              child: FriendlyEmpty(
                area: Area.slate,
                title: context.tr('Nothing recorded here'),
                message: filtered
                    ? context.tr('Nothing of this kind has happened yet.')
                    : context.tr('Sign-ins and changes will be listed here as they happen.'),
                actionLabel: filtered ? context.tr('Show everything') : null,
                onAction: filtered ? () => setState(() => _action = '') : null,
              ),
            ),
            groupHeader: (context, previous, row) {
              final at = jDate(row, ['createdAt']);
              final before = previous == null ? null : jDate(previous, ['createdAt']);
              if (at == null || (before != null && sameDay(at, before))) return null;
              return Padding(
                padding: EdgeInsetsDirectional.only(start: 4, top: previous == null ? 2 : 8, bottom: 8),
                child: Text(dayWordsFor(lang, at), style: t.textTheme.labelLarge?.copyWith(color: s.onSurfaceVariant)),
              );
            },
            itemBuilder: (context, r, _) {
              final look = _eventLook[jStr(r, ['newValues.event'])] ?? _actionLook[jStr(r, ['action'])] ?? (icon: Icons.edit_rounded, area: Area.slate);
              final sev = jStr(r, ['severity']);
              final school = jStr(r, ['tenant.code']) == 'SYSTEM' ? '' : jStr(r, ['tenant.name']);
              final role = jStr(r, ['user.role']);
              return AppCard(
                key: Key('audit-${jId(r)}'),
                padding: const EdgeInsetsDirectional.fromSTEB(12, 10, 12, 10),
                child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  AreaIcon.soft(look.area, look.icon, size: 38),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                      Text(auditSentence(context, r), style: t.textTheme.titleSmall),
                      const SizedBox(height: 2),
                      Text(
                        context.dot([fmtTime(jDate(r, ['createdAt'])), if (role.isNotEmpty) roleWord(context, role), if (school.isNotEmpty) bidiIsolate(school)]),
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: t.textTheme.bodySmall,
                      ),
                    ]),
                  ),
                  if (sev == 'HIGH' || sev == 'CRITICAL') ...[
                    const SizedBox(width: 8),
                    StatusChip(sev == 'CRITICAL' ? 'Very important' : 'Important', tone: sev == 'CRITICAL' ? Tone.bad : Tone.warn),
                  ],
                ]),
              );
            },
          ),
        ),
      ]),
    );
  }
}
