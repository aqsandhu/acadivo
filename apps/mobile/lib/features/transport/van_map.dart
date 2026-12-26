/// OpenStreetMap map (flutter_map, no API key) with the route's stops and the van(s).
library;

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';

import '../../core/json.dart';
import '../../core/theme.dart';

/// Tile server. OpenStreetMap's public tiles by default; a school with heavy use can point
/// `--dart-define=MAP_TILE_URL=…` at its own tile host.
const mapTileUrl = String.fromEnvironment('MAP_TILE_URL', defaultValue: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png');

/// Widget tests have no network: they switch the tile layer off.
bool debugDisableMapTiles = false;

class VanMarker {
  const VanMarker({required this.id, required this.label, required this.lat, required this.lng});
  final String id;
  final String label;
  final double lat;
  final double lng;
}

double _d(Json j, String key) => (jNum(j, [key]) ?? double.nan).toDouble();

bool _valid(double lat, double lng) => lat.isFinite && lng.isFinite && lat.abs() <= 90 && lng.abs() <= 180 && !(lat == 0 && lng == 0);

class VanMap extends StatefulWidget {
  const VanMap({super.key, this.stops = const [], this.vans = const [], this.highlightStopId = '', this.height = 260});

  /// `{id, name, lat, lng, sequence}` in route order.
  final List<Json> stops;
  final List<VanMarker> vans;

  /// The viewer's own stop (drawn green and larger).
  final String highlightStopId;
  final double height;

  @override
  State<VanMap> createState() => _VanMapState();
}

class _VanMapState extends State<VanMap> {
  final _controller = MapController();
  bool _ready = false;

  List<LatLng> get _points => [
        for (final v in widget.vans)
          if (_valid(v.lat, v.lng)) LatLng(v.lat, v.lng),
        for (final s in widget.stops)
          if (_valid(_d(s, 'lat'), _d(s, 'lng'))) LatLng(_d(s, 'lat'), _d(s, 'lng')),
      ];

  @override
  void didUpdateWidget(VanMap old) {
    super.didUpdateWidget(old);
    // Follow a single van when it drives out of view (the user's zoom level is kept).
    if (!_ready || widget.vans.length != 1) return;
    final v = widget.vans.first;
    if (!_valid(v.lat, v.lng)) return;
    final p = LatLng(v.lat, v.lng);
    try {
      if (!_controller.camera.visibleBounds.contains(p)) _controller.move(p, _controller.camera.zoom);
    } catch (_) {}
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final pts = _points;
    return ClipRRect(
      borderRadius: BorderRadius.circular(AppTheme.cardRadius),
      child: SizedBox(
        height: widget.height,
        // Maps are always left-to-right, also in Urdu.
        child: Directionality(
          textDirection: TextDirection.ltr,
          child: FlutterMap(
            mapController: _controller,
            options: MapOptions(
              initialCenter: pts.isEmpty ? const LatLng(31.5204, 74.3587) : pts.first,
              initialZoom: 14,
              initialCameraFit:
                  pts.length > 1 ? CameraFit.bounds(bounds: LatLngBounds.fromPoints(pts), padding: const EdgeInsets.all(36), maxZoom: 16) : null,
              interactionOptions: const InteractionOptions(flags: InteractiveFlag.all & ~InteractiveFlag.rotate),
              onMapReady: () => _ready = true,
            ),
            children: [
              if (!debugDisableMapTiles) TileLayer(urlTemplate: mapTileUrl, userAgentPackageName: 'pk.acadivo.app', maxZoom: 19),
              MarkerLayer(markers: [
                for (final s in widget.stops)
                  if (_valid(_d(s, 'lat'), _d(s, 'lng')))
                    Marker(
                      point: LatLng(_d(s, 'lat'), _d(s, 'lng')),
                      width: jId(s) == widget.highlightStopId ? 34 : 26,
                      height: jId(s) == widget.highlightStopId ? 34 : 26,
                      child: Tooltip(
                        message: jStr(s, ['name']),
                        child: Container(
                          alignment: Alignment.center,
                          decoration: BoxDecoration(
                            color: jId(s) == widget.highlightStopId ? AppTheme.seed : const Color(0xFF4B6C6B),
                            shape: BoxShape.circle,
                            border: Border.all(color: Colors.white, width: 2),
                          ),
                          child: Text('${jInt(s, ['sequence'])}',
                              style: const TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w800, height: 1)),
                        ),
                      ),
                    ),
                for (final v in widget.vans)
                  if (_valid(v.lat, v.lng))
                    Marker(
                      key: Key('van-${v.id}'),
                      point: LatLng(v.lat, v.lng),
                      width: 44,
                      height: 44,
                      child: Tooltip(
                        message: v.label,
                        child: Container(
                          decoration: BoxDecoration(
                            color: const Color(0xFFC26F0A), // marigold: the van's area colour
                            shape: BoxShape.circle,
                            border: Border.all(color: Colors.white, width: 3),
                            boxShadow: const [BoxShadow(color: Color(0x55000000), blurRadius: 6, offset: Offset(0, 2))],
                          ),
                          child: const Icon(Icons.directions_bus_rounded, color: Colors.white, size: 22),
                        ),
                      ),
                    ),
              ]),
              Align(
                alignment: Alignment.bottomRight,
                child: Container(
                  color: t.colorScheme.surface.withValues(alpha: 0.8),
                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                  child: Text('© OpenStreetMap', style: t.textTheme.labelSmall?.copyWith(fontFamily: 'Roboto', height: 1.2)),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
