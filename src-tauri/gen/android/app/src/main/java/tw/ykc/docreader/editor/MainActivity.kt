package tw.ykc.docreader.editor

import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/**
 * Android 進入點。
 *
 * 為什麼要自己處理 window insets：
 * - Tauri 2 樣板呼叫 enableEdgeToEdge()，且 targetSdk 37 起 Android 強制邊到邊，
 *   App 會直接畫到狀態列與導覽列底下。
 * - Android WebView **不支援** CSS 的 env(safe-area-inset-*)，所以前端
 *   padding 補不回來，狀態列圖示會疊在 App 內容上（俗稱鬼影）。
 *
 * 做法：
 * - 系統列樣式固定為「深色背景 + 淺色圖示」，避免深底配深圖示看不清楚。
 * - 在 content view 上套用系統列 + 螢幕切孔的 inset 當 padding，
 *   並把鍵盤（IME）高度也算進底部 padding，鍵盤彈出時內容才不會被蓋住。
 * - inset 區域填上 App 底色（--bg: #14161a），避免出現白邊。
 */
class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    val appBackground = Color.parseColor("#14161a")
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
      navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT)
    )
    super.onCreate(savedInstanceState)

    rememberLaunchFile(intent)

    window.decorView.setBackgroundColor(appBackground)

    val content = findViewById<android.view.View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
      )
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      view.setPadding(
        bars.left,
        bars.top,
        bars.right,
        maxOf(bars.bottom, ime.bottom)
      )
      WindowInsetsCompat.CONSUMED
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    rememberLaunchFile(intent)
  }

  /**
   * 由其他 App 以「開啟方式／分享」帶入檔案時，把 URI 暫存起來。
   * 前端啟動（或回到前景）時會用外掛命令取走並開啟。
   */
  private fun rememberLaunchFile(intent: Intent?) {
    if (intent == null) return
    val action = intent.action
    if (action != Intent.ACTION_VIEW && action != Intent.ACTION_SEND) return

    val uri: Uri = when {
      intent.data != null -> intent.data
      else -> @Suppress("DEPRECATION") intent.getParcelableExtra(Intent.EXTRA_STREAM)
    } ?: return

    try {
      contentResolver.takePersistableUriPermission(
        uri,
        Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
      )
    } catch (_: SecurityException) {
      // 不是 persistable 授權：本次執行內仍可讀
    }

    var name = ""
    try {
      contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
        if (c.moveToFirst()) name = c.getString(0) ?: ""
      }
    } catch (_: Exception) {
    }

    getSharedPreferences("saf-document", MODE_PRIVATE)
      .edit()
      .putString("launchUri", uri.toString())
      .putString("launchName", name)
      .apply()
  }
}
