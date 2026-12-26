// Demo answers of the API for the pictures in b3_gallery_test.dart.
import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/features/chat/chat_screen.dart';
import 'package:acadivo/features/ads/offers_screen.dart';
import 'package:acadivo/features/canteen/canteen_screens.dart';
import 'package:acadivo/features/chat/conversations.dart';
import 'package:acadivo/features/library/library_screens.dart';
import 'package:acadivo/features/notices/noticeboard.dart';
import 'package:acadivo/features/notifications/notifications_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class Shot {
  const Shot(this.name, this.screen, this.routes, {this.role = 'PARENT', this.height = 844, this.act});
  final String name;
  final Widget screen;
  final Map<String, Object?> routes;
  final String role;
  final double height;
  final Future<void> Function(WidgetTester tester)? act;
}

String _ago({int days = 0, int hours = 0, int minutes = 0}) =>
    DateTime.now().subtract(Duration(days: days, hours: hours, minutes: minutes)).toUtc().toIso8601String();
String _in({int days = 0, int hours = 0, int minutes = 0}) =>
    DateTime.now().add(Duration(days: days, hours: hours, minutes: minutes)).toUtc().toIso8601String();

Map<String, Object?> _u(String id, String first, String last, String role, [Map<String, Object?> more = const {}]) =>
    {'id': id, 'uniqueId': '${role.substring(0, 3)}-LHR001-00${id.hashCode % 90 + 10}', 'firstName': first, 'lastName': last, 'role': role, ...more};

final _messages = [
  {'id': 'm1', 'senderId': 't1', 'content': 'Assalam-o-Alaikum. Ali did very well in the maths test today.', 'createdAt': _ago(days: 1, hours: 3), 'isRead': true},
  {'id': 'm2', 'senderId': 'me', 'content': 'Wa-Alaikum-Salam. JazakAllah, that is good to hear!', 'createdAt': _ago(days: 1, hours: 2, minutes: 50), 'isRead': true},
  {'id': 'm3', 'senderId': 'me', 'content': 'کیا کل ٹیسٹ کی کاپی گھر بھیج دیں گی؟', 'createdAt': _ago(days: 1, hours: 2, minutes: 49), 'isRead': true},
  {'id': 'm4', 'senderId': 't1', 'content': 'جی ضرور، کل بیگ میں رکھ دوں گی۔', 'createdAt': _ago(hours: 2), 'isRead': true},
  {'id': 'm5', 'senderId': 't1', 'content': 'Please also sign the diary.', 'createdAt': _ago(hours: 2), 'isRead': true},
  {'id': 'm6', 'senderId': 'me', 'content': 'Syllabus.pdf', 'messageType': 'FILE', 'attachments': [{'url': '/f/s.pdf', 'name': 'Syllabus.pdf', 'size': 348000, 'mimeType': 'application/pdf'}], 'createdAt': _ago(minutes: 30), 'isRead': true},
  {'id': 'm7', 'senderId': 'me', 'content': 'Sure, I will sign it tonight.', 'createdAt': _ago(minutes: 4), 'isRead': false},
];

final b3Shots = <Shot>[
  Shot('chat', const ChatScreen(userId: 't1', name: 'Sadia Malik', conversationId: 'c1', subtitle: 'Class teacher · Maths'), {
    ApiConstants.conversationMessages('c1'): _messages,
  }),
  Shot('chat-empty', const ChatScreen(userId: 't1', name: 'Sadia Malik', conversationId: 'c2', subtitle: 'Class teacher · Maths'), const {}),
  Shot('conversations', const Scaffold(body: SafeArea(child: ConversationsList())), {
    ApiConstants.conversations: [
      {'id': 'c1', 'user': _u('t1', 'Sadia', 'Malik', 'TEACHER'), 'lastMessage': {'content': 'Please also sign the diary.'}, 'lastMessageAt': _ago(minutes: 12), 'unreadCount': 2},
      {'id': 'c2', 'user': _u('p1', 'Dr. Farooq', 'Ahmad', 'PRINCIPAL'), 'lastMessage': {'content': 'والدین کی میٹنگ ہفتے کو ہوگی۔'}, 'lastMessageAt': _ago(days: 1), 'unreadCount': 0},
      {'id': 'c3', 'user': _u('t2', 'Bilal', 'Hussain', 'TEACHER'), 'lastMessage': {'content': 'Thank you!'}, 'lastMessageAt': _ago(days: 3), 'unreadCount': 0},
      {'id': 'c4', 'user': _u('a1', 'Rizwan', 'Akhtar', 'ADMIN'), 'lastMessage': {'content': 'Fee receipt attached.'}, 'lastMessageAt': _ago(days: 12), 'unreadCount': 0},
    ],
  }),
  Shot('conversations-empty', const Scaffold(body: SafeArea(child: ConversationsList())), const {}),
  Shot('contacts', const ContactPickerScreen(), {
    ApiConstants.contacts: [
      _u('a1', 'Rizwan', 'Akhtar', 'ADMIN'),
      _u('p1', 'Dr. Farooq', 'Ahmad', 'PRINCIPAL'),
      _u('t2', 'Bilal', 'Hussain', 'TEACHER'),
      _u('t3', 'Hina', 'Raza', 'TEACHER'),
      _u('t1', 'Sadia', 'Malik', 'TEACHER'),
    ],
    '/parent/children/*': [
      _u('t1', 'Sadia', 'Malik', 'TEACHER', {'isClassTeacher': true, 'subjects': [{'name': 'Mathematics'}]}),
      _u('t2', 'Bilal', 'Hussain', 'TEACHER', {'isClassTeacher': false, 'subjects': [{'name': 'English'}, {'name': 'Urdu'}]}),
      _u('t3', 'Hina', 'Raza', 'TEACHER', {'isClassTeacher': false, 'subjects': [{'name': 'Science'}]}),
    ],
    ApiConstants.parentDashboard: {'children': [{'id': 'kid1', 'firstName': 'Ali'}]},
  }),
  Shot('notices', const NoticeboardScreen(), {
    ApiConstants.announcements: [
      {'id': 'n1', 'title': 'Winter holidays from 28 December', 'content': 'School will remain closed from 28 December to 5 January. Classes start again on Monday 6 January at the usual time.', 'isPinned': true, 'priority': 'HIGH', 'createdAt': _ago(hours: 3), 'postedByUser': _u('p1', 'Dr. Farooq', 'Ahmad', 'PRINCIPAL'), 'attachments': [{'url': '/a.pdf', 'name': 'Holiday list.pdf'}]},
      {'id': 'n2', 'title': 'سالانہ کھیلوں کا دن', 'content': 'تمام طلبہ ہفتے کے دن کھیلوں کی وردی میں آئیں۔ والدین کو بھی دعوت دی جاتی ہے۔', 'isPinned': false, 'priority': 'NORMAL', 'category': 'EVENT', 'createdAt': _ago(days: 1), 'postedByUser': _u('a1', 'Rizwan', 'Akhtar', 'ADMIN')},
      {'id': 'n3', 'title': 'Fee submission deadline', 'content': 'Please submit the January fee before the 10th to avoid the late fine.', 'isPinned': false, 'priority': 'URGENT', 'category': 'FEE', 'createdAt': _ago(days: 4), 'postedByUser': _u('a1', 'Rizwan', 'Akhtar', 'ADMIN')},
      {'id': 'n4', 'title': 'Parent-teacher meeting', 'content': 'The second term meeting will be held in the main hall.', 'isPinned': false, 'priority': 'NORMAL', 'createdAt': _ago(days: 20), 'postedByUser': _u('p1', 'Dr. Farooq', 'Ahmad', 'PRINCIPAL')},
    ],
  }, role: 'PRINCIPAL'),
  Shot('notifications', const NotificationsScreen(), {
    ApiConstants.notificationsUnread: {'count': 2},
    ApiConstants.notifications: [
      {'id': 'a', 'type': 'HOMEWORK', 'title': 'New homework: Fractions worksheet', 'body': 'Mathematics · due tomorrow', 'createdAt': _ago(minutes: 20), 'isRead': false},
      {'id': 'b', 'type': 'ATTENDANCE_ALERT', 'title': 'Ali is marked absent today', 'body': 'If this is a mistake, message the class teacher.', 'createdAt': _ago(hours: 2), 'isRead': false},
      {'id': 'c', 'type': 'FEE_DUE', 'title': 'فیس کی یاد دہانی', 'body': 'جنوری کی فیس 10 تاریخ تک جمع کروائیں۔', 'createdAt': _ago(hours: 5), 'isRead': true},
      {'id': 'd', 'type': 'RESULT', 'title': 'Mid-term result is out', 'body': 'Ali scored 451 / 600.', 'createdAt': _ago(days: 1, hours: 2), 'isRead': true},
      {'id': 'e', 'type': 'TRANSPORT', 'title': 'School van has started', 'body': 'Morning pickup · Route A', 'createdAt': _ago(days: 2), 'isRead': true},
      {'id': 'f', 'type': 'ANNOUNCEMENT', 'data': {'kind': 'library_due'}, 'title': 'Library book due in 2 days', 'body': 'Raja Gidh', 'createdAt': _ago(days: 9), 'isRead': true},
    ],
  }),
  Shot('offers', const OffersScreen(), {
    ApiConstants.adFeed: [
      {'id': 'o1', 'title': 'School uniforms, 15% off', 'description': 'Winter uniforms for all classes. Show this offer at the shop.', 'advertiserName': 'Al-Noor Uniforms', 'linkUrl': 'https://example.com'},
      {'id': 'o2', 'title': 'کتابوں پر خصوصی رعایت', 'description': 'نئے تعلیمی سال کی تمام کتابیں ایک ہی جگہ۔', 'advertiserName': 'Ilm Book Depot', 'linkUrl': 'https://example.com'},
    ],
  }),
  Shot('library', const LibraryScreen(), {
    ApiConstants.libraryAccess: {'canManage': false},
    ApiConstants.libraryMe: {
      'totals': {'onLoan': 2, 'overdue': 1, 'limit': 3, 'accruingFines': 40, 'unpaidFines': 0},
      'active': [
        {'id': 'l1', 'status': 'ACTIVE', 'isOverdue': true, 'overdueDays': 4, 'accruingFine': 40, 'dueDate': _ago(days: 4), 'book': {'title': 'Raja Gidh'}},
        {'id': 'l2', 'status': 'ACTIVE', 'isOverdue': false, 'dueDate': _in(days: 3, hours: 2), 'book': {'title': 'Oxford Science 5'}},
      ],
      'holds': [{'id': 'h1', 'status': 'WAITING', 'position': 2, 'book': {'title': 'بانگِ درا'}}],
      'history': [{'id': 'l0', 'status': 'RETURNED', 'returnedAt': _ago(days: 30), 'dueDate': _ago(days: 28), 'book': {'title': 'Alice in Wonderland'}}],
    },
  }, role: 'STUDENT', height: 1250),
  Shot('library-catalogue', const Scaffold(body: SafeArea(child: CatalogueView())), {
    ApiConstants.libraryBooks: [
      {'id': 'b1', 'title': 'Raja Gidh', 'author': 'Bano Qudsia', 'language': 'Urdu', 'category': 'Novel', 'available': 0, 'total': 2},
      {'id': 'b2', 'title': 'Oxford Science 5', 'author': 'OUP', 'language': 'English', 'category': 'Textbook', 'available': 4, 'total': 6},
      {'id': 'b3', 'title': 'بانگِ درا', 'author': 'علامہ اقبال', 'language': 'Urdu', 'category': 'Poetry', 'available': 1, 'total': 3},
      {'id': 'b4', 'title': 'Alice in Wonderland', 'author': 'Lewis Carroll', 'language': 'English', 'category': 'Story', 'available': 2, 'total': 2},
      {'id': 'b5', 'title': 'Pakistan Studies', 'author': 'PTB', 'language': 'English', 'category': 'Textbook', 'available': 5, 'total': 5},
      {'id': 'b6', 'title': 'Maths Wise 6', 'author': 'OUP', 'language': 'English', 'category': 'Textbook', 'available': 3, 'total': 5},
    ],
  }, role: 'STUDENT'),
  Shot('library-desk', const Scaffold(body: SafeArea(child: LibraryDeskView())), {
    ApiConstants.libraryLoans: [
      {'id': 'l1', 'status': 'ACTIVE', 'isOverdue': true, 'overdueDays': 4, 'accruingFine': 40, 'dueDate': _ago(days: 4), 'book': {'title': 'Raja Gidh'}, 'borrower': {'name': 'Anaya Iqbal', 'uniqueId': 'STD-LHR001-0001'}},
      {'id': 'l2', 'status': 'ACTIVE', 'isOverdue': false, 'dueDate': _in(days: 6), 'book': {'title': 'Maths Wise 6'}, 'borrower': {'name': 'Ali Khan', 'uniqueId': 'STD-LHR001-0014'}},
    ],
  }, role: 'ADMIN', height: 1000),
  Shot('canteen', const CanteenFamilyScreen(studentId: 'c1', childName: 'Ali'), {
    ApiConstants.canteenWallet('c1'): {'balance': 450, 'dailyLimit': 300, 'lowBalance': false},
    ApiConstants.canteenMenu: {
      'orderingOpen': true,
      'cutoff': '09:30',
      'items': [
        {'id': 'i1', 'nameEn': 'Chicken Biryani', 'nameUr': 'چکن بریانی', 'price': 180, 'remaining': 12},
        {'id': 'i2', 'nameEn': 'Club Sandwich', 'nameUr': 'کلب سینڈوچ', 'price': 150},
        {'id': 'i3', 'nameEn': 'Samosa', 'nameUr': 'سموسہ', 'price': 30, 'remaining': 0},
        {'id': 'i4', 'nameEn': 'Mango Juice', 'nameUr': 'آم کا جوس', 'price': 60},
        {'id': 'i5', 'nameEn': 'Tea', 'nameUr': 'چائے', 'price': 40},
      ],
    },
  }, height: 1150, act: (t) async {
    await t.tap(find.byKey(const Key('dish-add-i1')));
    await t.pump();
    await t.tap(find.byKey(const Key('dish-add-i1')));
    await t.pump();
    await t.tap(find.byKey(const Key('dish-add-i2')));
  }),
  Shot('canteen-orders', const Scaffold(body: SafeArea(child: CanteenCounterScreen())), {
    ApiConstants.canteenAccess: {'canManage': true},
    ApiConstants.canteenPrep: {
      'totals': {'orders': 14, 'READY': 5, 'revenue': 2310},
      'byItem': [
        {'nameEn': 'Chicken Biryani', 'nameUr': 'چکن بریانی', 'quantity': 9},
        {'nameEn': 'Mango Juice', 'nameUr': 'آم کا جوس', 'quantity': 6},
      ],
      'byClass': [
        {'orders': [
          {'id': 'o1', 'orderNumber': 'L261226-0007', 'forDate': _ago(), 'status': 'PLACED', 'total': 240, 'className': 'Class 5 - A', 'student': {'name': 'Ali Khan'}, 'items': [{'nameEn': 'Chicken Biryani', 'nameUr': 'چکن بریانی', 'quantity': 1}, {'nameEn': 'Mango Juice', 'nameUr': 'آم کا جوس', 'quantity': 1}]},
        ]},
      ],
    },
  }, role: 'ADMIN', height: 1000),
];

// Kept so later fixtures can use them without "unused" warnings while this file grows.
// ignore: unused_element
String b3Ago({int days = 0, int hours = 0, int minutes = 0}) => _ago(days: days, hours: hours, minutes: minutes);
String b3In({int days = 0, int hours = 0, int minutes = 0}) => _in(days: days, hours: hours, minutes: minutes);
