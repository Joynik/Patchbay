# Changelog

## Unreleased

## 0.16.0 — 2026-12-25

### Added

- Review file changes, undo recent operations, save profiles and resolve MCP conflicts per agent.
- Test or assign a selection of servers, move assignments and check agent-specific connections.

### Changed

- Parse each MCP configuration once per refresh. Run desktop synchronization in the background.
- Update appearance and section settings without rescanning agent files.

### Fixed

- Match the native title bar to the selected theme. Keep recovery actions visible in long error
  lists and wrap missing folder messages and configuration filenames in agent cards.
- Fit eight agent switches in a single MCP table row at the default window size.
- Keep MCP actions, subagent tabs and change confirmations accessible in small windows.
- Restore keyboard focus after cancellation and align agent names, headings and empty states.
- Protect unmanaged and shared project MCP entries and prevent local subagent writes to global
  files.
- Preserve Codex comments, Antigravity permissions and unsaved connection edits in other scopes.
- Count active project subagents independently and reject oversized generated files before writing.
- Terminate child processes left by local MCP checks and discard obsolete check results.

## 0.15.1 — 2026-12-25

### Fixed

- Remove projects whose folders no longer exist, including their saved assignments.
- Show identical project MCP entries as enabled without rewriting the configuration.

## 0.15.0 — 2026-12-23

### Added

- Configure Claude Code `mcp_tool` hooks in the advanced JSON editor.

### Changed

- Check bb Gateway once per refresh and skip unrelated project subagent folders during discovery.
- Stop managing unavailable project hooks and conflicting subagent assignments without changing
  agent files.

### Fixed

- Reject malformed Pi hook conditions and NUL characters in commands and arguments before saving.
- Prevent project assignments from changing the global OpenCode JSONC configuration.
- Keep unsaved MCP edits when switching connections and reject duplicate keys in imported JSON.
- Keep the latest project rules revision when returning during a save.
- Keep Russian MCP column headings separate at the minimum window width with large text.

## 0.14.1 — 2026-12-16

### Fixed

- Keep unsaved project rules while navigating in the same window.
- Show rules for the current agent folder and keep drafts separate when switching folders.

## 0.14.0 — 2026-12-16

### Added

- Search managed MCP servers by name, ID or transport.
- Switch between a compact list and cards. Patchbay opens the list by default and remembers your
  choice.

### Changed

- Review enabled servers, hooks and subagents on the dashboard with evenly spaced counts.
- Find names and IDs together in the subagent list and in project assignments.
- Use refreshed navigation, settings, editors and dialogs in both light and dark themes.

## 0.13.0 — 2026-12-13

### Added

- Import native MCP entries from OpenCode, Gemini CLI, Antigravity, Hermes and DeepSeek Harness.
- Assign MCP servers to Gemini CLI and Antigravity projects. Use environment variables for Hermes
  HTTP headers.
- Choose additional Codex and Claude Code hook events.
- Edit native tool restrictions, Claude Code prompt caching and Oh My Pi access to MCP servers,
  skills and memory in subagent profiles.

### Changed

- Edit one shared `AGENTS.md` file per project. Existing `CLAUDE.md` files remain untouched.

### Fixed

- Preserve shared tool restrictions when clearing overrides or configuring Pi permissions.
- Use current Antigravity file tool names and validate nested subagent settings before saving.
- Reject ambiguous MCP imports and incomplete hook handlers before writing configuration files.

## 0.12.0 — 2026-12-13

### Added

- Assign remote HTTP servers globally through bb MCP Gateway and preview its connections.

### Changed

- Keep MCP toolbar labels on one line and wrap whole buttons in narrow windows.

### Removed

- Removed the separate undo button for MCP assignments. Use the agent switches to change
  assignments.

## 0.11.0 — 2026-12-12

### Added

- Stop managing a conflicting project assignment without changing agent files.
- Save rules without formatting for a single edit when rumdl is unavailable.

### Fixed

- Protect newly created MCP files from concurrent replacement and reject redirected project hooks.
- Check global and project OpenCode configurations for conflicts before assigning servers.
- Avoid rewriting unchanged MCP ownership records and unrelated settings during synchronization.

## 0.10.1 — 2026-12-12

### Fixed

- Use the same dropdown style for MCP connection and transport selection, and show only enabled
  agents in the connection dropdown.

## 0.10.0 — 2026-12-12

### Added

- Configure bb ACP MCP servers in the project’s shared `.mcp.json`.
- Choose an MCP connection per agent and retry a failed assignment on its own.
- Undo the latest MCP assignment made in the Library while the app is open.
- Edit project instructions for Codex and Claude Code from Projects.
- Record application errors in `~/.config/patchbay/logs/errors.log`.

### Changed

- Move the MCP ownership journal into `~/.config/patchbay` on upgrade.

### Fixed

- Apply MCP edits only to the selected server or agent and keep unrelated changes pending.
- Keep project hooks accessible by requiring removal or release before moving or removing a project.
- Allow removing a project MCP assignment when its configuration entry is missing.
- Preserve unsaved Rules drafts when switching pages.

## 0.9.0 — 2026-12-03

### Added

- Preview the generated subagent file for each enabled and supported agent.

### Changed

- Keep subagent names, descriptions, and model settings at the top of generated files.
- Show which enabled agents use subagent tool restrictions and expand the Codex features example.
- Show only the agent name in global subagent assignment tooltips.

### Fixed

- Discover direct and nested MCP entries when both appear in an OpenCode file.
- Show MCP IDs and names in project tables and retire the unused server description field.
- Assign subagents to Codex without applying unsupported tool allowlists.

## 0.8.3 — 2026-12-03

### Fixed

- Open the import editor directly from discovered subagents.
- Remove Minimal from the Codex reasoning effort options.
- Align the subagent table headings with their column contents.

## 0.8.2 — 2026-12-02

### Fixed

- Align the Tauri JavaScript API and CLI with the Rust crate to restore macOS release builds.

## 0.8.1 — 2026-12-02

### Fixed

- Import Claude Code's Skill tool and preserve valid custom tool names when copying subagents.
- Generate a Homebrew cask that uses the supported post-install steps syntax.

## 0.8.0 — 2026-12-01

### Changed

- Show only global discoveries on the Subagents page and shorten action tooltips.

### Fixed

- Omit redundant transport types when applying imported Codex MCP entries.

### Removed

- Remove the agent memory view and its file access.

## 0.7.0 — 2026-11-30

### Added

- Browse agent memory in a dedicated view. Edit Claude Code and Hermes Agent notes with a check for
  changes on disk. View Codex and Oh My Pi notes.

- Manage global and project hooks in Pi with the installed `pi-command-hooks` package.

- Manage global hooks separately from project hooks, copy library hooks into projects, and preview,
  hide, or delete discovered hook entries.

- Toggle visibility of Hooks from Settings.

- Collapse the sidebar to icons to make more room for the current page.

- Show local hooks in the project list and on the project page.

### Changed

- Distribute the Apple Silicon app as a DMG, including Homebrew cask updates.

- Show tooltips for subagent actions and switches.

- Rename Library to MCP and open the MCP Catalog in a dialog from that page.

- Reorder Dashboard cards and show global and local applied counts for MCP servers, hooks, and
  subagents.

## 0.6.0 — 2026-11-29

### Added

- Show subagent assignments, managed hook counts, and project totals on the Dashboard.
- Edit global Markdown rules for supported agents, with optional rumdl formatting.
- Adopt, edit, and toggle native hooks for Codex, Claude Code, and Gemini CLI at user and project
  scope.

### Changed

- Control Markdown rules formatting from Settings when system rumdl is available.
- Group subagent model and reasoning settings, including OpenCode model variants.
- Show input examples in subagent tooltips and display one color field for OpenCode.
- Select subagent tools by category or name and map them to each agent’s native tool names.
- Edit subagent profiles in tabs for enabled agents and enter exact model IDs directly.
- Keep the MCP Catalog load button visible so the search field stays the same width after loading.
- Open JSON import in a separate dialog and group related subagent settings in two columns.
- Show an icon alongside the total MCP server count on the Dashboard.

### Fixed

- Show only enabled agents in Rules and Hooks, display Rules paths relative to home, and align
  fields in the hook editor.

## 0.5.0 — 2026-11-28

### Added

- Manage reusable subagents across supported agents and projects, with project instructions, tool
  permissions, and adoption of compatible local definitions.
- Configure subagent models, reasoning, and agent-specific fields in a shared editor. Preserve
  supported settings when importing native definitions.
- Manage Pi subagent definitions for the `pi-subagents` extension at user and project scope.
- Preview, copy, or explicitly remove discovered subagent files. Hide the Subagents section from
  Settings.

### Changed

- Match subagent editor dropdowns to the Settings language picker.
- Show locally enabled MCP server names in the Projects list and reveal paths on hover.
- Store settings, the MCP library, and projects in `~/.config/patchbay`.
- Load each catalog source on demand and display up to ten servers per search.

### Fixed

- Read MCP HTTP header variables from the zsh startup environment when Patchbay is opened from the
  Dock and its process lacks those variables.
- Allow editing the address of imported Codex HTTP servers that include a redundant transport
  marker.

## 0.4.1 — 2026-11-28

### Fixed

- Apply an ad-hoc signature to the complete macOS app before packaging it for Homebrew and GitHub.

## 0.4.0 — 2026-11-28

### Added

- Hide discovered MCP servers by agent and restore them from a collapsed list.
- View each agent’s MCP configuration in Settings.
- Edit HTTP headers that reference environment variables in the Library form or its JSON view.
- Import HTTP headers that reference environment variables for Codex, Claude Code, OpenCode, and Pi.
- Test one or all managed MCP server connections from the library.
- Configure SSE MCP servers for Claude Code and Gemini CLI.
- Edit MCP connections as fields or JSON, and store a title, homepage and documentation link.
- Search the official and GitHub MCP registries and import servers into the library.
- Choose whether to show Catalog and Projects in the sidebar.
- Manage project-only MCP assignments for Codex, Claude Code, Pi, and OpenCode.
- See whether an MCP server is configured globally or in the selected project.
- Show the installed version in Settings.
- Preview MCP configuration JSON by hovering over a server name in the library.
- Show each managed server's transport in the library.

### Changed

- Show catalog results in a full-width table with server details and installation options in a
  dialog.
- Import registry packages with arguments from npm, PyPI, or OCI, and show environment variables
  used by registry connections.
- Show errors in dismissible dialogs and keep retry actions in the same window.
- Group catalog sources in compact Settings rows above the version and agent controls.
- Search each registry in its own catalog tab and use a shared table style on the dashboard.
- Show each managed server’s ID and title in the library and open connection results in a dialog.
- Place the project folder picker inside the path field.
- Refresh the dashboard, library, and project data from their configuration files.

### Fixed

- Use GitHub MCP Registry page numbers when the registry reports a page count.
- Let users remove discovered MCP entries without clearing saved assignments for disabled servers.
- Identify the assigned agent that prevents saving HTTP headers from environment variables.
- Show configuration and form errors in the selected interface language.
- Discover OpenCode MCP servers in both JSON and JSONC and consolidate matching entries into JSON on
  adoption.
- Keep the sidebar in place when scrolling and show the saved theme on launch.

## 0.3.1 — 2026-11-26

### Added

- Install and upgrade Patchbay on Apple Silicon Macs with Homebrew.
- Stop managing a library server while leaving its agent configurations intact.
- Remove discovered MCP entries across agents after confirmation.
- Compare conflicting discovered MCP connections and choose which one to manage.
- Add MCP support for Gemini CLI, Oh My Pi, Hermes Agent, and DeepSeek Harness.

### Changed

- Edit the name, description, and connection of managed MCP servers.
- Sort managed servers by name and show assignment controls for enabled agents.
- Adopt a discovered MCP server and its existing agent connections in one action.
- Show applied server counts only for agents enabled in Settings.
- Move agent management below the main settings and center the selected preference options.
- Refine light-theme surfaces and Settings controls, with a brighter shared green accent.
- Use compact icon buttons and show agent icons without visible labels in the discovered-server
  list.
- Start with the small text preset and offer three sizes.
- Show agents in three columns and use their saved order in Library.
- Simplify agent cards and support separate icon files for each theme.

### Fixed

- Validate MCP server names, executable commands, and one-argument-per-line input.
- Refuse ambiguous configurations and verify that edits preserve other MCP entries.
- Lift agent cards during dragging and mark where they will be inserted.

## 0.2.0 — 2026-11-24

### Added

- Fill the Add Server form from a JSON snippet.
- Choose a text size and reorder agent cards. Patchbay remembers both preferences.

### Changed

- Display branded agent icons in Agents, Library, and Dashboard.
- Manage discovered MCP servers from Library, with entries grouped by server key.
- Use compact library rows, agent cards with configuration file names, and a full-width Settings
  panel.

## 0.1.0 — 2026-11-24

### Added

- Added a macOS desktop interface for a shared MCP library and per-agent assignments.
- Added global MCP configuration for Codex, Claude Code, Claude Desktop, Pi, Antigravity, and
  OpenCode.
- Added discovery of agent configuration folders and adoption of existing MCP entries.
- Added dashboard counts, light and dark themes, and seven interface languages.

### Changed

- Matched the macOS Dock icon to the Patchbay symbol shown in the app window.
