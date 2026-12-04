# skills-audit

盤點已安裝的 agent skills，彙整 skills.sh 上各廠商的安全審計結果，標出需要人工檢視的 skill。

## 安裝

**已安裝 skill（installed skill）**：
`skills` 工具記錄在 lock 檔或放在磁碟上的一個 skill，屬於某個 scope。
_Avoid_：套件、plugin

**scope**：
已安裝 skill 所在的範圍：`global`（使用者層級）或 `project`（某個 project 目錄）。同一個 skill 可以同時屬於兩個 scope。
_Avoid_：層級、位置

**project 目錄（project dir）**：
project scope 所指的那一個目錄；不往上層尋找專案根目錄。
_Avoid_：專案根目錄、workspace

**來源（source）**：
lock 檔記錄的 skill 出處；GitHub 來源一律是 `owner/repo`。
_Avoid_：repo URL、origin

**來源類型（source type：`sourceType`）**：
來源的種類，例如 `github`、`git`、`gitlab`、`local`、`node_modules`。只有 `github` 會被審計。

**改名（rename：`renamedFrom`）**：
安裝時用 `--rename` 換了名字；`renamedFrom` 是來源發佈時的原始名稱。

## 審計

**審計 slug（audit slug）**：
在 skills.sh 上識別一個 skill 的名稱：有改名時用原始名稱，否則用安裝名稱。與來源一起構成 skill 的身分。
_Avoid_：skill id、安裝名稱

**廠商（provider）**：
提供審計結果的第三方：Gen Agent Trust Hub（`ath`）、Socket（`socket`）、Snyk（`snyk`）。其他廠商不納入。
_Avoid_：partner、scanner、vendor

**風險等級（risk）**：
單一廠商對一個 skill 的評等：`safe`、`low`、`medium`、`high`、`critical`、`unknown`。

**整體等級（level）**：
一個 skill 在所有廠商結果中最嚴重的等級，用來判斷是否達到門檻。
_Avoid_：分數、總分

**flagged**：
與 `skills` CLI 相同的判定：任一廠商狀態為 warn/fail、有警報，或風險等級為 medium 以上。
_Avoid_：危險、不安全

**發現（finding）**：
被 flagged 的 skill 在某一家廠商的細節：狀態、嚴重度、類別、摘要與審查連結。

**門檻（threshold：`--fail-on`）**：
使用者指定的整體等級或 `flagged`；任一 skill 達到就算未通過。`none` 表示永不觸發。

**未審計（unaudited）**：
沒有取得審計結果的已安裝 skill，一定附帶一個未審計原因；不會觸發門檻。
_Avoid_：略過、失敗

**未審計原因（unaudited reason）**：
固定六種：`untracked`、`non-github`、`private-or-missing`、`visibility-unknown`、`no-audit-data`、`api-error`。

**公開 repo（public repo）**：
GitHub 明確回報 `private: false` 的 repo；只有它的名稱會送到 skills.sh。無法確認的一律視為非公開。
