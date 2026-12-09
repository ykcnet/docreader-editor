package tw.ykc.docreader.saf

import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import androidx.activity.result.ActivityResult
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
