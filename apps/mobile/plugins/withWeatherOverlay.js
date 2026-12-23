const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withDangerousMod,
  withMainApplication,
} = require('expo/config-plugins');

const SERVICE_KT = `package dev.lowork.tripweather

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import kotlin.math.abs

class WeatherOverlayService : Service() {
  companion object {
    const val ACTION_SHOW = "dev.lowork.tripweather.overlay.SHOW"
    const val ACTION_HIDE = "dev.lowork.tripweather.overlay.HIDE"
    const val ACTION_CANCEL_FROM_NOTIFICATION = "dev.lowork.tripweather.overlay.CANCEL"
    const val EXTRA_EMOJI = "emoji"
    const val EXTRA_HEADLINE = "headline"
    const val EXTRA_SUBTEXT = "subtext"
    const val EXTRA_ACCENT = "accent"
    const val EXTRA_SHOW_PILL = "showPill"

    private const val CHANNEL_ID = "trip-weather-overlay"
    private const val NOTIFICATION_ID = 4201

    @Volatile
    var isRunning: Boolean = false

    @Volatile
    var isPillVisible: Boolean = false

    fun hasBackgroundLocationPermission(context: Context): Boolean {
      val fineOrCoarse =
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) ==
          PackageManager.PERMISSION_GRANTED ||
          ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
      if (!fineOrCoarse) return false
      return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_BACKGROUND_LOCATION) ==
          PackageManager.PERMISSION_GRANTED
      } else {
        true
      }
    }

    fun startOverlaySafely(
      context: Context,
      emoji: String,
      headline: String,
      subtext: String,
      accentHex: String,
      showPill: Boolean,
    ): Boolean {
      val intent = Intent(context, WeatherOverlayService::class.java).apply {
        action = ACTION_SHOW
        putExtra(EXTRA_EMOJI, emoji)
        putExtra(EXTRA_HEADLINE, headline)
        putExtra(EXTRA_SUBTEXT, subtext)
        putExtra(EXTRA_ACCENT, accentHex)
        putExtra(EXTRA_SHOW_PILL, showPill)
      }
      return try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && hasBackgroundLocationPermission(context)) {
          ContextCompat.startForegroundService(context, intent)
        } else {
          context.startService(intent)
        }
        true
      } catch (_: Exception) {
        try {
          context.startService(intent)
          true
        } catch (_: Exception) {
          false
        }
      }
    }

    fun hideOverlaySafely(context: Context) {
      if (!isRunning) return
      try {
        val intent = Intent(context, WeatherOverlayService::class.java).apply {
          action = ACTION_HIDE
        }
        context.startService(intent)
      } catch (_: Exception) {
      }
    }
  }

  private var windowManager: WindowManager? = null
  private var rootView: LinearLayout? = null
  private var badgeView: TextView? = null
  private var headlineView: TextView? = null
  private var subtextView: TextView? = null
  private var closeView: TextView? = null
  private var layoutParams: WindowManager.LayoutParams? = null
  private var isForeground: Boolean = false

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_HIDE -> {
        teardownAll(notifyJs = false)
        stopSelf()
        return START_NOT_STICKY
      }
      ACTION_CANCEL_FROM_NOTIFICATION -> {
        teardownAll(notifyJs = true)
        stopSelf()
        return START_NOT_STICKY
      }
    }

    val emoji = intent?.getStringExtra(EXTRA_EMOJI) ?: "☀"
    val headline = intent?.getStringExtra(EXTRA_HEADLINE) ?: "Trip Weather"
    val subtext = intent?.getStringExtra(EXTRA_SUBTEXT) ?: "Live drive active"
    val accentHex = intent?.getStringExtra(EXTRA_ACCENT) ?: "#1D7FE2"
    val showPill = intent?.getBooleanExtra(EXTRA_SHOW_PILL, true) ?: true

    showOrUpdateNotification(emoji, headline, subtext, accentHex)

    if (showPill && Settings.canDrawOverlays(this)) {
      if (rootView == null) {
        createOverlay(emoji, headline, subtext, accentHex)
      } else {
        updateOverlayContent(emoji, headline, subtext, accentHex)
      }
      isPillVisible = true
    } else if (!showPill) {
      removeOverlay()
    }

    isRunning = true
    return START_STICKY
  }

  override fun onDestroy() {
    teardownAll(notifyJs = false)
    super.onDestroy()
  }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP,
      value.toFloat(),
      resources.displayMetrics,
    ).toInt()

  private fun parseColorSafe(hex: String, fallback: Int): Int =
    try {
      Color.parseColor(hex)
    } catch (_: Exception) {
      fallback
    }

  private fun ensureNotificationChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      val existing = manager.getNotificationChannel(CHANNEL_ID)
      if (existing == null) {
        val channel = NotificationChannel(
          CHANNEL_ID,
          "Live route weather",
          NotificationManager.IMPORTANCE_LOW,
        ).apply {
          description = "Ongoing driving weather status"
          setShowBadge(false)
        }
        manager.createNotificationChannel(channel)
      }
    }
  }

  private fun hasLocationPermission(): Boolean {
    val fine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) ==
      PackageManager.PERMISSION_GRANTED
    val coarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) ==
      PackageManager.PERMISSION_GRANTED
    return fine || coarse
  }

  private fun buildNotification(emoji: String, headline: String, subtext: String, accentHex: String): Notification {
    ensureNotificationChannel()

    val openIntent = packageManager.getLaunchIntentForPackage(packageName)?.apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
    val openPendingIntent = PendingIntent.getActivity(
      this,
      0,
      openIntent ?: Intent(),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    val cancelIntent = Intent(this, WeatherOverlayService::class.java).apply {
      action = ACTION_CANCEL_FROM_NOTIFICATION
    }
    val cancelPendingIntent = PendingIntent.getService(
      this,
      1,
      cancelIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    val accentColor = parseColorSafe(accentHex, Color.parseColor("#1D7FE2"))

    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(applicationInfo.icon)
      .setContentTitle("$emoji $headline")
      .setContentText(subtext)
      .setColor(accentColor)
      .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setShowWhen(false)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setContentIntent(openPendingIntent)
      .addAction(0, "Cancel", cancelPendingIntent)
      .build()
  }

  private fun showOrUpdateNotification(emoji: String, headline: String, subtext: String, accentHex: String) {
    val notification = buildNotification(emoji, headline, subtext, accentHex)
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    if (!isForeground && hasLocationPermission()) {
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          startForeground(
            NOTIFICATION_ID,
            notification,
            ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION,
          )
        } else {
          startForeground(NOTIFICATION_ID, notification)
        }
        isForeground = true
        return
      } catch (_: Exception) {
        // Fallback to standard notification if foreground promotion isn't permitted right now
      }
    }

    try {
      manager.notify(NOTIFICATION_ID, notification)
    } catch (_: Exception) {
    }
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    applyOverlayTheme(newConfig)
  }

  private fun applyOverlayTheme(config: Configuration) {
    val background = rootView?.background as? GradientDrawable ?: return
    val dark = (config.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    background.setColor(Color.parseColor(if (dark) "#F5162231" else "#F5FFFFFF"))
    headlineView?.setTextColor(Color.parseColor(if (dark) "#EDF4FC" else "#0F1E2E"))
    subtextView?.setTextColor(Color.parseColor(if (dark) "#B6C7DA" else "#485D73"))
    closeView?.setTextColor(Color.parseColor(if (dark) "#9CB0C6" else "#64748B"))
  }

  private fun createOverlay(emoji: String, headline: String, subtext: String, accentHex: String) {
    val wm = getSystemService(WINDOW_SERVICE) as WindowManager
    windowManager = wm

    val accentColor = parseColorSafe(accentHex, Color.parseColor("#1D7FE2"))

    val pillBg = GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = dp(24).toFloat()
      setStroke(dp(2), accentColor)
    }

    val container = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      background = pillBg
      setPadding(dp(10), dp(7), dp(8), dp(7))
      elevation = dp(10).toFloat()
    }

    val badgeBg = GradientDrawable().apply {
      shape = GradientDrawable.OVAL
      setColor(accentColor)
    }

    val badge = TextView(this).apply {
      text = emoji
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
      gravity = Gravity.CENTER
      background = badgeBg
      setTextColor(Color.WHITE)
      layoutParams = LinearLayout.LayoutParams(dp(30), dp(30)).apply {
        marginEnd = dp(9)
      }
    }

    val textCol = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      )
    }

    val headlineTv = TextView(this).apply {
      text = headline
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      setTypeface(null, Typeface.BOLD)
      maxLines = 1
    }

    val subtextTv = TextView(this).apply {
      text = subtext
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
      maxLines = 1
    }

    textCol.addView(headlineTv)
    textCol.addView(subtextTv)

    val closeBtn = TextView(this).apply {
      text = "×"
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
      setTypeface(null, Typeface.BOLD)
      gravity = Gravity.CENTER
      layoutParams = LinearLayout.LayoutParams(dp(26), dp(26)).apply {
        marginStart = dp(8)
      }
      setOnClickListener {
        teardownAll(notifyJs = true)
        stopSelf()
      }
    }

    container.addView(badge)
    container.addView(textCol)
    container.addView(closeBtn)

    val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
    } else {
      @Suppress("DEPRECATION")
      WindowManager.LayoutParams.TYPE_PHONE
    }

    val params = WindowManager.LayoutParams(
      WindowManager.LayoutParams.WRAP_CONTENT,
      WindowManager.LayoutParams.WRAP_CONTENT,
      overlayType,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.START
      x = dp(12)
      y = dp(110)
    }

    var initialX = 0
    var initialY = 0
    var initialTouchX = 0f
    var initialTouchY = 0f
    var moved = false

    container.setOnTouchListener { _: View, event: MotionEvent ->
      when (event.action) {
        MotionEvent.ACTION_DOWN -> {
          initialX = params.x
          initialY = params.y
          initialTouchX = event.rawX
          initialTouchY = event.rawY
          moved = false
          true
        }
        MotionEvent.ACTION_MOVE -> {
          val dx = (event.rawX - initialTouchX).toInt()
          val dy = (event.rawY - initialTouchY).toInt()
          if (abs(dx) > dp(4) || abs(dy) > dp(4)) {
            moved = true
          }
          params.x = initialX + dx
          params.y = initialY + dy
          try {
            wm.updateViewLayout(container, params)
          } catch (_: Exception) {
          }
          true
        }
        MotionEvent.ACTION_UP -> {
          if (!moved) {
            val launchIntent = packageManager.getLaunchIntentForPackage(packageName)?.apply {
              addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
            if (launchIntent != null) {
              startActivity(launchIntent)
            }
          }
          true
        }
        else -> false
      }
    }

    rootView = container
    badgeView = badge
    headlineView = headlineTv
    subtextView = subtextTv
    closeView = closeBtn
    layoutParams = params
    applyOverlayTheme(resources.configuration)
    wm.addView(container, params)
  }

  private fun updateOverlayContent(emoji: String, headline: String, subtext: String, accentHex: String) {
    val accentColor = parseColorSafe(accentHex, Color.parseColor("#1D7FE2"))
    badgeView?.text = emoji
    (badgeView?.background as? GradientDrawable)?.setColor(accentColor)
    (rootView?.background as? GradientDrawable)?.setStroke(dp(2), accentColor)
    headlineView?.text = headline
    subtextView?.text = subtext
  }

  private fun removeOverlay() {
    isPillVisible = false
    val view = rootView
    rootView = null
    badgeView = null
    headlineView = null
    subtextView = null
    closeView = null
    layoutParams = null
    if (view != null) {
      try {
        windowManager?.removeView(view)
      } catch (_: Exception) {
      }
    }
  }

  private fun teardownAll(notifyJs: Boolean) {
    removeOverlay()
    isRunning = false
    if (isForeground) {
      isForeground = false
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
          stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
          @Suppress("DEPRECATION")
          stopForeground(true)
        }
      } catch (_: Exception) {
      }
    }
    try {
      val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      manager.cancel(NOTIFICATION_ID)
    } catch (_: Exception) {
    }
    if (notifyJs) {
      MapsAutoDetectPrefs.setDismissedForCurrentNav(this, true)
      MapsAutoDetectPrefs.setAutoStartedSession(this, false)
      WeatherOverlayModule.emitCancelled()
      MapsAutoDetectBridge.dispatchEvent(this, MapsAutoDetectBridge.EVENT_OVERLAY_CANCELLED)
    }
  }
}
`;

const MODULE_KT = `package dev.lowork.tripweather

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule

class WeatherOverlayModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  companion object {
    const val EVENT_CANCELLED = "WeatherOverlayCancelled"

    @Volatile
    private var activeContext: ReactApplicationContext? = null

    fun emitCancelled() {
      val ctx = activeContext ?: return
      try {
        if (ctx.hasActiveReactInstance()) {
          ctx
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit(EVENT_CANCELLED, null)
        }
      } catch (_: Exception) {
      }
    }
  }

  init {
    activeContext = reactContext
  }

  override fun getName(): String = "WeatherOverlay"

  @ReactMethod
  fun canDrawOverlays(promise: Promise) {
    promise.resolve(Settings.canDrawOverlays(reactContext))
  }

  @ReactMethod
  fun requestOverlayPermission(promise: Promise) {
    try {
      val intent = Intent(
        Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
        Uri.parse("package:\${reactContext.packageName}"),
      ).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      reactContext.startActivity(intent)
      promise.resolve(null)
    } catch (e: Exception) {
      promise.reject("OVERLAY_PERM_ERROR", e.message, e)
    }
  }

  @ReactMethod
  fun showOverlay(
    emoji: String,
    headline: String,
    subtext: String,
    accentHex: String,
    showPill: Boolean,
    promise: Promise,
  ) {
    if (showPill && !Settings.canDrawOverlays(reactContext)) {
      promise.reject("NO_PERMISSION", "Display over other apps permission is not granted.")
      return
    }
    try {
      val started = WeatherOverlayService.startOverlaySafely(
        reactContext,
        emoji,
        headline,
        subtext,
        accentHex,
        showPill,
      )
      if (started) {
        promise.resolve(null)
      } else {
        promise.reject("OVERLAY_SHOW_ERROR", "Could not start WeatherOverlayService.")
      }
    } catch (e: Exception) {
      promise.reject("OVERLAY_SHOW_ERROR", e.message, e)
    }
  }

  @ReactMethod
  fun hideOverlay(promise: Promise) {
    try {
      WeatherOverlayService.hideOverlaySafely(reactContext)
      promise.resolve(null)
    } catch (e: Exception) {
      promise.reject("OVERLAY_HIDE_ERROR", e.message, e)
    }
  }

  @ReactMethod
  fun isOverlayVisible(promise: Promise) {
    promise.resolve(WeatherOverlayService.isPillVisible)
  }
}
`;

const PACKAGE_KT = `package dev.lowork.tripweather

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class WeatherOverlayPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(WeatherOverlayModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;

function withWeatherOverlay(config) {
  config = withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    const permissions = manifest['uses-permission'] ?? [];
    const hasAlertWindow = permissions.some(
      (p) => p.$?.['android:name'] === 'android.permission.SYSTEM_ALERT_WINDOW',
    );
    if (!hasAlertWindow) {
      permissions.push({ $: { 'android:name': 'android.permission.SYSTEM_ALERT_WINDOW' } });
      manifest['uses-permission'] = permissions;
    }

    const app = manifest.application?.[0];
    if (app) {
      const services = app.service ?? [];
      const existing = services.find((s) => s.$?.['android:name'] === '.WeatherOverlayService');
      if (existing) {
        existing.$['android:foregroundServiceType'] = 'location';
      } else {
        services.push({
          $: {
            'android:name': '.WeatherOverlayService',
            'android:exported': 'false',
            'android:foregroundServiceType': 'location',
          },
        });
        app.service = services;
      }
    }
    return mod;
  });

  config = withMainApplication(config, (mod) => {
    const contents = mod.modResults.contents;
    if (!contents.includes('WeatherOverlayPackage()')) {
      mod.modResults.contents = contents.replace(
        'PackageList(this).packages.apply {',
        'PackageList(this).packages.apply {\n          add(WeatherOverlayPackage())',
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
      fs.writeFileSync(path.join(targetDir, 'WeatherOverlayService.kt'), SERVICE_KT, 'utf8');
      fs.writeFileSync(path.join(targetDir, 'WeatherOverlayModule.kt'), MODULE_KT, 'utf8');
      fs.writeFileSync(path.join(targetDir, 'WeatherOverlayPackage.kt'), PACKAGE_KT, 'utf8');

      const proguardPath = path.join(mod.modRequest.platformProjectRoot, 'app/proguard-rules.pro');
      if (fs.existsSync(proguardPath)) {
        const proguard = fs.readFileSync(proguardPath, 'utf8');
        const rule = '-keep class dev.lowork.tripweather.WeatherOverlay** { *; }';
        if (!proguard.includes(rule)) {
          fs.writeFileSync(proguardPath, `${proguard.trimEnd()}\n${rule}\n`, 'utf8');
        }
      }
      return mod;
    },
  ]);

  return config;
}

module.exports = withWeatherOverlay;
