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
    const path = "/fixture/work/.codex/hooks.json";
    desktop.resourceReply(
        "read_hooks",
        { agent: "codex", project: null },
        { path: "/fixture/.codex/hooks.json", revision: "global", managed: {}, found: {} },
    );
    desktop.resourceReply(
        "read_hooks",
        { agent: "codex", project: "work" },
        { path, revision: "local", managed: {}, found: {} },
    );
    await desktop.open({
        agents: [{ ...codex, supports_hooks: true }, disabledAgent],
        projects: [{ id: "work", name: "Work", folder: "/fixture/work", agents: {} }],
    });
    await page.getByRole("button", { name: "Hooks", exact: true }).click();
    await expect(page.getByText("/fixture/.codex/hooks.json")).toBeVisible();
    await expect(page.getByRole("tab", { name: "Codex" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Claude Code" })).toHaveCount(0);
    await page.locator("#hook-scope").click();
    await page.getByRole("option", { name: "Work" }).click();
    await expect(page.getByText(path)).toBeVisible();
    await page.getByRole("button", { name: "Add hook" }).click();
    const editor = page.getByRole("dialog");
    const event = editor.getByRole("combobox");
    const command = editor.getByRole("textbox", { name: "Shell command" });
    await expect(event).toBeVisible();
    await expect(command).toBeVisible();
    const eventBox = (await event.boundingBox())!;
    const commandBox = (await command.boundingBox())!;
    expect(commandBox.y).toBeGreaterThan(eventBox.y + eventBox.height);
    expect(commandBox.width).toBeCloseTo(eventBox.width, 0);
    await command.fill("./check.sh");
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
    const enabled = page.getByRole("checkbox", { name: "Enabled", exact: true });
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
        hook_counts: { total: 3, enabled: 2 },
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
    await expect(page.getByRole("region", { name: "Managed hooks" }).locator("dd")).toHaveText([
        "3",
        "2",
        "1",
    ]);
    await expect(
        page
            .locator("dl")
            .filter({ has: page.getByText("Projects", { exact: true }) })
            .locator("dd"),
    ).toHaveText("1");
    const applied = page.getByRole("region", { name: "Applied subagents" });
    await expect(applied.getByRole("rowheader")).toHaveText(["Codex"]);
    await expect(applied.getByRole("cell")).toHaveText(["1", "1"]);
});
