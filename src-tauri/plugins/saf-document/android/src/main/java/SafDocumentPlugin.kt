package tw.ykc.docreader.saf

import android.app.Activity
import android.content.Intent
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

  @Command
  fun openDocument(invoke: Invoke) {
    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
    intent.addCategory(Intent.CATEGORY_OPENABLE)
    intent.type = "*/*"
    intent.putExtra(
      Intent.EXTRA_MIME_TYPES,
      arrayOf(
        "text/plain",
        "text/markdown",
        "text/csv",
        "application/pdf",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.oasis.opendocument.text",
        "application/vnd.oasis.opendocument.spreadsheet",
        "application/vnd.oasis.opendocument.presentation",
        "application/vnd.oasis.opendocument.text-template",
        "application/vnd.oasis.opendocument.spreadsheet-template",
        "application/vnd.oasis.opendocument.presentation-template",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/vnd.ms-excel.sheet.macroEnabled.12",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "application/zip",
        "application/octet-stream"
      )
    )
    intent.addFlags(
      Intent.FLAG_GRANT_READ_URI_PERMISSION or
        Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
        Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
    )
    startActivityForResult(invoke, intent, "documentResult")
  }

  @ActivityCallback
  fun documentResult(invoke: Invoke, result: ActivityResult) {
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

    val ret = JSObject()
    ret.put("uri", uri.toString())
    ret.put("name", name)
    ret.put("size", size)
    invoke.resolve(ret)
  }
}
