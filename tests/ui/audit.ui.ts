import { expect } from "@playwright/test";

import { codex, fixtureServer, test } from "./fixture";
test("project assignments remain counted when global switch is off", async ({ page, desktop }) => {
    await desktop.open({
        projects: [{ id: "work", name: "Work", folder: "/fixture/work", agents: {} }],
        subagents: {
            adapters: { codex: {} },
            discovered: [],
            entries: [
                {
                    definition: {
                        id: "review",
                        name: "Review",
                        description: "Test",
                        instructions: "Review",
                        color: null,
                    },
                    enabled: false,
                    assignments: [
                        {
                            target: { agent: codex.id, project: "work" },
                            options: { supplement: "", permissions: null },
                            active: true,
                            conflict: false,
                        },
                    ],
                },
            ],
        },
    });
    const cells = page.getByRole("region", { name: "Applied subagents" }).getByRole("cell");
    expect(await cells.allTextContents()).toEqual(["0", "1"]);
});
test("saving an override keeps the unsaved default or warns before losing it", async ({
    page,
    desktop,
}) => {
    const server = {
        ...fixtureServer,
        connection: { type: "http" as const, url: "https://old.test" },
    };
    await desktop.open({ servers: [server] });
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    const edit = page.getByRole("button", { name: "Edit server", exact: true });
    await edit.click();
    const editor = page.getByRole("dialog");
    const url = editor.getByRole("textbox", { name: "Endpoint URL" });
    await url.fill("https://new-default.test");
    await editor.getByRole("combobox", { name: "Connection for" }).click();
    await page.getByRole("option", { name: "Codex", exact: true }).click();
    const connection = { type: "http" as const, url: "https://codex.test" };
    await url.fill(connection.url);
    desktop.reply(
        { type: "agent_connection", server: server.id, agent: "codex", connection },
        { servers: [{ ...server, agent_connections: { codex: connection } }] },
    );
    await editor.getByRole("button", { name: "Save", exact: true }).click();
    await expect(editor).toBeHidden();
    await edit.click();
    expect(await url.inputValue()).toBe("https://new-default.test");
});

test("editing legacy Antigravity permissions does not select extra tools", async ({
    desktop,
    page,
}) => {
    const agent = { ...codex, id: "antigravity", name: "Antigravity" };
    const target = { agent: agent.id, project: null };
    const options = { supplement: "", permissions: ["search", "edit"] };
    const assignment = { target, options, active: true, conflict: false };
    const definition = {
        id: "review",
        name: "Review",
        description: "Test",
        instructions: "Review",
        color: null,
    };
    await desktop.open({
        agents: [agent],
        subagents: {
            discovered: [],
            adapters: {
                antigravity: {
                    read: ["read"],
                    search: ["glob", "grep"],
                    edit: ["edit", "write"],
                    shell: ["bash"],
                },
            },
            entries: [{ definition, enabled: true, assignments: [assignment] }],
        },
    });
    await page.getByRole("button", { name: "Subagents", exact: true }).click();
    await page.getByRole("button", { name: /Assignment settings/ }).click();
    const panel = page.getByRole("dialog");
    await panel.getByRole("checkbox", { name: "read", exact: true }).check();
    const checked = await panel.getByRole("checkbox", { checked: true }).evaluateAll((nodes) =>
        nodes
            .map((node) => node.closest("label")?.textContent?.trim() ?? "")
            // eslint-disable-next-line unicorn/no-array-sort -- ES2022 target.
            .sort((a, b) => a.localeCompare(b)),
    );
    expect(checked).toEqual(["edit", "grep", "read"]);
});
