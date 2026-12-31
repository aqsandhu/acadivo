import '../constants/shared_contract.dart';
import '../core/json.dart';

/// Roles exactly as the API names them (SUPER_ADMIN, PRINCIPAL, ADMIN, ...).
enum UserRole {
  superAdmin(RoleNames.superAdmin),
  principal(RoleNames.principal),
  admin(RoleNames.admin),
  teacher(RoleNames.teacher),
  student(RoleNames.student),
  parent(RoleNames.parent),
  driver(RoleNames.driver),
  alumni(RoleNames.alumni),
  cashier(RoleNames.cashier),
  superCashier(RoleNames.superCashier),
  unknown('UNKNOWN');

  const UserRole(this.apiName);
  final String apiName;

  /// Accepts the canonical API string; tolerant of case, hyphens and the
  /// legacy `SCHOOL_ADMIN` alias so an old token never lands on a blank app.
  static UserRole fromApi(dynamic value) {
    final v = (value ?? '').toString().trim().toUpperCase().replaceAll('-', '_').replaceAll(' ', '_');
    return switch (v) {
      RoleNames.superAdmin || 'SUPERADMIN' => UserRole.superAdmin,
      RoleNames.principal => UserRole.principal,
      RoleNames.admin || 'SCHOOL_ADMIN' || 'ADMINISTRATION' => UserRole.admin,
      RoleNames.teacher => UserRole.teacher,
      RoleNames.student => UserRole.student,
      RoleNames.parent => UserRole.parent,
      RoleNames.driver => UserRole.driver,
      RoleNames.alumni => UserRole.alumni,
      RoleNames.cashier => UserRole.cashier,
      RoleNames.superCashier || 'SUPERCASHIER' => UserRole.superCashier,
      _ => UserRole.unknown,
    };
  }

  /// A cash desk account (school or platform).
  bool get isCashier => this == UserRole.cashier || this == UserRole.superCashier;

  /// Has the Messages tab and chat: class life only, not the platform or the narrow roles.
  bool get hasChat => !const [UserRole.superAdmin, UserRole.driver, UserRole.alumni, UserRole.cashier, UserRole.superCashier].contains(this);

  /// Sees the Offers page (never the platform's own accounts or a cash desk).
  bool get hasOffers => this != UserRole.superAdmin && !isCashier;

  /// English label; pass through `context.tr` for Urdu.
  String get label => switch (this) {
        UserRole.superAdmin => 'Super Admin',
        UserRole.principal => 'Principal',
        UserRole.admin => 'Administration',
        UserRole.teacher => 'Teacher',
        UserRole.student => 'Student',
        UserRole.parent => 'Parent',
        UserRole.driver => 'Van driver',
        UserRole.alumni => 'Alumni',
        UserRole.cashier => 'Cashier',
        UserRole.superCashier => 'Super cashier',
        UserRole.unknown => 'User',
      };
}

class AppUser {
  const AppUser({
    required this.id,
    required this.uniqueId,
    required this.role,
    this.tenantId = '',
    this.firstName = '',
    this.lastName = '',
    this.email = '',
    this.phone = '',
    this.avatar = '',
    this.schoolName = '',
    this.twoFactorEnabled = false,
    this.permissions = const [],
    this.isOwner = false,
    this.permissionsKnown = false,
  });

  final String id;
  final String uniqueId;
  final UserRole role;
  final String tenantId;
  final String firstName;
  final String lastName;
  final String email;
  final String phone;
  final String avatar;
  final String schoolName;
  final bool twoFactorEnabled;

  /// Super-admin sub-permissions (e.g. `manage:ads`). Empty for other roles.
  final List<String> permissions;
  final bool isOwner;
  final bool permissionsKnown;

  String get fullName {
    final n = '$firstName $lastName'.trim();
    return n.isEmpty ? uniqueId : n;
  }

  /// A super admin may use a section when they are the owner, hold a wildcard,
  /// or hold that permission. The server still enforces; this only hides UI.
  /// When the API sent no permission info at all, nothing is hidden.
  bool can(String permission) =>
      role != UserRole.superAdmin ||
      isOwner ||
      !permissionsKnown ||
      permissions.contains('*') ||
      permissions.contains(permission);

  factory AppUser.fromJson(Json j) {
    final perms = jAny(j, ['permissions', 'superAdminProfile.permissions', 'superAdmin.permissions']);
    return AppUser(
      id: jStr(j, ['id', 'userId']),
      uniqueId: jStr(j, ['uniqueId', 'uniqueID']),
      role: UserRole.fromApi(j['role']),
      tenantId: jStr(j, ['tenantId', 'tenant.id']),
      firstName: jStr(j, ['firstName']),
      lastName: jStr(j, ['lastName']),
      email: jStr(j, ['email']),
      phone: jStr(j, ['phone']),
      avatar: jStr(j, ['avatar', 'avatarUrl']),
      schoolName: jStr(j, ['tenant.name', 'schoolName', 'tenantName', 'school.name']),
      twoFactorEnabled: jBool(j, ['twoFactorEnabled']),
      permissions: perms is List ? perms.map((e) => e.toString()).toList() : const [],
      isOwner: jBool(j, ['isOwner', 'superAdminProfile.isOwner']),
      permissionsKnown: perms is List || j['permissionsKnown'] == true,
    );
  }

  Json toJson() => {
        'id': id,
        'uniqueId': uniqueId,
        'role': role.apiName,
        'tenantId': tenantId,
        'firstName': firstName,
        'lastName': lastName,
        'email': email,
        'phone': phone,
        'avatar': avatar,
        'schoolName': schoolName,
        'twoFactorEnabled': twoFactorEnabled,
        'permissions': permissions,
        'isOwner': isOwner,
        'permissionsKnown': permissionsKnown,
      };
}
