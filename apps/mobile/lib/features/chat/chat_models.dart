import '../../core/json.dart';

enum MessageState { pending, sent, read }

class ChatMessage {
  ChatMessage({
    required this.id,
    required this.senderId,
    required this.content,
    required this.createdAt,
    this.state = MessageState.sent,
    this.attachments = const [],
    this.type = 'TEXT',
  });
  final String id;
  final String senderId;
  final String content;
  final DateTime createdAt;
  MessageState state;

  /// Files sent with the message: `{url, name, mimeType?, size?}`.
  final List<Json> attachments;

  /// TEXT | IMAGE | FILE (API enum MessageType).
  final String type;

  bool get isImage =>
      attachments.isNotEmpty &&
      (type == 'IMAGE' || jStr(attachments.first, ['mimeType', 'mimetype']).startsWith('image/'));

  ChatMessage copyWith({String? id, DateTime? createdAt, MessageState? state, List<Json>? attachments}) => ChatMessage(
        id: id ?? this.id,
        senderId: senderId,
        content: content,
        createdAt: createdAt ?? this.createdAt,
        state: state ?? this.state,
        attachments: attachments ?? this.attachments,
        type: type,
      );

  factory ChatMessage.fromJson(Json j) => ChatMessage(
        id: jStr(j, ['id', 'messageId']),
        senderId: jStr(j, ['senderId', 'sender.id']),
        content: jStr(j, ['content', 'body', 'text']),
        createdAt: jDate(j, ['createdAt', 'sentAt']) ?? DateTime.now(),
        state: jBool(j, ['isRead', 'read']) || jAny(j, ['readAt']) != null ? MessageState.read : MessageState.sent,
        attachments: [
          for (final a in (j['attachments'] is List ? j['attachments'] as List : const []))
            if (a is Map) asJson(a) else if (a is String && a.isNotEmpty) {'url': a, 'name': a.split('/').last},
        ],
        type: jStr(j, ['messageType', 'type'], 'TEXT').toUpperCase(),
      );
}

class Conversation {
  Conversation({
    this.id = '',
    required this.userId,
    required this.name,
    this.role = '',
    this.avatar = '',
    this.lastMessage = '',
    this.lastAt,
    this.unread = 0,
  });
  /// Conversation id (empty when the API only gave us the other user).
  final String id;
  final String userId;
  final String name;
  final String role;
  final String avatar;
  final String lastMessage;
  final DateTime? lastAt;
  final int unread;

  /// Accepts `{user|otherUser|participant, lastMessage, unreadCount}` shapes.
  factory Conversation.fromJson(Json j, String myId) {
    var other = asJson(jAny(j, ['user', 'otherUser', 'participant', 'partner', 'contact']));
    if (other.isEmpty) {
      // A bare last-message row: the other side is whoever is not me.
      final sender = asJson(j['sender']);
      final receiver = asJson(j['receiver']);
      other = jStr(j, ['senderId', 'sender.id']) == myId ? receiver : sender;
      if (other.isEmpty) {
        other = {'id': jStr(j, ['senderId']) == myId ? jStr(j, ['receiverId']) : jStr(j, ['senderId'])};
      }
    }
    final last = j['lastMessage'];
    return Conversation(
      id: jStr(j, ['conversationId', 'id']),
      userId: jStr(other, ['id', 'userId'], jStr(j, ['userId', 'otherUserId', 'partnerId'])),
      name: jName(other, jStr(j, ['name', 'title'], jStr(other, ['uniqueId']))),
      role: jStr(other, ['role']),
      avatar: jStr(other, ['avatar']),
      lastMessage: last is Map
          ? jStr(last, ['content', 'body'])
          : (last?.toString() ?? jStr(j, ['lastMessagePreview', 'content'])),
      lastAt: jDate(j, ['lastMessageAt', 'lastMessage.createdAt', 'updatedAt', 'createdAt']),
      unread: jInt(j, ['unreadCount', 'unread']),
    );
  }
}
