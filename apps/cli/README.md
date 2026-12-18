# Anviq Agents CLI

Chat with your [Anviq Agents](https://anviq.net) bots and delegate tasks from a terminal or script.

## Install

Requires Node.js 24 or later.

```sh
npm install --global @anviq/cli
```

## Connect to Anviq Agents

In Anviq Agents, open **Settings → API keys** and create a key. Run `anviq login`
and enter your Anviq Agents server URL and API key when prompted.

```sh
anviq login
anviq bots
```

## Chat and delegate tasks

Use a bot's exact name or the ID shown by `anviq bots`. The examples use a bot
named `Research`.

```sh
anviq chat Research "Summarize this week's release notes"
anviq task create Research "Compare these three vendors and report back"
anviq task get TASK_ID
anviq task wait TASK_ID
anviq task send TASK_ID "Include pricing in the comparison"
```

Replace `TASK_ID` with the ID printed by `anviq task create`. Add `--wait` to
`task create` or `task send` to wait in the same command. Add `--json` to bot,
chat, or task commands for machine-readable output. For scripts, set
`ANVIQ_URL` and `ANVIQ_API_KEY` to override the saved login.

Run `anviq --help` for command options. See the
[Anviq Agents API documentation](https://github.com/leovoss/anviq-agents/blob/main/docs/bot-api.md)
for more on authentication, tasks, and callbacks.
