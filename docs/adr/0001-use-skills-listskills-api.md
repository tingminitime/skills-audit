# 以 `skills` 套件的 `listSkills` API 取得已安裝 skill，而非執行 `npx skills list --json`

規格原本以子行程執行 `npx skills list --json` / `ls -g --json` 取得清單。我們改為把 `skills@^1` 列為相依套件，直接呼叫其公開程式 API `listSkills({ cwd, scope })`：它受 semver 保護、有型別、欄位與 `list --json` 相同，且原生支援指定 project 目錄，又能避開 Windows 上 `npx.cmd` 與解析 stdout 的問題。

## Consequences

- 工具綁定 `skills` 的大版本：lock 格式若有破壞性變更，需升級相依套件並發佈新版，而不是自動跟著使用者的 `npx skills` 走。
- `engines.node` 跟隨 `skills` 的要求（目前 `>=22.20`）。
- 審計邏輯（`src/security/audit.ts`）不在公開 API 內，仍由本工具自行實作並集中在 `src/skills-sh.ts`。
