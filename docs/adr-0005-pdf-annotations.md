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
| 列表「改色」 | 螢光顏色循環 黃→綠→粉紅，立即重繪並儲存 |
| 列表「編輯」 | 螢光改錨定文字、備註改內容（共用同一個 modal）|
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

- Android 標註不會跟著 PDF 一起搬移（存在 App 內），換裝置或清除資料會遺失
  （可用「匯出／匯入」手動搬移，見下方「匯入」）
- 太斜的拖曳（非水平）仍只會取到部分行，屬正常行為

## 補充（2026-11-30）：文字錨定修好了

**現象**：拖曳建立高亮後，錨定文字永遠是空的，列表只顯示頁碼；
逐行高亮也退化成單一矩形。

**誤判過程**（值得記錄）：

1. 先懷疑文字層座標錯 → 量到 `span0=49,407 218x23`、`page=12,357 383x542`，
   位置其實完全正確
2. 改用 `caretRangeFromPoint` → 在 Android WebView 回傳 null
3. 改成原始 client 座標交集 → 仍然 0 個
4. 最後直接把「拖曳帶」與「最近 span」並排印出來：

```
page=12,357 383x542  drag=68,510-317,519  spans=33
nearestD=5  span=68,505 374x23 "English line for font fallback check."
```

**真正的根因**：判定用的是「交集面積 ÷ span 面積 > 35%」。
水平拖曳帶只有 9px 高，而字高 23px，
`(249/374) × (9/23) = 0.26` 剛好低於門檻 → 整行被丟掉。

**修法**：改成「分軸比例」——垂直重疊 ≥ 較矮者的 50%、水平重疊 ≥ span 寬度 20%。

**結果**：`1 段，37 字`，黃色區塊精準貼在該行，列表顯示
`English line for font fallback check.`

### 顏色、列表、匯出（同日稍早）

| 功能 | 結果 |
|---|---|
| 顏色選擇（黃／綠／粉紅）| 通過：綠色標註建立成功，計數更新（`and-88`）|
| 標註列表 | 通過：顯示頁碼與摘要，點擊可跳頁（`and-88`）|
| 匯出 JSON | 已實作（走 `saveAs` 對話框），未在裝置上逐步驗證 |

## 匯入（2026-11-30）

工具列的「匯入」讀取 `.json`（與匯出同格式），流程：

1. `gateway.openTextFile()` 開檔（桌面用 dialog 的 JSON 篩選、Android 走 SAF、瀏覽器用 `<input accept>`）
2. `parseAnnotationFile()` 逐筆驗證；壞掉的項目略過，最多收 5000 筆
3. `source` 與目前檔名不同時，先跳確認（座標是頁面比例，排版不同可能對不上）
4. **以 id 合併**：同 id 覆蓋、其餘保留，存回 sidecar／localStorage
5. 重繪受影響的頁面並更新計數

驗證（Android，`sample-3pages.pdf` 原有 13 個標註）：

| 動作 | 結果 |
|---|---|
| 首次匯入 `sample-3pages.pdf.annot.json` | `新增 2、覆蓋 0，目前共 15` |
| 畫面 | 第 1 頁出現匯入的綠色高亮，列表有「p1 匯入測試高亮」「p2 匯入的備註」 |
| 重複匯入同一檔 | 仍為 15 個（未重複新增）|
| 重啟 App 後重開 PDF | 仍為 15 個，高亮位置不變 |

證據：`and-129-import-result.png`、`and-135-persist.png`

> Android 小坑：`adb push` 的 JSON 在 SAF 選檔器裡可能不會出現在資料夾清單，
> 但用右上角搜尋就找得到；補一次 `content call … scan_file` 可讓它出現在清單。

## 單筆改色／改文字（2026-11-30）

標註列表每列右側多了按鈕：

- **改色**（只有螢光）：黃 → 綠 → 粉紅循環，立即重繪並寫回儲存
- **編輯**：螢光改「錨定文字」、備註改內容，共用同一個 `annot-modal`
  （標題分別為「編輯螢光文字」／「編輯備註」）

儲存流程與原本相同：`persistAnnotations()` → `repaintPage()` → `updateAnnotCount()`。
編輯時允許清空文字（螢光就變成沒有錨定），新增備註仍不允許空白。

實機驗證（`sample-3pages.pdf`，15 個標註）：

| 動作 | 結果 |
|---|---|
| 列表顯示按鈕 | 螢光列有「改色／編輯」，備註列只有「編輯」|
| 改色 | 綠色 → 粉紅，PDF 上的色塊同步變色（`and-137`）|
| 編輯螢光文字 | 標題「編輯螢光文字」、原文選取；改成 `EDITED_ANCHOR` 後列表更新（`and-140`）|
| 編輯備註 | 標題「編輯備註」、內容正確帶入（未變更，按取消）|
| 重啟 App | 文字與顏色都保留（`and-141`、`and-142`）|
