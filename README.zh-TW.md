# skills-audit

[English](README.md) | 繁體中文

列出你已安裝的 agent skills（global 與 project）在 [skills.sh](https://skills.sh) 上的安全審計結果，涵蓋 Gen Agent Trust Hub、Socket、Snyk 三家廠商。`skills` CLI 只有在執行 `add`、`update`、`use` 時才會顯示這些結果。

```sh
skills-audit                  # global 加上目前目錄的 project skills
skills-audit -g               # 只查 global
skills-audit -C ../my-app     # global 加上另一個專案的 skills
skills-audit --json --fail-on high
```

| 選項 | 說明 | 預設 |
| --- | --- | --- |
| `-g, --global` / `-p, --project` | 只查該範圍 | 兩者都查 |
| `-C, --project-dir <path>` | 要檢查的 project 目錄 | 目前目錄 |
| `--json` | 輸出 JSON；`security` 欄位與 `skills add --json` 相同 | 關 |
| `--fail-on <level>` | 任一 skill 達到 `low`、`medium`、`high`、`critical` 或 `flagged` 時 exit 1；`none` 表示永不觸發 | `flagged` |
| `--no-details` | 不對 flagged 的 skill 查詢細節 | 查詢細節 |
| `--timeout <ms>` | 每次請求的逾時 | `10000` |

Exit code：`0` 未達門檻，`1` 達到門檻，`2` 執行錯誤。所有請求都失敗，或 `DO_NOT_TRACK` / `DISABLE_TELEMETRY` 關閉了審計（與 `skills` CLI 的行為相同），也算執行錯誤。

**隱私：**只有 GitHub 確認為公開（`"private": false`）的 repo 才會送到 skills.sh。確認時會使用 `GH_TOKEN`、`GITHUB_TOKEN` 或 `gh auth token` 提供的 GitHub token，而且 token 只會送到 `api.github.com`。

**等級不等於定論：**三家廠商的判斷常常不一致，請點開審查連結查看具體發現。

## 開發

需要 Node.js 22.20 以上。

```sh
npm install        # 同時會建置 dist/
npm test           # 使用 node:test，直接執行 .ts 檔
npm run typecheck
npm link           # 把 skills-audit 加到 PATH
```

詳見 [docs/skills-audit-spec.md](docs/skills-audit-spec.md)、[GLOSSARY.md](GLOSSARY.md) 與 [docs/adr/](docs/adr/)。
