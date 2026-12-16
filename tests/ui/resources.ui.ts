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
    await page.getByRole("button", { name: "Dashboard", exact: true }).click();
    await expect(editor).toBeHidden();
    await page.getByRole("button", { name: "Rules", exact: true }).click();
    await expect(editor).toHaveValue("# Rules   ");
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
    await event.click();
    const names = await page.getByRole("option").allTextContents();
    expect(names).toEqual(
        expect.arrayContaining([
            "Interrupt",
            "PreCompact",
            "PostCompact",
            "PreModelRequest",
            "PostModelRequest",
        ]),
    );
    await page.keyboard.press("Escape");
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
    await expect(formatting).toBeChecked();
    desktop.reply({ type: "format_markdown", enabled: false }, { format_markdown: false });
    await formatting.click();
    await expect(formatting).toBeDisabled();
    await expect(formatting).not.toBeChecked();

    await desktop.open({ formatter_available: true, format_markdown: true });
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

test("requires a separate choice to save without the missing formatter", async ({
    desktop,
    page,
}) => {
    const display_path = "~/.codex/AGENTS.md";
    const args = { agent: "codex", revision: "before", text: "# Draft" };
    desktop.resourceReply(
        "read_rules",
        { agent: "codex" },
        { display_path, text: "", revision: "before" },
    );
    await desktop.open({ agents: [{ ...codex, rules_file: "AGENTS.md" }] });
    await page.getByRole("button", { name: "Rules", exact: true }).click();
    const editor = page.getByRole("textbox", { name: "Instructions (Markdown)" });
    await editor.fill(args.text);
    desktop.resourceReply("save_rules", args, new Error("rumdl is not installed"));
    const save = page.getByRole("button", { name: "Save", exact: true });
    await save.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(editor).toHaveValue(args.text);
    desktop.resourceReply("save_rules", args, new Error("rumdl is not installed"));
    await save.click();
    desktop.resourceReply(
        "save_rules",
        { ...args, skipFormat: true },
        { display_path, text: args.text, revision: "after" },
    );
    await page.getByRole("button", { name: "Save without formatting" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(save).toBeDisabled();
    await expect(editor).toHaveValue(args.text);
});

test("reloads agent rules after changing the settings folder", async ({ desktop, page }) => {
    const agent = { ...codex, rules_file: "AGENTS.md" };
    const scope = { agent: agent.id };
    await desktop.open({ agents: [agent] });
    desktop.resourceReply("read_rules", scope, {
        display_path: "~/.codex/AGENTS.md",
        text: "Old rules",
        revision: "old",
    });
    const rules = page.getByRole("button", { name: "Rules", exact: true });
    await rules.click();
    const editor = page.getByRole("textbox", { name: "Instructions (Markdown)" });
    await expect(editor).toHaveValue("Old rules");
    await editor.fill("Old folder draft");
    await page.getByRole("button", { name: "Dashboard", exact: true }).click();
    desktop.resourceReply("read_rules", scope, {
        display_path: "~/new/AGENTS.md",
        text: "New rules",
        revision: "new",
    });
    desktop.nextSnapshot({
        agents: [{ ...agent, folder: "/fixture/new", override_folder: "/fixture/new" }],
    });
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await rules.click();
    await expect(editor).toHaveValue("New rules");
    await expect(page.getByText("~/new/AGENTS.md", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Dashboard", exact: true }).click();
    desktop.nextSnapshot({ agents: [agent] });
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await rules.click();
    await expect(editor).toHaveValue("Old folder draft");
});
