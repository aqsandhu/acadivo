import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../constants/shared_contract.dart';
import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../core/realtime.dart';
import '../../core/repo.dart';
import '../../l10n/l10n.dart';
import '../auth/auth_controller.dart';
import '../common/widgets.dart';
import '../notifications/notification_center.dart';
import 'chat_models.dart';

/// One-to-one chat with read receipts (✓ sent, ✓✓ seen) and typing indicator.
class ChatScreen extends ConsumerStatefulWidget {
  const ChatScreen({super.key, required this.userId, this.name = '', this.conversationId = ''});

  /// The other person.
  final String userId;
  final String name;

  /// Known conversation id (otherwise looked up / created from [userId]).
  final String conversationId;
  @override
  ConsumerState<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends ConsumerState<ChatScreen> {
  final _input = TextEditingController();
  final _scroll = ScrollController();
  final _messages = <ChatMessage>[]; // newest first
  final _subs = <StreamSubscription<dynamic>>[];
  late final RealtimeService _rt;
  late final NotificationCenter _center;
  Timer? _typingOff;
  Timer? _peerTypingOff;
  bool _loading = true;
  bool _fromCache = false;
  bool _peerTyping = false;
  bool _iAmTyping = false;
  Object? _error;
  late String _convId = widget.conversationId;
  String get _me => ref.read(currentUserProvider)?.id ?? '';

  @override
  void initState() {
    super.initState();
    _rt = ref.read(realtimeProvider);
    _center = ref.read(notificationCenterProvider.notifier)..activeChatUserId = widget.userId;
    _subs
      ..add(_rt.on(SocketEvents.messageNew).listen(_onIncoming))
      ..add(_rt.on(SocketEvents.messageRead).listen(_onRead))
      ..add(_rt.on(SocketEvents.typing).listen(_onTyping));
    _load();
  }

  @override
  void dispose() {
    if (_iAmTyping) _rt.sendTyping(widget.userId, false, conversationId: _convId);
    _center.activeChatUserId = null;
    for (final s in _subs) {
      s.cancel();
    }
    _typingOff?.cancel();
    _peerTypingOff?.cancel();
    _input.dispose();
    _scroll.dispose();
    super.dispose();
  }

  /// Finds (or creates) the direct conversation with the other user. The id
  /// is remembered on the device so the history also opens offline.
  Future<String> _conversationId() async {
    if (_convId.isNotEmpty) return _convId;
    final store = ref.read(kvStoreProvider);
    final key = '${DataRepo.cachePrefix}$_me.conv.${widget.userId}';
    try {
      final r = await ref.read(apiProvider).post(ApiConstants.conversations, body: {'participantId': widget.userId});
      _convId = jStr(r.data, ['id', 'conversationId', 'conversation.id']);
      if (_convId.isNotEmpty) await store.put(key, _convId);
    } on ApiException catch (e) {
      final saved = store.get(key);
      if (!e.isNetwork || saved == null) rethrow;
      _convId = saved;
    }
    if (_convId.isEmpty) throw ApiException('Could not open this chat.');
    return _convId;
  }

  Future<void> _load() async {
    try {
      final conv = await _conversationId();
      final d = await ref.read(repoProvider).fetch(ApiConstants.conversationMessages(conv), query: {'limit': 50});
      final list = d.list(const ['messages']).map(ChatMessage.fromJson).toList()
        ..sort((a, b) => b.createdAt.compareTo(a.createdAt));
      if (!mounted) return;
      setState(() {
        final pending = _messages.where((m) => m.state == MessageState.pending).toList();
        _messages
          ..clear()
          ..addAll(pending)
          ..addAll(list);
        _loading = false;
        _fromCache = d.fromCache;
        _error = null;
      });
      if (!d.fromCache) _markRead();
    } catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = e;
        });
      }
    }
  }

  /// Tell the server (and through it the sender) that we have seen everything.
  Future<void> _markRead() async {
    if (_convId.isEmpty) return;
    try {
      await ref.read(apiProvider).put(ApiConstants.conversationRead(_convId));
      _center.refresh();
    } on ApiException catch (_) {}
  }

  void _onIncoming(Json raw) {
    final j = asJson(raw['message'] ?? raw);
    final m = ChatMessage.fromJson(j);
    final conv = jStr(j, ['conversationId']);
    if (conv.isNotEmpty && _convId.isNotEmpty && conv != _convId) return;
    if (m.senderId != widget.userId || _messages.any((x) => x.id == m.id && m.id.isNotEmpty)) return;
    setState(() {
      _messages.insert(0, m);
      _peerTyping = false;
    });
    _markRead();
  }

  void _onRead(Json raw) {
    final reader = jStr(raw, ['readerId', 'readBy', 'userId']);
    if (reader == _me) return; // echo of my own "seen"
    final id = jStr(raw, ['messageId', 'id', 'message.id']);
    final ids = jAny(raw, ['messageIds']);
    setState(() {
      for (final m in _messages) {
        if (m.senderId != _me || m.state == MessageState.pending) continue;
        final hit = ids is List
            ? ids.contains(m.id)
            : id.isNotEmpty
                ? m.id == id
                : reader == widget.userId; // "conversation read" event
        if (hit) m.state = MessageState.read;
      }
    });
  }

  void _onTyping(Json raw) {
    if (jStr(raw, ['from', 'senderId', 'userId']) != widget.userId) return;
    final typing = jBool(raw, ['isTyping', 'typing'], true);
    setState(() => _peerTyping = typing);
    _peerTypingOff?.cancel();
    if (typing) {
      _peerTypingOff = Timer(const Duration(seconds: 6), () {
        if (mounted) setState(() => _peerTyping = false);
      });
    }
  }

  void _onChanged(String v) {
    if (!_iAmTyping && v.isNotEmpty) {
      _iAmTyping = true;
      _rt.sendTyping(widget.userId, true, conversationId: _convId);
    }
    _typingOff?.cancel();
    _typingOff = Timer(const Duration(seconds: 3), () {
      _iAmTyping = false;
      _rt.sendTyping(widget.userId, false, conversationId: _convId);
    });
  }

  Future<void> _send() async {
    final text = _input.text.trim();
    if (text.isEmpty) return;
    _input.clear();
    _typingOff?.cancel();
    if (_iAmTyping) {
      _iAmTyping = false;
      _rt.sendTyping(widget.userId, false, conversationId: _convId);
    }
    final local = ChatMessage(
      id: '',
      senderId: _me,
      content: text,
      createdAt: DateTime.now(),
      state: MessageState.pending,
    );
    setState(() => _messages.insert(0, local));
    try {
      final conv = await _conversationId();
      final r = await ref
          .read(apiProvider)
          .post(ApiConstants.conversationMessages(conv), body: {'content': text, 'messageType': 'TEXT'});
      final saved = ChatMessage.fromJson(asJson(jAny(r.data, ['message']) ?? r.data));
      if (!mounted) return;
      setState(() {
        final i = _messages.indexOf(local);
        if (i >= 0) {
          _messages[i] = ChatMessage(
            id: saved.id,
            senderId: _me,
            content: text,
            createdAt: saved.createdAt,
            state: MessageState.sent,
          );
        }
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => _messages.remove(local));
      _input.text = text;
      showToast(context, errorText(context, e), error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    final online = ref.watch(onlineProvider);
    return Scaffold(
      appBar: AppBar(
        titleSpacing: 0,
        title: Row(children: [
          Avatar(name: widget.name, radius: 18),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(widget.name.isEmpty ? context.tr('Chat') : widget.name,
                  overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.titleMedium),
              if (_peerTyping)
                Text(context.tr('typing…'),
                    key: const Key('typing-indicator'),
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(color: s.primary)),
            ]),
          ),
        ]),
      ),
      body: Column(children: [
        if (_fromCache) const SavedDataStrip(),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : _error != null && _messages.isEmpty
                  ? ErrorState(error: _error!, onRetry: _load)
                  : _messages.isEmpty
                      ? EmptyState(
                          message: context.tr('Say salam and start the conversation'),
                          icon: Icons.waving_hand_outlined)
                      : ListView.builder(
                          controller: _scroll,
                          reverse: true,
                          padding: const EdgeInsets.fromLTRB(12, 12, 12, 8),
                          itemCount: _messages.length,
                          itemBuilder: (context, i) {
                            final m = _messages[i];
                            final older = i + 1 < _messages.length ? _messages[i + 1] : null;
                            final newDay = older == null || !_sameDay(older.createdAt, m.createdAt);
                            return Column(children: [
                              if (newDay)
                                Padding(
                                  padding: const EdgeInsets.symmetric(vertical: 10),
                                  child: Text(fmtDate(m.createdAt, context.lang),
                                      style: Theme.of(context).textTheme.labelSmall),
                                ),
                              _Bubble(message: m, mine: m.senderId == _me),
                            ]);
                          },
                        ),
        ),
        SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(12, 6, 12, 10),
            child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
              Expanded(
                child: TextField(
                  key: const Key('chat-input'),
                  controller: _input,
                  minLines: 1,
                  maxLines: 4,
                  enabled: online,
                  textCapitalization: TextCapitalization.sentences,
                  onChanged: _onChanged,
                  decoration: InputDecoration(
                    hintText: context.tr(online ? 'Write a message' : 'You are offline'),
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(24), borderSide: BorderSide.none),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              IconButton.filled(
                key: const Key('chat-send'),
                tooltip: context.tr('Send'),
                onPressed: online ? _send : null,
                icon: const Icon(Icons.send_rounded),
              ),
            ]),
          ),
        ),
      ]),
    );
  }

  bool _sameDay(DateTime a, DateTime b) => a.year == b.year && a.month == b.month && a.day == b.day;
}

class _Bubble extends StatelessWidget {
  const _Bubble({required this.message, required this.mine});
  final ChatMessage message;
  final bool mine;

  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    final bg = mine ? s.primary : s.surfaceContainerHigh;
    final fg = mine ? s.onPrimary : s.onSurface;
    final (icon, tip) = switch (message.state) {
      MessageState.pending => (Icons.schedule_rounded, 'Sending'),
      MessageState.sent => (Icons.done_rounded, 'Sent'),
      MessageState.read => (Icons.done_all_rounded, 'Seen'),
    };
    return Align(
      alignment: mine ? AlignmentDirectional.centerEnd : AlignmentDirectional.centerStart,
      child: Container(
        margin: const EdgeInsets.symmetric(vertical: 3),
        constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * 0.78),
        padding: const EdgeInsets.fromLTRB(12, 8, 12, 6),
        decoration: BoxDecoration(
          color: bg,
          borderRadius: BorderRadiusDirectional.only(
            topStart: const Radius.circular(18),
            topEnd: const Radius.circular(18),
            bottomStart: Radius.circular(mine ? 18 : 4),
            bottomEnd: Radius.circular(mine ? 4 : 18),
          ),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.end, mainAxisSize: MainAxisSize.min, children: [
          Align(
            alignment: AlignmentDirectional.centerStart,
            widthFactor: 1,
            child: SelectableText(message.content, style: TextStyle(color: fg, fontSize: 15)),
          ),
          const SizedBox(height: 2),
          Row(mainAxisSize: MainAxisSize.min, children: [
            Text(fmtTime(message.createdAt), style: TextStyle(color: fg.withValues(alpha: 0.7), fontSize: 11, height: 1.2)),
            if (mine) ...[
              const SizedBox(width: 4),
              Tooltip(
                message: context.tr(tip),
                child: Icon(icon,
                    key: Key('receipt-${message.state.name}'),
                    size: 15,
                    color: message.state == MessageState.read ? const Color(0xFF7DD3FC) : fg.withValues(alpha: 0.7)),
              ),
            ],
          ]),
        ]),
      ),
    );
  }
}
