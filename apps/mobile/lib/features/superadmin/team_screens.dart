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
import '../common/form_page.dart';
import '../common/resource.dart';
import '../common/widgets.dart';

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

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('Super admin team'))),
      floatingActionButton: FloatingActionButton.extended(
        key: const Key('team-add'),
        onPressed: () async {
          if (await push<bool>(context, CreateSuperAdminScreen(catalog: _catalog)) == true) _view.currentState?.reload();
        },
        icon: const Icon(Icons.person_add_alt_1_outlined),
        label: Text(context.tr('Add super admin')),
      ),
      body: ResourceView(
        key: _view,
        path: ApiConstants.superAdmins,
        builder: (context, d, _) {
          final rows = d.list(const ['admins']);
          final t = Theme.of(context);
          return ListView(padding: const EdgeInsets.fromLTRB(16, 12, 16, 96), children: [
            for (final a in rows)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Builder(builder: (context) {
                  final owner = jBool(a, ['isOwner']);
                  final perms = jAt(a, 'permissions');
                  return AppCard(
                    onTap: owner || d.fromCache ? null : () => _open(a),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Row(children: [
                        Avatar(name: jName(a), radius: 18),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text(jName(a, jStr(a, ['uniqueId'])), style: t.textTheme.titleSmall),
                            Text(jStr(a, ['uniqueId']), textDirection: TextDirection.ltr, style: t.textTheme.bodySmall),
                          ]),
                        ),
                        if (owner)
                          StatusChip('Owner', tone: Tone.info)
                        else if (!jBool(a, ['isActive'], true))
                          StatusChip('INACTIVE')
                        else
                          Icon(Icons.chevron_right_rounded, color: t.colorScheme.onSurfaceVariant),
                      ]),
                      const SizedBox(height: 8),
                      if (owner)
                        Text(context.tr('The owner can do everything.'), style: t.textTheme.bodySmall)
                      else if (perms is List && perms.isNotEmpty)
                        Wrap(spacing: 6, runSpacing: 6, children: [for (final p in perms) StatusChip(_label('$p'), tone: null)])
                      else
                        Text(context.tr('No permissions yet'), style: t.textTheme.bodySmall),
                    ]),
                  );
                }),
              ),
          ]);
        },
      ),
    );
  }
}

/// Tick list of permissions; shared by "edit" and "create".
class PermissionChecklist extends StatelessWidget {
  const PermissionChecklist({super.key, required this.catalog, required this.selected, required this.onChanged});
  final List<Json> catalog;
  final Set<String> selected;
  final ValueChanged<Set<String>> onChanged;
  @override
  Widget build(BuildContext context) => Column(children: [
        for (final p in catalog)
          CheckboxListTile(
            key: Key('perm-${jStr(p, ['key'])}'),
            contentPadding: EdgeInsets.zero,
            controlAffinity: ListTileControlAffinity.leading,
            title: Text(permissionLabel(context, p)),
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
    return Scaffold(
      appBar: AppBar(title: Text(jName(widget.admin, context.tr('Permissions')))),
      body: ListView(padding: kPagePadding, children: [
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(context.tr('Account is active')),
          subtitle: Text(context.tr('Turn off to block this person from signing in.')),
          value: _active,
          onChanged: _toggleActive,
        ),
        const Divider(height: 24),
        Text(context.tr('This person may:'), style: t.textTheme.labelLarge),
        PermissionChecklist(catalog: widget.catalog, selected: _selected, onChanged: (s) => setState(() => _selected = s)),
        const SizedBox(height: 16),
        BusyButton(key: const Key('perm-save'), label: context.tr('Save'), icon: Icons.check_rounded, busy: _busy, onPressed: _save),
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
        extra: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(context.tr('This person may:'), style: Theme.of(context).textTheme.labelLarge),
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
            await showDialog<void>(
              context: context,
              builder: (c) => AlertDialog(
                title: Text(c.tr('Account created')),
                content: SelectableText('${c.tr('Login ID')}: $id', textDirection: TextDirection.ltr),
                actions: [FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(88, 44)), onPressed: () => Navigator.pop(c), child: Text(c.tr('Done')))],
              ),
            );
          }
        },
      );
}
