# ADR-0005 PDF 標註：螢光筆與備註（sidecar）

- 日期：2026-11-29
- 狀態：**已實作，Android 實機驗證通過**；桌面 sidecar 待驗

## 決策一：資料獨立存放，不改原檔

標註存成獨立的 JSON，**絕不寫入 PDF**，維持「不破壞原檔」原則。

| 環境 | 存放位置 |
|---|---|
| 桌面（Tauri） | PDF 旁的 `<檔名>.pdf.annot.json`（sidecar） |
| Android | `localStorage`（以「檔名 + 大小 + 前 64KB hash」為 key） |
| 瀏覽器 | `localStorage` |

**為什麼 Android 不用 sidecar**：SAF 只給單一文件的讀寫授權，
無法由 `content://` URI 推導同層路徑；要建立同層檔案需額外的目錄授權
（`ACTION_OPEN_DOCUMENT_TREE`）或自訂 Kotlin 的 `DocumentsContract.createDocument`，
複雜度與風險都高。權衡後行動端先用 `localStorage`，可攜性不足但零權限問題。

桌面端若 sidecar 寫入失敗（例如 fs scope 限制），會自動退回 `localStorage`，
不會讓使用者白做。

## 決策二：螢光筆用「拖曳框選」，不用系統文字選取

原本設計是選取文字後彈出「螢光筆」按鈕，但實測 Android WebView 的長按文字選取
不穩定（`adb input swipe` 長按無法觸發選取把手），也容易與捲動手勢衝突。

改成：按下「螢光」→ 在頁面上拖曳出矩形 → 放開即建立標註。

- 拖曳期間以 `touch-action: none` 暫時停用捲動，避免 `pointercancel`
- 放開後從文字層取出被矩形覆蓋的 span 文字（覆蓋率 > 35%）作為錨定摘要
- 矩形與位置一律以 0–1 比例儲存，縮放後仍正確

## 決策三：錨定資訊

```json
{ "page": 1, "rects": [{ "x": 0.1, "y": 0.6, "w": 0.5, "h": 0.02 }],
  "text": "被標註的文字", "color": "yellow" }
```

- `page`：頁碼
- `rects` / `x,y`：相對頁面的比例座標（縮放無關）
- `text`：被框住的文字，供日後「檔案換版本仍能重新定位」使用

## 互動

| 操作 | 行為 |
|---|---|
| 螢光 → 拖曳 | 建立黃色螢光標註 |
| 備註 → 點頁面 | 彈出輸入框，儲存後在該位置留下便利貼圖示 |
| 點螢光標註 | 詢問後刪除 |
| 點備註圖示 | 開啟編輯框（可修改或刪除） |
| 切換檔案 / 縮放 | 標註依頁碼與比例重新繪製 |

## 驗證（Android 實機）

| 項目 | 結果 |
|---|---|
| 備註：建立 | 通過（`and-46-note-modal.png` → `and-47-note-added.png`）|
| 備註：重啟後仍在 | 通過（重開 App 顯示「1 個標註」與便利貼）|
| 螢光：拖曳建立 | 通過（`and-51-highlight2.png`，黃底覆蓋該行）|
| 計數顯示 | 通過（2 個標註）|
| 儲存 | 通過（log：標註已存在本機（2 個））|

## 驗證（Windows 桌面 sidecar）

以命令列參數直接開檔並執行自我測試（`--annot-selftest`），走的是正式流程
`contextFor → saveAnnotations → loadAnnotations`：

| 項目 | 結果 |
|---|---|
| 寫入目標 | `target=sidecar`（不是退回 localStorage）|
| 檔案位置 | `<PDF 路徑>.annot.json`（與 PDF 同層）|
| 檔案內容 | 379 bytes，`version/source/annotations` 結構正確 |
| 讀回 | `read=1`；重新啟動 App 後 UI 顯示「1 個標註」|
| fs scope | 放寬後（`allow: [{path:"**"}]`）可寫入任意文件旁 |

證據：`docs/evidence/sidecar-test.pdf.annot.json`

## 已知限制

- **Android 標註不會跟著 PDF 一起搬移**（存在 App 內），換裝置或清除資料會遺失
- 螢光只支援矩形，不會沿文字行折行；多行需分次框選
- 沒有標註列表／匯出功能
- 尚不支援顏色選擇（固定黃色，資料模型已預留 `color`）
- **Windows 高 DPI 環境**：WebView2 回報 `dpr=2.56`，但視窗只有約 1.29 倍實際像素，
  導致右側控制項（縮放、螢光、備註）被裁到畫面外。DOM 量測正常
  （`vw=860`、`ctl=860`，與瀏覽器一致），屬 WebView2 縮放與視窗尺寸不一致的環境問題，
  尚未解決
