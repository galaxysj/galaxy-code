# Galaxy Code
Your coding agents. One clear workspace.

**[Try the interactive demo →](https://galaxysj.github.io/galaxy-code/)** Explore how Galaxy Code runs multiple coding agents side by side. No install required.


<img width="1472" height="953" alt="Home Screen" src="https://github.com/user-attachments/assets/a338d845-d2fb-4d8c-ae56-8520c63c88cf" />


**Galaxy Code** is an all-in-one AI-powered development environment inspired by [Cursor](https://cursor.com), [Codex](https://chatgpt.com/codex), and [Claude Code](https://claude.dev), powered by [OpenRouter](https://openrouter.ai).

**Galaxy Code** combines multiple AI coding agents and platforms into one unified workspace.

> Under active development. Distribution scripts currently target macOS.

## Features

- **Projects and conversations**: Work in local folders or Git worktrees, with separate windows and side chats.
- **Multiple agents**: Connect the built-in OpenRouter agent, Claude Code, Codex, and ACP agents.
- **Editing and review**: Browse files, edit , inspect diffs, and restore conversation checkpoints.
- **Terminal and browser**: Run commands and inspect web pages in the app or in a separate Google Chrome window.
- **Execution controls**: Send follow-up instructions during a run, inspect tool activity, and manage approvals and permission modes. Approvals and tool calls read as plain sentences, and reading files inside the project never asks.
- **Multitask and subagents**: Turn on Multitask and the main agent only coordinates, starting one subagent per task in parallel. Open any subagent as a tab with its own message box; tabs stay open until you close them, and a stop button ends just that subagent.
- **Per-subagent settings**: Model, effort, speed, permissions, and Ultra chosen in a subagent's message box apply to that subagent only.
- **Always-current context**: Running subagents and background terminals are listed for the agent on every step, so it does not start duplicates.
- **Model options**: Choose models, reasoning effort, and speed options where supported.
- **ACP agents**: Connect external providers, Codex & Claude for integrated use in one workspace.
- **Status bar**: Pick the wording shown while the agent works with **Status Bar Type** in Settings (Planning Next Moves, Working, or Thinking).

Available tools and model options depend on the selected agent.

An interactive demo with sample data is on the [project page](https://galaxysj.github.io/galaxy-code/).

### Google Chrome

Ask the agent to open or interact with a page **in Chrome**. Galaxy Code starts an installed Chrome with a dedicated profile and uses the Chrome DevTools Protocol over a local pipe. This profile keeps its own tabs and site data separate from your regular Chrome profile. Browser control and approvals apply in both the embedded browser and Chrome.

## Getting started

### Requirements

- Node.js **22.12 or later** and npm
- An LLM API key or an installed agent CLI for your chosen provider

From the repository directory:

```bash
npm install 
npm run dev
```

The `dev`, `start`, `build`, and distribution commands automatically prepare executable permissions for the `node-pty` spawn helper.

### First session

1. Add a project folder in the app.
2. Sign In or enter OpenRouter API Key in **Settings → Providers**. ACP Agents will automatically detected by default.
3. Enable models in **Settings → Models** as needed.
4. Start a new chat, select a provider and model, and describe your task.

## Connecting agents

| Connection | Setup |
| --- | --- |
| Galaxy | Add an API keys in Providers. This is the default provider and runs the built-in agent without a separate coding agent CLI. |
| Claude Code | Install the `claude` CLI, then sign in through the app or use an existing login. |
| Codex | Install the `codex` CLI, then sign in through the app or use an existing login. |
| OpenCode | Install the `opencode` CLI, then sign in if you need more models. |
| Cursor/Grok | Install the Cursor/Grok CLI, then sign in through the app or use an existing login. |
| Antigravity | Install the `agy` CLI, then sign in through the app or use an existing login. |

If a CLI is not detected automatically, set its executable path in the provider settings. ACP model, mode, and other session options come from the connected agent.

Chats remain tied to their initial provider. Start a new chat to use a different provider.

The OpenRouter key also powers chat title generation, image generation, Auto approval, and some editor assistance features like tabs. These features require their own OpenRouter configuration even when using Claude Code or Codex for chat.

## Permissions and data

Permission modes include `Ask`, `Auto`, `Accept edits`, and `Full access`. The default is `Auto`, which requires an OpenRouter key for action review. Reading files and read-only commands inside the project folder never ask for approval. Full control of the computer is asked every time, with a red Allow and no always option. Subagents ask for approval under the chat's permission mode, and their requests appear in the open subagent tab. Approval behavior also depends on the connected agent's permission support.

Settings, project lists, conversations, and checkpoints are stored in Electron's `userData` directory. When using APIs or external agents, task context is sent to the corresponding service.

## Development

| Command | Description |
| --- | --- |
| `npm run dev` | Run in development mode |
| `npm run typecheck` | Check TypeScript for the main process and renderer |
| `npm run build` | Build the app |
| `npm start` | Preview the built app |
| `npm run icon` | Generate app icons |
| `npm run dist` | Package a macOS app bundle |
| `npm run dist:dmg` | Build a macOS DMG |
| `npm run dist:pkg` | Build a macOS installer that clears quarantine attributes after install |

Build output goes to `out/`; distribution artifacts go to `release/`. The current macOS packaging configuration does not specify a signing identity.

## Project structure

```text
src/
  main/
    agent/       Conversation execution, approvals, and team management
    engines/     Built-in, Claude, Codex, and ACP engines
    services/    Git, terminal, browser, MCP, and other services
    tools/       Agent tools
  preload/       Electron IPC bridge
  renderer/src/  React UI and state management
  shared/        Shared types, model catalog, and ACP registry
scripts/         Icon generation and runtime preparation
resources/       App resources
```

Built with Electron, React, TypeScript, and electron-vite, with Monaco Editor and xterm.js. Built-in models are defined in `src/shared/models.ts`; ACP connections are defined in `src/shared/acp-registry.ts`.

## License

[MIT](LICENSE) © 2026 galaxysj.  

The built-in Skill Creator skill in `resources/skills/skill-creator` is modified from the skill-creator skill in OpenAI Codex and adapts some writing principles from [anthropics/skills](https://github.com/anthropics/skills). It is distributed under the Apache License 2.0, not under this project's license. See its [LICENSE.txt](resources/skills/skill-creator/LICENSE.txt) and [NOTICE.txt](resources/skills/skill-creator/NOTICE.txt).

