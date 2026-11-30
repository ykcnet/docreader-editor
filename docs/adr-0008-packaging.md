# ADR-0008 打包與發布（Windows 安裝檔、APK、檔案關聯）

- 日期：2026-11-29
- 狀態：**安裝檔與簽章流程已建立**；安裝實機驗證未做

## 一、Windows：NSIS 安裝檔

```json
"bundle": {
  "targets": ["nsis"],
  "windows": { "nsis": { "installMode": "currentUser", "languages": ["SimpChinese","TradChinese","English"] } }
}
```

- 產物：`src-tauri/target/release/bundle/nsis/DocReader_0.1.0_x64-setup.exe`（3.94 MB）
- `installMode: currentUser` 不需要管理員權限，安裝到使用者目錄
- 首次建置會下載 NSIS 與 `nsis_tauri_utils.dll`

## 二、檔案關聯

`bundle.fileAssociations` 分成四組，**ProgID 一律加 `DocReader.` 前綴**：

| 群組 | 副檔名 | ProgID |
|---|---|---|
| Document | txt, md, pdf | `DocReader.Document` |
| WordDocument | docx, odt, ott | `DocReader.WordDocument` |
| Spreadsheet | xlsx, xlsm, ods, ots | `DocReader.Spreadsheet` |
| Presentation | pptx, odp, otp | `DocReader.Presentation` |

> ⚠️ 一開始用的是通用 ProgID（`WordDocument`、`Document`…），安裝後
> 直接把 Word/Office 的關聯蓋掉（`HKCU\Software\Classes\WordDocument`
> 會覆蓋 HKLM 的 Office 設定）。已改成專屬前綴。

關聯指令為 `"<安裝路徑>\docreader-editor.exe" "%1"`，程式端由 `startup_file`
command 讀取命令列參數並自動開啟（已實作、已驗證）。

## 實機安裝驗證（2026-11-30）

| 步驟 | 結果 |
|---|---|
| 靜默安裝 `/S` | 通過，exit 0，裝到 `%LOCALAPPDATA%\DocReader`（免管理員）|
| ProgID 寫入 | `HKCU\Software\Classes\DocReader.WordDocument\shell\open\command` → 正確指向 exe |
| 直接帶檔啟動 | 通過：`docreader-editor.exe sample.docx` 開啟並顯示「共 5 段」|
| 雙擊 .docx | **仍由 Word 開啟**（Windows 11 預設程式保護，不允許安裝程式靜默搶預設）|
| 卸載 `/S` | 通過：安裝目錄與 ProgID 皆移除，`.docx` 之後仍由 Word 開啟 |
| 安裝檔大小 | 3.97 MB |

**結論**：安裝後的效果是「出现在開啟方式」，符合規格書「測試檔案關聯（開啟方式）」；
使用者要改成預設需自行到 Windows 設定選擇。這是 Windows 11 的限制，不是 bug。

## 三、Android：APK 簽章

- 測試階段用 `tools/dev-keystore.jks`（**不可用於正式發布**）
- 正式流程：`zipalign -p 4` → `apksigner sign` → 產生 `.sha256`
- **Avast 等防毒會攔截側載的自簽 APK**（未知來源掃描），
  需要在防毒的白名單加入 `tw.ykc.docreader.editor`，或暫時關閉應用程式掃描

## 四、發布腳本

`tools/Build-Release.ps1`（ASCII 註解）會：

1. `pnpm tauri build` → 複製 NSIS 安裝檔
2. `pnpm tauri android build --apk` → zipalign → apksigner → 複製 APK
3. 兩者都產生 `.sha256`

產物統一到 `M:\dev\releases\DocReader-Editor\<版本>\`。

## 五、Tauri updater

**已接好 plugin、UI 與端點**，原始碼託管在
`https://github.com/ykcnet/docreader-editor`（公開），
`plugins.updater.endpoints` 指向
`https://github.com/ykcnet/docreader-editor/releases/latest/download/latest.json`。

> 用 GitHub Releases 的 `releases/latest/download/...` 好處是**網址固定**：
> 每次發版只要把 `latest.json` 與安裝檔換成新版本，App 端不用改設定。
> 私有 repo 的資產需要登入，updater 抓不到，所以這個 repo 必須公開。

已完成：

| 項目 | 內容 |
|---|---|
| 金鑰 | `M:\dev\shared\secrets\docreader-updater.key`（私鑰，**不進 Git**）與 `.pub` |
| pubkey | 已寫入 `tauri.conf.json` 的 `plugins.updater.pubkey` |
| 前端 | 工具列「檢查更新」按鈕：`check()` → 有新版跳確認 → `downloadAndInstall()` |
| 權限 | `updater:default` |
| 端點 | GitHub Releases（`releases/latest/download/latest.json`）|
| 啟動檢查 | 啟動 3 秒後背景 `check()`；有新版只改按鈕（`有新版本`＋外框變色）並寫一則 log，不彈窗 |
| 版本顯示 | 狀態列右側常駐 `v0.1.1`，啟動時 log 記一則 `DocReader 0.1.1` |
| 平台限制 | Android／瀏覽器沒有 updater：按鈕自動隱藏、不自動檢查 |
| 實測 | **0.1.0 → 0.1.1 完整更新成功**（見下）|

### 第一次發版實測（2026-11-30）

| 步驟 | 結果 |
|---|---|
| 本機做出「0.1.0＋updater」安裝版並安裝 | 通過 |
| 按「檢查更新」 | 找到 0.1.1，確認後下載 GitHub 上的安裝檔 |
| 簽章驗證 | 通過（錯誤簽章會被拒，這次能安裝代表簽章正確）|
| 安裝與重啟 | 通過：`DisplayVersion=0.1.1`、exe `FileVersion=0.1.1` |

### 0.1.2：自動提示實測（2026-11-30）

0.1.1 的發布檔是在「版本顯示／自動檢查」之前打包的，因此另做一個含新程式的
0.1.1 本機版來驗證：

| 步驟 | 結果 |
|---|---|
| 啟動 3 秒後 | 按鈕變成「有新版本」、外框變橘（`win-170`）|
| 按下按鈕 | 檢查到 0.1.2、下載並安裝，App 自動重啟 |
| 重啟後 | `FileVersion=0.1.2`、按鈕回到「檢查更新」（`win-172`）|
| Android | 0.1.2 以同一把正式金鑰覆蓋安裝，`versionName=0.1.2`（`and-173`）|

> 這也確認「自動檢查只在啟動時做一次、不重複干擾」。

### Android 的更新提示（0.1.3）

Android 不能用 Tauri updater（APK 只能重新安裝），因此改為：

1. 啟動 3 秒後抓 `api.github.com/repos/ykcnet/docreader-editor/releases/latest`
2. 比對 `tag_name` 與 App 版本（`isNewerVersion`）
3. 有新版：按鈕變「有新版本」，點擊用 `opener` 外掛開瀏覽器下載 APK
4. 沒有新版：按鈕維持「檢查更新」，按下後 log 顯示`目前是最新版本（vX）`
5. APK 會一併附在 GitHub release（`DocReader_x.y.z_arm64-release.apk`）

實測（0.1.3）：Android 按「檢查更新」→ log `目前是最新版本（v0.1.3）`。
「有新版本」在 Android 上要等下一個版本才會實際出現（同樣的比對邏輯已在
Windows 驗過）。

### Android 橘框實測（0.1.4）

0.1.4 發布後，手機上已安裝的 0.1.3 一啟動就顯示橘框「有新版本」，
確認 Android 的版本比對與提示正常（`and-182-badge.png`）。
點擊會用系統瀏覽器開啟 APK 下載頁（Android 不允許背景安裝）。

> 注意：GitHub 上最早的 0.1.0 安裝檔是「加入 updater 之前」建的，裡面沒有
> 「檢查更新」按鈕；要測更新必須先裝有 updater 的版本。

### Android 正式簽章金鑰（2026-11-30）

| 項目 | 內容 |
|---|---|
| Keystore | `M:\dev\shared\secrets\docreader-release.jks`（**不進 Git**）|
| 密碼 | `M:\dev\shared\secrets\docreader-release-password.txt`（同資料夾，亦不進 Git）|
| Alias | `docreader` |
| 規格 | RSA 4096、有效 10,000 天 |
| SHA-256 | `07:EC:8F:3C:A7:A6:A8:07:5E:70:59:30:7A:8E:9B:F2:C4:16:2E:C5:31:0C:27:DE:08:93:B0:07:C3:4A:A7:8E` |

⚠️ 換金鑰後簽章不同，**已安裝的 dev-key 測試版必須先解除安裝**才能安裝新簽章版，
解除安裝會清掉 App 內的 PDF 標註（localStorage）。

Windows 安裝檔目前**未做 Authenticode 程式碼簽章**（沒有購買憑證），
SmartScreen 會顯示「未知發行者」；這與 updater 的 minisign 簽章無關。

發布更新時要做的事：

1. `bundle.createUpdaterArtifacts` 改成 `true`，並設定環境變數
   `TAURI_SIGNING_PRIVATE_KEY=<私鑰路徑>`（本金鑰無密碼）
2. 產出物旁會多一個 `.sig`，內容填進 `latest.json`：

```json
{
  "version": "0.1.1",
  "notes": "修正 PDF 高亮文字錨定",
  "pub_date": "2026-11-30T00:00:00Z",
  "platforms": {
    "windows-x86_64": {
      "signature": "<.sig 檔內容>",
      "url": "https://你的伺服器/DocReader_0.1.1_x64-setup.exe"
    }
  }
}
```

4. 把 `latest.json` 與安裝檔上傳到該 release（GitHub Releases 資產）

> 注意：`createUpdaterArtifacts: true` 後，**每次建置都需要簽章金鑰**，
> 所以目前保持關閉，只在正式發布時開啟。
> 若私鑰遺失，已安裝的版本將無法再接受更新。

### 發版流程（GitHub）

```powershell
# 1) 升版本（src-tauri/tauri.conf.json 的 version 與 Cargo.toml）
# 2) 開簽章並打包
$env:TAURI_SIGNING_PRIVATE_KEY = "M:\dev\shared\secrets\docreader-updater.key"
pnpm tauri build        # 產出 setup.exe 與 setup.exe.sig
# 3) 以 .sig 內容組 latest.json（url 指向本次 release 资产）
# 4) 建立 release 並上傳 setup.exe、latest.json
```

最新 `latest.json` 須含 `platforms.windows-x86_64.signature` 與 `.url`，
`url` 用該次 release 的資產網址（例如
`https://github.com/ykcnet/docreader-editor/releases/download/v0.1.1/DocReader_0.1.1_x64-setup.exe`）。

## 已知限制

- 安裝檔未在乾淨機器上實測（只確認產出與 NSIS 腳本含 `APP_ASSOCIATE`）
- 未做程式碼簽章（Windows SmartScreen 會提示未知發行者）
- APK 未上架、未做自動更新
