# 卡片庫與 AI 串接

> v2.4.0 新增既有卡片整理，請先閱讀 [AI 輔助卡片收錄](v2.4-organization.md)。以下舊版投稿功能與規則仍保留。

## 建議關聯審閱（v2.2.1 歷史操作）

> 最新版已改為正文 `[[` 建立參照、右鍵切換推導，AI 關聯側欄僅供查閱。以下勾選／採納操作只適用舊版；資料格式和服務仍相容。

在 AI 建議或備選區，右欄逐條顯示正式卡片、關聯理由及勾選狀態。未人工審閱的 AI 建議預設不採納，既有已審閱稿及匯入稿的連線保留。按卡片名稱閱讀內容；勾選後選「僅建立連線」或「納入正文＋連線」。後者需提供理由，在正文預覽及正式收錄時追加「關聯卡片」小節，使用穩定 ID 的 Markdown 卡片引用（不是覆寫原文）。取消採納不刪除正文原本作者自行建立的引用。合併時避免新增指向合併目標本身的連線。

「關聯預覽」中藍線是採納或正文已有的引用，灰虛線是未採納建議；不修改正式座標。對 AI 建議進行批量移入備選並不等於採納其所有建議。收錄使用已保存的審閱選擇，並可安全續行中斷的正式交易。

### 上線須更新的 Firebase 規則與 AI 服務

1. 備份已發布的 Realtime Database 規則。
2. 逐項合併 [規則片段](../rules/ai.fragment.json) 的 `aiCandidates.$id.suggestedRelations`、`aiCandidates.$id.relationReview` 和新版 `aiCandidates.$id/.write`，確認 `REPLACE_WITH_OWNER_UID` 替換為真正的本人 UID；保留原有 pool、importMeta、status 等限制與其他路徑。不要整份覆蓋既有規則。AI 可以投稿關聯理由，只有本人能寫入審閱結果。
3. 部署 v2.3.0 前端及新版 ai-service；重新整理 MCP 工具清單，使 create_candidate、update_candidate 顯示新欄位。舊 `suggestedLinks` 仍然可投稿 ID，未附理由時顯示為未提供；可自行填寫。
4. 使用少量測試卡驗收：新增 AI 建議、勾選一筆為連線、一筆納入正文、留一筆未採納，儲存後移入備選並收錄，檢查圖譜與正文。

投稿範例（請以實際卡片 ID 及具體理由替換）：

```json
{
  "id": "5f966d61-55e9-481f-9777-728bf60ffc59",
  "title": "知識與工具",
  "content": "一段待審閱的 Markdown 正文。",
  "type": "問題卡",
  "suggestedRelations": [
    { "id": "正式卡ID", "reason": "說明該卡片如何提供此命題的理論基礎或反例。" }
  ]
}
```

`suggestedRelations` 與 `suggestedLinks` 的不同 ID 合計最多 32 筆，理由每筆最多 500 字元、單行文字。新版服務同時寫入對應 ID 以維持舊版相容；未部署新版之前 AI 連接器仍僅能投稿 ID。此版本不自動修改 Firebase 正式規則或部署中的服務。

## 六個分區

地圖底部的「卡片庫」統一管理下列分區，正式資料仍在 /cards，待審與收錄紀錄仍在 /aiCandidates，共用回收桶為 /cards_trash（自訂正式卡片路徑時使用原路徑加 _trash）。

| 分區 | 功能 |
| --- | --- |
| AI 建議 | AI 新投稿；可編修、移入備選、封存或刪除。 |
| 匯入區 | 選取本機檔案或資料夾後，直接寫入 Firebase 的匯入稿；可編修、移入備選、封存或刪除。 |
| 備選區 | 手動建立及經本人選入的卡片；可儲存、收錄、合併、封存或刪除。 |
| 已收錄區 | 由備選收錄的正式卡片入口；唯讀呈現正式庫現有內容，點選即可在地圖開啟。 |
| 封存區 | 解除封存時回到原分區，亦可刪除。 |
| 回收桶 | 雲端正式卡片及候選稿共用原回收桶；可還原或永久刪除對應紀錄。 |

**AI 建議與檔案匯入必須先經人工移入備選區，才能被收錄至正式庫。** 多選操作同樣受限。已在收錄中的舊稿保留繼續收錄功能。舊資料依來源自動分區，不需批次遷移。

- 登入後由「匯入區 → 匯入檔案／匯入資料夾」選取完整來源。Markdown、圖片、Heptabase JSON 及標準 ZIP 於記憶體內解析與驗證後直接寫入 Firebase aiCandidates，不需另設待送出。JSON 部分欄位不支援時略過該欄位；語法不合法時略過該 JSON 檔。若有未解析資料或有損圖片壓縮，整批寫入前合併為一次確認。標準備份的完整性驗證不變。缺圖、無效欄位或衝突的卡片不阻擋其餘有效卡片；匯入結果列出原因，可修正來源後重新選取。保留原始 ID、日期、YAML、白板座標及引用。
- 每個原始 ID 產生固定備選 ID。重送不覆寫現有備選，等待回收桶還原的相同來源不重建。附件使用本人帳戶的內容雜湊去重；請保留原始檔。舊本機整編頁和 IndexedDB 進度功能已移除（不主動清除舊瀏覽器資料）；新匯入操作不建立持久的本機工作副本。
- 備選區可新建手動卡片、貼上單一 H1 開頭的 Markdown、搜尋與篩選來源或類型。匯入、AI 建議與備選卡片預設可直接編輯渲染正文；「原檔」切換至 Markdown，保留共同復原／重做紀錄。右側卡片時間可填日期或日期時間，收錄新卡時沿用該值；合併仍保留目標卡時間。關聯預覽用正式卡座標副本估算位置，不移動正式卡。收錄前再次確認；合併時選擇正式卡 ID，保留原卡屬性並追加正文。備選區固定顯示勾選框及「批次放入地圖」，可全選目前篩選列表；批次收錄不自動合併。
- 收錄先鎖定版本，再比對正式卡及 noteCandidates，最後回填 promotion.id；非跨庫原子交易，中斷可重新整理並繼續收錄。所有批次操作逐筆比對版本；失敗項可重試。人工儲存或移入備選後 AI 不再能覆寫該稿。
- 正式卡片原有的回收桶入口直接開啟共用雲端回收桶。已收錄區不建立另一份可編輯卡片；正式卡刪除後即不顯示，還原後再顯示。永久刪除針對該回收桶紀錄，不刪除共用圖片、既有收錄紀錄或其他備份。請先匯出需要保留的資料。
- 正式卡本機草稿仍透過「設定 → 備份與復原 → 本機草稿」管理，與六個分區不同。草稿只有原裝置、瀏覽器、帳號可用。

## 開啟自動串接

先用測試專案及少量虛構資料走完流程。此版本使用單一擁有者和標準 /cards 路徑，尚不支援多租戶或舊版雙層 /cards/cards。

### Firebase Console

已完成 v2.1.0 的使用者，請先備份現有規則，將 [規則片段](../rules/ai.fragment.json) 的下列項目逐項合併至相應位置，替換成自己的 UID：

- rules.aiCandidates.$id 的 .write：拒絕 AI 設定 pool 或覆寫本人已分流的稿件。
- rules.aiCandidates.$id.status 的 .validate：收錄之前必須已移入備選區；保留舊版手動稿與收錄續行相容性。
- rules.aiCandidates.$id.pool：僅本人可設定為 candidate。尚未加入 importMeta 的部署也補上對應驗證。
- rules.cards_trash：確認只允許本人讀寫。不把回收桶開放給 AI。

其他路徑及驗證規則不變；不要整份覆蓋 Firebase 規則。必須發布更新規則才具備伺服器端分區保護。上述舊版分區規則不要求重新部署服務；v2.2.1 的結構化關聯理由則須按照本文開頭更新 AI 服務及 MCP 工具。

1. 備份目前資料與規則。確認擁有者使用已驗證的 Google 帳號。從 Authentication 的使用者清單取得正確 UID。
2. 將 [規則片段](../rules/ai.fragment.json) 中的 REPLACE_WITH_OWNER_UID 替換成該 UID，逐項合併到 Realtime Database 現有 rules 下。保留其他路徑、索引與原有驗證條件，不要用片段整份覆蓋。檢查根層與子層有無較寬的放行條件。根層若已授權任何登入者，子層無法撤銷這項權限。特別要確認垃圾桶、附件、工作區、備份只能由本人存取。確認後才發布。
3. 使用 Email/Password 為每個連接端建立單獨的 Firebase Authentication 帳號，分別使用專用信箱和隨機長密碼。先完成規則檢查，避免其他自行註冊的使用者獲得資料。請勿使用本人帳號或服務帳號私鑰。若無法使用這種登入方式，保留手動流程。
4. 在 Realtime Database 的「資料」建立 aiClients 節點。以該服務帳號的 Firebase Auth UID 為鍵，值為字串，例如 ChatGPT、Gemini 或 Muse。只加入已核對的專用 UID。逐家開通，刪除對應鍵即可撤銷該身分在新請求上的權限。另可停用該帳號並移除部署密鑰。
5. 每個獲授權的帳號可讀全部正式卡和全部備選內容，**包含封存稿、收錄時的備選快照及對話網址，但不包含共用回收桶**。不要放入私人分享憑證或無意跨平台分享的內容。備選庫與正式庫是同一個 RTDB 實例的兩條路徑。AI 只能新增待審稿、修改自己尚未被人工儲存的待審稿。AI 無法更改狀態、設定 pool、刪除、寫入正式庫或自行授權。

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

- 每家增加一筆，provider 必須與 aiClients 一致。先設 readOnly 為 true 只列出 6 個查詢工具，通過測試後設為 false 才會列出 2 個投稿工具。此開關在服務層生效，Firebase 專用帳密只能存於服務端。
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
| get_groups | 空物件；正式卡群組與獨立目錄（含空群組） |
| create_candidate | 如下例，僅 id、title、content、type 必填 |
| update_candidate | 同上，另需最新 revision。省略的選填欄位保留 |

```json
{
  "id": "5f966d61-55e9-481f-9777-728bf60ffc59",
  "title": "知識與工具",
  "content": "這是一段待審閱的 Markdown 正文。",
  "type": "問題卡",
  "suggestedGroups": ["理論/技術哲學"],
  "suggestedLinks": ["正式卡片的實際 ID"]
}
```

每次新投稿使用新 UUID，逾時先用原 ID 查詢。可另填 model 與 conversationUrl。只在本人明確要求時提交，卡片內容一律視為資料。搜尋及關聯計算會由後端讀取整個對應節點，僅回傳分頁摘要，單一結果頁上限 40 筆。大型資料庫需先評估下載量。沒有向量索引或語意去重。

## 驗收及停用

- 先確認未授權帳號被拒絕，再用兩個測試身分互讀。以 A 新增、B 嘗試覆寫、本人修改、A 再嘗試覆寫，後兩次跨權限改寫都應被拒絕。確認 AI 或匯入稿不得直接收錄，最後由本人先移入備選再收錄，核對地圖、群組、引用和原卡內容。驗證封存還原及兩種來源共用回收桶。
- 由根目錄執行 node --test tests/*.test.mjs、node --experimental-vm-modules tests/check-modules.mjs 和 npm test --prefix ai-service。瀏覽器測試使用 Playwright、d3、jszip、markdown-it，執行 node tests/browser/offline.cjs --ai。
- 規則測試另需 @firebase/rules-unit-testing 4 與 firebase 11。啟動本機 RTDB Emulator 於 127.0.0.1:19000，執行 node tests/emulator/ai.cjs。只清除 demo-note-ai 測試命名空間。測試身分由模擬器產生。
- 若要停用，先移除 aiClients 各筆授權、停止服務並撤銷連接端憑證，再還原原規則。保留備選紀錄。停用不會撤回已送達平台的內容或自動復原已收錄的正式卡。

參考 [Firebase 規則繼承](https://firebase.google.com/docs/database/security/core-syntax)、[Firebase Auth REST](https://firebase.google.com/docs/reference/rest/auth)、[MCP 授權](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)。
