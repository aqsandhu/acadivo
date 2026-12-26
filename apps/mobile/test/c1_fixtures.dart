// Sample answers for the pictures of test/c1_gallery_test.dart (online classes, parent
// meetings, alumni, settings, AI helpers).
import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/features/ai/ai_widgets.dart';
import 'package:acadivo/features/alumni/alumni_screens.dart';
import 'package:acadivo/features/live/live_class_screens.dart';
import 'package:acadivo/features/ptm/ptm_screens.dart';
import 'package:acadivo/features/settings/settings_screen.dart';
import 'package:acadivo/models/class_section.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'b3_fixtures.dart' show Shot;

String _in({int days = 0, int hours = 0, int minutes = 0}) =>
    DateTime.now().add(Duration(days: days, hours: hours, minutes: minutes)).toUtc().toIso8601String();
String _ago({int days = 0, int hours = 0, int minutes = 0}) =>
    DateTime.now().subtract(Duration(days: days, hours: hours, minutes: minutes)).toUtc().toIso8601String();

Map<String, Object?> _lc(String id, String title, String subject, String status, String start, String end, [Map<String, Object?> more = const {}]) => {
      'id': id, 'title': title, 'status': status, 'startAt': start, 'endAt': end, 'teacherId': 'me',
      'subject': {'name': subject}, 'class': {'name': 'Class 5'}, 'section': {'name': 'A'}, 'teacher': {'name': 'Ayesha Siddiqui'},
      ...more,
    };

final _upcoming = [
  _lc('l1', 'Fractions: adding and subtracting', 'Mathematics', 'LIVE', _ago(minutes: 10), _in(minutes: 30), {'description': 'Keep your notebook and exercise 4.2 ready.'}),
  _lc('l2', 'Parts of a plant', 'Science', 'SCHEDULED', _in(minutes: 12), _in(minutes: 52)),
  _lc('l3', 'Essay writing practice', 'English', 'SCHEDULED', _in(days: 1, hours: 2), _in(days: 1, hours: 3)),
];
final _past = [
  _lc('l4', 'Tables of 6 and 7', 'Mathematics', 'ENDED', _ago(days: 2, hours: 1), _ago(days: 2), {
    'recordingUrl': 'https://example.org/rec/1',
    'myAttendance': [{'status': 'PRESENT'}],
  }),
  _lc('l5', 'Our solar system', 'Science', 'CANCELLED', _ago(days: 4, hours: 1), _ago(days: 4)),
];

Object? _live(RequestOptions q) => q.queryParameters['when'] == 'past' ? _past : _upcoming;

Map<String, Object?> _booking(String id, String status, String start, [Map<String, Object?> more = const {}]) => {
      'id': id, 'status': status, 'startAt': start, 'teacherId': 't1', 'teacherName': 'Tariq Khan', 'studentName': 'Sara Iqbal', 'parentName': 'Khalid Iqbal',
      'studentClass': 'Class 5 - A', 'parentPhone': '+923001234567', 'mode': 'IN_PERSON', 'location': 'Room 4', 'agenda': 'Reading progress',
      'canChange': true, 'changeDeadline': _in(days: 1), ...more,
    };

final _bookings = [
  _booking('b1', 'BOOKED', _in(minutes: 8), {'mode': 'ONLINE', 'location': '', 'canJoin': true, 'canChange': false}),
  _booking('b2', 'BOOKED', _in(days: 2, hours: 3), {'teacherName': 'Ayesha Siddiqui', 'agenda': ''}),
  _booking('b3', 'COMPLETED', _ago(days: 6), {'teacherNotes': 'Sara reads well. Ten minutes of reading aloud at home every day will help.', 'canChange': false}),
];

final _slots = [
  for (final (i, h) in [14, 14, 15, 15].indexed)
    {'id': 's$i', 'startAt': DateTime.now().add(Duration(days: 2)).copyWith(hour: h, minute: i.isEven ? 0 : 30).toUtc().toIso8601String(), 'mode': i == 3 ? 'ONLINE' : 'IN_PERSON', 'status': 'OPEN', 'booked': i == 1, 'booking': {'studentName': 'Sara Iqbal'}},
  for (final (i, h) in [10, 10, 11].indexed)
    {'id': 'u$i', 'startAt': DateTime.now().add(Duration(days: 5)).copyWith(hour: h, minute: i.isEven ? 0 : 20).toUtc().toIso8601String(), 'mode': 'ONLINE', 'status': 'OPEN', 'booked': false},
];

final _posts = [
  {'id': 'p1', 'kind': 'EVENT', 'status': 'APPROVED', 'title': 'Annual alumni dinner 2027', 'content': 'Meet your classmates and teachers again. Families are welcome. Dinner is served at 8.', 'eventAt': _in(days: 9, hours: 3), 'location': 'School main hall, Lahore', 'author': {'name': 'Dr. Farooq Ahmad'}, 'createdAt': _ago(days: 1), 'myRsvp': 'GOING', 'goingCount': 42, 'commentCount': 6},
  {'id': 'p2', 'kind': 'EVENT', 'status': 'APPROVED', 'title': 'Career day: talk to class 10', 'content': 'Come and tell our students about your work.', 'eventAt': _in(days: 20), 'location': 'Auditorium', 'author': {'name': 'School office'}, 'createdAt': _ago(days: 3), 'myRsvp': '', 'goingCount': 7, 'commentCount': 0},
];
final _jobs = [
  {'id': 'j1', 'kind': 'JOB', 'status': 'APPROVED', 'title': 'Junior accountant', 'company': 'Habib Textiles', 'location': 'Faisalabad', 'content': 'One year of experience. Fresh graduates with good Excel skills may apply.', 'applyUrl': 'https://example.org/apply', 'author': {'name': 'Bilal Ahmed'}, 'createdAt': _ago(days: 2), 'commentCount': 2},
  {'id': 'j2', 'kind': 'INTERNSHIP', 'status': 'PENDING', 'title': 'Summer internship in software', 'company': 'Systems Ltd', 'location': 'Lahore', 'content': 'Six weeks, paid. For students of class 12 and first-year university.', 'author': {'name': 'Hina Raza'}, 'createdAt': _ago(hours: 5), 'commentCount': 0},
];
final _people = [
  {'id': 'a1', 'name': 'Bilal Ahmed', 'batchYear': 2018, 'occupation': 'Software engineer', 'organization': 'Systems Ltd', 'university': 'LUMS', 'currentCity': 'Lahore', 'mentorshipOptIn': true, 'mentorshipTopics': 'Computer science, university admissions', 'linkedinUrl': 'https://www.linkedin.com/in/x'},
  {'id': 'a2', 'name': 'Hina Raza', 'batchYear': 2020, 'occupation': 'Doctor', 'organization': 'Mayo Hospital', 'currentCity': 'Lahore', 'mentorshipOptIn': false},
  {'id': 'a3', 'name': 'Usman Tariq', 'batchYear': 2024, 'university': 'UET Lahore', 'mentorshipOptIn': false},
];
final _requests = [
  {'id': 'r1', 'status': 'PENDING_MENTOR', 'topic': 'How to prepare for the ECAT', 'message': 'Assalam o alaikum. I am in class 12 and want to study engineering. How should I plan the last three months?', 'student': {'name': 'Ali Khan', 'className': 'Class 12'}, 'mentor': {'name': 'Bilal Ahmed'}},
  {'id': 'r2', 'status': 'ACCEPTED', 'topic': 'Choosing between medicine and pharmacy', 'message': 'I like biology but I am not sure about MBBS.', 'student': {'name': 'Zara Noor', 'className': 'Class 11'}, 'mentor': {'name': 'Hina Raza'}, 'mentorReply': 'Happy to talk. Call me on Sunday afternoon.', 'adminNote': 'Approved by the office.'},
];

const _cs = ClassSection(classId: 'c', sectionId: 's', className: 'Class 5', sectionName: 'A', subjects: [(id: 'm', name: 'Mathematics'), (id: 'sc', name: 'Science'), (id: 'e', name: 'English')]);

final c1Shots = <Shot>[
  Shot('live-student', const LiveClassesScreen(), {ApiConstants.liveClasses: _live}, role: 'STUDENT'),
  Shot('live-past', const LiveClassesScreen(), {ApiConstants.liveClasses: _live}, role: 'STUDENT', act: (t) async => t.tap(find.byType(Tab).last)),
  Shot('live-teacher', const LiveClassesScreen(), {ApiConstants.liveClasses: _live}, role: 'TEACHER'),
  Shot('live-manage', const LiveClassesScreen(manage: true), {
    ApiConstants.liveClasses: _live,
    ApiConstants.liveClassesOverview: {'totals': {'liveNow': 1, 'upcoming': 6, 'held': 48, 'averageAttendancePercent': 87}},
  }, role: 'PRINCIPAL', height: 1000),
  Shot('live-empty', const LiveClassesScreen(), {ApiConstants.liveClasses: const []}, role: 'TEACHER'),
  Shot('live-schedule', const ScheduleLiveClassScreen(classSection: _cs), const {}, role: 'TEACHER', height: 1000),
  Shot('live-attendance', const LiveAttendanceScreen(liveClassId: 'l1', title: 'Fractions'), {
    ApiConstants.liveClassAttendance('l1'): {
      'summary': {'present': 2, 'late': 1, 'absent': 1},
      'students': [
        {'studentId': 's1', 'name': 'Anaya Iqbal', 'rollNumber': '101', 'status': 'PRESENT', 'firstJoinedAt': _ago(minutes: 9)},
        {'studentId': 's2', 'name': 'Eman Khan', 'rollNumber': '102', 'status': 'LATE', 'firstJoinedAt': _ago(minutes: 2)},
        {'studentId': 's3', 'name': 'Iqra Farooqi', 'rollNumber': '103', 'status': 'ABSENT'},
        {'studentId': 's4', 'name': 'Noor Abbasi', 'rollNumber': '104', 'status': ''},
      ],
    },
  }, role: 'TEACHER'),
  Shot('ptm-parent', const ParentPtmScreen(studentId: 's1', childName: 'Sara'), {
    ApiConstants.ptmTeachers: [
      {'teacherId': 't1', 'name': 'Tariq Khan', 'isClassTeacher': true, 'subjects': [{'id': 'e', 'name': 'English'}], 'openSlots': 5, 'activeBooking': null},
      {'teacherId': 't2', 'name': 'Ayesha Siddiqui', 'isClassTeacher': false, 'subjects': [{'id': 'm', 'name': 'Mathematics'}], 'openSlots': 0, 'activeBooking': {'startAt': _in(days: 2, hours: 3)}},
      {'teacherId': 't3', 'name': 'Kashif Mehmood', 'isClassTeacher': false, 'subjects': [{'id': 's', 'name': 'Science'}], 'openSlots': 0, 'activeBooking': null},
    ],
    ApiConstants.ptmBookings: _bookings,
  }),
  Shot('ptm-bookings', const ParentPtmScreen(studentId: 's1', childName: 'Sara'), {ApiConstants.ptmBookings: _bookings}, height: 1000, act: (t) async => t.tap(find.byType(Tab).last)),
  Shot('ptm-slots', const SlotPickerScreen(studentId: 's1', teacherId: 't1', teacherName: 'Tariq Khan'), {ApiConstants.ptmSlots: _slots},
      act: (t) async => t.tap(find.byKey(const Key('slot-s2')))),
  Shot('ptm-teacher', const TeacherPtmScreen(), {ApiConstants.ptmBookings: _bookings, ApiConstants.ptmSlots: _slots}, role: 'TEACHER', height: 1000),
  Shot('ptm-teacher-times', const TeacherPtmScreen(), {ApiConstants.ptmBookings: _bookings, ApiConstants.ptmSlots: _slots}, role: 'TEACHER', act: (t) async => t.tap(find.byType(Tab).at(1))),
  Shot('ptm-notes', PtmNotesScreen(booking: _bookings[2]), const {}, role: 'TEACHER'),
  Shot('ptm-staff', const StaffPtmScreen(), {
    ApiConstants.ptmEvents: [
      {'id': 'e1', 'title': 'First term parent-teacher day', 'status': 'ACTIVE', 'date': '2027-01-09', 'startsAt': _in(days: 14), 'endsAt': _in(days: 14, hours: 3), 'booked': 86, 'slots': 240},
      {'id': 'e2', 'title': 'Class 10 board exam briefing', 'status': 'CANCELLED', 'date': '2026-12-12', 'startsAt': _ago(days: 14), 'endsAt': _ago(days: 14), 'booked': 0, 'slots': 60},
    ],
  }, role: 'PRINCIPAL'),
  Shot('ptm-report', const PtmReportScreen(eventId: 'e1', title: 'First term parent-teacher day'), {
    ApiConstants.ptmEventReport('e1'): {
      'totals': {'slots': 240, 'booked': 80, 'completed': 4, 'noShow': 2, 'utilisationPercent': 36},
      'teachers': [
        {'name': 'Tariq Khan', 'booked': 9, 'completed': 1, 'noShow': 0, 'slots': 12},
        {'name': 'Ayesha Siddiqui', 'booked': 6, 'completed': 0, 'noShow': 1, 'slots': 12},
      ],
      'bookings': [_bookings[1]],
    },
  }, role: 'PRINCIPAL', height: 1000),
  Shot('alumni-feed', const AlumniFeedScreen(), {ApiConstants.alumniPosts: _posts}, role: 'ALUMNI', height: 1000),
  Shot('alumni-jobs', const AlumniJobsScreen(canPost: true), {ApiConstants.alumniPosts: _jobs}, role: 'ALUMNI', height: 1000),
  Shot('alumni-directory', const AlumniDirectoryScreen(), {ApiConstants.alumniDirectory: _people}, role: 'ALUMNI', height: 1000),
  Shot('alumni-mentor-inbox', const MentorInboxScreen(), {ApiConstants.alumniRequests: _requests}, role: 'ALUMNI', height: 1000),
  Shot('alumni-student', const StudentAlumniScreen(), {ApiConstants.alumniMentors: [_people[0]], ApiConstants.alumniRequests: _requests}, role: 'STUDENT'),
  Shot('alumni-profile', const AlumniProfileScreen(), {
    ApiConstants.alumniMe: {'id': 'a1', 'uniqueId': 'ALM-LHR001-0007', 'formerStudentId': 'STD-LHR001-0123', 'currentCity': 'Lahore', 'occupation': 'Software engineer', 'privacy': {'showInDirectory': true, 'showCity': true}, 'mentorshipOptIn': true, 'mentorshipTopics': 'Computer science'},
  }, role: 'ALUMNI', height: 1500),
  Shot('alumni-post', const AlumniPostScreen(id: 'p1'), {
    ApiConstants.alumniPost('p1'): {..._posts[0], 'comments': [
      {'author': {'name': 'Hina Raza'}, 'content': 'Looking forward to it!', 'createdAt': _ago(hours: 3)},
      {'author': {'name': 'Usman Tariq'}, 'content': 'میں بھی آؤں گا ان شاء اللہ', 'createdAt': _ago(hours: 1)},
    ]},
  }, role: 'ALUMNI'),
  Shot('settings-sound', const NotificationSettingsScreen(), const {}, height: 1000),
  Shot('settings-2fa', const TwoFactorSettingsScreen(), const {}),
  Shot('ai-plan', const Scaffold(body: SafeArea(child: SingleChildScrollView(padding: EdgeInsets.all(16), child: StudentAiPlanCard()))), {
    ApiConstants.studentAi: {'enabled': true, 'active': false, 'priceMonthly': 299, 'dailyLimit': 20},
  }, role: 'STUDENT'),
  Shot('ai-active', const Scaffold(body: SafeArea(child: SingleChildScrollView(padding: EdgeInsets.all(16), child: StudentAiPlanCard()))), {
    ApiConstants.studentAi: {'enabled': true, 'active': true, 'usedToday': 3, 'dailyLimit': 20, 'renewsAt': _in(days: 12)},
  }, role: 'STUDENT'),
];
