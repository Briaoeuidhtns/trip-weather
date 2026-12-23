const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withDangerousMod,
  withMainApplication,
} = require('expo/config-plugins');

const PREFS_KT = `package dev.lowork.tripweather

import android.content.Context
import androidx.core.app.NotificationManagerCompat

object MapsAutoDetectPrefs {
  private const val PREFS_NAME = "trip_weather_maps_autodetect"
  private const val KEY_ENABLED = "enabled"
  private const val KEY_NAV_ACTIVE = "nav_active"
  private const val KEY_AUTO_STARTED = "auto_started_session"
  private const val KEY_DISMISSED_CURRENT_NAV = "dismissed_current_nav"
  private const val KEY_LAST_DEST = "last_destination"
  private const val KEY_LAST_DEST_TS = "last_destination_ts"
  private const val KEY_LAST_DEST_SOURCE = "last_destination_source"
  private const val KEY_LAST_NAV_SUBTEXT = "last_nav_subtext"
  private const val KEY_LAST_STATUS_NOTE = "last_status_note"

  const val DESTINATION_MAX_AGE_MS = 20L * 60L * 1000L

  private fun prefs(context: Context) =
    context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  fun isAutoDetectEnabled(context: Context): Boolean =
    prefs(context).getBoolean(KEY_ENABLED, false)

  fun setAutoDetectEnabled(context: Context, enabled: Boolean) {
    prefs(context).edit().putBoolean(KEY_ENABLED, enabled).apply()
  }

  fun isNavActive(context: Context): Boolean =
    prefs(context).getBoolean(KEY_NAV_ACTIVE, false)

  fun setNavActive(context: Context, active: Boolean) {
    prefs(context).edit().putBoolean(KEY_NAV_ACTIVE, active).apply()
  }

  fun isAutoStartedSession(context: Context): Boolean =
    prefs(context).getBoolean(KEY_AUTO_STARTED, false)

  fun setAutoStartedSession(context: Context, autoStarted: Boolean) {
    prefs(context).edit().putBoolean(KEY_AUTO_STARTED, autoStarted).apply()
  }

  fun isDismissedForCurrentNav(context: Context): Boolean =
    prefs(context).getBoolean(KEY_DISMISSED_CURRENT_NAV, false)

  fun setDismissedForCurrentNav(context: Context, dismissed: Boolean) {
    prefs(context).edit().putBoolean(KEY_DISMISSED_CURRENT_NAV, dismissed).apply()
  }

  fun getLastDestination(context: Context): String? =
    prefs(context).getString(KEY_LAST_DEST, null)

  fun getLastDestinationTimestampMs(context: Context): Long =
    prefs(context).getLong(KEY_LAST_DEST_TS, 0L)

  fun getLastDestinationSource(context: Context): String? =
    prefs(context).getString(KEY_LAST_DEST_SOURCE, null)

  fun getFreshDestination(context: Context, maxAgeMs: Long = DESTINATION_MAX_AGE_MS): Pair<String, String?>? {
    val dest = getLastDestination(context) ?: return null
    val ts = getLastDestinationTimestampMs(context)
    if (dest.isBlank() || ts <= 0L) return null
    if (System.currentTimeMillis() - ts > maxAgeMs) return null
    return dest to getLastDestinationSource(context)
  }

  fun saveDestination(context: Context, destination: String, source: String) {
    prefs(context).edit()
      .putString(KEY_LAST_DEST, destination)
      .putLong(KEY_LAST_DEST_TS, System.currentTimeMillis())
      .putString(KEY_LAST_DEST_SOURCE, source)
      .apply()
  }

  fun clearDestination(context: Context) {
    prefs(context).edit()
      .remove(KEY_LAST_DEST)
      .remove(KEY_LAST_DEST_TS)
      .remove(KEY_LAST_DEST_SOURCE)
      .apply()
  }

  fun getLastNavSubtext(context: Context): String? =
    prefs(context).getString(KEY_LAST_NAV_SUBTEXT, null)

  fun setLastNavSubtext(context: Context, subtext: String?) {
    prefs(context).edit().putString(KEY_LAST_NAV_SUBTEXT, subtext).apply()
  }

  fun getLastStatusNote(context: Context): String? =
    prefs(context).getString(KEY_LAST_STATUS_NOTE, null)

  fun setLastStatusNote(context: Context, note: String?) {
    prefs(context).edit().putString(KEY_LAST_STATUS_NOTE, note).apply()
  }

  fun isNotificationAccessGranted(context: Context): Boolean {
    return try {
      NotificationManagerCompat.getEnabledListenerPackages(context).contains(context.packageName)
    } catch (_: Exception) {
      false
    }
  }
}
`;

const BRIDGE_KT = `package dev.lowork.tripweather

import android.content.Context
import android.util.Log
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.bridge.WritableNativeMap
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.modules.core.DeviceEventManagerModule

object MapsAutoDetectBridge {
  private const val TAG = "MapsAutoDetectBridge"
  const val TASK_NAME = "TripWeatherMapsAutoDetect"
  const val STATUS_EVENT_NAME = "MapsAutoDetectStatusChanged"

  const val EVENT_NAV_STARTED = "NAV_STARTED"
  const val EVENT_NAV_STOPPED = "NAV_STOPPED"
  const val EVENT_DESTINATION_UPDATED = "DESTINATION_UPDATED"
  const val EVENT_OVERLAY_CANCELLED = "OVERLAY_CANCELLED"

  fun emitStatusChanged(context: Context) {
    val app = context.applicationContext as? ReactApplication ?: return
    val reactContext = app.reactHost?.currentReactContext ?: return
    UiThreadUtil.runOnUiThread {
      try {
        if (reactContext.hasActiveReactInstance()) {
          reactContext
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit(STATUS_EVENT_NAME, null)
        }
      } catch (_: Exception) {
      }
    }
  }

  fun dispatchEvent(
    context: Context,
    eventType: String,
    destination: String? = null,
    navSubtext: String? = null,
    destinationSource: String? = null,
  ) {
    val app = context.applicationContext as? ReactApplication ?: return
    val reactHost = app.reactHost ?: return

    UiThreadUtil.runOnUiThread {
      val existingContext = reactHost.currentReactContext
      if (existingContext != null) {
        startHeadlessTask(existingContext, eventType, destination, navSubtext, destinationSource)
      } else {
        val listener = object : ReactInstanceEventListener {
          override fun onReactContextInitialized(reactContext: ReactContext) {
            reactHost.removeReactInstanceEventListener(this)
            UiThreadUtil.runOnUiThread {
              startHeadlessTask(reactContext, eventType, destination, navSubtext, destinationSource)
            }
          }
        }
        reactHost.addReactInstanceEventListener(listener)
        try {
          reactHost.start()
        } catch (e: Exception) {
          reactHost.removeReactInstanceEventListener(listener)
          Log.w(TAG, "Could not start ReactHost for $eventType: \${e.message}")
        }
      }
    }
  }

  private fun startHeadlessTask(
    reactContext: ReactContext,
    eventType: String,
    destination: String?,
    navSubtext: String?,
    destinationSource: String?,
  ) {
    try {
      val payload = WritableNativeMap().apply {
        putString("type", eventType)
        if (!destination.isNullOrBlank()) putString("destination", destination)
        if (!navSubtext.isNullOrBlank()) putString("navSubtext", navSubtext)
        if (!destinationSource.isNullOrBlank()) putString("destinationSource", destinationSource)
        putDouble("timestampMs", System.currentTimeMillis().toDouble())
      }

      val headlessContext = HeadlessJsTaskContext.getInstance(reactContext)
      val config = HeadlessJsTaskConfig(
        TASK_NAME,
        payload,
        60_000L,
        true,
      )
      headlessContext.startTask(config)
    } catch (e: Exception) {
      Log.w(TAG, "Failed to start headless task for $eventType: \${e.message}")
    }
  }
}
`;

const LISTENER_KT = `package dev.lowork.tripweather

import android.app.Notification
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Log

class MapsNotificationListener : NotificationListenerService() {
  companion object {
    private const val TAG = "MapsNotifListener"
    const val MAPS_PACKAGE = "com.google.android.apps.maps"
    private const val STOP_DEBOUNCE_MS = 4_000L
    private const val OVERLAY_HIDE_FALLBACK_MS = 3_500L

    private val NON_NAV_KEYWORDS = listOf(
      "offline map",
      "downloading",
      "updating map",
      "location sharing",
      "sharing your location",
      "timeline",
      "local guides",
      "review",
      "parking",
    )

    private val EXIT_ACTION_KEYWORDS = listOf(
      "exit navigation",
      "exit",
      "stop navigation",
      "mute",
    )

    private val ETA_OR_DIST_REGEX = Regex(
      """\\b(\\d+\\s*(min|mins|hr|hrs|h|mi|ft|km|yd)\\b|\\d{1,2}:\\d{2}\\s*(AM|PM)?|ETA)\\b""",
      RegexOption.IGNORE_CASE,
    )

    private val DEST_HINT_REGEX = Regex(
      """^(?:destination|arriving at|to|toward)\\s*[:\\-]?\\s*(.+)$""",
      RegexOption.IGNORE_CASE,
    )

    private val BLOCKED_DEST_EXACT = setOf(
      "your location",
      "home",
      "work",
      "exit navigation",
      "rerouting",
      "searching for gps",
    )

    private val BLOCKED_DEST_PREFIXES = listOf(
      "turn ",
      "head ",
      "continue ",
      "keep ",
      "merge ",
      "take exit",
      "exit ",
      "in ",
      "then ",
    )

    private val PURE_TIME_OR_DISTANCE_REGEX = Regex(
      """^(\\d+\\s*(hr|hrs|h|min|mins|m|mi|km|ft|yd|sec)\\b[\\s·•,()\\d\\w:AMPamp-]*|\\d{1,2}:\\d{2}\\s*(AM|PM)?(\\s*ETA)?)$""",
      RegexOption.IGNORE_CASE,
    )

    private fun isLikelyValidDestination(raw: String?): Boolean {
      if (raw.isNullOrBlank()) return false
      val text = raw.replace('\\n', ' ').replace(Regex("""\\s+"""), " ").trim()
      if (text.length < 2 || text.length > 140) return false
      val lower = text.lowercase()
      if (BLOCKED_DEST_EXACT.contains(lower)) return false
      if (BLOCKED_DEST_PREFIXES.any { lower.startsWith(it) }) return false
      if (PURE_TIME_OR_DISTANCE_REGEX.matches(text)) return false
      if (text.count { it.isLetter() } < 2) return false
      return true
    }
  }

  private val mainHandler = Handler(Looper.getMainLooper())
  private var pendingStopRunnable: Runnable? = null

  override fun onListenerConnected() {
    super.onListenerConnected()
    if (!MapsAutoDetectPrefs.isAutoDetectEnabled(this)) {
      MapsAutoDetectPrefs.clearDestination(this)
      MapsAutoDetectPrefs.setLastNavSubtext(this, null)
      return
    }
    try {
      val navSbn = findActiveMapsNavigationNotification()
      if (navSbn != null) {
        handleActiveMapsNavigation(navSbn)
      } else if (MapsAutoDetectPrefs.isNavActive(this)) {
        MapsAutoDetectPrefs.setNavActive(this, false)
        MapsAutoDetectPrefs.setDismissedForCurrentNav(this, false)
        MapsAutoDetectPrefs.clearDestination(this)
        MapsAutoDetectPrefs.setLastNavSubtext(this, null)
        MapsAutoDetectBridge.emitStatusChanged(this)
      }
    } catch (e: Exception) {
      Log.w(TAG, "onListenerConnected scan failed: \${e.message}")
    }
  }

  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    if (sbn == null || sbn.packageName != MAPS_PACKAGE) return
    if (!MapsAutoDetectPrefs.isAutoDetectEnabled(this)) return
    if (!isNavigationNotification(sbn)) return

    cancelPendingStop()
    handleActiveMapsNavigation(sbn)
  }

  override fun onNotificationRemoved(sbn: StatusBarNotification?) {
    if (sbn == null || sbn.packageName != MAPS_PACKAGE) return
    if (!MapsAutoDetectPrefs.isNavActive(this)) return

    scheduleStopCheck()
  }

  override fun onDestroy() {
    cancelPendingStop()
    super.onDestroy()
  }

  private fun cancelPendingStop() {
    pendingStopRunnable?.let { mainHandler.removeCallbacks(it) }
    pendingStopRunnable = null
  }

  private fun scheduleStopCheck() {
    cancelPendingStop()
    val runnable = Runnable {
      pendingStopRunnable = null
      val stillActive = try {
        findActiveMapsNavigationNotification() != null
      } catch (_: Exception) {
        false
      }
      if (!stillActive && MapsAutoDetectPrefs.isNavActive(this)) {
        handleMapsNavigationEnded()
      }
    }
    pendingStopRunnable = runnable
    mainHandler.postDelayed(runnable, STOP_DEBOUNCE_MS)
  }

  private fun findActiveMapsNavigationNotification(): StatusBarNotification? {
    val active = activeNotifications ?: return null
    return active.firstOrNull { it.packageName == MAPS_PACKAGE && isNavigationNotification(it) }
  }

  private fun isNavigationNotification(sbn: StatusBarNotification): Boolean {
    val notification = sbn.notification ?: return false
    val flags = notification.flags
    val isOngoing = sbn.isOngoing || (flags and Notification.FLAG_ONGOING_EVENT) != 0
    if (!isOngoing) return false
    if ((flags and Notification.FLAG_GROUP_SUMMARY) != 0) return false

    val extras = notification.extras
    val title = extras?.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
    val text = extras?.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim().orEmpty()
    val subText = extras?.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString()?.trim().orEmpty()
    val bigText = extras?.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.trim().orEmpty()
    val combined = listOf(title, text, subText, bigText).joinToString(" ").lowercase()

    if (NON_NAV_KEYWORDS.any { combined.contains(it) }) {
      return false
    }

    if (notification.category == Notification.CATEGORY_NAVIGATION) {
      return true
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channelId = notification.channelId?.lowercase().orEmpty()
      if (channelId.contains("navigation") || channelId.contains("nav_")) {
        return true
      }
    }

    val hasNavAction = notification.actions?.any { action ->
      val label = action.title?.toString()?.lowercase().orEmpty()
      EXIT_ACTION_KEYWORDS.any { label.contains(it) }
    } == true
    if (hasNavAction) {
      return true
    }

    return ETA_OR_DIST_REGEX.containsMatchIn(combined)
  }

  private fun extractSummaryAndHint(sbn: StatusBarNotification): Pair<String?, String?> {
    val extras = sbn.notification?.extras ?: return null to null
    val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
    val text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim().orEmpty()
    val subText = extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString()?.trim().orEmpty()
    val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.trim().orEmpty()

    val summary = listOf(subText, text, title).firstOrNull { it.isNotBlank() }

    val candidates = listOf(subText, bigText, text)
    var destHint: String? = null
    for (raw in candidates) {
      if (raw.isBlank()) continue
      val segments = raw.split("·", "•", "|", "\\n")
      for (seg in segments) {
        val trimmed = seg.trim()
        val match = DEST_HINT_REGEX.find(trimmed)
        val extracted = match?.groupValues?.getOrNull(1)?.trim()
        if (!extracted.isNullOrBlank() && isLikelyValidDestination(extracted)) {
          destHint = extracted
          break
        }
      }
      if (destHint != null) break
    }

    return summary to destHint
  }

  private fun handleActiveMapsNavigation(sbn: StatusBarNotification) {
    // Never inspect or retain notification contents when auto-detect is disabled
    if (!MapsAutoDetectPrefs.isAutoDetectEnabled(this)) {
      return
    }

    val (_, destHint) = extractSummaryAndHint(sbn)
    // Do not persist raw notification subtext in SharedPreferences
    MapsAutoDetectPrefs.setLastNavSubtext(this, null)

    if (!destHint.isNullOrBlank()) {
      MapsAutoDetectPrefs.saveDestination(this, destHint, "notification")
    }

    val wasActive = MapsAutoDetectPrefs.isNavActive(this)
    if (wasActive) {
      return
    }

    MapsAutoDetectPrefs.setNavActive(this, true)
    MapsAutoDetectPrefs.setDismissedForCurrentNav(this, false)
    MapsAutoDetectBridge.emitStatusChanged(this)

    val freshDest = MapsAutoDetectPrefs.getFreshDestination(this)
    val destination = freshDest?.first
    val destinationSource = freshDest?.second
    val subtitle = if (!destination.isNullOrBlank()) {
      "Route to $destination"
    } else {
      "Google Maps active · live drive"
    }

    MapsAutoDetectPrefs.setAutoStartedSession(this, true)
    MapsAutoDetectPrefs.setLastStatusNote(this, "Detected Google Maps navigation")

    WeatherOverlayService.startOverlaySafely(
      context = this,
      emoji = "🧭",
      headline = "Syncing sky…",
      subtext = subtitle,
      accentHex = "#1D7FE2",
      showPill = Settings.canDrawOverlays(this),
    )

    MapsAutoDetectBridge.dispatchEvent(
      context = this,
      eventType = MapsAutoDetectBridge.EVENT_NAV_STARTED,
      destination = destination,
      navSubtext = null,
      destinationSource = destinationSource,
    )
  }

  private fun handleMapsNavigationEnded() {
    val wasAutoStarted = MapsAutoDetectPrefs.isAutoStartedSession(this)
    MapsAutoDetectPrefs.setNavActive(this, false)
    MapsAutoDetectPrefs.setDismissedForCurrentNav(this, false)
    MapsAutoDetectPrefs.setLastNavSubtext(this, null)
    MapsAutoDetectPrefs.clearDestination(this)
    MapsAutoDetectBridge.emitStatusChanged(this)

    if (!wasAutoStarted) {
      return
    }

    MapsAutoDetectPrefs.setLastStatusNote(this, "Google Maps navigation ended")
    MapsAutoDetectBridge.dispatchEvent(
      context = this,
      eventType = MapsAutoDetectBridge.EVENT_NAV_STOPPED,
    )

    // Safety fallback: ensure overlay shuts down even if JS was unable to run
    mainHandler.postDelayed({
      if (!MapsAutoDetectPrefs.isNavActive(this) && MapsAutoDetectPrefs.isAutoStartedSession(this)) {
        MapsAutoDetectPrefs.setAutoStartedSession(this, false)
        WeatherOverlayService.hideOverlaySafely(this)
      }
    }, OVERLAY_HIDE_FALLBACK_MS)
  }
}
`;

const MODULE_KT = `package dev.lowork.tripweather

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class MapsAutoDetectModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "MapsAutoDetect"

  @ReactMethod
  fun isNotificationAccessGranted(promise: Promise) {
    promise.resolve(MapsAutoDetectPrefs.isNotificationAccessGranted(reactContext))
  }

  @ReactMethod
  fun openNotificationAccessSettings(promise: Promise) {
    try {
      val intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      reactContext.startActivity(intent)
      promise.resolve(null)
    } catch (e: Exception) {
      promise.reject("NOTIF_SETTINGS_ERROR", e.message, e)
    }
  }

  @ReactMethod
  fun openAppDetailsSettings(promise: Promise) {
    try {
      val intent = Intent(
        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
        Uri.parse("package:\${reactContext.packageName}"),
      ).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      reactContext.startActivity(intent)
      promise.resolve(null)
    } catch (e: Exception) {
      promise.reject("APP_SETTINGS_ERROR", e.message, e)
    }
  }

  @ReactMethod
  fun getStatus(promise: Promise) {
    val freshDest = MapsAutoDetectPrefs.getFreshDestination(reactContext)
    val map = Arguments.createMap().apply {
      putBoolean("enabled", MapsAutoDetectPrefs.isAutoDetectEnabled(reactContext))
      putBoolean("notificationAccess", MapsAutoDetectPrefs.isNotificationAccessGranted(reactContext))
      putBoolean("navActive", MapsAutoDetectPrefs.isNavActive(reactContext))
      putBoolean("autoStartedSession", MapsAutoDetectPrefs.isAutoStartedSession(reactContext))
      if (freshDest != null) {
        putString("lastDestination", freshDest.first)
        putString("lastDestinationSource", freshDest.second)
        putDouble("lastDestinationTimestampMs", MapsAutoDetectPrefs.getLastDestinationTimestampMs(reactContext).toDouble())
      } else {
        putNull("lastDestination")
        putNull("lastDestinationSource")
        putDouble("lastDestinationTimestampMs", 0.0)
      }
      val subtext = MapsAutoDetectPrefs.getLastNavSubtext(reactContext)
      if (subtext != null) putString("lastNavSubtext", subtext) else putNull("lastNavSubtext")
      val note = MapsAutoDetectPrefs.getLastStatusNote(reactContext)
      if (note != null) putString("lastStatusNote", note) else putNull("lastStatusNote")
    }
    promise.resolve(map)
  }

  @ReactMethod
  fun setAutoDetectEnabled(enabled: Boolean, promise: Promise) {
    MapsAutoDetectPrefs.setAutoDetectEnabled(reactContext, enabled)
    if (!enabled) {
      MapsAutoDetectPrefs.clearDestination(reactContext)
      MapsAutoDetectPrefs.setLastNavSubtext(reactContext, null)
      if (MapsAutoDetectPrefs.isAutoStartedSession(reactContext)) {
        MapsAutoDetectBridge.dispatchEvent(reactContext, MapsAutoDetectBridge.EVENT_NAV_STOPPED)
      }
    } else if (
      MapsAutoDetectPrefs.isNavActive(reactContext) &&
      MapsAutoDetectPrefs.isNotificationAccessGranted(reactContext) &&
      !MapsAutoDetectPrefs.isAutoStartedSession(reactContext)
    ) {
      val freshDest = MapsAutoDetectPrefs.getFreshDestination(reactContext)
      MapsAutoDetectPrefs.setDismissedForCurrentNav(reactContext, false)
      MapsAutoDetectPrefs.setAutoStartedSession(reactContext, true)
      MapsAutoDetectBridge.dispatchEvent(
        context = reactContext,
        eventType = MapsAutoDetectBridge.EVENT_NAV_STARTED,
        destination = freshDest?.first,
        navSubtext = MapsAutoDetectPrefs.getLastNavSubtext(reactContext),
        destinationSource = freshDest?.second,
      )
    }
    MapsAutoDetectBridge.emitStatusChanged(reactContext)
    promise.resolve(null)
  }

  @ReactMethod
  fun setAutoStartedSession(autoStarted: Boolean, promise: Promise) {
    MapsAutoDetectPrefs.setAutoStartedSession(reactContext, autoStarted)
    MapsAutoDetectBridge.emitStatusChanged(reactContext)
    promise.resolve(null)
  }

  @ReactMethod
  fun setStatusNote(note: String?, promise: Promise) {
    MapsAutoDetectPrefs.setLastStatusNote(reactContext, note)
    MapsAutoDetectBridge.emitStatusChanged(reactContext)
    promise.resolve(null)
  }

  @ReactMethod
  fun clearCapturedDestination(promise: Promise) {
    MapsAutoDetectPrefs.clearDestination(reactContext)
    MapsAutoDetectBridge.emitStatusChanged(reactContext)
    promise.resolve(null)
  }
}
`;

const PACKAGE_KT = `package dev.lowork.tripweather

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class MapsAutoDetectPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(MapsAutoDetectModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;

function withMapsAutoDetect(config) {
  config = withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    const app = manifest.application?.[0];
    if (!app) return mod;

    const services = (app.service ?? []).filter(
      (s) => s.$?.['android:name'] !== '.MapsAccessibilityService',
    );

    const hasNotifListener = services.some(
      (s) => s.$?.['android:name'] === '.MapsNotificationListener',
    );
    if (!hasNotifListener) {
      services.push({
        $: {
          'android:name': '.MapsNotificationListener',
          'android:label': 'Trip Weather Maps Detector',
          'android:exported': 'true',
          'android:permission': 'android.permission.BIND_NOTIFICATION_LISTENER_SERVICE',
        },
        'intent-filter': [
          {
            action: [
              {
                $: {
                  'android:name': 'android.service.notification.NotificationListenerService',
                },
              },
            ],
          },
        ],
      });
    }

    app.service = services;
    return mod;
  });

  config = withMainApplication(config, (mod) => {
    const contents = mod.modResults.contents;
    if (!contents.includes('MapsAutoDetectPackage()')) {
      mod.modResults.contents = contents.replace(
        'PackageList(this).packages.apply {',
        'PackageList(this).packages.apply {\n          add(MapsAutoDetectPackage())',
      );
    }
    return mod;
  });

  config = withDangerousMod(config, [
    'android',
    async (mod) => {
      const targetDir = path.join(
        mod.modRequest.platformProjectRoot,
        'app/src/main/java/dev/lowork/tripweather',
      );
      fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(path.join(targetDir, 'MapsAutoDetectPrefs.kt'), PREFS_KT, 'utf8');
      fs.writeFileSync(path.join(targetDir, 'MapsAutoDetectBridge.kt'), BRIDGE_KT, 'utf8');
      fs.writeFileSync(path.join(targetDir, 'MapsNotificationListener.kt'), LISTENER_KT, 'utf8');
      fs.writeFileSync(path.join(targetDir, 'MapsAutoDetectModule.kt'), MODULE_KT, 'utf8');
      fs.writeFileSync(path.join(targetDir, 'MapsAutoDetectPackage.kt'), PACKAGE_KT, 'utf8');

      // Remove any stale AccessibilityService files if present from an earlier prebuild
      const staleA11yKt = path.join(targetDir, 'MapsAccessibilityService.kt');
      if (fs.existsSync(staleA11yKt)) fs.unlinkSync(staleA11yKt);
      const staleA11yXml = path.join(
        mod.modRequest.platformProjectRoot,
        'app/src/main/res/xml/maps_accessibility_service.xml',
      );
      if (fs.existsSync(staleA11yXml)) fs.unlinkSync(staleA11yXml);

      const proguardPath = path.join(mod.modRequest.platformProjectRoot, 'app/proguard-rules.pro');
      if (fs.existsSync(proguardPath)) {
        const proguard = fs.readFileSync(proguardPath, 'utf8');
        const rule = '-keep class dev.lowork.tripweather.Maps** { *; }';
        if (!proguard.includes(rule)) {
          fs.writeFileSync(proguardPath, `${proguard.trimEnd()}\n${rule}\n`, 'utf8');
        }
      }
      return mod;
    },
  ]);

  return config;
}

module.exports = withMapsAutoDetect;
