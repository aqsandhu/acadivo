/// Owner only: other super admins and what each of them may do
/// (schools, subscriptions, analytics, announcements, ads, user data…).
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/repo.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../auth/auth_controller.dart';
import '../common/form_page.dart';
import '../common/resource.dart';
import '../common/widgets.dart';
import '../school/admin_parts.dart';

/// Label of a permission in the current language (the API sends both).
String permissionLabel(BuildContext context, Json p) => context.isUrdu ? jStr(p, ['labelUr', 'label', 'key']) : jStr(p, ['label', 'key']);

class SuperAdminsScreen extends ConsumerStatefulWidget {
  const SuperAdminsScreen({super.key});
  @override
  ConsumerState<SuperAdminsScreen> createState() => _SuperAdminsScreenState();
}

class _SuperAdminsScreenState extends ConsumerState<SuperAdminsScreen> {
  final _view = GlobalKey<ResourceViewState>();
  List<Json> _catalog = const [];

  @override
  void initState() {
    super.initState();
    _loadCatalog();
  }

  Future<void> _loadCatalog() async {
    try {
      final d = await ref.read(repoProvider).fetch(ApiConstants.superPermissions);
      if (mounted) setState(() => _catalog = d.list(const ['permissions']));
    } catch (_) {}
  }

  String _label(String key) {
    final m = _catalog.where((p) => jStr(p, ['key']) == key);
    return m.isEmpty ? statusLabel(key) : permissionLabel(context, m.first);
  }

  Future<void> _open(Json admin) async {
    if (await push<bool>(context, SuperAdminPermissionsScreen(admin: admin, catalog: _catalog)) == true) {
      _view.currentState?.reload();
    }
  }

  Future<void> _add() async {
    if (await push<bool>(context, CreateSuperAdminScreen(catalog: _catalog)) == true) _view.currentState?.reload();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Super admin team'))),
      floatingActionButton: FloatingActionButton.extended(
        key: const Key('team-add'),
        onPressed: _add,
        icon: const Icon(Icons.person_add_alt_1_rounded),
        label: Text(context.tr('Add super admin')),
      ),
      body: ResourceView(
        key: _view,
        path: ApiConstants.superAdmins,
        builder: (context, d, _) {
          final rows = d.list(const ['admins']);
          final t = Theme.of(context);
          return ListView(padding: underFab(context, const EdgeInsets.fromLTRB(16, 12, 16, 0)), children: [
            ScreenBanner(
              key: const Key('team-banner'),
              area: Area.slate,
              icon: Icons.admin_panel_settings_rounded,
              headline: rows.length == 1 ? context.tr('1 person runs Acadivo') : context.tr('{n} people run Acadivo', {'n': fmtCount(rows.length)}),
              detail: context.tr('Each person can do only what you allow. Tap a person to change it.'),
            ),
            const SizedBox(height: 12),
            for (final a in rows)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Builder(builder: (context) {
                  final owner = jBool(a, ['isOwner']);
                  final blocked = !jBool(a, ['isActive'], true);
                  // Nobody changes their own access (the server refuses it): the own card is not a button.
                  final me = jId(a) == ref.watch(currentUserProvider)?.id;
                  final perms = [for (final p in (jAt(a, 'permissions') is List ? jAt(a, 'permissions') as List : const [])) '$p'];
                  return Opacity(
                    opacity: blocked ? 0.7 : 1,
                    child: AppCard(
                      key: Key('team-${jId(a)}'),
                      padding: const EdgeInsetsDirectional.fromSTEB(14, 12, 10, 12),
                      onTap: owner || me || d.fromCache ? null : () => _open(a),
                      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Avatar(name: jName(a), radius: 24),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text(jName(a, jStr(a, ['uniqueId'])), style: t.textTheme.titleMedium),
                            Text(jStr(a, ['uniqueId']), textDirection: TextDirection.ltr, style: t.textTheme.bodySmall),
                            const SizedBox(height: 6),
                            if (owner)
                              IconWords(Icons.verified_user_rounded, context.tr('The owner can do everything.'))
                            else if (perms.isEmpty)
                              IconWords(Icons.lock_outline_rounded, context.tr('No permissions yet'), color: Tone.warn.color(t.colorScheme))
                            else
                              for (final p in perms)
                                Padding(
                                  padding: const EdgeInsets.only(top: 2),
                                  child: IconWords(Icons.check_rounded, _label(p), color: t.colorScheme.onSurface),
                                ),
                          ]),
                        ),
                        const SizedBox(width: 8),
                        if (owner)
                          const StatusChip('Owner', tone: Tone.info)
                        else if (blocked)
                          const StatusChip('Blocked', tone: Tone.bad)
                        else if (me)
                          const StatusChip('You', tone: Tone.info)
                        else
                          const Chevron(),
                      ]),
                    ),
                  );
                }),
              ),
          ]);
        },
      ),
    );
  }
}

/// Tick list of permissions; shared by "edit" and "create". Every line is a
/// whole-row tap target with what it allows in plain words.
class PermissionChecklist extends StatelessWidget {
  const PermissionChecklist({super.key, required this.catalog, required this.selected, required this.onChanged});
  final List<Json> catalog;
  final Set<String> selected;
  final ValueChanged<Set<String>> onChanged;
  @override
  Widget build(BuildContext context) => RowGroup(indent: 14, children: [
        for (final p in catalog)
          CheckboxListTile(
            key: Key('perm-${jStr(p, ['key'])}'),
            contentPadding: const EdgeInsetsDirectional.fromSTEB(6, 0, 10, 0),
            controlAffinity: ListTileControlAffinity.leading,
            title: Text(permissionLabel(context, p), style: Theme.of(context).textTheme.titleSmall),
            subtitle: context.isUrdu || jStr(p, ['description']).isEmpty ? null : Text(jStr(p, ['description'])),
            value: selected.contains(jStr(p, ['key'])),
            onChanged: (v) {
              final next = {...selected};
              v == true ? next.add(jStr(p, ['key'])) : next.remove(jStr(p, ['key']));
              onChanged(next);
            },
          ),
      ]);
}

class SuperAdminPermissionsScreen extends ConsumerStatefulWidget {
  const SuperAdminPermissionsScreen({super.key, required this.admin, required this.catalog});
  final Json admin;
  final List<Json> catalog;
  @override
  ConsumerState<SuperAdminPermissionsScreen> createState() => _SuperAdminPermissionsScreenState();
}

class _SuperAdminPermissionsScreenState extends ConsumerState<SuperAdminPermissionsScreen> {
  late Set<String> _selected = {
    for (final p in (widget.admin['permissions'] is List ? widget.admin['permissions'] as List : const [])) '$p',
  };
  late bool _active = jBool(widget.admin, ['isActive'], true);
  bool _busy = false;

  Future<void> _save() async {
    setState(() => _busy = true);
    final ok = await guard(context, () => ref.read(actionsProvider).setSuperAdminPermissions(jId(widget.admin), _selected.toList()),
        success: context.tr('Permissions saved'));
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) Navigator.of(context).pop(true);
  }

  Future<void> _toggleActive(bool v) async {
    final name = jName(widget.admin);
    if (!v && !await confirm(context, context.tr('Block {name} from signing in?', {'name': name}), danger: true)) return;
    if (!mounted) return;
    final ok = await guard(context, () => ref.read(actionsProvider).setSuperAdminActive(jId(widget.admin), v));
    if (ok && mounted) setState(() => _active = v);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final name = jName(widget.admin, context.tr('Permissions'));
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Permissions'))),
      bottomNavigationBar: StickyBar(
        child: BusyButton(key: const Key('perm-save'), label: context.tr('Save'), icon: Icons.check_rounded, busy: _busy, onPressed: _save),
      ),
      body: ListView(padding: kPagePadding, children: [
        AppCard(
          padding: EdgeInsets.zero,
          child: PersonRow(
            name: name,
            uniqueId: jStr(widget.admin, ['uniqueId']),
            avatar: Avatar(name: name, radius: 22),
            trailing: _active ? const StatusChip('Active', tone: Tone.good) : const StatusChip('Blocked', tone: Tone.bad),
          ),
        ),
        SectionTitle(context.tr('This person may:')),
        if (widget.catalog.isEmpty)
          Text(context.tr('No options available'), style: t.textTheme.bodySmall)
        else
          PermissionChecklist(catalog: widget.catalog, selected: _selected, onChanged: (s) => setState(() => _selected = s)),
        const SizedBox(height: 6),
        Text(context.tr('{n} of {total} allowed', {'n': _selected.length, 'total': widget.catalog.length}), style: t.textTheme.bodySmall),
        CarefulZone(children: [
          SwitchListTile(
            key: const Key('perm-active'),
            contentPadding: const EdgeInsetsDirectional.fromSTEB(14, 2, 8, 2),
            title: Text(context.tr('Account is active'), style: t.textTheme.titleSmall),
            subtitle: Text(context.tr('Turn off to block this person from signing in.')),
            value: _active,
            onChanged: _toggleActive,
          ),
        ]),
      ]),
    );
  }
}

class CreateSuperAdminScreen extends ConsumerStatefulWidget {
  const CreateSuperAdminScreen({super.key, required this.catalog});
  final List<Json> catalog;
  @override
  ConsumerState<CreateSuperAdminScreen> createState() => _CreateSuperAdminScreenState();
}

class _CreateSuperAdminScreenState extends ConsumerState<CreateSuperAdminScreen> {
  Set<String> _selected = {};

  @override
  Widget build(BuildContext context) => FormPage(
        title: context.tr('Add super admin'),
        intro: context.tr('This person signs in with the ID shown after saving and may do only what you tick below.'),
        submitLabel: 'Create account',
        fields: const [
          FieldSpec('firstName', 'First name'),
          FieldSpec('lastName', 'Last name'),
          FieldSpec('email', 'Email'),
          FieldSpec('phone', 'Mobile number', type: FieldType.phone, hint: '03001234567'),
          FieldSpec('password', 'Password', type: FieldType.password),
        ],
        extra: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(context.tr('This person may:'), style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: 8),
          PermissionChecklist(catalog: widget.catalog, selected: _selected, onChanged: (s) => setState(() => _selected = s)),
        ]),
        onSubmit: (v, _) async {
          if (_selected.isEmpty) throw ApiException('Give at least one permission');
          final r = await ref.read(actionsProvider).createSuperAdmin(
                firstName: '${v['firstName']}',
                lastName: '${v['lastName']}',
                email: '${v['email']}',
                phone: '${v['phone']}',
                password: '${v['password']}',
                permissions: _selected.toList(),
              );
          if (!context.mounted) return;
          final id = jStr(r, ['uniqueId', 'user.uniqueId', 'admin.uniqueId']);
          if (id.isNotEmpty) {
            await showHandOver(
              context,
              title: context.tr('Account created'),
              message: context.tr('Give this ID to {name}. They sign in with it and the password you just set.', {'name': '${v['firstName']}'}),
              lines: [(label: context.tr('Login ID'), value: id)],
              area: Area.slate,
            );
          }
        },
      );
}
