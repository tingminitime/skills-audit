# skills-audit

English | [繁體中文](README.zh-TW.md)

List the [skills.sh](https://skills.sh) security audit results (Gen Agent Trust Hub, Socket, Snyk) for the agent skills you have installed, globally and in a project. The `skills` CLI only shows these when you run `add`, `update` or `use`.

```sh
skills-audit                  # global + project skills in the current directory
skills-audit -g               # global only
skills-audit -C ../my-app     # global + another project's skills
skills-audit --json --fail-on high
```

| Option | Meaning | Default |
| --- | --- | --- |
| `-g, --global` / `-p, --project` | Only that scope | both |
| `-C, --project-dir <path>` | Project directory to check | current directory |
| `--json` | JSON output; `security` matches `skills add --json` | off |
| `--fail-on <level>` | Exit 1 when any skill reaches `low`, `medium`, `high`, `critical` or `flagged`; `none` never | `flagged` |
| `--no-details` | Skip the detail request for flagged skills | details on |
| `--timeout <ms>` | Timeout of each request | `10000` |

Exit codes: `0` threshold not reached, `1` threshold reached, `2` error (including every request failing, or `DO_NOT_TRACK` / `DISABLE_TELEMETRY` turning audits off, as in the `skills` CLI).

**Privacy:** only repos GitHub confirms are public (`"private": false`) are sent to skills.sh. A GitHub token from `GH_TOKEN`, `GITHUB_TOKEN` or `gh auth token` is used for that check, and is sent only to `api.github.com`.

**A rating is not a verdict:** providers often disagree. Open the review links for the actual findings.

## Development

Requires Node.js 22.20 or later.

```sh
npm install        # also builds dist/
npm test           # node:test, runs the .ts files directly
npm run typecheck
npm link           # puts skills-audit on your PATH
```

See [docs/skills-audit-spec.md](docs/skills-audit-spec.md), [GLOSSARY.md](GLOSSARY.md) and [docs/adr/](docs/adr/).
