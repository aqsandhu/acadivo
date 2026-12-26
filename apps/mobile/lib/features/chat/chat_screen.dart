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
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../auth/auth_controller.dart';
import '../common/attachments.dart';
import '../common/widgets.dart';
import '../notifications/notification_center.dart';
import 'chat_models.dart';
import '../common/app_image.dart';

/// "Last seen just now" / "Last seen at 4:15 PM" / "Last seen on 12 Dec 2026".
String lastSeenText(BuildContext context, DateTime at, {DateTime? now}) {
  final n = now ?? DateTime.now();
  if (n.difference(at).inMinutes < 2) return context.tr('Last seen just now');
  if (n.year == at.year && n.month == at.month && n.day == at.day) {
    return context.tr('Last seen at {time}', {'time': fmtTime(at)});
  }
  return context.tr('Last seen on {date}', {'date': fmtDate(at, context.lang)});
}

/// One-to-one chat: text, photos and files, read receipts (✓ sent, ✓✓ seen),
/// typing indicator and the other person's online / last-seen state.
class ChatScreen extends ConsumerStatefulWidget {
  const ChatScreen({super.key, required this.userId, this.name = '', this.conversationId = '', this.subtitle = '', this.avatar = ''});

  /// The other person.
  final String userId;
  final String name;

  /// Known conversation id (otherwise looked up / created from [userId]).
  final String conversationId;

  /// Who the person is, in words ("Class teacher · Maths", "Parent of Ali"): shown under the name.
  final String subtitle;
  final String avatar;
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
  bool _uploading = false;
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
    _rt.watchPresence(widget.userId);
    _load();
  }

  @override
  void dispose() {
    _rt.unwatchPresence(widget.userId);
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
      _convId = await ref.read(actionsProvider).openConversation(widget.userId);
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
      await ref.read(actionsProvider).markConversationRead(_convId);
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
    await _deliver(
      ChatMessage(id: '', senderId: _me, content: text, createdAt: DateTime.now(), state: MessageState.pending),
      onFail: () => _input.text = text,
    );
  }

  /// Shows [local] at once (clock icon), sends it, then swaps in the saved message.
  Future<void> _deliver(ChatMessage local, {Json? attachment, VoidCallback? onFail}) async {
    setState(() => _messages.insert(0, local));
    try {
      final conv = await _conversationId();
      final saved = ChatMessage.fromJson(await ref
          .read(actionsProvider)
          .sendMessage(conv, text: attachment == null ? local.content : '', attachment: attachment));
      if (!mounted) return;
      setState(() {
        final i = _messages.indexOf(local);
        if (i >= 0) {
          _messages[i] = local.copyWith(
            id: saved.id,
            createdAt: saved.createdAt,
            state: MessageState.sent,
            attachments: saved.attachments.isEmpty ? local.attachments : saved.attachments,
          );
        }
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => _messages.remove(local));
      onFail?.call();
      showToast(context, errorText(context, e), error: true);
    }
  }

  /// Photo (camera / gallery) or file → upload → message.
  Future<void> _attach() async {
    final picked = await pickAttachment(context);
    if (picked == null || !mounted) return;
    setState(() => _uploading = true);
    Json? att;
    await guard(context, () async => att = await uploadAttachment(ref.read(apiProvider), picked.path, picked.name));
    if (!mounted) return;
    setState(() => _uploading = false);
    final a = att;
    if (a == null) return;
    final isImage = jStr(a, ['mimeType']).startsWith('image/');
    await _deliver(
      ChatMessage(
        id: '',
        senderId: _me,
        content: jStr(a, ['name'], picked.name),
        createdAt: DateTime.now(),
        state: MessageState.pending,
        attachments: [a],
        type: isImage ? 'IMAGE' : 'FILE',
      ),
      attachment: a,
    );
  }

  /// "typing…" → "Online" → "Last seen …" under the name.
  Widget _status(BuildContext context, {String fallback = ''}) {
    final s = Theme.of(context).colorScheme;
    final small = Theme.of(context).textTheme.labelSmall;
    final who = fallback.isEmpty
        ? const SizedBox.shrink()
        : Text(fallback, maxLines: 1, overflow: TextOverflow.ellipsis, style: small?.copyWith(color: s.onSurfaceVariant));
    if (_peerTyping) {
      return Text(context.tr('typing…'),
          key: const Key('typing-indicator'), style: small?.copyWith(color: context.area(Area.teal).text, fontWeight: FontWeight.w600));
    }
    return ValueListenableBuilder<Map<String, Presence>>(
      valueListenable: _rt.presence,
      builder: (context, all, _) {
        final p = all[widget.userId];
        if (p == null) return who;
        if (p.online) {
          return Row(key: const Key('presence-online'), mainAxisSize: MainAxisSize.min, children: [
            Container(width: 7, height: 7, decoration: const BoxDecoration(color: AppTheme.success, shape: BoxShape.circle)),
            const SizedBox(width: 5),
            Text(context.tr('Online'), style: small?.copyWith(color: AppTheme.success)),
          ]);
        }
        if (p.lastSeen == null) return who;
        return Text(lastSeenText(context, p.lastSeen!), key: const Key('presence-last-seen'), style: small);
      },
    );
  }

  /// A greeting chip on an empty chat: one tap writes it into the box.
  void _suggest(String text) {
    _input
      ..text = text
      ..selection = TextSelection.collapsed(offset: text.length);
    setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    final online = ref.watch(onlineProvider);
    final t = Theme.of(context);
    final s = t.colorScheme;
    final tone = context.area(Area.teal);
    final hasText = _input.text.trim().isNotEmpty;
    return Scaffold(
      appBar: AreaAppBar(
        titleSpacing: 0,
        title: Row(children: [
          Avatar(name: widget.name, url: widget.avatar, radius: 20),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
              Text(widget.name.isEmpty ? context.tr('Chat') : widget.name,
                  overflow: TextOverflow.ellipsis, style: t.textTheme.titleMedium),
              // Who this is ("Class teacher · Maths") until we know they are online / typing.
              _status(context, fallback: widget.subtitle),
            ]),
          ),
        ]),
      ),
      body: Column(children: [
        if (_fromCache) const SavedDataStrip(),
        if (_uploading) LinearProgressIndicator(minHeight: 3, color: tone.solid, backgroundColor: tone.soft),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : _error != null && _messages.isEmpty
                  ? ErrorState(error: _error!, onRetry: _load)
                  : _messages.isEmpty
                      ? FriendlyEmpty(
                          area: Area.teal,
                          title: context.tr('Say salam'),
                          message: context.tr('Say salam and start the conversation'),
                          actionLabel: online ? context.tr('Assalam-o-Alaikum') : null,
                          actionIcon: Icons.waving_hand_rounded,
                          onAction: online ? () => _suggest(context.tr('Assalam-o-Alaikum')) : null,
                        )
                      : ListView.builder(
                          controller: _scroll,
                          reverse: true,
                          padding: const EdgeInsets.fromLTRB(12, 12, 12, 8),
                          itemCount: _messages.length,
                          itemBuilder: (context, i) {
                            final m = _messages[i];
                            final older = i + 1 < _messages.length ? _messages[i + 1] : null;
                            final newer = i > 0 ? _messages[i - 1] : null;
                            final newDay = older == null || !sameDay(older.createdAt, m.createdAt);
                            // Messages of one person in a row sit close together; only the last has the tail.
                            final first = newDay || older.senderId != m.senderId;
                            final last = newer == null || newer.senderId != m.senderId || !sameDay(newer.createdAt, m.createdAt);
                            return Column(children: [
                              if (newDay) DayDivider(context.dayWords(m.createdAt), key: Key('chat-day-${fmtApiDate(m.createdAt)}')),
                              _Bubble(message: m, mine: m.senderId == _me, first: first, last: last),
                            ]);
                          },
                        ),
        ),
        if (!online)
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 0, 12, 6),
            child: HintStrip(context.tr('You are offline. Messages can be sent when the internet is back.'),
                icon: Icons.wifi_off_rounded, tone: Tone.warn),
          ),
        // Composer: one soft capsule with the paper clip inside and a round send button beside it.
        SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(10, 4, 10, 10),
            child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
              Expanded(
                child: Container(
                  constraints: const BoxConstraints(minHeight: 52),
                  decoration: BoxDecoration(
                    color: AppTheme.cardColor(s),
                    borderRadius: BorderRadius.circular(26),
                    border: Border.all(color: s.outlineVariant),
                    boxShadow: AppTheme.cardShadow(s),
                  ),
                  child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                    Padding(
                      padding: const EdgeInsets.only(bottom: 2),
                      child: IconButton(
                        key: const Key('chat-attach'),
                        tooltip: context.tr('Attach a photo or file'),
                        onPressed: online && !_uploading ? _attach : null,
                        icon: const Icon(Icons.attach_file_rounded),
                      ),
                    ),
                    Expanded(
                      child: TypedDirection(controller: _input, builder: (context, typed) => TextField(textDirection: typed, 
                        key: const Key('chat-input'),
                        controller: _input,
                        minLines: 1,
                        maxLines: 5,
                        enabled: online,
                        textCapitalization: TextCapitalization.sentences,
                        onChanged: (v) {
                          _onChanged(v);
                          if (hasText != v.trim().isNotEmpty) setState(() {});
                        },
                        style: t.textTheme.bodyLarge,
                        decoration: InputDecoration(
                          hintText: context.tr(online ? 'Write a message' : 'You are offline'),
                          filled: false,
                          isDense: true,
                          contentPadding: const EdgeInsetsDirectional.fromSTEB(0, 14, 16, 14),
                          border: InputBorder.none,
                          enabledBorder: InputBorder.none,
                          focusedBorder: InputBorder.none,
                          disabledBorder: InputBorder.none,
                        ),
                      )),
                    ),
                  ]),
                ),
              ),
              const SizedBox(width: 8),
              PressScale(
                enabled: online,
                child: SizedBox(
                  width: 52,
                  height: 52,
                  child: IconButton.filled(
                    key: const Key('chat-send'),
                    tooltip: context.tr('Send'),
                    style: IconButton.styleFrom(
                      backgroundColor: hasText ? tone.solid : Color.alphaBlend(tone.solid.withValues(alpha: 0.55), AppTheme.cardColor(s)),
                      foregroundColor: tone.on,
                    ),
                    onPressed: online ? _send : null,
                    icon: const Icon(Icons.send_rounded, size: 24),
                  ),
                ),
              ),
            ]),
          ),
        ),
      ]),
    );
  }
}

/// One message. Mine: a soft teal bubble on the end side with the time and the
/// ticks; theirs: a white bubble on the start side. The tail (the one square
/// corner) is only on the last bubble of a run.
class _Bubble extends StatelessWidget {
  const _Bubble({required this.message, required this.mine, this.first = true, this.last = true});
  final ChatMessage message;
  final bool mine;
  final bool first;
  final bool last;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final dark = s.brightness == Brightness.dark;
    final tone = context.area(Area.teal);
    final card = AppTheme.cardColor(s);
    final bg = mine ? Color.alphaBlend(tone.solid.withValues(alpha: dark ? 0.30 : 0.16), card) : card;
    final fg = s.onSurface;
    final quiet = s.onSurfaceVariant;
    final (icon, tip) = switch (message.state) {
      MessageState.pending => (Icons.schedule_rounded, 'Sending'),
      MessageState.sent => (Icons.done_rounded, 'Sent'),
      MessageState.read => (Icons.done_all_rounded, 'Seen'),
    };
    const big = Radius.circular(20);
    const small = Radius.circular(6);
    final hasCaption = message.attachments.isEmpty || message.content != jStr(message.attachments.first, ['name']);
    return Align(
      alignment: mine ? AlignmentDirectional.centerEnd : AlignmentDirectional.centerStart,
      child: Container(
        margin: EdgeInsets.only(top: first ? 8 : 2, bottom: 1),
        constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * 0.8),
        padding: const EdgeInsetsDirectional.fromSTEB(14, 9, 12, 7),
        decoration: BoxDecoration(
          color: bg,
          border: mine ? null : Border.all(color: s.outlineVariant),
          boxShadow: mine || dark ? null : [BoxShadow(color: s.shadow.withValues(alpha: 0.04), blurRadius: 6, offset: const Offset(0, 1))],
          borderRadius: BorderRadiusDirectional.only(
            topStart: big,
            topEnd: big,
            bottomStart: mine || !last ? big : small,
            bottomEnd: !mine || !last ? big : small,
          ),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.end, mainAxisSize: MainAxisSize.min, children: [
          for (final a in message.attachments)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: message.isImage ? _ImageAttachment(url: jStr(a, ['url'])) : _FileAttachment(attachment: a, color: fg),
            ),
          // An attachment sent without a caption carries its file name as content.
          if (hasCaption)
            Align(
              alignment: AlignmentDirectional.centerStart,
              widthFactor: 1,
              child: SelectableText(message.content,
                  // English inside an Urdu app (and the reverse) keeps its own direction.
                  textDirection: textDirectionOf(message.content),
                  style: writtenStyle(context, t.textTheme.bodyLarge?.copyWith(color: fg), message.content)),
            ),
          const SizedBox(height: 2),
          Row(mainAxisSize: MainAxisSize.min, children: [
            Text(fmtTime(message.createdAt),
                textDirection: TextDirection.ltr,
                style: TextStyle(fontFamily: AppTheme.bodyFont, color: quiet, fontSize: 13, height: 1.2)),
            if (mine) ...[
              const SizedBox(width: 4),
              Tooltip(
                message: context.tr(tip),
                child: Icon(icon,
                    key: Key('receipt-${message.state.name}'),
                    size: 16,
                    color: message.state == MessageState.read ? Tone.info.color(s) : quiet),
              ),
            ],
          ]),
        ]),
      ),
    );
  }
}

class _ImageAttachment extends StatelessWidget {
  const _ImageAttachment({required this.url});
  final String url;
  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: () => openLink(context, url),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(12),
          child: AppNetworkImage(
            url: absoluteUrl(url),
            width: 220,
            height: 220,
            fit: BoxFit.cover,
            // Decode small: chat thumbnails must stay light on old phones.
            memCacheWidth: 480,
            fadeInDuration: const Duration(milliseconds: 120),
            placeholder: (_, __) => const SizedBox(
                width: 220, height: 220, child: Center(child: CircularProgressIndicator(strokeWidth: 2))),
            errorWidget: (_, __, ___) => const SizedBox(
                width: 220, height: 120, child: Center(child: Icon(Icons.broken_image_outlined, size: 32))),
          ),
        ),
      );
}

class _FileAttachment extends StatelessWidget {
  const _FileAttachment({required this.attachment, required this.color});
  final Json attachment;
  final Color color;
  @override
  Widget build(BuildContext context) {
    final size = jInt(attachment, ['size']);
    return InkWell(
      onTap: () => openLink(context, jStr(attachment, ['url'])),
      borderRadius: BorderRadius.circular(10),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        decoration: BoxDecoration(color: color.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(10)),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Icon(Icons.insert_drive_file_outlined, color: color, size: 22),
          const SizedBox(width: 8),
          Flexible(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
              Text(jStr(attachment, ['name'], context.tr('File')),
                  maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(color: color, fontSize: 14, fontWeight: FontWeight.w600)),
              if (size > 0)
                Text(size >= 1048576 ? '${(size / 1048576).toStringAsFixed(1)} MB' : '${(size / 1024).ceil()} KB',
                    textDirection: TextDirection.ltr, style: TextStyle(color: color.withValues(alpha: 0.7), fontSize: 11)),
            ]),
          ),
        ]),
      ),
    );
  }
}
