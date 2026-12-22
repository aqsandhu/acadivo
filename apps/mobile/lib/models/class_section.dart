import '../core/json.dart';

/// A class + section a teacher works with, plus the subjects they teach there.
class ClassSection {
  const ClassSection({
    required this.classId,
    required this.sectionId,
    required this.className,
    required this.sectionName,
    this.subjects = const [],
    this.studentCount = 0,
    this.isClassTeacher = false,
  });
  final String classId;
  final String sectionId;
  final String className;
  final String sectionName;
  final List<({String id, String name})> subjects;
  final int studentCount;
  final bool isClassTeacher;

  String get label => sectionName.isEmpty ? className : '$className - $sectionName';
  String get key => '$classId|$sectionId';

  /// Accepts flat rows (`classId, className, sectionId, sectionName, subjects`)
  /// and nested rows (`class:{id,name}, section:{id,name}, subject:{...}`),
  /// merging duplicates so each class/section appears once.
  static List<ClassSection> parseList(List<Json> rows) {
    final out = <String, ClassSection>{};
    for (final r in rows) {
      final classId = jStr(r, ['classId', 'class.id']);
      final sectionId = jStr(r, ['sectionId', 'section.id']);
      if (classId.isEmpty) continue;
      final subs = <({String id, String name})>[
        for (final s in jList(r['subjects'])) (id: jStr(s, ['id']), name: jStr(s, ['name'])),
        if (r['subject'] is Map) (id: jStr(r, ['subject.id']), name: jStr(r, ['subject.name'])),
      ].where((s) => s.id.isNotEmpty).toList();
      final key = '$classId|$sectionId';
      final prev = out[key];
      final merged = [...?prev?.subjects];
      for (final s in subs) {
        if (!merged.any((m) => m.id == s.id)) merged.add(s);
      }
      out[key] = ClassSection(
        classId: classId,
        sectionId: sectionId,
        className: jStr(r, ['className', 'class.name'], prev?.className ?? ''),
        sectionName: jStr(r, ['sectionName', 'section.name'], prev?.sectionName ?? ''),
        subjects: merged,
        studentCount: jInt(r, ['studentCount', '_count.students'], prev?.studentCount ?? 0),
        isClassTeacher: jBool(r, ['isClassTeacher']) || (prev?.isClassTeacher ?? false),
      );
    }
    return out.values.toList();
  }
}

/// Flattens `[{id, name, sections:[{id,name}]}]` (school class list) into
/// class/section entries. With [wholeClass] an entry for the entire class
/// (empty sectionId) comes before its sections.
List<ClassSection> flattenClassTree(List<Json> classes, {bool wholeClass = false}) {
  final out = <ClassSection>[];
  for (final c in classes) {
    final id = jStr(c, ['id', 'classId']);
    if (id.isEmpty) continue;
    final name = jStr(c, ['name', 'className']);
    final sections = jList(c['sections']);
    if (wholeClass || sections.isEmpty) {
      out.add(ClassSection(
        classId: id,
        sectionId: '',
        className: name,
        sectionName: '',
        studentCount: jInt(c, ['studentCount', '_count.students']),
      ));
    }
    for (final s in sections) {
      out.add(ClassSection(
        classId: id,
        sectionId: jStr(s, ['id']),
        className: name,
        sectionName: jStr(s, ['name']),
        studentCount: jInt(s, ['studentCount', '_count.students']),
      ));
    }
  }
  return out;
}
