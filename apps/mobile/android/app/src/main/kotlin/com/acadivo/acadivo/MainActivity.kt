package com.acadivo.acadivo

import android.content.Context
import android.location.LocationManager
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        // Is GPS on, asked of Android itself: old or broken Google Play services can wrongly say it is off.
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "acadivo/location").setMethodCallHandler { call, result ->
            if (call.method == "gpsOn") {
                val manager = getSystemService(Context.LOCATION_SERVICE) as LocationManager
                result.success(manager.isProviderEnabled(LocationManager.GPS_PROVIDER))
            } else {
                result.notImplemented()
            }
        }
    }
}
