import { expect } from "@playwright/test";

import { codex, test } from "./fixture";

const disabledAgent = {
    ...codex,
    id: "claude_code",
    name: "Claude Code",
    enabled: false,
    rules_file: "CLAUDE.md",
    supports_hooks: true,
};

test("creates a missing rules file and shows the formatted result", async ({ desktop, page }) => {
    const display_path = "~/.codex/AGENTS.md";
    desktop.resourceReply(
        "read_rules",
        { agent: "codex" },
        { display_path, text: null, revision: "new" },
    );
    await desktop.open({ agents: [{ ...codex, rules_file: "AGENTS.md" }, disabledAgent] });
    await page.getByRole("button", { name: "Rules", exact: true }).click();
    const editor = page.getByRole("textbox", { name: "Instructions (Markdown)" });
    await expect(editor).toHaveValue("");
    await expect(page.getByText(display_path)).toBeVisible();
    await expect(page.getByRole("tab", { name: "Claude Code" })).toHaveCount(0);
    await editor.fill("# Rules   ");
    desktop.resourceReply(
        "save_rules",
        { agent: "codex", revision: "new", text: "# Rules   " },
        { display_path, text: "# Rules\n", revision: "saved" },
    );
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(editor).toHaveValue("# Rules\n");
});

test("creates a command hook in the selected project and disables it", async ({
    desktop,
    page,
}) => {
    const path = ".codex/hooks.json";
    desktop.resourceReply(
        "read_hooks",
        { agent: "codex", project: "work" },
        { path, revision: "local", managed: {}, found: {} },
    );
    await desktop.open({
        agents: [{ ...codex, supports_hooks: true }, disabledAgent],
        sections: {
            hooks: true,
            subagents: true,
            projects: true,
            catalog: true,
            official: true,
            github: true,
        },
        projects: [{ id: "work", name: "Work", folder: "/fixture/work", agents: {} }],
    });
    await page
        .getByRole("navigation")
        .getByRole("button", { name: "Projects", exact: true })
        .click();
    await page.getByRole("button", { name: "Work", exact: true }).click();
    await page.getByRole("button", { name: "Edit local hooks" }).click();
    await expect(page.getByText(path)).toBeVisible();
    await expect(page.getByRole("tab", { name: "Codex" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Claude Code" })).toHaveCount(0);
    await page.getByRole("button", { name: "Add hook" }).click();
    const editor = page.getByRole("dialog", { name: "Add hook", exact: true });
    const event = editor.getByRole("combobox");
    const command = editor.getByRole("textbox", { name: "Shell command" });
    await expect(event).toBeVisible();
    await expect(command).toBeVisible();
    const eventBox = (await event.boundingBox())!;
    const commandBox = (await command.boundingBox())!;
    expect(commandBox.y).toBeGreaterThan(eventBox.y + eventBox.height);
    expect(commandBox.width).toBeCloseTo(eventBox.width, 0);
    await command.fill("./check.sh");
    const jsonMode = editor.getByRole("switch", { name: "Edit handlers as JSON" });
    await editor.getByText("Edit handlers as JSON", { exact: true }).click();
    await expect(jsonMode).toBeChecked();
    await expect(editor.getByRole("textbox", { name: /Handlers/ })).toHaveValue(/check\.sh/);
    await jsonMode.press("Space");
    await expect(command).toHaveValue("./check.sh");

    const hook = {
        event: "SessionStart",
        group: { hooks: [{ type: "command", command: "./check.sh" }] },
        enabled: true,
    };
    desktop.resourceReply(
        "edit_hooks",
        {
            agent: "codex",
            project: "work",
            revision: "local",
            action: { type: "save", id: null, event: hook.event, group: hook.group },
        },
        { path, revision: "added", managed: { hook }, found: {} },
    );
    await editor.getByRole("button", { name: "Save" }).click();
    const enabled = page.getByRole("switch", { name: "Enabled · SessionStart", exact: true });
    await expect(enabled).toBeChecked();
    desktop.resourceReply(
        "edit_hooks",
        {
            agent: "codex",
            project: "work",
            revision: "added",
            action: { type: "enable", id: "hook", enabled: false },
        },
        { path, revision: "disabled", managed: { hook: { ...hook, enabled: false } }, found: {} },
    );
    await enabled.click();
    await expect(enabled).not.toBeChecked();
});

test("enables Markdown formatting only when system rumdl is available", async ({
    desktop,
    page,
}) => {
    await desktop.open();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const formatting = page.getByRole("switch", { name: "Format Markdown" });
    await expect(formatting).toBeDisabled();
    await expect(formatting).not.toBeChecked();

    await desktop.open({ formatter_available: true });
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(formatting).toBeEnabled();
    await expect(formatting).toBeChecked();
    desktop.reply({ type: "format_markdown", enabled: false }, { format_markdown: false });
    await formatting.click();
    await expect(formatting).not.toBeChecked();

    await desktop.open();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(formatting).not.toBeChecked();
});

test("summarizes managed resources and counts applied subagents by scope", async ({
    desktop,
    page,
}) => {
    const definition = {
        id: "review",
        name: "Review",
        description: "",
        instructions: "",
        color: null,
    };
    const { id: agentId } = codex;
    const assignment = (project: string | null, active: boolean) => ({
        target: { agent: agentId, project },
        options: { supplement: "", permissions: null },
        active,
        conflict: !active,
    });
    await desktop.open({
        agents: [{ ...codex, supports_hooks: true }],
        hook_counts: {
            total: 3,
            enabled: 2,
            applied: { codex: { global: 2, local: 1 } },
            projects: {},
        },
        projects: [{ id: "work", name: "Work", folder: "/fixture/work", agents: {} }],
        subagents: {
            adapters: { codex: {} },
            discovered: [],
            entries: [
                {
                    definition,
                    enabled: true,
                    assignments: [
                        assignment(null, true),
                        assignment("work", false),
                        assignment("removed-project", true),
                    ],
                },
                {
                    definition: { ...definition, id: "test" },
                    enabled: true,
                    assignments: [assignment("work", true)],
                },
                {
                    definition: { ...definition, id: "disabled" },
                    enabled: false,
                    assignments: [],
                },
            ],
        },
    });
    await expect(
        page.getByRole("region", { name: "Subagents", exact: true }).locator("dd"),
    ).toHaveText(["3", "2", "1"]);
    await expect(page.getByRole("region", { name: "Hooks", exact: true }).locator("dd")).toHaveText(
        ["3", "2", "1"],
    );
    await expect(
        page
            .locator("dl")
            .filter({ has: page.getByText("Projects", { exact: true }) })
            .locator("dd"),
    ).toHaveText("1");
    await expect(page.locator(".metrics h2, .dashboard-agent-metric dt")).toHaveText([
        "MCP servers",
        "Hooks",
        "Subagents",
        "Agents",
        "Projects",
    ]);
    const appliedHooks = page.getByRole("region", { name: "Applied hooks" });
    await expect(appliedHooks.getByRole("rowheader")).toHaveText(["Codex"]);
    await expect(appliedHooks.getByRole("cell")).toHaveText(["2", "1"]);
    const applied = page.getByRole("region", { name: "Applied subagents" });
    await expect(applied.getByRole("rowheader")).toHaveText(["Codex"]);
    await expect(applied.getByRole("cell")).toHaveText(["1", "1"]);
});

test("refreshes global hooks and previews, hides and deletes a found hook", async ({
    desktop,
    page,
}) => {
    const scope = { agent: "codex", project: null };
    const group = { matcher: "Read", hooks: [{ type: "command", command: "./check-read.sh" }] };
    const sibling = { matcher: "Write", hooks: [{ type: "command", command: "./check-write.sh" }] };
    const path = "~/.codex/hooks.json";
    const initial = {
        path,
        revision: "initial",
        managed: {},
        found: { PreToolUse: [group] },
        hidden: {},
    };
    const scanned = { ...initial, revision: "scanned", found: { PreToolUse: [group, sibling] } };
    desktop.resourceReply("read_hooks", scope, initial);
    await desktop.open({ agents: [{ ...codex, supports_hooks: true }, disabledAgent] });
    await page.getByRole("navigation").getByRole("button", { name: "Hooks", exact: true }).click();
    const found = page.getByRole("region", { name: "Discovered hooks" });
    const row = found.getByRole("row", { name: /PreToolUse · Read/ });
    await expect(row).toBeVisible();
    await expect(page.getByText(path, { exact: true })).toBeVisible();
    await expect(page.getByRole("combobox")).toHaveCount(0);
    await expect(found.getByText("./check-read.sh")).toBeHidden();

    desktop.resourceReply("read_hooks", scope, scanned);
    await page.locator(".page-header").getByRole("button", { name: "Refresh" }).click();
    await expect(found.getByRole("row", { name: /PreToolUse · Write/ })).toBeVisible();
    await row.getByRole("button", { name: "View hook" }).click();
    const preview = page.getByRole("dialog", { name: "View hook" });
    await expect(preview).toContainText("./check-read.sh");
    await preview.getByRole("button", { name: "Close" }).click();

    const hidden = { ...scanned, hidden: { PreToolUse: [true, false] } };
    desktop.resourceReply(
        "edit_hooks",
        {
            ...scope,
            revision: "scanned",
            action: { type: "visibility", event: "PreToolUse", group, hidden: true },
        },
        hidden,
    );
    await row.getByRole("button", { name: "Hide hook" }).click();
    await expect(row).toBeHidden();
    const disclosure = page.getByText("Hidden hooks · 1", { exact: true });
    await expect(page.getByRole("button", { name: "Restore hook" })).toBeHidden();
    await disclosure.click();
    const hiddenRow = page.getByRole("row", { name: /PreToolUse · Read/ });
    await expect(hiddenRow.getByRole("button", { name: "Restore hook" })).toBeVisible();

    desktop.resourceReply(
        "edit_hooks",
        {
            ...scope,
            revision: "scanned",
            action: { type: "remove_found", event: "PreToolUse", group },
        },
        { ...scanned, revision: "removed", found: { PreToolUse: [sibling] } },
    );
    page.once("dialog", (confirm) => confirm.accept());
    await hiddenRow.getByRole("button", { name: "Delete hook" }).click();
    await expect(hiddenRow).toBeHidden();
    await expect(found.getByRole("row", { name: /PreToolUse · Write/ })).toBeVisible();
});

test("opens memory read-only and preserves a draft when the agent changes the file", async ({
    desktop,
    page,
}) => {
    const agent = "claude_code";
    const id = "projects/work/memory/MEMORY.md";
    const display_path = "~/.claude/" + id;
    desktop.resourceReply("list_memory", { agent }, [{ id, display_path, editable: true }]);
    desktop.resourceReply(
        "read_memory",
        { agent, id },
        { display_path, text: "Original", revision: "1" },
    );
    await desktop.open({ agents: [{ ...disabledAgent, enabled: true }] });
    await page.getByRole("button", { name: "Memory", exact: true }).click();
    const editor = page.getByRole("textbox", { name: "Memory (Markdown)" });
    await expect(editor).toHaveValue("Original");
    await expect(editor).not.toBeEditable();
    await page.getByRole("button", { name: "Edit memory" }).click();
    await editor.fill("My draft");
    desktop.resourceReply(
        "save_memory",
        { agent, id, revision: "1", text: "My draft" },
        new Error("Configuration changed on disk. Reload and try again."),
    );
    desktop.resourceReply(
        "read_memory",
        { agent, id },
        { display_path, text: "Agent update", revision: "2" },
    );
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(/Configuration changed on disk/)).toBeVisible();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(editor).toHaveValue("My draft");
    await expect(page.getByRole("textbox", { name: "Current version on disk" })).toHaveValue(
        "Agent update",
    );
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
});
