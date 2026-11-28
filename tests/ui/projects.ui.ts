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
        sections: { projects: true, catalog: true, subagents: true, official: true, github: true },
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
    await expect(
        page.getByRole("columnheader", { name: "Locally enabled MCP servers" }),
    ).toBeVisible();
    await expect(localServers).toHaveText("None");
    await expect(page.getByText(project.folder, { exact: true })).toBeHidden();
    await projectLink.hover();
    await expect(page.getByRole("tooltip")).toHaveText(project.folder);
    await projectLink.click();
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
    await page.getByRole("button", { name: "Library", exact: true }).click();
    await page.getByRole("switch", { name: "Pi · Fixture tools" }).click();
    const conflict = page.getByRole("dialog", { name: "MCP is assigned to projects" });
    await expect(conflict).toBeVisible();
    await conflict.getByRole("button", { name: "Work", exact: true }).click();
    await expect(local).toBeChecked();

    const refresh = page.getByRole("button", { name: "Refresh" });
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
});

test("edits a project and confirms removing it from the catalog", async ({ page, desktop }) => {
    const project: Project = { id: "work", name: "Work", folder: "/fixture/work", agents: {} };
    await desktop.open({
        sections: { projects: true, catalog: true, subagents: true, official: true, github: true },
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
