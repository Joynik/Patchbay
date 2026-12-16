import { expect } from "@playwright/test";

import type { Project } from "../../src/app/api";
import type { SubagentEntry, SubagentSnapshot } from "../../src/app/subagents";
import { codex, test } from "./fixture";

async function choose(page: import("@playwright/test").Page, field: string, option: string) {
    await page.getByRole("dialog").getByRole("combobox", { name: field, exact: true }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
}

test("manages a subagent and saves a project supplement with its own tool permissions", async ({
    page,
    desktop,
}) => {
    const claude = { ...codex, id: "claude_code", name: "Claude Code" };
    const project: Project = { id: "work", name: "Work", folder: "/fixture/work", agents: {} };
    const definition = {
        id: "test-reviewer",
        name: "Test reviewer",
        description: "Review regression tests",
        instructions: "Inspect test coverage.",
        color: null,
        permissions: ["tool:read", "tool:grep", "tool:custom_tool"],
        profiles: {
            claude_code: {
                model: "claude-haiku-version",
                color: "green",
                effort: "high",
                maxTurns: 8,
                autoCompactWindow: 100000,
                experimental: { cacheTtl: "5m" },
                disallowedTools: ["Bash", "Edit"],
                mcpServers: ["docs"],
                background: false,
                permissionMode: "plan",
            },
            codex: { model: "custom-codex-model" },
            opencode: { model: "openai/gpt-6.1-sol", modelVariant: "high", nativeColor: "#3b82f6" },
        },
    };
    const target = { agent: claude.id, project: null };
    const projectTarget = { ...target, project: project.id };
    const defaults = { supplement: "", permissions: null };
    const entry: SubagentEntry = { definition, enabled: true, assignments: [] };
    const initial: SubagentSnapshot = {
        entries: [],
        discovered: [],
        adapters: {
            codex: {},
            opencode: {},
            antigravity: {},
            claude_code: { read: ["read"], search: ["glob", "grep"], shell: ["bash"] },
        },
    };
    await desktop.open({
        sections: {
            projects: true,
            catalog: true,
            hooks: true,
            subagents: true,
            official: true,
            github: true,
        },
        projects: [project],
        agents: [
            claude,
            codex,
            { ...codex, id: "opencode", name: "OpenCode" },
            { ...codex, id: "antigravity", name: "Antigravity", enabled: false },
        ],
        subagents: initial,
    });
    await page.getByRole("button", { name: "Subagents", exact: true }).click();
    await page.getByRole("button", { name: "Add subagent" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("ID", { exact: true }).fill(definition.id);
    await dialog.getByLabel("Name", { exact: true }).fill(definition.name);
    await dialog.getByLabel("When to use").fill(definition.description);
    await dialog.getByLabel("Instructions", { exact: true }).fill(definition.instructions);
    await choose(page, "Color", "Green");
    await expect(dialog.getByRole("tab", { name: "Antigravity" })).toHaveCount(0);
    const tabPanel = dialog.getByRole("tabpanel");
    const height = (await tabPanel.boundingBox())?.height;
    expect(height).toBeGreaterThan(0);
    await choose(page, "Reasoning effort", "high");
    await dialog.getByLabel("Maximum turns", { exact: true }).fill("8");
    const windowLimit = tabPanel.getByLabel("Auto Compact Window", { exact: true });
    await expect(windowLimit).toHaveAttribute("min", "100000");
    await windowLimit.fill("100000");
    await tabPanel.getByLabel("Experimental", { exact: true }).fill('{"cacheTtl":"5m"}');
    await tabPanel.getByLabel("Disallowed Tools", { exact: true }).fill("Bash\nEdit");
    const servers = tabPanel.getByPlaceholder('["context7", "playwright"]');
    await servers.fill("{}");
    await expect(servers).toHaveAttribute("aria-invalid", "true");
    await servers.fill('["docs"]');
    await expect(servers).toHaveAttribute("aria-invalid", "false");
    await choose(page, "Run in background", "No");
    await choose(page, "Permission mode", "plan");
    await choose(page, "Permission mode", "Default");
    await choose(page, "Permission mode", "plan");
    await tabPanel
        .getByRole("textbox", { name: "Model", exact: true })
        .fill("claude-haiku-version");
    await dialog.getByRole("tab", { name: "Codex", exact: true }).click();
    expect((await tabPanel.boundingBox())?.height).toBe(height);
    await expect(tabPanel.getByRole("combobox", { name: "Permission mode" })).toHaveCount(0);
    await tabPanel.getByRole("textbox", { name: "Model", exact: true }).fill("custom-codex-model");
    await tabPanel.getByRole("button", { name: /Disables specific Codex features/ }).focus();
    await expect(page.getByRole("tooltip")).toContainText("shell tool");
    await expect(page.getByRole("tooltip")).toContainText(
        /"shell_tool": false.*"apps": false.*"plugins": false.*"memories": false.*"request_permissions_tool": false/s,
    );
    await tabPanel.getByRole("button", { name: /Codex subagents inherit skills/ }).hover();
    await expect(tabPanel.getByText("(skills)", { exact: true })).toBeVisible();
    await expect(tabPanel.getByPlaceholder('{"bundled": {"enabled": false}}')).toHaveValue("");
    await expect(page.getByRole("tooltip")).toContainText(
        /"bundled": \{"enabled": false\}.*"name": "release-check", "enabled": false.*"include_instructions": false/s,
    );
    await dialog.getByRole("tab", { name: "OpenCode", exact: true }).click();
    const model = tabPanel.getByRole("textbox", { name: "Model", exact: true });
    await choose(page, "Reasoning effort", "medium");
    await model.fill("openai/gpt-6.1-sol");
    const variant = tabPanel.getByRole("combobox", { name: "Reasoning effort", exact: true });
    await expect(variant).toHaveText("medium");
    await expect(tabPanel.getByText("(model#variant)", { exact: true })).toBeVisible();
    await choose(page, "Reasoning effort", "high");
    const color = tabPanel.getByRole("textbox", { name: "Color", exact: true });
    await expect(color).toHaveCount(1);
    await expect(tabPanel.getByRole("combobox", { name: "Color", exact: true })).toHaveCount(0);
    await color.fill("#3b82f6");
    await dialog.getByRole("tab", { name: "Claude Code", exact: true }).click();
    await expect(tabPanel.getByRole("textbox", { name: "Model", exact: true })).toHaveValue(
        "claude-haiku-version",
    );
    await expect(dialog.getByText("Tool restrictions apply to Claude Code.")).toBeVisible();
    await expect(
        dialog.getByText("Tool restrictions are skipped for Codex, OpenCode."),
    ).toBeVisible();
    await dialog.getByLabel("Inherit permissions").uncheck();
    await dialog.getByRole("checkbox", { name: "read", exact: true }).check();
    await expect(dialog.getByRole("rowheader", { name: "Search", exact: true })).toBeVisible();
    await expect(dialog.getByRole("checkbox", { name: "Search", exact: true })).toHaveCount(0);
    await dialog.getByRole("checkbox", { name: "grep", exact: true }).check();
    await expect(dialog.getByRole("checkbox", { name: "glob", exact: true })).not.toBeChecked();
    await dialog.getByRole("textbox", { name: "Tool name", exact: true }).fill("Read");
    await expect(dialog.getByRole("button", { name: "Add tool" })).toBeDisabled();
    await dialog.getByRole("textbox", { name: "Tool name", exact: true }).fill("custom_tool");
    await dialog.getByRole("button", { name: "Add tool" }).click();
    await expect(dialog.getByRole("button", { name: "custom_tool ×" })).toBeVisible();
    desktop.reply(
        { type: "subagents", action: { type: "save", previous: null, definition } },
        { subagents: { ...initial, entries: [entry] } },
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    const agent = page.getByRole("switch", { name: "Claude Code · Test reviewer" });
    const previewArgs = { id: definition.id, agent: "claude_code" };
    desktop.resourceReply("preview_subagent", previewArgs, "---\nname: test-reviewer\n---");
    await page.getByRole("button", { name: "View · Test reviewer", exact: true }).click();
    await expect(dialog.locator("pre")).toHaveText("---\nname: test-reviewer\n---");
    desktop.resourceReply(
        "preview_subagent",
        { ...previewArgs, agent: "codex" },
        'name = "test-reviewer"',
    );
    await dialog.getByRole("tab", { name: "Codex", exact: true }).click();
    await expect(dialog.locator("pre")).toHaveText('name = "test-reviewer"');
    await expect(dialog.getByRole("tab", { name: "Antigravity" })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await agent.hover();
    await expect(page.getByRole("tooltip")).toHaveText("Claude Code");
    const global: SubagentEntry = {
        ...entry,
        assignments: [{ target, options: defaults, active: true, conflict: false }],
    };
    desktop.reply(
        {
            type: "subagents",
            action: { type: "assign", id: definition.id, target, options: defaults },
        },
        { subagents: { ...initial, entries: [global] } },
    );
    await agent.click();
    await expect(agent).toBeChecked();

    await page.getByRole("button", { name: "Projects", exact: true }).click();
    await expect(page.getByRole("columnheader", { name: "Local subagents" })).toBeVisible();
    await page.getByRole("button", { name: project.name, exact: true }).click();
    await expect(page.getByRole("heading", { name: "Local MCP" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Local subagents", exact: true })).toBeVisible();
    const localSubagents = page.getByRole("table").filter({ has: agent });
    await Promise.all(
        ["ID", "Name", "Agents"].map((name) =>
            expect(localSubagents.getByRole("columnheader", { name, exact: true })).toHaveCSS(
                "text-align",
                "start",
            ),
        ),
    );
    await expect(localSubagents.getByRole("cell", { name: definition.id, exact: true })).toHaveCSS(
        "text-align",
        "start",
    );
    await agent.hover();
    await expect(page.getByRole("tooltip")).toHaveText("Enabled globally");
    await expect(agent).not.toBeChecked();
    const assigned: SubagentEntry = {
        ...global,
        assignments: [
            ...global.assignments,
            { target: projectTarget, options: defaults, active: true, conflict: false },
        ],
    };
    desktop.reply(
        {
            type: "subagents",
            action: { type: "assign", id: definition.id, target: projectTarget, options: defaults },
        },
        { subagents: { ...initial, entries: [assigned] } },
    );
    await agent.click();
    await page.getByRole("button", { name: /Assignment settings.*Test reviewer/ }).click();
    const options = { supplement: "Use mise run test.", permissions: ["tool:read"] };
    await dialog.getByLabel("Project instructions supplement").fill(options.supplement);
    await dialog.getByRole("checkbox", { name: "Inherit permissions" }).uncheck();
    await dialog.getByRole("checkbox", { name: "read", exact: true }).check();
    await expect(dialog.getByRole("button", { name: "read ×" })).toBeVisible();
    desktop.reply(
        {
            type: "subagents",
            action: { type: "assign", id: definition.id, target: projectTarget, options },
        },
        {
            subagents: {
                ...initial,
                entries: [
                    {
                        ...assigned,
                        assignments: [
                            ...global.assignments,
                            { target: projectTarget, options, active: true, conflict: false },
                        ],
                    },
                ],
            },
        },
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    await page.getByRole("button", { name: /Assignment settings.*Test reviewer/ }).click();
    await expect(dialog.getByLabel("Project instructions supplement")).toHaveValue(
        options.supplement,
    );
    await expect(dialog.getByRole("checkbox", { name: "Inherit permissions" })).not.toBeChecked();
    await expect(dialog.getByRole("button", { name: "read ×" })).toBeVisible();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "Back to Projects" }).click();
    await expect(page.getByRole("row", { name: /Work/ }).getByText(definition.name)).toBeVisible();
});

test("previews, copies, and confirms removal of a discovered definition", async ({
    page,
    desktop,
}) => {
    const item = {
        id: "reviewer",
        target: { agent: codex.id, project: null },
        definition: null,
        permissions: null,
        revision: "source-revision",
        raw: 'custom_setting = "keep"\ndeveloper_instructions = "Read the tests"',
        import_description: null,
        import_instructions: "Read the tests",
        import_settings: { model: "gpt-6-luna", effort: "high" },
    };
    const parsed = {
        ...item,
        id: "parsed-reviewer",
        definition: {
            id: "parsed-reviewer",
            name: "Parsed reviewer",
            description: "Review tests",
            instructions: item.import_instructions,
            color: null,
            permissions: null,
        },
    };
    const view = { entries: [], discovered: [item, parsed], adapters: { codex: {} } };
    await desktop.open({ subagents: { ...view, discovered: [] } });
    await page.getByRole("button", { name: "Subagents", exact: true }).click();
    await expect(page.getByText(item.id, { exact: true })).toHaveCount(0);
    desktop.nextSnapshot({ subagents: view });
    await page.locator(".page-header").getByRole("button", { name: "Refresh" }).click();
    await page
        .getByRole("button", { name: "Import · parsed-reviewer · Codex", exact: true })
        .click();
    await expect(page.getByRole("dialog").getByLabel("ID", { exact: true })).toHaveValue(
        "parsed-reviewer-copy",
    );
    await page
        .getByRole("dialog")
        .getByRole("combobox", { name: "Reasoning effort", exact: true })
        .click();
    await expect(page.getByRole("option")).toHaveText([
        "Default",
        "none",
        "low",
        "medium",
        "high",
        "xhigh",
        "max",
        "ultra",
    ]);
    await page.getByRole("option", { name: "Default", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
    const preview = page.getByRole("button", {
        name: "View · reviewer · Codex",
        exact: true,
    });
    await preview.hover();
    await expect(page.getByRole("tooltip")).toHaveText("View");
    await preview.click();
    let dialog = page.getByRole("dialog");
    await expect(dialog.locator("pre")).toHaveText(item.raw);
    await dialog.getByRole("button", { name: "Import copy", exact: true }).click();
    dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("ID", { exact: true })).toHaveValue("reviewer-copy");
    await expect(dialog.getByLabel("Instructions", { exact: true })).toHaveValue("Read the tests");
    await expect(dialog.getByRole("textbox", { name: "Model", exact: true })).toHaveValue(
        "gpt-6-luna",
    );
    await dialog.getByLabel("When to use").fill("Review tests");
    const definition = {
        id: "reviewer-copy",
        profiles: { codex: { model: "gpt-6-luna", effort: "high" } },
        name: "reviewer",
        description: "Review tests",
        instructions: "Read the tests",
        color: null,
        permissions: null,
    };
    const entries = [{ definition, enabled: true, assignments: [] }];
    desktop.reply(
        { type: "subagents", action: { type: "save", previous: null, definition } },
        { subagents: { ...view, entries } },
    );
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("reviewer-copy", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Delete · reviewer · Codex", exact: true }).click();
    desktop.reply(
        {
            type: "subagents",
            action: {
                type: "delete_discovered",
                id: item.id,
                target: item.target,
                revision: item.revision,
            },
        },
        { subagents: { ...view, entries, discovered: [] } },
    );
    await page.getByRole("dialog").getByRole("button", { name: "Remove subagent" }).click();
    await expect(page.getByText("No unmanaged subagents found")).toBeVisible();
});

test("hides and restores Subagents without changing the other sections", async ({
    page,
    desktop,
}) => {
    const sections = {
        projects: true,
        hooks: true,
        subagents: true,
        catalog: true,
        official: true,
        github: true,
    };
    await desktop.open({ sections });
    const navigation = page.getByRole("navigation");
    await expect(navigation.getByRole("button")).toHaveText([
        "Dashboard",
        "MCP",
        "Hooks",
        "Subagents",
        "Rules",
        "Projects",
        "Settings",
    ]);
    await navigation.getByRole("button", { name: "Settings" }).click();
    const toggle = page.getByRole("switch", { name: "Subagents", exact: true });
    const hidden = { ...sections, subagents: false };
    desktop.reply({ type: "sections", sections: hidden }, { sections: hidden });
    await toggle.click();
    await expect(navigation.getByRole("button", { name: "Subagents" })).toBeHidden();
    await expect(navigation.getByRole("button", { name: "Projects" })).toBeVisible();
    desktop.reply({ type: "sections", sections }, { sections });
    await toggle.click();
    await expect(navigation.getByRole("button", { name: "Subagents" })).toBeVisible();
});
