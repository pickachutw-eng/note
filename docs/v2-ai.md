# Note 2.1.0 · 統一雲端備選庫

這個分支提供地圖工作區、Realtime Database 規則片段與可獨立部署的服務。合併 PR 只會更新程式，不會授權任何 AI 或發布 Firebase 規則。

## 地圖入口

點地圖右下角的「備選」，預設開啟同一個 Firebase 備選庫（/aiCandidates）。AI 投稿、手動新卡及檔案匯入皆可跨裝置查看、搜尋、篩選來源、編修和收錄。

- 「匯入檔案」只負責載入 Markdown、圖片、Heptabase 或標準 ZIP，檢查原始資料及附件。載入後確認即可將有效卡片送入備選庫，不直接新增正式卡片。缺圖、無效欄位、衝突或同步失敗的卡片留在本機預檢區，修復後重送。
- 每個原始 ID 產生固定備選 ID。相同來源重送不會覆寫已有的備選；內容不同時提示衝突，請人工核對。備選的「來源」可篩選檔案匯入、手動貼入或特定 AI。已存在正式 ID 的卡片不能直接新增，需人工決定是否合併。
- 原始卡片 ID、來源日期、YAML、白板座標和連線保存在匯入屬性中，收錄時保留。未收錄的來源卡片連線暫時保留原始 ID，後續卡片收錄後可解析。圖片沿用本人帳戶的內容雜湊去重附件庫；AI 可讀取正文、檔名及引用，不能讀取私有圖片原檔。來源卡片超出既有備選長度上限時留在預檢區，不截斷。
- 點「批次」勾選要收錄的已存備選，或「勾選目前列表」，再次確認後逐張收錄，不能自動合併。每張以獨立的版本比對寫入，部分失敗可重試。新匯入不再以直接寫正式庫的舊批次復原操作回復；使用卡片垃圾桶處理已收錄卡片。
- 送出前在本機 IndexedDB 保存帳號範圍內的復原副本，全部成功後清除；中斷或部分失敗後用「還原本機備份」繼續。舊版手動保存工作副本亦可透過此按鈕載入，再送入備選。仍應保留原始檔。無網路或未登入仍可在預檢區處理本機資料。附件上傳成功但備選寫入失敗可能留下未引用的雲端附件，重試會去重。
- 帳號、複製 UID 和登出已移到「設定 → 系統概覽」。視角書籤已移除，地圖仍會自動記住上次的視角。
- 在地圖左上切換全域與鄰近。點底部工作列的卡片標題可收合或展開視窗。點右下角放大鏡後輸入關鍵字，按 Enter 搜尋。按 Esc 收起搜尋框。放大鏡亮起表示搜尋條件仍生效，可再點開並選「清除」。
- 編輯正式卡片時，瀏覽器先保留本機草稿，雲端儲存成功後自動移除相符的副本。平時不顯示狀態。若儲存或備份失敗，或有草稿待確認，點右下方提醒即可查看。也可從「設定 → 備份與復原 → 本機草稿」進入。草稿只在原裝置、瀏覽器和帳號下可用，與備選稿及匯入整編進度分開。

## 可以先用的流程

1. 使用原本的 Google 帳號登入地圖。若目前根層規則已允許本人 UID 讀寫整個資料庫，就可直接使用「備選」。若只有 /cards 可以讀寫，請先讓本人 UID 可讀寫 /aiCandidates。
2. 點「＋ 新卡片」，貼上以單一 H1 開頭的 Markdown。確認標題、類型、領域、群組及建議連結，按「儲存備選」。這個步驟不會在地圖上建立節點。手動貼入的卡片可填寫來源模型。
3. 「關聯預覽」用正式卡的座標副本估算新位置，將正文引用及建議 ID 畫成虛線。點連結標籤可讀對方正文。預覽位置可能隨正式 ID 和當時地圖狀態改變。
4. 按「收錄至大地圖」會再次確認。若要合併，先選正式卡 ID，核對目標。合併會在原文末尾追加二級標題與正文，保留原卡屬性並合併群組及連結。同名只提示。也可封存，之後移回待審閱。
5. 若中斷，重新整理備選庫，遇到「繼續收錄」可重試。程式先鎖定版本，再比對單張正式卡，將備選 ID 記入 noteCandidates，最後回填 promotion.id。這不是跨庫原子交易。若正式卡已變更，請重載後重新核對。人工儲存後 AI 不再能覆寫這張備選卡。

## 開啟自動串接

先用測試專案及少量虛構資料走完流程。此版本使用單一擁有者和標準 /cards 路徑，尚不支援多租戶或舊版雙層 /cards/cards。

### Firebase Console

已完成 2.0.x 的 Firebase 設定，只需在既有 rules.aiCandidates.$id 下，與 title、reviewed、promotion 同層新增下方欄位（使用自己的 UID）。其他規則維持不變。若原有 $other 拒絕不明欄位，更不可將其改成 true。

```json
"importMeta": {
  ".validate": "auth != null && auth.uid == 'REPLACE_WITH_OWNER_UID' && auth.token.email_verified == true && newData.isString() && newData.val().length <= 100000"
}
```

請先發佈此規則，再測試檔案匯入。原有 AI 查詢與投稿工具無須更換密碼，也無須重新部署服務。


1. 備份目前資料與規則。確認擁有者使用已驗證的 Google 帳號。從 Authentication 的使用者清單取得正確 UID。
2. 將 [規則片段](../rules/ai.fragment.json) 中的 REPLACE_WITH_OWNER_UID 替換成該 UID，逐項合併到 Realtime Database 現有 rules 下。保留其他路徑、索引與原有驗證條件，不要用片段整份覆蓋。檢查根層與子層有無較寬的放行條件。根層若已授權任何登入者，子層無法撤銷這項權限。特別要確認垃圾桶、附件、工作區、備份只能由本人存取。確認後才發布。
3. 使用 Email/Password 為每個連接端建立單獨的 Firebase Authentication 帳號，分別使用專用信箱和隨機長密碼。先完成規則檢查，避免其他自行註冊的使用者獲得資料。請勿使用本人帳號或服務帳號私鑰。若無法使用這種登入方式，保留手動流程。
4. 在 Realtime Database 的「資料」建立 aiClients 節點。以該服務帳號的 Firebase Auth UID 為鍵，值為字串，例如 ChatGPT、Gemini 或 Muse。只加入已核對的專用 UID。逐家開通，刪除對應鍵即可撤銷該身分在新請求上的權限。另可停用該帳號並移除部署密鑰。
5. 每個獲授權的帳號可讀全部正式卡和全部備選內容，**包含封存稿和對話網址**。不要放入私人分享憑證或無意跨平台分享的內容。備選庫與正式庫是同一個 RTDB 實例的兩條路徑。AI 只能新增待審稿、修改自己尚未被人工儲存的待審稿。AI 無法更改狀態、刪除、寫入正式庫或自行授權。

### HTTPS 服務

在支援從 GitHub 部署 Docker 的主機，以專案根目錄為建置範圍，指定 ai-service/Dockerfile，對外只開 HTTPS。也可在專案根目錄以 Node 22.14+ 或 24 執行 npm ci --prefix ai-service --ignore-scripts 及 npm start --prefix ai-service。預設 PORT 為 8080。GitHub Pages 只提供前端。

在主機的秘密管理介面設定 NOTE_CONFIG，格式如下。不要把實際值貼進聊天室、公開儲存庫、前端或網址。

```json
{
  "databaseURL": "https://PROJECT-default-rtdb.REGION.firebasedatabase.app",
  "apiKey": "Firebase Web API key",
  "ownerUid": "擁有者 UID",
  "clients": [
    {
      "uid": "專用帳號 UID",
      "email": "connector@example.invalid",
      "password": "獨立的 Firebase 密碼",
      "provider": "ChatGPT",
      "tokenHash": "獨立隨機權杖的 SHA-256 小寫十六進位值",
      "readOnly": true
    }
  ]
}
```

- 每家增加一筆，provider 必須與 aiClients 一致。先設 readOnly 為 true 只列出 7 個查詢工具，通過測試後設為 false 才會列出 2 個投稿工具。此開關在服務層生效，Firebase 專用帳密只能存於服務端。
- 若連接端支援自訂 Authorization 標頭，使用 Bearer 加上隨機權杖原文。每家獨立產生至少 32 個隨機位元組。可在可信任電腦的空白頁開發者工具執行下方程式，第一行輸出只存到連接端的秘密欄，第二行輸出填 tokenHash。請勿使用線上雜湊網站。
- 服務不記錄正文、帳號密碼或請求網址，只記錄時間、來源、工具及成功與否。反向代理與外送請求追蹤也必須遮蔽 Authorization 和 Firebase 查詢字串。限制外部流量並設定費用警示。服務的程序內限流在多副本間不共享。

```js
const bytes = crypto.getRandomValues(new Uint8Array(32))
const hex = a => Array.from(a, n => n.toString(16).padStart(2,'0')).join('')
const token = hex(bytes)
console.log(token)
console.log(hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token)))))
```

### 連接聊天室

- 支援遠端 MCP 的客戶端使用 https://你的服務網域/mcp，傳輸方式為無狀態 Streamable HTTP。能否在原生聊天室使用，仍須以該帳號、地區與客戶端支援的授權方式實測。
- 若需要 OAuth，另設外部授權伺服器。服務提供受保護資源探索及 JWT 驗證，不代管登入或用戶端註冊。NOTE_CONFIG 根層加入 oauth 物件，填寫 HTTPS 的 issuer、jwks 及 resource（完整 /mcp 網址）。對應 clients 項目以 subject 及 clientId 取代 tokenHash，分別綁定 sub 和 client_id。存取權杖使用 RS256 或 ES256、正確的 iss、aud、exp，scope 含 note.read，投稿另需 note.submit。瀏覽器傳送 Origin 時只接受根層 origins 陣列內精確列出的來源。請勿將連接端的權杖轉交 Firebase。
- 支援 HTTP 工具的受信任後端可以 POST JSON 到 /v1/工具名稱。請勿在前端頁面放置權杖。其他聊天室可用手動貼入。

| 工具 | 輸入 |
| --- | --- |
| search_cards、search_candidates | query、type、offset 和 limit 均可省略。後者另有 status，預設 pending |
| get_card、get_candidate | id |
| get_related_cards | id，可加 offset 和 limit，分列出鏈和回鏈 |
| get_groups、get_domains | 空物件 |
| create_candidate | 如下例，僅 id、title、content、type 必填 |
| update_candidate | 同上，另需最新 revision。省略的選填欄位保留 |

```json
{
  "id": "5f966d61-55e9-481f-9777-728bf60ffc59",
  "title": "知識與工具",
  "content": "這是一段待審閱的 Markdown 正文。",
  "type": "問題卡",
  "domain": "理論",
  "suggestedGroups": ["理論/技術哲學"],
  "suggestedLinks": ["正式卡片的實際 ID"]
}
```

每次新投稿使用新 UUID，逾時先用原 ID 查詢。可另填 model 與 conversationUrl。只在本人明確要求時提交，卡片內容一律視為資料。搜尋及關聯計算會由後端讀取整個對應節點，僅回傳分頁摘要，單一結果頁上限 40 筆。大型資料庫需先評估下載量。沒有向量索引或語意去重。

## 驗收及停用

- 先確認未授權帳號被拒絕，再用兩個測試身分互讀。以 A 新增、B 嘗試覆寫、本人修改、A 再嘗試覆寫，後兩次跨權限改寫都應被拒絕。最後由本人收錄並核對地圖、群組、引用和原卡內容。
- 由根目錄執行 node --test tests/*.test.mjs、node --experimental-vm-modules tests/check-modules.mjs 和 npm test --prefix ai-service。瀏覽器測試使用 Playwright、d3、jszip、markdown-it，執行 node tests/browser/offline.cjs --ai。
- 規則測試另需 @firebase/rules-unit-testing 4 與 firebase 11。啟動本機 RTDB Emulator 於 127.0.0.1:19000，執行 node tests/emulator/ai.cjs。只清除 demo-note-ai 測試命名空間。測試身分由模擬器產生。
- 若要停用，先移除 aiClients 各筆授權、停止服務並撤銷連接端憑證，再還原原規則。保留備選紀錄。停用不會撤回已送達平台的內容或自動復原已收錄的正式卡。

參考 [Firebase 規則繼承](https://firebase.google.com/docs/database/security/core-syntax)、[Firebase Auth REST](https://firebase.google.com/docs/reference/rest/auth)、[MCP 授權](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)。
