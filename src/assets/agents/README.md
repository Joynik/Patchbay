# Agent icons

Put the icon in `<agent>/light` and rebuild Patchbay. Patchbay uses it in both themes by default.
Add an icon in `<agent>/dark` only if the dark theme needs a different image. Use `icon.svg`,
`icon.png`, or `icon.webp`. Keep one image per folder.

For example, replace `codex/light/icon.png` to change the Codex icon in the light theme. The agent
folder uses the ID in its TOML definition.
