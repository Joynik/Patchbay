# Patchbay

Patchbay is a macOS app for managing MCP server configurations across AI agents. It discovers
servers in local agent settings and lets you manage them from one library. Enable a server globally
or for individual agents. You can also stop managing a server and leave its agent settings intact.

Patchbay supports Codex, Claude Code, Claude Desktop, Pi, OpenCode, Antigravity, Gemini CLI, Oh My
Pi, Hermes Agent, and DeepSeek Harness. Transport support varies by agent. For bb, enable MCP
Gateway (`bb settings experiment mcpGateway true`) and use the default `~/.bb` folder. Global
assignments use `bb mcp-gateway` for remote HTTP servers without environment headers. bb owns the
connection store. The preview shows connections without header values. For bb ACP sessions, Patchbay
manages the project MCP file `.mcp.json`, which Claude Code also reads. Enable bb in the agent
settings, then assign a server in Projects. HTTP and SSE depend on the selected ACP provider.

**Rules** edits a supported agent’s global Markdown instructions. Projects also edits root-level
`AGENTS.md` for Codex and `CLAUDE.md` for Claude Code. Install rumdl with `brew install rumdl` to
format the document before saving.

**Hooks** manages native hook groups in Codex `hooks.json`, Claude Code `settings.json`, and Gemini
CLI `settings.json`. Pi uses `hooks.json` when `pi-command-hooks` is installed and configured.
Select Global or a project from the project catalog. Patchbay records ownership and disabled groups
in `~/.config/patchbay/hooks.json`. The agent runs the hooks and controls any trust prompts.

## Install

Patchbay requires a Mac with Apple Silicon. Install it with Homebrew.

```sh
brew install --cask joynik/tap/patchbay
```

To install manually, download the Apple Silicon DMG from [GitHub Releases][releases]. Open it and
drag `Patchbay.app` to Applications. The release builds are not notarized.

To upgrade a Homebrew installation, run `brew update` and `brew upgrade --cask joynik/tap/patchbay`.

## Build from source

Install Bun, Rust stable, and the Xcode Command Line Tools (`xcode-select --install`). From the
repository root, run:

```sh
bun install --frozen-lockfile
bun x --no-install tauri build
```

The build writes `Patchbay.app` to `src-tauri/target/release/bundle/macos/`.

## Add an agent

1. **Discovery.** Create a TOML file in [agent definitions](src-tauri/resources/agents). Set a
   stable `id`, `name`, `adapter`, and config folder search paths for each supported OS. Include the
   file in `CONFIGS` in [agents/mod.rs](src-tauri/src/agents/mod.rs).
2. **MCP.** Add a file in [MCP adapters](src-tauri/src/mcp/adapters) and register it in `mod.rs`.
   Implement file discovery, supported transports, decoding, and safe updates. Add connection field
   or header mappings to [mcp-templates.json](src-tauri/resources/mcp-templates.json).
3. **Subagents.** If supported, add a [subagent adapter](src-tauri/src/mcp/sync/subagents/adapters)
   and register it in [adapters.rs](src-tauri/src/mcp/sync/subagents/adapters.rs). Define global and
   project paths. Add field names and types to a matching JSON file in
   [subagent templates](src-tauri/resources/subagent-templates).
4. **Tools.** If the agent supports tool selection, set `tool_agent` in its subagent adapter. In
   [subagent-tools.json](src-tauri/resources/subagent-tools.json), add the agent under each
   supported tool. Use exact native names, including case. Omit unsupported tools. Keep existing
   group permissions compatible when introducing additional tools.
5. **Rules and hooks.** For global instructions, set `rules` to the Markdown filename in the agent
   definition. For compatible JSON hook groups, add `[hooks]` with `global` and `project` paths.
   Document native events in [HookEditor.tsx](src/pages/resources/HookEditor.tsx).
6. **Icons and checks.** Add light and dark icons using the
   [icon instructions](src/assets/agents/README.md). Use temporary config files to check discovery,
   import, round trips, and safe updates. Run `mise run verify`.

[releases]: https://github.com/Joynik/Patchbay/releases
