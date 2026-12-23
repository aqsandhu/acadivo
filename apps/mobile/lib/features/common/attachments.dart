/// Picking, compressing and uploading files (homework, submissions).
library;

import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';
import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../constants/api_constants.dart';
import '../../core/api_client.dart';
import '../../core/files.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../l10n/l10n.dart';
import 'widgets.dart';

const maxUploadBytes = 10 * 1024 * 1024;

/// Makes a server file URL absolute (local storage returns `/uploads/...`).
String absoluteUrl(String url, {String? origin}) {
  final base = origin ?? ApiConstants.socketUrl;
  if (url.isEmpty) return url;
  if (url.startsWith('http')) {
    // A development server names itself "localhost", which a phone or an
    // emulator cannot reach: use the API origin the app was built with.
    final u = Uri.tryParse(url);
    final b = Uri.tryParse(base);
    const local = {'localhost', '127.0.0.1'};
    if (u != null && b != null && local.contains(u.host) && (u.host != b.host || u.port != b.port)) {
      return '${b.scheme}://${b.authority}${u.path}${u.hasQuery ? '?${u.query}' : ''}';
    }
    return url;
  }
  return '$base${url.startsWith('/') ? '' : '/'}$url';
}

/// Lets the user take a photo, choose a picture or choose a file. Photos are
/// resized + compressed on the phone (saves data on slow connections).
/// Returns `(path, name)` or null when cancelled.
Future<({String path, String name})?> pickAttachment(BuildContext context, {bool imagesOnly = false}) async {
  final choice = await showModalBottomSheet<String>(
    context: context,
    showDragHandle: true,
    builder: (c) => SafeArea(
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        ListTile(
          key: const Key('pick-camera'),
          leading: const Icon(Icons.photo_camera_outlined),
          title: Text(c.tr('Camera')),
          onTap: () => Navigator.pop(c, 'camera'),
        ),
        ListTile(
          key: const Key('pick-photo'),
          leading: const Icon(Icons.image_outlined),
          title: Text(c.tr('Photo')),
          onTap: () => Navigator.pop(c, 'gallery'),
        ),
        if (!imagesOnly)
          ListTile(
            key: const Key('pick-file'),
            leading: const Icon(Icons.attach_file_rounded),
            title: Text(c.tr('File')),
            onTap: () => Navigator.pop(c, 'file'),
          ),
        const SizedBox(height: 8),
      ]),
    ),
  );
  if (choice == null) return null;
  try {
    if (choice == 'file') {
      final r = await FilePicker.platform.pickFiles(type: FileType.custom, allowedExtensions: allowedFileExtensions);
      final f = r?.files.single;
      return f?.path == null ? null : (path: f!.path!, name: f.name);
    }
    final x = await ImagePicker().pickImage(
        source: choice == 'camera' ? ImageSource.camera : ImageSource.gallery,
        maxWidth: 1600,
        maxHeight: 1600,
        imageQuality: 70);
    return x == null ? null : (path: x.path, name: x.name);
  } catch (_) {
    if (context.mounted) {
      showToast(context, context.tr(choice == 'file' ? 'Could not open the file' : 'Could not open the camera or gallery'),
          error: true);
    }
    return null;
  }
}

const allowedFileExtensions = ['pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'txt', 'jpg', 'jpeg', 'png'];

/// Uploads one local file and returns the attachment object the API expects:
/// `{url, name, mimeType?, size?}`.
Future<Json> uploadAttachment(ApiClient api, String path, String name, {String endpoint = ApiConstants.uploadFile}) async {
  final size = await File(path).length();
  if (size > maxUploadBytes) throw ApiException('This file is too big. The limit is 10 MB.');
  final r = await api.upload(endpoint, path, filename: name);
  // Keep the URL exactly as the server gave it (local storage answers
  // `/uploads/...`): the API only accepts https or relative attachment URLs.
  // [absoluteUrl] is applied when the file is opened or shown.
  final url = jStr(r, ['url']);
  if (url.isEmpty) throw ApiException('Upload failed. Please try again.');
  final mime = jStr(r, ['mimetype', 'mimeType']);
  return {
    'url': url,
    'name': jStr(r, ['originalName'], name),
    if (mime.isNotEmpty) 'mimeType': mime,
    'size': jInt(r, ['size'], size),
  };
}

/// Opens an attachment / document link in the phone's own viewer.
///
/// A private upload is downloaded from its stable address with the user's token first
/// (core/files.dart): a signed link shown more than ~15 minutes ago has expired, and a
/// browser cannot send the token. If that fails, the link is opened as given.
Future<void> openLink(BuildContext context, String url) async {
  final abs = absoluteUrl(url);
  if (isPrivateApiFile(abs)) {
    ApiClient? api;
    try {
      api = ProviderScope.containerOf(context, listen: false).read(apiProvider);
    } catch (_) {
      api = null; // outside a ProviderScope (tests): use the link as given
    }
    if (api != null && await _openPrivateFile(api, abs)) return;
    if (!context.mounted) return;
  }
  final uri = Uri.tryParse(abs);
  if (uri == null || !(await launchUrl(uri, mode: LaunchMode.externalApplication))) {
    if (context.mounted) showToast(context, context.tr('Could not open the file'), error: true);
  }
}

Future<bool> _openPrivateFile(ApiClient api, String url) async {
  try {
    final canonical = canonicalFileUrl(url);
    final last = Uri.parse(canonical).pathSegments.where((p) => p.isNotEmpty).lastOrNull ?? 'file';
    final safe = last.replaceAll(RegExp(r'[^A-Za-z0-9._-]'), '_');
    final dir = await getTemporaryDirectory();
    final file = '${dir.path}/${safe.isEmpty ? 'file' : safe}';
    await api.download(canonical, file);
    return (await OpenFilex.open(file)).type == ResultType.done;
  } catch (_) {
    return false;
  }
}

/// Downloads a protected PDF with the user's token and opens it.
Future<void> downloadAndOpenPdf(BuildContext context, WidgetRef ref, String apiPath, String fileName) async {
  showToast(context, context.tr('Downloading…'));
  await guard(context, () async {
    final dir = await getTemporaryDirectory();
    final file = '${dir.path}/$fileName';
    await ref.read(apiProvider).download(apiPath, file);
    final res = await OpenFilex.open(file, type: 'application/pdf');
    if (res.type != ResultType.done) throw ApiException('No app found to open PDF files.');
  });
}

/// Shows chips for existing attachments (tap to open).
class AttachmentChips extends StatelessWidget {
  const AttachmentChips({super.key, required this.attachments, this.onRemove});
  final List<Json> attachments;
  final void Function(int index)? onRemove;
  @override
  Widget build(BuildContext context) {
    if (attachments.isEmpty) return const SizedBox.shrink();
    return Wrap(spacing: 8, runSpacing: 4, children: [
      for (var i = 0; i < attachments.length; i++)
        InputChip(
          avatar: const Icon(Icons.attach_file_rounded, size: 18),
          label: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 180),
            child: Text(jStr(attachments[i], ['name', 'originalName'], context.tr('File {n}', {'n': i + 1})),
                overflow: TextOverflow.ellipsis),
          ),
          onPressed: () => openLink(context, jStr(attachments[i], ['url'])),
          onDeleted: onRemove == null ? null : () => onRemove!(i),
        ),
    ]);
  }
}

/// Reads the `attachments` JSON column whatever shape it has.
List<Json> attachmentsOf(dynamic raw) {
  if (raw is List) {
    return [
      for (final a in raw)
        if (a is Map) asJson(a) else if (a is String && a.isNotEmpty) {'url': a, 'name': a.split('/').last},
    ];
  }
  return const [];
}

/// "Add photo / Add file" buttons. Photos are resized + compressed on the
/// phone before upload (saves data on slow connections).
class AttachmentPicker extends ConsumerStatefulWidget {
  const AttachmentPicker({super.key, required this.attachments, required this.onChanged, this.max = 5});
  final List<Json> attachments;
  final ValueChanged<List<Json>> onChanged;
  final int max;
  @override
  ConsumerState<AttachmentPicker> createState() => _AttachmentPickerState();
}

class _AttachmentPickerState extends ConsumerState<AttachmentPicker> {
  bool _busy = false;

  Future<void> _upload(String path, String name) async {
    setState(() => _busy = true);
    await guard(context, () async {
      final a = await uploadAttachment(ref.read(apiProvider), path, name);
      widget.onChanged([...widget.attachments, a]);
    });
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _photo(ImageSource source) async {
    try {
      final x = await ImagePicker().pickImage(source: source, maxWidth: 1600, maxHeight: 1600, imageQuality: 70);
      if (x != null) await _upload(x.path, x.name);
    } catch (_) {
      if (mounted) showToast(context, context.tr('Could not open the camera or gallery'), error: true);
    }
  }

  Future<void> _file() async {
    try {
      final r = await FilePicker.platform.pickFiles(
        type: FileType.custom,
        allowedExtensions: allowedFileExtensions,
      );
      final f = r?.files.single;
      if (f?.path != null) await _upload(f!.path!, f.name);
    } catch (_) {
      if (mounted) showToast(context, context.tr('Could not open the file'), error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final full = widget.attachments.length >= widget.max;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      AttachmentChips(
        attachments: widget.attachments,
        onRemove: (i) => widget.onChanged([...widget.attachments]..removeAt(i)),
      ),
      if (_busy)
        const Padding(padding: EdgeInsets.symmetric(vertical: 10), child: LinearProgressIndicator(minHeight: 3))
      else if (!full)
        Wrap(spacing: 8, children: [
          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(minimumSize: const Size(0, 44)),
            onPressed: () => _photo(ImageSource.camera),
            icon: const Icon(Icons.photo_camera_outlined, size: 18),
            label: Text(context.tr('Camera')),
          ),
          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(minimumSize: const Size(0, 44)),
            onPressed: () => _photo(ImageSource.gallery),
            icon: const Icon(Icons.image_outlined, size: 18),
            label: Text(context.tr('Photo')),
          ),
          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(minimumSize: const Size(0, 44)),
            onPressed: _file,
            icon: const Icon(Icons.attach_file_rounded, size: 18),
            label: Text(context.tr('File')),
          ),
        ]),
    ]);
  }
}
