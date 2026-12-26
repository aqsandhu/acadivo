import 'package:acadivo/core/api_client.dart';
import 'package:acadivo/core/json.dart';
import 'package:acadivo/features/chat/chat_models.dart';
import 'package:acadivo/features/common/json_report.dart';
import 'package:acadivo/features/common/widgets.dart';
import 'package:acadivo/features/timetable/timetable_screen.dart';
import 'package:acadivo/models/class_section.dart';
import 'package:acadivo/core/realtime.dart';
import 'package:acadivo/features/common/attachments.dart';
import 'package:acadivo/features/timetable/timetable_editor.dart';
import 'package:acadivo/l10n/l10n.dart';
import 'package:acadivo/l10n/ur.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('json helpers', () {
    test('dotted paths, fallbacks and types', () {
      final j = {
        'student': {
          'user': {'firstName': 'Ali', 'lastName': 'Raza'}
        },
        'count': '7',
        'ok': 1,
        'list': [
          {'id': 'a'}
        ],
      };
      expect(jStr(j, ['missing', 'student.user.firstName']), 'Ali');
      expect(jStr(j, ['nope'], 'x'), 'x');
      expect(jInt(j, ['count']), 7);
      expect(jBool(j, ['ok']), isTrue);
      expect(jAt(j, 'list.0.id'), 'a');
      expect(jName(j), 'Ali Raza');
      expect(jName({'firstName': 'Sara'}), 'Sara');
      expect(jName({}, 'fallback'), 'fallback');
    });

    test('jList unwraps every list shape the API uses', () {
      expect(jList([{'id': 1}]), hasLength(1));
      expect(jList({'items': [{'id': 1}, {'id': 2}]}), hasLength(2));
      expect(jList({'records': [{'id': 1}], 'summary': {'x': 1}}, const ['records']), hasLength(1));
      expect(jList({'students': [{'id': 1}], 'date': '2026-01-01'}), hasLength(1));
      expect(jList(null), isEmpty);
      expect(jList('oops'), isEmpty);
    });

    test('jId falls back to userId (student/teacher rows)', () {
      expect(jId({'userId': 'u9'}), 'u9');
      expect(jId({'id': 'x', 'userId': 'u9'}), 'x');
    });

    test('formatting', () {
      expect(fmtMoney(12500), 'Rs\u00A012,500', reason: 'a no-break space: "Rs" never ends a line alone');
      // Urdu writes the unit as a word after the number, like the website; the value itself is the same.
      moneyLanguage = 'ur';
      addTearDown(() => moneyLanguage = 'en');
      expect(fmtMoney(4500), '\u20674,500\u00A0روپے\u2069', reason: 'sealed right-to-left: reads number, then the word');
      expect(startsRtl(fmtMoney(4500)), isTrue, reason: 'an Urdu sentence takes it in without sealing it left-to-right');
      moneyLanguage = 'en';
      expect(fmtPercent(92.5), '92.5%');
      expect(fmtPercent(80), '80%');
      expect(fmtPercent(null), '—');
      expect(fmtApiDate(DateTime(2026, 3, 9)), '2026-03-09');
      expect(prettyTime('13:05'), '1:05 PM');
      expect(prettyTime('08:00'), '8:00 AM');
      expect(statusLabel('HALF_DAY'), 'Half day');
      expect(humanize('attendancePercentage'), 'Attendance percentage');
    });
  });

  group('ApiResult', () {
    test('unwraps the {success,data,meta} envelope', () {
      final r = ApiResult.fromBody({
        'success': true,
        'message': 'ok',
        'data': [
          {'id': 1}
        ],
        'meta': {'page': 1, 'limit': 20, 'total': 45, 'totalPages': 3},
      });
      expect(r.list(), hasLength(1));
      expect(r.totalPages, 3);
      expect(r.message, 'ok');
    });
  });

  group('API shapes', () {
    test('teacher classes: flat rows keep subjects, duplicates merge', () {
      final list = ClassSection.parseList([
        {
          'classId': 'c1', 'className': 'Class 5', 'sectionId': 's1', 'sectionName': 'A', 'studentCount': 30,
          'subjects': [{'id': 'm', 'name': 'Maths'}], 'isClassTeacher': true,
        },
        {'class': {'id': 'c1', 'name': 'Class 5'}, 'section': {'id': 's1', 'name': 'A'}, 'subject': {'id': 'e', 'name': 'English'}},
        {'classId': 'c2', 'className': 'Class 6', 'sectionId': 's2', 'sectionName': 'B'},
      ]);
      expect(list, hasLength(2));
      expect(list.first.label, 'Class 5 - A');
      expect(list.first.subjects.map((s) => s.name), ['Maths', 'English']);
      expect(list.first.isClassTeacher, isTrue);
      expect(list.first.studentCount, 30);
    });

    test('school class tree flattens to sections', () {
      final rows = [
        {
          'id': 'c1', 'name': 'Class 1',
          'sections': [{'id': 'a', 'name': 'A'}, {'id': 'b', 'name': 'B'}],
        }
      ];
      expect(flattenClassTree(rows).map((c) => c.label), ['Class 1 - A', 'Class 1 - B']);
      expect(flattenClassTree(rows, wholeClass: true).first.sectionId, '');
    });

    test('timetable: grouped days and flat lists both work', () {
      final grouped = groupTimetable({
        'today': 1,
        'days': [
          {'dayOfWeek': 1, 'name': 'Monday', 'periods': [{'startTime': '09:00'}, {'startTime': '08:00'}]},
        ],
      });
      expect(grouped[1]!.first['startTime'], '08:00');
      final flat = groupTimetable([
        {'dayOfWeek': 2, 'startTime': '10:00'},
        {'dayOfWeek': 2, 'startTime': '08:00'},
        {'dayOfWeek': 3, 'startTime': '08:00'},
      ]);
      expect(flat.keys, containsAll([2, 3]));
      expect(flat[2], hasLength(2));
    });

    test('conversation: participant + preview + unread', () {
      final c = Conversation.fromJson({
        'id': 'conv-1',
        'type': 'DIRECT',
        'participant': {'id': 'u2', 'firstName': 'Sir', 'lastName': 'Bilal', 'role': 'TEACHER'},
        'lastMessagePreview': 'Assalam-o-Alaikum',
        'lastMessageAt': '2026-12-01T10:00:00.000Z',
        'unreadCount': 3,
      }, 'me');
      expect(c.id, 'conv-1');
      expect(c.userId, 'u2');
      expect(c.name, 'Sir Bilal');
      expect(c.lastMessage, 'Assalam-o-Alaikum');
      expect(c.unread, 3);
    });

    test('chat message read state', () {
      expect(ChatMessage.fromJson({'id': 'm', 'senderId': 'a', 'content': 'hi', 'isRead': true}).state, MessageState.read);
      expect(ChatMessage.fromJson({'id': 'm', 'senderId': 'a', 'content': 'hi', 'readAt': null}).state, MessageState.sent);
    });
  });

  group('attachments and chat messages', () {
    test('absoluteUrl: relative paths and development "localhost" links use the API origin', () {
      expect(absoluteUrl('/uploads/a.png', origin: 'https://api.acadivo.pk'), 'https://api.acadivo.pk/uploads/a.png');
      expect(absoluteUrl('uploads/a.png', origin: 'https://api.acadivo.pk'), 'https://api.acadivo.pk/uploads/a.png');
      expect(absoluteUrl('https://cdn.example.com/a.png', origin: 'https://api.acadivo.pk'), 'https://cdn.example.com/a.png');
      expect(absoluteUrl('http://localhost:5000/uploads/a.png', origin: 'http://10.0.2.2:5000'), 'http://10.0.2.2:5000/uploads/a.png');
      expect(absoluteUrl('http://localhost:5000/uploads/a.png', origin: 'https://api.acadivo.pk'), 'https://api.acadivo.pk/uploads/a.png');
      expect(absoluteUrl('', origin: 'https://api.acadivo.pk'), '');
    });

    test('ChatMessage reads attachments and knows images from files', () {
      final img = ChatMessage.fromJson({
        'id': 'm1', 'senderId': 'u1', 'content': 'photo.jpg', 'messageType': 'IMAGE',
        'attachments': [{'url': '/uploads/p.jpg', 'name': 'photo.jpg', 'mimeType': 'image/jpeg'}],
      });
      expect(img.isImage, isTrue);
      final file = ChatMessage.fromJson({
        'id': 'm2', 'senderId': 'u1', 'content': 'See this', 'messageType': 'FILE',
        'attachments': [{'url': '/uploads/d.pdf', 'name': 'd.pdf', 'mimeType': 'application/pdf'}],
      });
      expect(file.isImage, isFalse);
      expect(file.attachments.single['name'], 'd.pdf');
      expect(ChatMessage.fromJson({'id': 'm3', 'senderId': 'u1', 'content': 'hi', 'attachments': null}).attachments, isEmpty);
      expect(file.copyWith(id: 'x', state: MessageState.read).attachments, hasLength(1));
    });

    test('presence is parsed from socket payloads', () {
      expect(Presence.fromJson({'userId': 'u', 'online': true, 'lastSeen': null}).online, isTrue);
      final p = Presence.fromJson({'userId': 'u', 'online': false, 'lastSeen': '2026-12-01T09:00:00.000Z'});
      expect(p.online, isFalse);
      expect(p.lastSeen, isNotNull);
    });
  });

  group('timetable clashes', () {
    test('409 details become typed clashes', () {
      final e = ApiException('Timetable clash detected', statusCode: 409, code: 'TIMETABLE_CLASH', details: {
        'entries.0': ['SECTION_SLOT: Monday period 1 is already taken for this section by English', 'ROOM_BUSY: Room R-5 is booked'],
      });
      final c = timetableClashes(e);
      expect(c.map((x) => x.type), ['SECTION_SLOT', 'ROOM_BUSY']);
      expect(c.first.message, startsWith('Monday period 1'));
      expect(urduStrings.containsKey(c.first.headline), isTrue);
    });
    test('a clash without details still shows the server message; other errors are not clashes', () {
      expect(timetableClashes(ApiException('Timetable clash detected', statusCode: 409, code: 'TIMETABLE_CLASH')).single.message,
          'Timetable clash detected');
      expect(timetableClashes(ApiException('Invalid', statusCode: 400, code: 'VALIDATION_ERROR')), isEmpty);
      expect(timetableClashes(StateError('x')), isEmpty);
    });
  });

  group('report labels', () {
    test('field names are humanised, ids hidden, and translated to Urdu', () {
      final labels = reportLabels({
        'overall': {'attendancePercentage': 95, 'byStatus': {'LATE': 2}},
        'bySection': [{'sectionId': 'x', 'className': 'Class 5', 'absences': 4}],
      });
      expect(labels, containsAll(['Overall', 'Attendance percentage', 'By status', 'Late', 'By section', 'Class name', 'Absences']));
      expect(labels, isNot(contains('Section id')));
      final latin = RegExp(r'[A-Za-z]{3,}');
      for (final l in labels) {
        expect(latin.hasMatch(translate('ur', l)), isFalse, reason: '"$l" has no Urdu name');
      }
    });
  });

  group('walkthrough fixes (WALK-6)', () {
    test('times, years and marks keep their reading order in an Urdu line', () {
      // A left-to-right mark in front stops the Urdu (Arabic-letter) context from turning
      // "4:00 PM" into "PM 4:00" or "2026-2027" into "2027-2026".
      final t = fmtTime(DateTime(2026, 12, 24, 16));
      expect(t, '${lrm}4:00 PM');
      expect(t.replaceAll(lrm, ''), '4:00 PM');
      expect(ltr('2026-2027'), '${lrm}2026-2027');
      expect(ltr(''), '');
      expect(fmtTime(null), '');
    });

    test('large counts get thousands separators', () {
      expect(fmtCount(100000), '100,000');
      expect(fmtCount(null), '0');
    });

    test('uniqueId reads as ID, with an Urdu name', () {
      expect(humanize('uniqueId'), 'ID');
      expect(RegExp(r'[A-Za-z]{2,}').hasMatch(translate('ur', 'ID')), isFalse);
    });
  });
}
