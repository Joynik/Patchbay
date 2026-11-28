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
        color: "green",
        permissions: ["read"],
        settings: { effort: "high", maxTurns: 8, background: false, permissionMode: "plan" },
        profiles: {
            claude_code: { model: "sonnet", tools: ["Read", "Grep"] },
            codex: { model: "custom-codex-model" },
        },
    };
    const target = { agent: claude.id, project: null };
    const projectTarget = { ...target, project: project.id };
    const defaults = { supplement: "", permissions: null };
    const entry: SubagentEntry = { definition, enabled: true, assignments: [] };
    const initial: SubagentSnapshot = {
        entries: [],
        discovered: [],
        adapters: { claude_code: { read: ["Read"], shell: ["Bash"] } },
    };
    await desktop.open({
        sections: { projects: true, catalog: true, subagents: true, official: true, github: true },
        projects: [project],
        agents: [claude, codex],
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
    await choose(page, "Reasoning effort", "high");
    await dialog.getByLabel("Maximum turns", { exact: true }).fill("8");
    await choose(page, "Run in background", "No");
    await choose(page, "Permission mode", "plan");
    await choose(page, "Permission mode", "Default");
    await choose(page, "Permission mode", "plan");
    await choose(page, "Agent-specific settings", "Claude Code");
    await choose(page, "Model", "sonnet");
    await dialog.getByLabel("Exact tool names, one per line").fill("Read\nGrep");
    await choose(page, "Agent-specific settings", "Codex");
    await choose(page, "Model", "Configure manually");
    await dialog.getByRole("textbox", { name: "Configure manually" }).fill("custom-codex-model");
    await choose(page, "Agent-specific settings", "Claude Code");
    await expect(dialog.getByRole("combobox", { name: "Model", exact: true })).toHaveText("sonnet");
    await dialog.getByLabel("Inherit permissions").uncheck();
    await dialog.getByRole("checkbox", { name: "Read files" }).check();
    desktop.reply(
        { type: "subagents", action: { type: "save", previous: null, definition } },
        { subagents: { ...initial, entries: [entry] } },
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    const agent = page.getByRole("switch", { name: "Claude Code · Test reviewer" });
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
    await expect(page.getByRole("heading", { name: "MCP servers" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Subagents", exact: true })).toBeVisible();
    await expect(agent).toHaveAttribute("title", "Enabled globally");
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
    const options = { supplement: "Use mise run test.", permissions: ["read"] };
    await dialog.getByLabel("Project instructions supplement").fill(options.supplement);
    await dialog.getByRole("checkbox", { name: "Inherit permissions" }).uncheck();
    await dialog.getByRole("searchbox", { name: "Tool permissions" }).fill("Read");
    await dialog.getByRole("checkbox", { name: "Read files" }).check();
    await expect(dialog.getByRole("button", { name: "Read files ×" })).toBeVisible();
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
    const view = { entries: [], discovered: [item], adapters: {} };
    await desktop.open({ subagents: view });
    await page.getByRole("button", { name: "Subagents", exact: true }).click();
    await page
        .getByRole("button", { name: "View details · reviewer · Codex · Global", exact: true })
        .click();
    let dialog = page.getByRole("dialog");
    await expect(dialog.locator("pre")).toHaveText(item.raw);
    await dialog.getByRole("button", { name: "Import copy", exact: true }).click();
    dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("ID", { exact: true })).toHaveValue("reviewer-copy");
    await expect(dialog.getByLabel("Instructions", { exact: true })).toHaveValue("Read the tests");
    await expect(dialog.getByRole("combobox", { name: "Model", exact: true })).toHaveText(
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
    await page
        .getByRole("button", { name: "Remove subagent · reviewer · Codex · Global", exact: true })
        .click();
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
        subagents: true,
        catalog: true,
        official: true,
        github: true,
    };
    await desktop.open({ sections });
    const navigation = page.getByRole("navigation");
    await expect(navigation.getByRole("button")).toHaveText([
        "Dashboard",
        "Library",
        "Subagents",
        "Projects",
        "MCP Catalog",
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
