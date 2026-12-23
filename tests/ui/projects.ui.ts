import { expect } from "@playwright/test";

import type { Project } from "../../src/app/api";
import { codex, fixtureServer, test } from "./fixture";

test("creates a project, assigns a server per agent and refreshes the open project", async ({
    page,
    desktop,
}) => {
    const pi = { ...codex, id: "pi", name: "Pi" };
    const server = { ...fixtureServer, name: "Fixture tools" };
    const project: Project = {
        id: "work",
        name: "Work",
        folder: "/fixture/work",
        agents: {
            codex: {
                path: "/fixture/work/.codex/config.toml",
                error: null,
                servers: {
                    [fixtureServer.id]: { state: "global", owned: false, message: null },
                },
            },
            pi: { path: "/fixture/work/.pi/mcp.json", error: null, servers: {} },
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
        agents: [codex, pi],
        servers: [server],
    });
    await page.getByRole("button", { name: "Projects", exact: true }).click();
    await page.getByRole("button", { name: "Add project" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(project.name);
    desktop.chooseFolder(project.folder);
    const path = dialog.getByRole("textbox", { name: "Project folder" });
    const picker = dialog.getByRole("button", { name: "Choose folder" });
    const pathBox = (await path.boundingBox())!;
    const pickerBox = (await picker.boundingBox())!;
    expect(pickerBox.x).toBeGreaterThan(pathBox.x + pathBox.width / 2);
    expect(pickerBox.x + pickerBox.width).toBeLessThan(pathBox.x + pathBox.width);
    await picker.click();
    await expect(path).toHaveValue(project.folder);
    desktop.reply(
        { type: "save_project", id: null, name: project.name, folder: project.folder },
        { projects: [project] },
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    const projectLink = page.getByRole("button", { name: project.name, exact: true });
    const localServers = page.getByRole("row", { name: project.name }).getByRole("cell").first();
    await expect(page.getByRole("columnheader", { name: "Local MCP" })).toBeVisible();
    await expect(localServers).toHaveText("None");
    await expect(page.getByRole("row", { name: project.name }).getByRole("cell").nth(1)).toHaveText(
        "None",
    );
    await expect(page.getByText(project.folder, { exact: true })).toBeHidden();
    await projectLink.hover();
    await expect(page.getByRole("tooltip")).toHaveText(project.folder);
    await projectLink.click();
    const mcpTable = page
        .getByRole("table")
        .filter({ has: page.getByRole("switch", { name: "Pi · Fixture tools" }) });
    await expect(mcpTable.getByRole("columnheader")).toHaveText(["ID", "Name", "Agents"]);
    await expect(mcpTable.getByRole("cell", { name: server.key, exact: true })).toBeVisible();
    await expect(mcpTable.getByRole("rowheader", { name: server.name, exact: true })).toBeVisible();
    const global = page.getByRole("switch", { name: "Codex · Fixture tools" });
    const local = page.getByRole("switch", { name: "Pi · Fixture tools" });
    await expect(global).toBeChecked();
    await expect(global).toBeDisabled();
    await expect(global).toHaveAccessibleDescription("Enabled globally");
    await expect(local).toBeEnabled();

    const assign = {
        type: "project_assign",
        project: project.id,
        server: fixtureServer.id,
        agent: pi.id,
        enabled: true,
    } as const;
    const assigned: Project = {
        ...project,
        agents: {
            ...project.agents,
            pi: {
                ...project.agents.pi,
                servers: {
                    [fixtureServer.id]: { state: "local", owned: true, message: null },
                },
            },
        },
    };
    desktop.reply(assign, { projects: [assigned] });
    await local.click();
    await expect(local).toBeChecked();
    await expect(local).toHaveAccessibleDescription("Enabled in this project");
    await page.getByRole("button", { name: "Back to Projects" }).click();
    await expect(localServers).toHaveText(server.name);
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    await page.getByRole("switch", { name: "Pi · Fixture tools" }).click();
    const conflict = page.getByRole("dialog", { name: "MCP is assigned to projects" });
    await expect(conflict).toBeVisible();
    await conflict.getByRole("button", { name: "Work", exact: true }).click();
    await expect(local).toBeChecked();

    const refresh = page.locator(".page-header").getByRole("button", { name: "Refresh" });
    await expect(refresh).toHaveText("");
    desktop.nextSnapshot({
        projects: [
            {
                ...assigned,
                agents: {
                    ...assigned.agents,
                    pi: {
                        ...assigned.agents.pi,
                        servers: {
                            [fixtureServer.id]: {
                                state: "conflict",
                                owned: true,
                                message: "Edited externally",
                            },
                        },
                    },
                },
            },
        ],
    });
    await refresh.click();
    await expect(local).toBeDisabled();
    await expect(local).toHaveAccessibleDescription("Edited externally");
    await expect(page.getByRole("heading", { name: project.name })).toBeVisible();
    const release = page.getByRole("button", { name: "Stop managing · Pi · Fixture tools" });
    page.once("dialog", (prompt) => prompt.dismiss());
    await release.click();
    await expect(release).toBeEnabled();
    desktop.reply(
        { type: "project_release", project: project.id, server: server.id, agent: pi.id },
        { projects: [project] },
    );
    page.once("dialog", (prompt) => prompt.accept());
    await release.click();
    await expect(release).toHaveCount(0);
    const missing: Project = {
        ...assigned,
        agents: {
            ...assigned.agents,
            pi: {
                ...assigned.agents.pi,
                servers: {
                    [fixtureServer.id]: { state: "missing", owned: true, message: null },
                },
            },
        },
    };
    desktop.nextSnapshot({ agents: [codex, { ...pi, enabled: false }], projects: [missing] });
    await refresh.click();
    await expect(local).toBeDisabled();
    const unassign = page.getByRole("button", {
        name: "Remove project assignment · Pi · Fixture tools",
    });
    await expect(unassign).toBeEnabled();
    desktop.reply({ ...assign, enabled: false }, { projects: [project] });
    await unassign.click();
    await expect(unassign).toHaveCount(0);
    await page.getByRole("button", { name: "Back to Projects" }).click();
    await expect(localServers).toHaveText("None");
});

test("edits a project and confirms removing it from the catalog", async ({ page, desktop }) => {
    const project: Project = { id: "work", name: "Work", folder: "/fixture/work", agents: {} };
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
    });
    await page.getByRole("button", { name: "Projects", exact: true }).click();
    await page.getByRole("button", { name: "Edit project · Work" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Project folder")).toHaveValue(project.folder);
    await dialog.getByLabel("Name").fill("New name");
    desktop.reply(
        { type: "save_project", id: project.id, name: "New name", folder: project.folder },
        { projects: [{ ...project, name: "New name" }] },
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    const remove = page.getByRole("button", { name: "Remove project · New name" });
    await remove.click();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(remove).toBeVisible();
    await remove.click();
    desktop.reply({ type: "remove_project", id: project.id }, { projects: [] });
    await dialog.getByRole("button", { name: "Remove project" }).click();
    await expect(page.getByText("No projects yet")).toBeVisible();
});

test("shows only the current project's hooks and summarizes applied hooks", async ({
    page,
    desktop,
}) => {
    const hook = {
        id: "local",
        agent: codex.id,
        event: "SessionStart",
        matcher: "startup",
        enabled: true,
        applied: true,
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
        projects: [
            { id: "work", name: "Work", folder: "/fixture/work", agents: {} },
            { id: "other", name: "Other", folder: "/fixture/other", agents: {} },
        ],
        hook_counts: {
            total: 3,
            enabled: 2,
            applied: {},
            projects: {
                work: [
                    hook,
                    {
                        ...hook,
                        id: "disabled",
                        event: "Stop",
                        matcher: null,
                        enabled: false,
                        applied: false,
                    },
                ],
                other: [{ ...hook, event: "PostToolUse", matcher: null }],
            },
        },
    });
    await page.getByRole("button", { name: "Projects", exact: true }).click();
    const work = page.getByRole("row", { name: "Work" });
    await expect(work.getByRole("cell").nth(1)).toHaveText("SessionStart · startup");
    await work.getByRole("button", { name: "Work", exact: true }).click();
    const hooks = page.getByRole("region", { name: "Local hooks" });
    await expect(hooks.getByRole("rowheader")).toHaveText(["SessionStart · startup", "Stop"]);
    await expect(hooks.getByRole("row", { name: /SessionStart/ }).getByRole("cell")).toHaveText([
        "Codex",
        "Enabled",
    ]);
    await expect(hooks.getByRole("row", { name: /Stop/ }).getByRole("cell")).toHaveText([
        "Codex",
        "Disabled",
    ]);
    await expect(page.getByRole("heading", { level: 3 })).toHaveText([
        "Local MCP",
        "Local hooks",
        "Project rules",
        "Local subagents",
    ]);
});

test("hides and restores hook UI independently of Projects", async ({ page, desktop }) => {
    const sections = {
        hooks: true,
        subagents: true,
        projects: true,
        catalog: true,
        official: true,
        github: true,
    };
    await desktop.open({
        sections,
        projects: [{ id: "work", name: "Work", folder: "/fixture/work", agents: {} }],
    });
    const nav = page.getByRole("navigation");
    const settings = nav.getByRole("button", { name: "Settings", exact: true });
    const hooks = nav.getByRole("button", { name: "Hooks", exact: true });
    const projects = nav.getByRole("button", { name: "Projects", exact: true });
    const toggle = page.getByRole("switch", { name: "Hooks", exact: true });
    await settings.click();
    await expect(toggle).toBeChecked();
    const hidden = { ...sections, hooks: false };
    desktop.reply({ type: "sections", sections: hidden }, { sections: hidden });
    await toggle.click();
    await expect(hooks).toBeHidden();
    await projects.click();
    await expect(page.getByRole("columnheader", { name: "Local hooks" })).toBeHidden();
    await page.getByRole("button", { name: "Work", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Local MCP" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Local hooks" })).toBeHidden();
    await nav.getByRole("button", { name: "Dashboard", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Applied hooks" })).toBeHidden();

    await settings.click();
    desktop.reply({ type: "sections", sections }, { sections });
    await toggle.click();
    await expect(hooks).toBeVisible();
    await projects.click();
    await expect(page.getByRole("columnheader", { name: "Local hooks" })).toBeVisible();
});

test("edits the instruction file for a selected project", async ({ desktop, page }) => {
    const project: Project = { id: "work", name: "Work", folder: "/fixture/work", agents: {} };
    const display_path = "~/work/AGENTS.md";
    await desktop.open({
        sections: {
            projects: true,
            hooks: false,
            subagents: false,
            catalog: true,
            official: true,
            github: true,
        },
        projects: [project],
        agents: [codex],
    });
    desktop.resourceReply(
        "read_rules",
        { agent: null, project: project.id },
        { display_path, text: "# Initial", revision: "before" },
    );
    await page.getByRole("button", { name: "Projects", exact: true }).click();
    await page.getByRole("button", { name: "Work", exact: true }).click();
    const rules = page.getByRole("region", { name: "Project rules" });
    await expect(rules.getByRole("textbox", { name: "Instructions (Markdown)" })).toHaveValue(
        "# Initial",
    );
    await expect(rules.getByText(display_path)).toHaveCount(0);
    await expect(rules.getByText("Codex")).toHaveCount(0);
    await rules.getByRole("textbox").fill("# Revised");
    desktop.resourceReply(
        "save_rules",
        { agent: null, project: project.id, revision: "before", text: "# Revised" },
        { display_path, text: "# Revised", revision: "after" },
    );
    await rules.getByRole("button", { name: "Save", exact: true }).click();
    await expect(rules.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await expect(rules.getByRole("textbox")).toHaveValue("# Revised");
});

test("keeps a project rules draft when returning to the project list", async ({
    desktop,
    page,
}) => {
    const project: Project = { id: "work", name: "Work", folder: "/fixture/work", agents: {} };
    const scope = { agent: null, project: project.id };
    const display_path = "~/work/AGENTS.md";
    await desktop.open({
        projects: [project],
        sections: {
            projects: true,
            hooks: false,
            subagents: false,
            catalog: true,
            official: true,
            github: true,
        },
    });
    desktop.resourceReply("read_rules", scope, {
        display_path,
        text: "# Initial",
        revision: "before",
    });
    await page.getByRole("button", { name: "Projects", exact: true }).click();
    const open = page.getByRole("button", { name: "Work", exact: true });
    const back = page.getByRole("button", { name: "Back to Projects" });
    const rules = page.getByRole("region", { name: "Project rules" });
    const editor = rules.getByRole("textbox");
    const save = rules.getByRole("button", { name: "Save", exact: true });
    await open.click();
    await expect(editor).toHaveValue("# Initial");
    await editor.fill("# Draft");
    await back.click();
    await open.click();
    await expect(editor).toHaveValue("# Draft");
    await expect(save).toBeEnabled();
    desktop.resourceReply(
        "save_rules",
        { ...scope, revision: "before", text: "# Draft" },
        { display_path, text: "# Draft", revision: "saved" },
    );
    await save.click();
    await expect(editor).toBeEnabled();
    await expect(save).toBeDisabled();
    await back.click();
    desktop.resourceReply("read_rules", scope, {
        display_path,
        text: "# External",
        revision: "later",
    });
    await open.click();
    await expect(editor).toHaveValue("# External");
});

test("review: returning during a save uses the new rules revision", async ({ page, desktop }) => {
    const project: Project = { id: "work", name: "Work", folder: "/fixture/work", agents: {} };
    const scope = { agent: null, project: project.id };
    const display_path = "~/work/AGENTS.md";
    await desktop.open({
        projects: [project],
        sections: {
            projects: true,
            hooks: false,
            subagents: false,
            catalog: true,
            official: true,
            github: true,
        },
    });
    desktop.resourceReply("read_rules", scope, { display_path, text: "old", revision: "r1" });
    await page.getByRole("button", { name: "Projects", exact: true }).click();
    const open = page.getByRole("button", { name: "Work", exact: true });
    await open.click();
    const rules = page.getByRole("region", { name: "Project rules" });
    const editor = rules.getByRole("textbox");
    const save = rules.getByRole("button", { name: "Save", exact: true });
    await editor.fill("one");
    let notify!: () => void;
    const started = new Promise<void>((resolve) => {
        notify = resolve;
    });
    let release!: () => void;
    const finish = new Promise<void>((resolve) => {
        release = resolve;
    });
    await page.exposeFunction("holdSave", () => {
        notify();
        return finish;
    });
    await page.evaluate(() => {
        const api = Reflect.get(window, "__TAURI_INTERNALS__");
        const invoke = api.invoke;
        api.invoke = async (name: string, args: unknown) => {
            if (name === "save_rules") {
                await Reflect.get(window, "holdSave")();
            }
            return invoke(name, args);
        };
    });
    desktop.resourceReply(
        "save_rules",
        { ...scope, text: "one", revision: "r1" },
        { display_path, text: "one formatted", revision: "r2" },
    );
    await save.click();
    await started;
    await page.getByRole("button", { name: "Back to Projects" }).click();
    await open.click();
    await expect(editor).toBeVisible();
    release();
    await expect(editor).toHaveValue("one formatted");
    await editor.fill("two");
    desktop.resourceReply(
        "save_rules",
        { ...scope, text: "two", revision: "r2" },
        { display_path, text: "two", revision: "r3" },
    );
    await save.click();
    await expect(save).toBeDisabled();
});

test("confirms releasing only the selected unavailable project resource", async ({
    desktop,
    page,
}) => {
    const target = { agent: "codex", project: "work" };
    const hook = {
        agent: "pi",
        id: "stale",
        event: "Stop",
        matcher: null,
        applied: false,
        enabled: true,
        unavailable: true,
    };
    const emptyHooks = { total: 0, enabled: 0, applied: {}, projects: {} };
    const emptySubagents = { adapters: { codex: {} }, entries: [], discovered: [] };
    await desktop.open({
        sections: {
            projects: true,
            catalog: true,
            hooks: true,
            subagents: true,
            official: true,
            github: true,
        },
        projects: [{ id: "work", name: "Work", folder: "/fixture/work", agents: {} }],
        hook_counts: { ...emptyHooks, total: 1, enabled: 1, projects: { work: [hook] } },
        subagents: {
            ...emptySubagents,
            entries: [
                {
                    definition: {
                        id: "reviewer",
                        name: "Review",
                        description: "Check",
                        instructions: "Inspect",
                        color: null,
                    },
                    enabled: true,
                    assignments: [
                        {
                            target,
                            options: { supplement: "", permissions: null },
                            active: false,
                            conflict: true,
                        },
                    ],
                },
            ],
        },
    });
    await page.getByRole("button", { name: "Projects", exact: true }).click();
    await page.getByRole("button", { name: "Work", exact: true }).click();
    const releaseHook = page
        .getByRole("region", { name: "Local hooks" })
        .getByRole("button", { name: "Stop managing" });
    const releaseAgent = page.getByRole("button", { name: "Stop managing · codex · reviewer" });
    const dialog = page.getByRole("dialog");
    const confirm = dialog.getByRole("button", { name: "Stop managing" });
    await releaseHook.click();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(releaseHook).toBeVisible();
    await releaseHook.click();
    desktop.reply(
        { type: "release_project_hook", agent: "pi", project: "work", id: "stale" },
        { hook_counts: emptyHooks },
    );
    await confirm.click();
    await expect(releaseHook).toHaveCount(0);
    await releaseAgent.click();
    desktop.reply(
        { type: "subagents", action: { type: "release", id: "reviewer", target } },
        { subagents: emptySubagents },
    );
    await confirm.click();
    await expect(releaseAgent).toHaveCount(0);
});
