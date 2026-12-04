# skills audit 腳本開發規格

Dec 4, 2026 · @Tim Lin

## 目標與背景

要做一支 `skills-audit` 腳本，一次列出 global 與 project 已安裝 skills 在 skills.sh 上的風險等級，平常就能盤點。

現在的 `skills` CLI 沒有這個功能。只有 `add`、`update`、`use` 三個指令會查審計資料，而且只在安裝、更新或啟動前查：

- `skills list` / `ls`（含 `-g`）：只列名稱、來源、agents、lock 比對狀態，不查風險。
- `skills check`：只查有沒有新版本、本機檔案有沒有被改。
- `skills add <repo> --list`：在呼叫審計 API 前就結束。
- `skills update -g` / `-p`：只檢查「有新版本」的 skill，已是最新版的不會被查。
- `--bypass-audit`：只能關掉檢查，不能開啟。

## skills.sh 的風險等級怎麼來

風險等級不是 CLI 算的，而是 skills.sh 彙整三家廠商各自的審計結果。三家判斷方式不同，結論常常不一致。

| 廠商 | CLI 內部 key | 顯示內容 | 判斷方式 |
| --- | --- | --- | --- |
| Gen Agent Trust Hub | `ath` | 風險等級 + Pass/Warn/Fail | AI 分析，附類別標籤，例如 `PROMPT_INJECTION`、`CREDENTIALS_UNSAFE`、`EXTERNAL_DOWNLOADS`、`COMMAND_EXECUTION`、`REMOTE_CODE_EXECUTION`；較會看情境，例如原廠官方套件可能判為 SAFE |
| Socket | `socket` | 警報數（alerts） | 只回傳警報數量，沒有公開的分級規則 |
| Snyk | `snyk` | 風險等級 + issue code | agent-scan 引擎：多個 LLM 判斷器加上確定性規則，分析 SKILL.md 文字與可執行程式碼，另外找 toxic flows |

Snyk 每種 issue 有固定嚴重度（摘自 agent-scan v0.5.x 文件），每個發現另附 0 到 1 的分數：

| 嚴重度 | 代碼 | 意思 |
| --- | --- | --- |
| Critical | E004 / E005 / E006 | prompt injection、可疑下載 URL、惡意程式碼樣式 |
| High | W007 / W008 | 要求 agent 原樣輸出密鑰、內容裡寫死密鑰 |
| High（skills.sh 有時顯示 Medium） | W012 | 執行時從外部 URL 抓指令或程式碼 |
| Medium | W009 / W011 / W013 / W021 | 直接動用金流、讀取不可信第三方內容、修改系統服務、隱藏 Unicode 字元 |
| Low | W014 | 缺少 SKILL.md |

從 skills.sh 頁面歸納，一個 skill 的整體等級大致等於最嚴重那一項發現。這是觀察結果，官方沒有明文寫。

## CLI 原始碼中的審計邏輯

腳本要照抄 `src/security/audit.ts` 的行為，結果才會跟 `skills add` 顯示的一致（已對照 `vercel-labs/skills` commit `48b26c6`，版本 1.10.0，2026-12-03）。

**API 端點（沒有公開文件，可能變動）**

| 用途 | 端點 | 回傳 |
| --- | --- | --- |
| 批次查摘要 | `GET https://www.skills.sh/tele/audit?source=<owner/repo>&skills=<a,b,c>` | 以請求的 slug 為 key（區分大小寫），內含 `ath`、`socket`、`snyk` 三個物件；沒有資料的 slug 是 `{}`，repo 不存在也一樣回 200。缺參數回 400 |
| 查單一 skill 細節 | `GET https://skills.sh/api/v1/skills/audit/<encodeURIComponent(owner/repo)>/<encodeURIComponent(skill)>` | `{ id, source, slug, audits: [{ provider, slug, status, summary, auditedAt, riskLevel?, categories? }] }`；查無資料回 404 |

批次 API 每家廠商的物件（`PartnerAudit`）欄位：

| 廠商 | 欄位 |
| --- | --- |
| `ath` | `risk`、`analyzedAt` |
| `socket` | `risk`、`alerts`、`score`、`analyzedAt`（`risk` 可能是 `critical`，一樣算進 flagged） |
| `snyk` | `risk`、`analyzedAt` |

`risk` 是 `safe | low | medium | high | critical | unknown`。批次 API 不會有 `status` 與 `categories`。

細節 API 的 `audits[]`：

- `slug` 是 `agent-trust-hub`、`socket`、`snyk`；另有 `runlayer`、`zeroleaks` 等，CLI 忽略
- `status` 是 `pass | warn | fail`
- `riskLevel` 是大寫（`SAFE`、`MEDIUM`、`CRITICAL`、`NONE`），CLI 轉成小寫；Socket 沒有 `riskLevel`
- `categories` 只有 Gen 有
- CLI 只對 flagged 的 skill 查細節，並把結果合併進三家廠商的物件；細節失敗時保留批次資料

**flagged 判斷**：任一家符合以下任一條件就算被標記。

- `status` 是 `warn` 或 `fail`
- `alerts > 0`
- `risk` 是 `medium`、`high`、`critical`

**其他行為**

- skill slug 用 `renamedFrom ?? name`，`name` 是 SKILL.md frontmatter 的名稱，不一定等於目錄名。用錯 slug 可能查到過期資料，而不是 `{}`。
- 公開判斷：不帶認證打 `https://api.github.com/repos/<owner>/<repo>`，只有 `private === false` 才查；404、403（額度）、網路錯誤都略過。只有 `sourceType` 為 `github`（github.com）才查，SSH 網址與 GitHub Enterprise 是 `git` 類型，不查。
- `DISABLE_TELEMETRY` 或 `DO_NOT_TRACK` 只要是非空值，而且不是 `0` 或 `false`（忽略大小寫與前後空白），就會關掉審計請求。
- 逾時 3 秒（批次與每個細節請求各自計時），失敗就略過（fail-open），只警告不阻擋。同時請求數 4。
- 審查連結格式：`https://skills.sh/<owner>/<repo>/<skill>/security/<agent-trust-hub|socket|snyk>`，每段都經過 `encodeURIComponent`。

**CLI 的顯示方式**

| 欄位 | 值 | 顯示 |
| --- | --- | --- |
| Gen、Snyk | `critical` | `Critical Risk`（粗體紅） |
| Gen、Snyk | `high` | `High Risk`（紅） |
| Gen、Snyk | `medium` | `Med Risk`（黃） |
| Gen、Snyk | `low` | `Low Risk`（綠） |
| Gen、Snyk | `safe` | `Safe`（綠） |
| Gen、Snyk | 其他或缺值 | `--`（暗色） |
| Socket | `N > 0` | `N alert(s)`（紅） |
| Socket | `0` | `0 alerts`（綠） |

- finding 標籤是 `STATUS · SEVERITY`，兩者相同或嚴重度未知時只顯示 `STATUS`；類別的 `_` 換成空白。
- 缺 `summary` 時填 `"N alerts reported."` 或 `"Medium risk reported."`；缺 `status` 時視為 `warn`。

`skills add --json` 的 `security`（`buildJsonSecurity`）格式：

```
{ gen?, socket?: "N alerts", snyk?, flagged, findings?: [{ provider, status, severity, summary, categories?, reviewUrl }], details?: "https://skills.sh/owner/repo" }
```

沒有資料時 `security` 是 `null`。

## 腳本需求

用 Node.js（TypeScript，ESM）實作，`tsc` 編譯到 `dist/`，`bin` 名稱 `skills-audit`，`engines.node >=22.20`。macOS、Linux、Windows 都支援，不依賴任何 shell 指令。執行時唯一的相依套件是 `skills@^1`。已安裝清單改用它的公開 API `listSkills`，不執行 `npx skills list --json`（見 [ADR 0001](adr/0001-use-skills-listskills-api.md)）。術語見 [GLOSSARY.md](../GLOSSARY.md)。

**模組**

| 檔案 | 職責 |
| --- | --- |
| `src/main.ts` | 執行進入點，接上真實的依賴（`listSkills`、`fetch`、`gh auth token`） |
| `src/cli.ts` | 解析參數（`node:util` 的 `parseArgs`）、決定 exit code；所有外部依賴由參數注入 |
| `src/audit.ts` | 編排流程：依 repo 確認公開、批次查詢、套用門檻 |
| `src/inventory.ts` | 取得已安裝清單、合併、去重複、分類未審計原因 |
| `src/github.ts` | 確認 repo 是否公開 |
| `src/skills-sh.ts` | 唯一呼叫 skills.sh 的模組，包含端點與回應正規化 |
| `src/assess.ts` | flagged 判斷與整體等級 |
| `src/render.ts` | 表格與 JSON 輸出 |
| `src/util.ts` | 並行上限、清除 terminal escape（防 CWE-150）、錯誤描述 |

**流程**

1. 呼叫 `listSkills({ cwd: <project 目錄>, scope })` 取得已安裝 skill。project 目錄只看指定的那一個，不往上層找。
2. 以「`source` + 審計 slug（`renamedFrom ?? name`）」當身分去重複，同一個 skill 合併多個 scope。
3. 篩出 `lock.sourceType` 為 `github` 的項目；其他標為未審計，原因是 `untracked` 或 `non-github`。
4. 確認 repo 是公開的：打 `https://api.github.com/repos/<owner>/<repo>`。token 依序取自 `GH_TOKEN`、`GITHUB_TOKEN`、`gh auth token`，都沒有就不帶認證，而且 token 只送到 `api.github.com`。只有 `private === false` 才繼續；404 或 `private: true` 標為 `private-or-missing`，403 或網路錯誤標為 `visibility-unknown`。
5. 每個 repo 發一次批次請求 `/tele/audit`，同時請求數 4。回 `{}` 的 skill 標為 `no-audit-data`，請求失敗的標為 `api-error`。
6. 依 flagged 規則判斷；被標記的 skill 再呼叫細節 API，合併方式照抄 CLI（見上一節）。
7. 計算整體等級，輸出結果並設定 exit code。

`missing` 狀態的 skill 照樣審計，Skill 欄加註 `(missing)`。合併後的 `status` 取各 scope 中最值得注意的一個：`missing` > `modified` > `untracked` > `tracked`。Skill 欄列出所有安裝名稱，例如 `my-triage, triage (triage)`。untracked 的 skill 沒有來源可識別，不會合併。

**整體等級**：取以下各項中最高的一個：

- `ath`、`socket`、`snyk` 三家的 `risk`（`unknown` 和缺值不算）
- Socket `alerts > 0`：視為 `medium`
- `status` 是 `warn`：視為 `medium`；是 `fail`：視為 `high`

**未審計原因**

| 代碼 | 情況 |
| --- | --- |
| `untracked` | lock 裡沒有來源 |
| `non-github` | 非 GitHub 來源，附上實際的 `sourceType` |
| `private-or-missing` | GitHub 回 404，或 `private: true` |
| `visibility-unknown` | GitHub 回 403（額度用完）或網路錯誤 |
| `no-audit-data` | skills.sh 回 `{}` |
| `api-error` | skills.sh 逾時或回非 200 |

未審計的 skill 不會觸發門檻（fail-open）。「所有請求都失敗」是指：至少有一個 GitHub repo 要查，而且每個 repo 的結果都是 `visibility-unknown` 或 `api-error`。GitHub 也算在內，所以斷網時不會因為什麼都沒送出而 exit 0。

**選項**

| 選項 | 說明 | 預設 |
| --- | --- | --- |
| `-g, --global` | 只查 global；跟 `-p` 一起用等於兩者都查 | 兩者都查 |
| `-p, --project` | 只查 project | 兩者都查 |
| `-C, --project-dir <path>` | project 範圍要查的目錄；跟只查 global 的 `-g` 一起用時 exit 2 | 目前目錄 |
| `--json` | 輸出 JSON（格式見下方） | 關 |
| `--fail-on <level>` | 任一 skill 達到此門檻就 exit 1：`low`、`medium`、`high`、`critical`、`flagged`、`none`（永不觸發） | `flagged` |
| `--no-details` | 不呼叫細節 API | 開 |
| `--timeout <ms>` | 每次請求的逾時，GitHub、批次、細節都適用 | 10000 |

**輸出**

- 輸出文字用英文，跟 skills CLI 一致，也方便之後發佈到 npm。
- 開頭印出 `project: <絕對路徑>`；project 範圍沒有 skill 時提示 `No project skills in this directory.`。
- 最後一行是摘要：skill 總數、已審計、flagged、未審計，以及是否達到門檻。
- 表格欄位：Skill、Scope、Source、Gen、Socket、Snyk、Flagged；顯示文字與配色照抄 CLI。用 `node:util` 的 `styleText` 上色，非 TTY 或設定 `NO_COLOR` 時不上色。
- 有改名時 Skill 欄顯示 `my-pdf (pdf)`；同時裝在 global 和 project 時 Scope 欄寫 `global, project`。
- 表格下方列出被標記 skill 的 findings：廠商、狀態與等級、類別、摘要、審查連結。
- 最後列出未審計的 skill 與原因。

`--json` 的格式如下，其中 `security` 完全照抄 `skills add --json`：

```json
{ "projectDir": "/abs/path", "failOn": "flagged", "thresholdReached": true,
  "skills": [ { "name", "auditSlug", "source", "scopes": ["global","project"],
                "status", "level", "security": <CLI 格式>, "unaudited": null | {"reason","detail"} } ] }
```

**Exit code**

| 代碼 | 意思 |
| --- | --- |
| 0 | 沒有達到 `--fail-on` 門檻 |
| 1 | 有 skill 達到門檻 |
| 2 | 執行錯誤：`listSkills` 失敗、project 目錄不存在、`-g` 與 `-C` 衝突、`DO_NOT_TRACK` / `DISABLE_TELEMETRY` 已關閉審計（訊息會說明怎麼只對這次執行解除），或所有 skills.sh 請求都失敗 |

**測試**

- 用 `node:test`，直接跑 `.ts` 測試檔
- `listSkills` 與 `fetch` 透過參數注入假的版本
- skills.sh 的 fixture 只用公開 repo 的真實回應；安裝清單用假資料

**發佈**：現階段不發佈到 npm，本機用 `npm link` 安裝。之後會以 `skills-audit`（MIT）發佈，方便用 `npx` 執行。

## 實作起點

`listSkills()` 回傳的 `InstalledSkillInfo`（取自 `src/api/types.ts`，跟 `list --json` 的欄位相同）：

| 欄位 | 用途 |
| --- | --- |
| `name` | 安裝後的名稱，也就是 SKILL.md frontmatter 的 `name` |
| `renamedFrom` | 用 `--rename` 前的原始名稱，查審計時優先用它 |
| `scope` | `global` 或 `project` |
| `path` | skill 目錄；`missing` 時是預期的目錄 |
| `agents` | 安裝到哪些 agent（顯示名稱）；`missing` 時是空陣列 |
| `source` | lock 裡的來源，GitHub 一律是 `owner/repo`；untracked 時沒有這個欄位 |
| `lock.sourceType` | `github`、`gitlab`、`git`、`local`、`well-known`、`download`、`node_modules` |
| `status` | `tracked`、`modified`、`untracked`、`missing` |

下面是對話中寫的 bash + jq 雛形，只做到流程的部分步驟，留作行為參考：

```bash
#!/usr/bin/env bash
# 用法：./audit-installed.sh      （project）
#       ./audit-installed.sh -g   （global）
set -euo pipefail
npx -y skills list "$@" --json |
jq -r '[.[] | select(.sourceType=="github" and .source!=null)]
       | group_by(.source)[]
       | "\(.[0].source)\t\(map(.renamedFrom // .name) | unique | join(","))"' |
while IFS=$'\t' read -r src skills; do
  echo "== $src"
  curl -sG "https://www.skills.sh/tele/audit" \
       --data-urlencode "source=$src" --data-urlencode "skills=$skills" |
  jq -r 'to_entries[] | "\(.key)\tGen=\(.value.ath.risk // "--")\tSocket=\(.value.socket.alerts // "--") alerts\tSnyk=\(.value.snyk.risk // "--")"'
done
```

## 待驗證事項與風險

以下幾點已在 2026-12-04 確認。

- [x] 用 `curl` 打一次 `/tele/audit` 與細節 API，存下真實回應當測試 fixture（只用公開 repo）。
- [x] 確認 lock 裡 GitHub 來源的 `source` 一律是 `owner/repo`：確認是，子路徑另外存在 `skillPath`。SSH 網址與 GitHub Enterprise 的類型是 `git`，不審計。
- [x] 確認 `skills list --json` 在非 project 目錄執行時的行為：回 `[]`、exit 0，不往上層找專案根目錄。
- [x] GitLab 等非 GitHub 來源：決定照 CLI 不審計，列為 `non-github`。

風險：

- **內部 API 可能變動**：`/tele/audit` 沒有公開文件。把端點與回應解析集中在一個模組，對照 `vercel-labs/skills` 的 `audit.ts` 定期檢查。
- **隱私**：送出去的是 repo 與 skill 名稱，私有 repo 一定要先排除。
- **等級不等於安全**：三家常常意見不一，腳本只負責提示，最後仍要點進審查連結看具體發現。
- **長期解法**：可以到 `vercel-labs/skills` 開 issue，提議讓 `skills list` 顯示審計結果，或新增 `skills audit` 指令。

## 給 Claude Code 的開場提示

把這份文件匯出成 Markdown 放進專案（例如 `docs/spec.md`），再貼上：

```text
請讀 docs/spec.md，用 Node.js（TypeScript）實作 skills-audit CLI。
1. 先 clone https://github.com/vercel-labs/skills，對照 src/security/audit.ts 與 src/commands/list.ts，確認規格中的 API 與欄位仍然正確。
2. 完成「待驗證事項」：實際打一次 API，把回應存成 test fixture。
3. 實作「腳本需求」的流程、選項、輸出與 exit code；API 存取集中在單一模組。
4. 用 fixture 寫單元測試，涵蓋 flagged 判斷、rename、私有 repo、非 GitHub 來源、API 逾時。
5. 在我的機器上對 global 與 project 各跑一次，跟 `npx skills add <repo>` 安裝時顯示的 Security Risk Assessments 比對結果。
```

## 參考資料

- [vercel-labs/skills — src/security/audit.ts](https://github.com/vercel-labs/skills/blob/main/src/security/audit.ts)：審計 API、flagged 判斷、顯示格式
- [vercel-labs/skills — src/commands/list.ts](https://github.com/vercel-labs/skills/blob/main/src/commands/list.ts)：`list --json` 欄位
- [vercel-labs/skills — docs/commands.md](https://github.com/vercel-labs/skills/blob/main/docs/commands.md)：`add`、`update`、`check`、`--bypass-audit` 說明
- [snyk/agent-scan — docs/issue-codes.md](https://github.com/snyk/agent-scan/blob/main/docs/issue-codes.md)：Snyk issue code 與嚴重度
- [Vercel changelog：Automated security audits now available for skills.sh](https://vercel.com/changelog/automated-security-audits-now-available-for-skills-sh)
- [Snyk：Securing the Agent Skill Ecosystem](https://snyk.io/blog/snyk-vercel-securing-agent-skill-ecosystem)
- [skills.sh 審計總覽](https://www.skills.sh/audits)
