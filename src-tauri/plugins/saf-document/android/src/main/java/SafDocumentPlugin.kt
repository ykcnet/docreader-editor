package tw.ykc.docreader.saf

import android.app.Activity
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintManager
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.view.ViewGroup
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.result.ActivityResult
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONArray
import app.tauri.Logger
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

/**
 * 以 ACTION_OPEN_DOCUMENT 取得「可讀可寫」的文件 URI。
 *
 * 與 tauri-plugin-dialog 的差異：
 * - dialog 用 ACTION_GET_CONTENT 且沒有 FLAG_GRANT_WRITE_URI_PERMISSION，
 *   回傳的 URI 只能讀，寫回原檔會被 MediaProvider 拒絕。
 * - 本 plugin 加上讀 + 寫 + persistable 三種授權，並呼叫
 *   takePersistableUriPermission 讓授權跨行程存活。
 * - 同時查詢 OpenableColumns 取得真實檔名（dialog 只給 document id）。
 */
@TauriPlugin
class SafDocumentPlugin(private val activity: Activity) : Plugin(activity) {

  companion object {
    private const val PREFS = "saf-document"
    private const val KEY_PENDING_CREATE = "pendingCreate"
  }

  @Command
  fun openDocument(invoke: Invoke) {
    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
    intent.addCategory(Intent.CATEGORY_OPENABLE)
    // 不設 EXTRA_MIME_TYPES：某些格式（例如 .odp）在 Android 的 MIME 對照表裡
    // 沒有登記，會被選檔器直接隱藏。本 App 以「內容」判斷格式，因此開放所有檔案，
    // 由前端依副檔名/內容分派。
    intent.type = "*/*"
    intent.addFlags(
      Intent.FLAG_GRANT_READ_URI_PERMISSION or
        Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
        Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
    )
    startActivityForResult(invoke, intent, "documentResult")
  }

  @ActivityCallback
  fun documentResult(invoke: Invoke, result: ActivityResult) {
    resolveDocument(invoke, result, rememberCreate = false)
  }

  /** 新增文件：ACTION_CREATE_DOCUMENT，選好位置後回傳可讀寫的 URI。 */
  @Command
  fun createDocument(invoke: Invoke) {
    // 直接取 JSON 欄位，不用反射解析（R8 會讓 Jackson 找不到建構子）
    val args = invoke.getArgs()
    val name = args.optString("name", "未命名.txt").ifBlank { "未命名.txt" }
    val mime = args.optString("mime", "text/plain").ifBlank { "text/plain" }
    val intent = Intent(Intent.ACTION_CREATE_DOCUMENT)
    intent.addCategory(Intent.CATEGORY_OPENABLE)
    intent.type = mime
    intent.putExtra(Intent.EXTRA_TITLE, name)
    intent.addFlags(
      Intent.FLAG_GRANT_READ_URI_PERMISSION or
        Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
        Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
    )
    startActivityForResult(invoke, intent, "createResult")
  }

  @ActivityCallback
  fun createResult(invoke: Invoke, result: ActivityResult) {
    resolveDocument(invoke, result, rememberCreate = true)
  }

  /** 直接在「下載」建立檔案（MediaStore），不開系統對話框。 */
  @Command
  fun createInDownloads(invoke: Invoke) {
    val args = invoke.getArgs()
    val name = args.optString("name", "未命名.txt").ifBlank { "未命名.txt" }
    val mime = args.optString("mime", "text/plain").ifBlank { "text/plain" }
    val resolver = activity.contentResolver
    val values = ContentValues().apply {
      put(MediaStore.MediaColumns.DISPLAY_NAME, name)
      put(MediaStore.MediaColumns.MIME_TYPE, mime)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
      }
    }
    val uri = try {
      resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
    } catch (e: Exception) {
      invoke.reject("建立檔案失敗：${e.message}")
      return
    }
    if (uri == null) {
      invoke.reject("建立檔案失敗（MediaStore 沒有回傳 URI）")
      return
    }

    try {
      resolver.takePersistableUriPermission(
        uri,
        Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
      )
    } catch (e: SecurityException) {
      Logger.warn("takePersistableUriPermission 失敗：${e.message}")
    }

    var actualName = name
    try {
      resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
        if (cursor.moveToFirst()) {
          actualName = cursor.getString(0) ?: name
        }
      }
      // 部分 provider 會依 MIME 自動加 .txt（例：未命名.md → 未命名.md.txt）
      if (actualName != name && actualName == "$name.txt") {
        val fix = ContentValues().apply { put(MediaStore.MediaColumns.DISPLAY_NAME, name) }
        resolver.update(uri, fix, null, null)
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
          if (cursor.moveToFirst()) {
            actualName = cursor.getString(0) ?: name
          }
        }
      }
    } catch (e: Exception) {
      Logger.error("查詢檔案名稱失敗：${e.message}")
    }

    val ret = JSObject()
    ret.put("uri", uri.toString())
    ret.put("name", actualName)
    ret.put("size", 0)
    invoke.resolve(ret)
  }

  /** 取出由其他 App 帶入的檔案（開啟方式／分享）。 */
  @Command
  fun takeLaunchDocument(invoke: Invoke) {
    val prefs = activity.getSharedPreferences(PREFS, Activity.MODE_PRIVATE)
    val uri = prefs.getString("launchUri", null)
    if (uri == null) {
      invoke.resolve()
      return
    }
    val name = prefs.getString("launchName", "") ?: ""
    prefs.edit().remove("launchUri").remove("launchName").apply()
    val ret = JSObject()
    ret.put("uri", uri)
    ret.put("name", name)
    ret.put("size", 0)
    invoke.resolve(ret)
  }

  /** 取出「上次建立但可能因行程重建而沒接到的檔案」。 */
  @Command
  fun takePendingCreate(invoke: Invoke) {
    val prefs = activity.getSharedPreferences(PREFS, Activity.MODE_PRIVATE)
    val raw = prefs.getString(KEY_PENDING_CREATE, null)
    if (raw == null) {
      invoke.resolve()
      return
    }
    prefs.edit().remove(KEY_PENDING_CREATE).apply()
    val parts = raw.split("\u0000", limit = 2)
    val ret = JSObject()
    ret.put("uri", parts[0])
    ret.put("name", parts.getOrElse(1) { "" })
    ret.put("size", 0)
    invoke.resolve(ret)
  }

  // ---------- 列印 ----------

  private var printWebView: WebView? = null

  /** 以 mDNS 偵測區網 IPP／AirPrint 印表機（約 2.5 秒）。 */
  @Command
  fun listPrinters(invoke: Invoke) {
    val manager = try {
      activity.getSystemService(Context.NSD_SERVICE) as? NsdManager
    } catch (_: Exception) {
      null
    }
    if (manager == null) {
      val ret = JSObject()
      ret.put("printers", JSONArray())
      invoke.resolve(ret)
      return
    }
    val main = Handler(Looper.getMainLooper())
    // mDNS 多播在某些 Wi-Fi 驅動上需要 MulticastLock 才收得到回應
    val multicastLock = try {
      val wifi = activity.applicationContext.getSystemService(Context.WIFI_SERVICE) as? android.net.wifi.WifiManager
      wifi?.createMulticastLock("docreader-mdns")?.apply {
        setReferenceCounted(false)
        acquire()
      }
    } catch (_: Exception) {
      null
    }
    val found = mutableListOf<JSObject>()
    val seen = mutableSetOf<String>()
    val listeners = mutableListOf<NsdManager.DiscoveryListener>()
    val queue = ConcurrentLinkedQueue<NsdServiceInfo>()
    val resolving = AtomicBoolean(false)
    val finished = AtomicBoolean(false)

    fun respond() {
      if (!finished.compareAndSet(false, true)) return
      for (l in listeners) {
        try { manager.stopServiceDiscovery(l) } catch (_: Exception) {}
      }
      try { if (multicastLock?.isHeld == true) multicastLock.release() } catch (_: Exception) {}
      val arr = JSONArray()
      synchronized(found) { for (p in found) arr.put(p) }
      val ret = JSObject()
      ret.put("printers", arr)
      invoke.resolve(ret)
    }

    var resolveNext: (() -> Unit)? = null
    resolveNext = next@{
      if (finished.get()) {
        // 已回應，不再解析
        return@next
      }
      if (resolving.compareAndSet(false, true)) {
        val next = queue.poll()
        if (next == null) {
          resolving.set(false)
        } else {
          try {
            manager.resolveService(next, object : NsdManager.ResolveListener {
              override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
                resolving.set(false)
                resolveNext?.invoke()
              }

              override fun onServiceResolved(info: NsdServiceInfo) {
                if (!finished.get()) {
                  val host = info.host?.hostAddress
                  if (host != null && host.isNotEmpty()) {
                    // 同一台印表機會同時廣播 IPP／PDL 等多個服務，依名稱＋IP 去重
                    val key = "${info.serviceName}|$host"
                    synchronized(seen) {
                      if (seen.add(key)) {
                        val p = JSObject()
                        p.put("name", info.serviceName)
                        p.put("isDefault", false)
                        p.put("detail", "網路印表機 $host")
                        synchronized(found) { found.add(p) }
                      }
                    }
                  }
                }
                resolving.set(false)
                resolveNext?.invoke()
              }
            })
          } catch (_: Exception) {
            resolving.set(false)
            resolveNext?.invoke()
          }
        }
      }
    }

    val types = listOf("_ipp._tcp", "_ipps._tcp", "_pdl-datastream._tcp", "_printer._tcp")
    for (type in types) {
      val listener = object : NsdManager.DiscoveryListener {
        override fun onDiscoveryStarted(regType: String) {}

        override fun onServiceFound(service: NsdServiceInfo) {
          queue.add(service)
          resolveNext?.invoke()
        }

        override fun onServiceLost(service: NsdServiceInfo) {}

        override fun onDiscoveryStopped(serviceType: String) {}

        override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
          try { manager.stopServiceDiscovery(this) } catch (_: Exception) {}
        }

        override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}
      }
      listeners.add(listener)
      try {
        manager.discoverServices(type, NsdManager.PROTOCOL_DNS_SD, listener)
      } catch (_: Exception) {
      }
    }
    main.postDelayed({ respond() }, 2500)
  }

  /** 用系統列印服務（PrintManager）開啟列印對話框；html 需自包含（圖片用 data URL）。 */
  @Command
  fun printHtml(invoke: Invoke) {
    val args = invoke.getArgs()
    val html = args.optString("html", "")
    val jobName = args.optString("jobName", "").ifBlank { "DocReader" }
    if (html.isBlank()) {
      invoke.reject("沒有可列印的內容")
      return
    }
    activity.runOnUiThread {
      try {
        val root = activity.findViewById<ViewGroup>(android.R.id.content)
        val web = WebView(activity)
        web.setBackgroundColor(Color.WHITE)
        root.addView(web, ViewGroup.LayoutParams(1, 1))
        printWebView = web
        web.webViewClient = object : WebViewClient() {
          override fun onPageFinished(view: WebView, url: String?) {
            // 等版面與內嵌圖片穩定後再交給列印框架
            view.postDelayed({
              try {
                val pm = activity.getSystemService(Context.PRINT_SERVICE) as PrintManager
                val base = view.createPrintDocumentAdapter(jobName)
                val adapter = object : PrintDocumentAdapter() {
                  override fun onStart() {
                    base.onStart()
                  }

                  override fun onLayout(
                    oldAttributes: PrintAttributes?,
                    newAttributes: PrintAttributes?,
                    cancellationSignal: CancellationSignal?,
                    callback: LayoutResultCallback?,
                    extras: Bundle?
                  ) {
                    base.onLayout(oldAttributes, newAttributes, cancellationSignal, callback, extras)
                  }

                  override fun onWrite(
                    pages: Array<out PageRange>?,
                    destination: ParcelFileDescriptor?,
                    cancellationSignal: CancellationSignal?,
                    callback: WriteResultCallback?
                  ) {
                    base.onWrite(pages, destination, cancellationSignal, callback)
                  }

                  override fun onFinish() {
                    base.onFinish()
                    root.post {
                      try { root.removeView(view) } catch (_: Exception) {}
                    }
                    if (printWebView === view) printWebView = null
                  }
                }
                val attrs = PrintAttributes.Builder()
                  .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                  .build()
                pm.print(jobName, adapter, attrs)
                invoke.resolve()
              } catch (e: Exception) {
                try { root.removeView(view) } catch (_: Exception) {}
                invoke.reject("無法開啟列印：${e.message}")
              }
            }, 300)
          }
        }
        web.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null)
      } catch (e: Exception) {
        invoke.reject("無法開啟列印：${e.message}")
      }
    }
  }

  private fun resolveDocument(
    invoke: Invoke,
    result: ActivityResult,
    rememberCreate: Boolean
  ) {
    if (result.resultCode != Activity.RESULT_OK) {
      invoke.reject("cancelled")
      return
    }
    val uri = result.data?.data
    if (uri == null) {
      invoke.reject("文件選擇器沒有回傳 URI")
      return
    }

    try {
      activity.contentResolver.takePersistableUriPermission(
        uri,
        Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
      )
    } catch (e: SecurityException) {
      // 取不到持久授權仍可繼續（本次執行內有效）
      Logger.warn("takePersistableUriPermission 失敗：${e.message}")
    }

    var name = ""
    var size = 0L
    try {
      activity.contentResolver.query(
        uri,
        arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
        null,
        null,
        null
      )?.use { cursor ->
        if (cursor.moveToFirst()) {
          name = cursor.getString(0) ?: ""
          size = if (cursor.isNull(1)) 0L else cursor.getLong(1)
        }
      }
    } catch (e: Exception) {
      Logger.error("查詢檔案資訊失敗：${e.message}")
    }

    // 建立檔案時先寫進 SharedPreferences：
    // 若 Activity 因故重建、JS 沒收到結果，下次啟動可用 takePendingCreate 接回
    if (rememberCreate) {
      activity.getSharedPreferences(PREFS, Activity.MODE_PRIVATE)
        .edit()
        .putString(KEY_PENDING_CREATE, uri.toString() + "\u0000" + name)
        .apply()
    }

    val ret = JSObject()
    ret.put("uri", uri.toString())
    ret.put("name", name)
    ret.put("size", size)
    invoke.resolve(ret)
  }
}
