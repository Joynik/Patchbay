import { readFileSync } from "node:fs";

import { expect } from "@playwright/test";

import { parseServerJson } from "../../src/pages/library/server-json";
import { codex, fixtureServer, test } from "./fixture";

function errorDialog(page: import("@playwright/test").Page) {
    return page.getByRole("dialog", { name: "Error", exact: true });
}

async function closeError(page: import("@playwright/test").Page) {
    await errorDialog(page).getByRole("button", { name: "Close", exact: true }).click();
}

test("adds an HTTP server, edits all its fields and confirms removal", async ({
    page,
    desktop,
}) => {
    await desktop.open();
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    await expect(page.getByText("No servers in the library")).toBeVisible();

    const connection = { type: "http", url: "https://example.test/mcp" } as const;
    const remote = {
        ...fixtureServer,
        name: "Remote MCP",
        key: "remote",
        connection,
    };
    desktop.reply(
        {
            type: "add",
            key: remote.key,
            name: remote.name,
            connection,
        },
        { servers: [remote] },
    );
    await page.getByRole("button", { name: "Add server" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox", { name: "ID", exact: true }).fill(remote.key);
    await dialog.getByRole("combobox", { name: "Transport" }).click();
    await page.getByRole("option", { name: "Streamable HTTP" }).click();
    await expect(dialog.getByRole("textbox", { name: "Command", exact: true })).toBeHidden();
    await dialog.getByLabel("Endpoint URL").fill(connection.url);
    await expect(dialog.getByRole("textbox", { name: "Description", exact: true })).toHaveCount(0);
    await dialog.getByRole("textbox", { name: "Title", exact: true }).fill(remote.name);
    await dialog.getByRole("button", { name: "Save" }).click();

    const row = page.getByRole("row").filter({ hasText: /remote/i });
    await expect(row.getByRole("cell", { name: remote.key, exact: true })).toBeVisible();
    await expect(row.getByRole("rowheader")).toHaveText(remote.name);
    const headers = page.getByRole("columnheader");
    await expect(headers.nth(1)).toHaveText("Title");
    await expect(headers.nth(2)).toHaveText("Transport");
    const transport = row.getByRole("cell").nth(1);
    await expect(transport).toHaveText("HTTP");
    await row.getByRole("button", { name: "Edit server" }).click();
    const name = dialog.getByRole("textbox", { name: "Title", exact: true });
    const serverId = dialog.getByRole("textbox", { name: "ID", exact: true });
    await expect(serverId).toHaveValue(remote.key);
    await expect(serverId).not.toBeEditable();
    await expect(name).toHaveValue(remote.name);
    await expect(dialog.getByLabel("Endpoint URL")).toHaveValue(connection.url);
    const edited = {
        ...remote,
        name: "Remote Updated",
        connection: { type: "stdio" as const, command: "runner", args: ["--flag"] },
    };
    desktop.reply(
        {
            type: "edit",
            server: remote.id,
            name: edited.name,
            connection: edited.connection,
        },
        { servers: [edited] },
    );
    await name.fill(edited.name);
    await dialog.getByRole("combobox", { name: "Transport" }).click();
    await page.getByRole("option", { name: "stdio" }).click();
    await dialog.getByLabel("Command", { exact: true }).fill(edited.connection.command);
    await dialog.getByLabel("Arguments, one per line").fill("--flag");
    await expect(dialog.getByRole("textbox", { name: "Description", exact: true })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(row).toContainText(edited.name);
    await expect(transport).toHaveText("stdio");

    await row.getByRole("button", { name: "Remove server" }).click();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: "Remove server" }).click();
    desktop.reply({ type: "remove", server: remote.id }, { servers: [] });
    await dialog.getByRole("button", { name: "Remove server" }).click();
    await expect(row).toBeHidden();
    await expect(page.getByText("No servers in the library")).toBeVisible();
});

test("keeps the form open on a rejected add and sends stdio arguments separately", async ({
    page,
    desktop,
}) => {
    await desktop.open();
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    await page.getByRole("button", { name: "Add server" }).click();
    const dialog = page.getByRole("dialog");
    const args = ["--label", "two words"];
    const connection = { type: "stdio" as const, command: "/usr/bin/true", args };
    const action = {
        type: "add" as const,
        key: fixtureServer.key,
        name: fixtureServer.name,
        connection,
    };
    await dialog.getByRole("textbox", { name: "ID", exact: true }).fill(fixtureServer.key);
    await dialog.getByRole("textbox", { name: "Command", exact: true }).fill(connection.command);
    await dialog.getByLabel("Arguments, one per line").fill(args.join("\n"));
    const commandInput = dialog.getByRole("textbox", { name: "Command", exact: true });
    const argsInput = dialog.getByLabel("Arguments, one per line");
    const save = dialog.getByRole("button", { name: "Save" });
    await commandInput.fill("npx -y package");
    await save.click();
    await expect(errorDialog(page)).toContainText("executable name or path");
    await closeError(page);
    await commandInput.fill(connection.command);
    await argsInput.fill("--label\n   \ntwo words");
    await save.click();
    await expect(errorDialog(page)).toContainText("one non-blank argument per line");
    await closeError(page);
    await argsInput.fill(args.join("\n"));
    await dialog.getByRole("tab", { name: "JSON" }).click();
    const json = dialog.getByRole("textbox", { name: "JSON", exact: true });
    expect(JSON.parse(await json.inputValue())).toEqual({
        mcpServers: { [fixtureServer.key]: connection },
    });
    await json.fill(JSON.stringify({ ...connection, args: ["--from-json"] }));
    await dialog.getByRole("tab", { name: "Fields" }).click();
    await expect(argsInput).toHaveValue("--from-json");
    await argsInput.fill(args.join("\n"));
    desktop.reply(action, new Error("This server name is already in the library"));
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(errorDialog(page)).toContainText("This server name is already in the library");
    await closeError(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Arguments, one per line")).toHaveValue(args.join("\n"));

    desktop.reply(action, { servers: [{ ...fixtureServer, connection }] });
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("rowheader", { name: /fixture/ })).toBeVisible();
});

test("adopts a discovered entry and keeps unrelated entries outside the library", async ({
    page,
    desktop,
}) => {
    const unmanaged = { key: "other", supported: true };
    const second = { ...codex, id: "other-agent", name: "Other Agent" };
    const adopted = { ...fixtureServer, agents: [codex.id, second.id] };
    await desktop.open({
        agents: [
            {
                ...codex,
                enabled: false,
                discovered: [{ key: adopted.key, supported: true }, unmanaged],
            },
            {
                ...second,
                discovered: [
                    { key: adopted.key, supported: true },
                    { key: unmanaged.key, supported: false },
                ],
            },
        ],
    });
    await page.getByRole("button", { name: "Settings" }).click();
    await expect(page.getByRole("button", { name: "Manage · fixture", exact: true })).toHaveCount(
        0,
    );
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    const discovered = page.getByRole("region", { name: "Discovered servers" });
    const entry = discovered.getByRole("row").filter({ hasText: /^fixture/ });
    desktop.reply(
        { type: "adopt", agents: [codex.id, second.id], key: adopted.key },
        {
            servers: [adopted],
            agents: [
                { ...codex, discovered: [unmanaged], applied: 1 },
                { ...second, discovered: [{ key: unmanaged.key, supported: false }] },
            ],
        },
    );
    const adopt = entry.getByRole("button", { name: "Manage · fixture", exact: true });
    await adopt.hover();
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await expect(page.getByRole("tooltip")).toHaveText("Manage");
    await adopt.click();
    await expect(entry).toBeHidden();
    await expect(page.getByRole("menu")).toHaveCount(0);
    const grouped = discovered.getByRole("row").filter({ hasText: /^other/ });
    await expect(grouped).toHaveCount(1);
    await expect(grouped).toContainText("Codex");
    await expect(grouped.getByRole("listitem").filter({ hasText: /^Codex$/ })).toBeVisible();
    await expect(
        grouped
            .getByRole("listitem")
            .filter({ hasText: /^Codex$/ })
            .locator("img:visible"),
    ).toHaveCount(1);
    await expect(
        grouped
            .getByRole("listitem")
            .filter({ hasText: "Other Agent · Unsupported configuration" }),
    ).toBeVisible();
    await expect(grouped).toContainText("Unsupported configuration");
    const managed = page.getByRole("region", { name: "Managed servers" });
    await expect(managed.getByRole("switch", { name: "Codex · fixture" })).toBeChecked();
    await expect(managed.getByRole("switch", { name: "Other Agent · fixture" })).toBeChecked();
    await expect(managed.getByRole("rowheader", { name: /other/ })).toHaveCount(0);

    await managed.getByRole("button", { name: "Stop managing" }).click();
    const release = page.getByRole("dialog", { name: "Stop managing" });
    desktop.reply(
        { type: "release", server: adopted.id },
        {
            servers: [],
            agents: [
                { ...codex, discovered: [{ key: adopted.key, supported: true }, unmanaged] },
                { ...second, discovered: [{ key: adopted.key, supported: true }] },
            ],
        },
    );
    await release.getByRole("button", { name: "Stop managing" }).click();
    await expect(release).toBeHidden();
    await expect(managed.getByText("No servers in the library")).toBeVisible();
    await expect(managed.getByRole("rowheader")).toHaveCount(0);
    await expect(entry.getByRole("listitem").filter({ hasText: /^Codex$/ })).toBeVisible();
    await expect(entry.getByRole("listitem").filter({ hasText: /^Other Agent$/ })).toBeVisible();
});

test("compares conflicting discoveries and imports the chosen connection", async ({
    page,
    desktop,
}) => {
    const key = fixtureServer.key;
    const codexConnection = fixtureServer.connection;
    const piConnection = { type: "http" as const, url: "https://example.test/pi" };
    const codexWithServer = {
        ...codex,
        discovered: [{ key, supported: true, connection: codexConnection }],
    };
    const pi = {
        ...codex,
        id: "pi",
        name: "Pi",
        discovered: [{ key, supported: true, connection: piConnection }],
    };
    await desktop.open({ agents: [codexWithServer, pi] });
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    const discovered = page.getByRole("region", { name: "Discovered servers" });
    const manage = discovered.getByRole("button", { name: `Manage · ${key}` });
    const review = page.getByRole("dialog", { name: `Compare connections · ${key}` });
    await manage.click();
    await expect(review).toContainText("/usr/bin/true");
    await expect(review).toContainText(piConnection.url);
    await review.getByRole("radio", { name: "Pi" }).check();
    desktop.reply(
        { type: "adopt", key, agents: ["pi"], expected: piConnection },
        {
            servers: [{ ...fixtureServer, connection: piConnection, agents: ["pi"] }],
            agents: [codexWithServer, { ...pi, discovered: [] }],
        },
    );
    await review.getByRole("button", { name: "Manage", exact: true }).click();
    await expect(review).toBeHidden();
    await expect(page.getByRole("switch", { name: `Pi · ${key}` })).toBeChecked();
    await expect(discovered.getByRole("listitem").filter({ hasText: /^Codex$/ })).toBeVisible();

    await manage.click();
    await expect(review.getByRole("radio", { name: "Codex" })).toBeDisabled();
    await expect(review.getByRole("button", { name: "Manage", exact: true })).toBeDisabled();
    await review.getByRole("button", { name: "Edit server" }).click();
    await expect(
        page.getByRole("dialog", { name: "Edit server" }).getByLabel("Endpoint URL"),
    ).toHaveValue(piConnection.url);
});

test("hides one agent’s discovered server and restores it from the collapsed list", async ({
    page,
    desktop,
}) => {
    const key = "example";
    const discovery = { key, supported: true, revision: "fixture-revision" };
    const first = { ...codex, discovered: [discovery] };
    const second = { ...codex, id: "pi", name: "Pi", discovered: [discovery] };
    await desktop.open({ agents: [first, second] });
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    const discovered = page.getByRole("region", { name: "Discovered servers" });
    const hide = discovered.getByRole("button", { name: "Hide · example" });
    await hide.click();
    const dialog = page.getByRole("dialog", { name: "Hide · example" });
    await dialog.getByRole("checkbox", { name: "Pi" }).uncheck();
    desktop.reply(
        { type: "discovery_visibility", key, agents: ["codex"], hidden: true },
        { agents: [{ ...first, discovered: [{ ...discovery, hidden: true }] }, second] },
    );
    await dialog.getByRole("button", { name: "Hide", exact: true }).click();
    await expect(dialog).toBeHidden();
    const row = discovered.getByRole("row").filter({ hasText: key });
    await expect(row).toContainText("Pi");
    await expect(row).not.toContainText("Codex");

    const summary = page.getByText("Hidden servers · 1", { exact: true });
    const restore = page.getByRole("button", { name: "Restore to discovered · example" });
    await expect(summary).toBeVisible();
    await expect(restore).toBeHidden();
    await summary.click();
    await expect(restore).toBeVisible();
    desktop.reply(
        { type: "discovery_visibility", key, agents: ["codex"], hidden: false },
        { agents: [first, second] },
    );
    await restore.click();
    await expect(summary).toBeHidden();
    await expect(row).toContainText("Codex");
});

test("confirms removal of discovered duplicates without removing the managed server", async ({
    page,
    desktop,
}) => {
    const key = fixtureServer.key;
    const pi = {
        ...codex,
        id: "pi",
        name: "Pi",
        discovered: [{ key, supported: true, revision: "pi-revision" }],
    };
    const gemini = {
        ...codex,
        id: "gemini",
        name: "Gemini",
        discovered: [{ key, supported: true, revision: "gemini-revision" }],
    };
    const managed = { ...fixtureServer, agents: [codex.id] };
    const protectedCodex = {
        ...codex,
        discovered: [{ key, supported: true, revision: "codex-revision", removable: false }],
    };
    await desktop.open({ agents: [protectedCodex, pi, gemini], servers: [managed] });
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    const discovered = page.getByRole("region", { name: "Discovered servers" });
    const remove = discovered.getByRole("button", { name: `Remove server · ${key}` });
    const dialog = page.getByRole("dialog");
    await remove.click();
    await expect(dialog.getByRole("listitem")).toHaveText(["Pi", "Gemini"]);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(remove).toBeVisible();
    const removal = {
        type: "remove_discovered" as const,
        key,
        targets: [
            { agent: "pi", revision: "pi-revision" },
            { agent: "gemini", revision: "gemini-revision" },
        ],
    };
    await remove.click();
    const error = "The discovered entry changed. Rescan before removing it.";
    desktop.reply(removal, new Error(error));
    await dialog.getByRole("button", { name: "Remove server" }).click();
    await expect(errorDialog(page)).toContainText(error);
    await closeError(page);
    await expect(dialog).toBeHidden();
    await expect(remove).toBeVisible();
    await expect(page.getByRole("switch", { name: `Codex · ${key}` })).toBeChecked();

    const refreshedPi = {
        ...pi,
        discovered: [{ key, supported: true, revision: "pi-current" }],
    };
    const refreshed = {
        ...removal,
        targets: [
            { agent: "pi", revision: "pi-current" },
            { agent: "gemini", revision: "gemini-revision" },
        ],
    };
    desktop.nextSnapshot({ agents: [protectedCodex, refreshedPi, gemini] });
    await page.getByRole("button", { name: "Refresh" }).click();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await remove.click();
    desktop.reply(refreshed, {
        agents: [protectedCodex, { ...pi, discovered: [] }, { ...gemini, discovered: [] }],
    });
    await dialog.getByRole("button", { name: "Remove server" }).click();
    await expect(remove).toBeDisabled();
    await expect(page.getByRole("switch", { name: `Codex · ${key}` })).toBeChecked();
});

test("shows global and per-agent state and reports a failed apply until retry", async ({
    page,
    desktop,
}) => {
    await desktop.open({ servers: [fixtureServer] });
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    const global = page.getByRole("switch", { name: "Enable MCP server · fixture" });
    const assignment = page.getByRole("switch", { name: "Codex · fixture" });
    const assigned = { ...fixtureServer, agents: [codex.id] };
    desktop.reply(
        { type: "assign", server: fixtureServer.id, agent: codex.id, enabled: true },
        {
            servers: [assigned],
            issues: [
                { agent: codex.id, server: fixtureServer.id, message: "Configuration conflict" },
            ],
        },
    );
    await assignment.click();
    const alert = page.getByRole("dialog", { name: "Changes need attention" });
    await expect(alert).toContainText("Codex · fixture — Configuration conflict");
    await expect(alert).toContainText(codex.config_file!);
    await alert.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "Changes need attention", exact: true }).click();
    desktop.reply(
        { type: "retry_assignment", server: fixtureServer.id, agent: codex.id },
        { agents: [{ ...codex, applied: 1 }], issues: [] },
    );
    await alert
        .getByRole("button", { name: "Retry applying · Codex · fixture", exact: true })
        .click();
    await expect(alert).toBeHidden();
    await expect(assignment).toBeChecked();

    desktop.reply(
        { type: "global", server: fixtureServer.id, enabled: false },
        {
            servers: [{ ...assigned, enabled: false }],
            agents: [codex],
        },
    );
    await global.hover();
    await expect(page.getByRole("tooltip")).toHaveText("Enable MCP server");
    await global.click();
    await expect(global).not.toBeChecked();
    await expect(global).toHaveAttribute("data-state", "unchecked");
    await expect(assignment).toBeChecked();
    await page.getByRole("button", { name: "Dashboard" }).click();
    await expect(page.getByRole("definition").first()).toHaveText("1");
    await expect(page.getByRole("row").filter({ hasText: "Codex" })).toHaveText(/Codex\s*0/);

    await page.getByRole("button", { name: "MCP", exact: true }).click();
    desktop.reply(
        { type: "global", server: fixtureServer.id, enabled: true },
        { servers: [assigned], agents: [{ ...codex, applied: 1 }] },
    );
    await global.press("Space");
    await expect(global).toBeChecked();
    await expect(global).toHaveAttribute("data-state", "checked");
    await expect(assignment).toBeChecked();
});

test("shows applied server counts for the five enabled agents", async ({ page, desktop }) => {
    const agents = [
        { ...codex, applied: 2 },
        ...["Pi", "Gemini", "Hermes", "OpenCode"].map((name) =>
            Object.assign({}, codex, { id: name.toLowerCase(), name }),
        ),
    ];
    await desktop.open({
        projects: [
            {
                id: "work",
                name: "Work",
                folder: "/fixture/work",
                agents: {
                    codex: {
                        path: "/fixture/work/.codex/config.toml",
                        error: null,
                        servers: {
                            active: { state: "local", owned: true, message: null },
                            inherited: { state: "global", owned: false, message: null },
                            missing: { state: "missing", owned: true, message: null },
                        },
                    },
                },
            },
        ],
        agents: [
            ...agents,
            { ...codex, id: "disabled-agent", name: "Disabled agent", enabled: false },
        ],
    });

    const applied = page.getByRole("region", { name: "Applied MCP servers" });
    const table = applied.getByRole("table");
    await expect(table.getByRole("rowheader")).toHaveText(agents.map((agent) => agent.name));
    await expect(table.getByRole("cell")).toHaveText([
        "2",
        "1",
        ...agents.slice(1).flatMap(() => ["0", "0"]),
    ]);
});

test("opens a read-only preview of an agent’s current MCP entries", async ({ page, desktop }) => {
    await desktop.open();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const trigger = page.getByRole("button", { name: "View MCP configuration · Codex" });
    desktop.agentMcp("codex", [
        {
            path: "/fixture/.codex/config.toml",
            entries: { context7: { url: "https://example.test/mcp", enabled: false } },
        },
    ]);
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "View MCP configuration · Codex" });
    await expect(dialog.getByRole("heading", { name: "config.toml" })).toBeVisible();
    await expect(dialog.locator("pre")).toContainText('"enabled": false');
    await expect(dialog.getByRole("textbox")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Close", exact: true }).click();

    desktop.agentMcp("codex", []);
    await trigger.click();
    await expect(dialog).toContainText("No MCP servers are configured for this agent.");
});

test("updates a settings folder and enables the agent", async ({ page, desktop }) => {
    const missing = { ...codex, enabled: false, folder: null, config_file: null };
    await desktop.open({ agents: [missing], servers: [fixtureServer] });
    const assignment = page.getByRole("switch", { name: "Codex · fixture" });
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    await expect(assignment).toHaveCount(0);
    await page.getByRole("button", { name: "Settings" }).click();
    const heading = page.getByRole("heading", { name: "Codex" });
    await expect(heading).toBeVisible();
    await expect(
        page.getByRole("navigation").getByRole("button", { name: "Agents", exact: true }),
    ).toHaveCount(0);
    await expect(page.getByRole("switch", { name: "Manage · Codex" })).toBeDisabled();
    await page.getByRole("button", { name: "Set folder" }).click();
    const dialog = page.getByRole("dialog");
    const folder = "/fixture/custom-codex";
    const updated = {
        ...missing,
        folder,
        override_folder: folder,
        display_folder: "~/custom-codex",
    };
    desktop.reply({ type: "folder", agent: codex.id, folder }, { agents: [updated] });
    await dialog.getByLabel("Settings folder").fill(folder);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(updated.display_folder, { exact: true })).toBeVisible();
    await expect(page.getByText(folder, { exact: true })).toHaveCount(0);
    const manage = page.getByRole("switch", { name: "Manage · Codex" });
    await expect(manage).toBeEnabled();
    desktop.reply(
        { type: "manage", agent: codex.id, enabled: true },
        { agents: [{ ...updated, enabled: true }] },
    );
    await manage.click();
    await expect(manage).toBeChecked();
    await expect(page.getByRole("button", { name: "Codex · Actions" })).toHaveCount(0);
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    await expect(assignment).toBeEnabled();
});

test("sorts managed servers by title and keeps their IDs distinct", async ({ page, desktop }) => {
    const servers = [
        { ...fixtureServer, id: "1", key: "a", name: "beta10" },
        { ...fixtureServer, id: "2", key: "b", name: "Beta2", description: "" },
        { ...fixtureServer, id: "3", key: "c", name: "alpha" },
    ];
    await desktop.open({ servers });
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    const managed = page.getByRole("region", { name: "Managed servers" });
    await expect(managed.getByRole("rowheader")).toHaveText(["alpha", "Beta2", "beta10"]);
    const row = managed
        .getByRole("row")
        .filter({ has: page.getByRole("rowheader", { name: "Beta2" }) });
    await expect(row.getByRole("cell", { name: "b", exact: true })).toBeVisible();
    await expect(managed.getByRole("columnheader", { name: "Description" })).toHaveCount(0);
});

test("keeps navigation fixed when scrolling past the end of Library", async ({ page, desktop }) => {
    await desktop.open({
        servers: Array.from({ length: 40 }, (_, index) => ({
            ...fixtureServer,
            id: `server-${index}`,
            name: `Server ${index}`,
        })),
    });
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    await expect(page.getByText("Server 0", { exact: true })).toBeVisible();
    const main = page.getByRole("main");
    const sidebar = page.getByRole("complementary");
    await expect(sidebar).toBeVisible();
    const before = await sidebar.boundingBox();
    expect(before).not.toBeNull();
    await main.hover();
    await page.mouse.wheel(0, 10_000);
    await expect
        .poll(() => main.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
        .toBeLessThan(2);
    expect(await main.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    const wheel = await main.evaluateHandle((el) => ({
        finished: new Promise<void>((resolve) => {
            el.addEventListener("wheel", () => requestAnimationFrame(() => resolve()), {
                once: true,
            });
        }),
    }));
    await page.mouse.wheel(0, 10_000);
    await wheel.evaluate((event) => event.finished);
    expect(await sidebar.boundingBox()).toEqual(before);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("restores appearance and language from saved settings after reload", async ({
    page,
    desktop,
}) => {
    await desktop.open();
    await page.getByRole("button", { name: "Settings" }).click();
    await expect(page.getByRole("radio", { name: "Small" })).toBeChecked();
    await expect(
        page.getByRole("radiogroup", { name: "Text size" }).getByRole("radio"),
    ).toHaveCount(3);
    await expect(page.locator("html")).toHaveCSS("font-size", "13px");
    desktop.reply({ type: "settings", theme: "light", locale: "en" }, { theme: "light" });
    await page.getByText("Light", { exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    const verticalOffset = await page.getByText("Light", { exact: true }).evaluate((option) => {
        const selection = option.getBoundingClientRect();
        const group = option.closest('[role="radiogroup"]')!.getBoundingClientRect();
        return Math.abs(selection.top - group.top - (group.bottom - selection.bottom));
    });
    expect(verticalOffset).toBeLessThan(1);
    desktop.reply({ type: "text_size", size: "large" }, { text_size: "large" });
    await page.getByText("Large", { exact: true }).click();
    await expect(page.locator("html")).toHaveCSS("font-size", "16px");

    desktop.reply({ type: "settings", theme: "light", locale: "uk" }, { locale: "uk" });
    await page.getByRole("combobox", { name: "Language" }).click();
    await page.getByRole("option", { name: "Українська" }).click();
    await expect(page.getByRole("heading", { name: "Налаштування" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Версія" })).toBeVisible();
    const metadata: unknown = JSON.parse(
        readFileSync(new URL("../../src-tauri/tauri.conf.json", import.meta.url), "utf8"),
    );
    if (
        !metadata ||
        typeof metadata !== "object" ||
        !("version" in metadata) ||
        typeof metadata.version !== "string"
    ) {
        throw new Error("Missing app version");
    }
    const { version } = metadata;
    await expect(page.getByText(version, { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Огляд" })).toBeVisible();
    await expect.poll(() => desktop.shown).toEqual(["#121317", "#f7f7f8"]);
    await expect(page.locator("html")).toHaveAttribute("lang", "uk");
    await expect(page.locator("html")).toHaveCSS("font-size", "16px");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("validates pasted JSON and fills editable server fields", async ({ page, desktop }) => {
    await desktop.open();
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    await page.getByRole("button", { name: "Add server" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Import from JSON", exact: true }).click();
    const importer = page.getByRole("dialog", { name: "Import from JSON" });
    const source = importer.getByRole("textbox", { name: "Import from JSON" });
    await source.fill('{"mcpServers":{"fixture":{"command":"fixture","env":{"TOKEN":"value"}}}}');
    await importer.getByRole("button", { name: "Fill fields" }).click();
    await expect(errorDialog(page)).toBeVisible();
    await closeError(page);
    await expect(importer).toBeVisible();

    await source.fill(
        '{"mcpServers":{"fixture":{"command":"fixture","args":["--label","two words"]}}}',
    );
    await importer.getByRole("button", { name: "Fill fields" }).click();
    await expect(importer).toBeHidden();
    await expect(dialog.getByRole("textbox", { name: "ID", exact: true })).toHaveValue("fixture");
    await expect(dialog.getByRole("textbox", { name: "Command" })).toHaveValue("fixture");
    await expect(dialog.getByLabel("Arguments, one per line")).toHaveValue("--label\ntwo words");

    const connection = { type: "http" as const, url: "https://example.test/mcp" };
    await dialog.getByRole("button", { name: "Import from JSON", exact: true }).click();
    await source.fill(
        '{"mcp":{"servers":{"fixture":{"type":"local","command":["runner","arg one","--flag"]}}}}',
    );
    await importer.getByRole("button", { name: "Fill fields" }).click();
    await expect(dialog.getByRole("textbox", { name: "Command" })).toHaveValue("runner");
    await expect(dialog.getByLabel("Arguments, one per line")).toHaveValue("arg one\n--flag");
    await dialog.getByRole("button", { name: "Import from JSON", exact: true }).click();
    await source.fill('{"httpUrl":"https://one.test","url":"https://two.test"}');
    await importer.getByRole("button", { name: "Fill fields" }).click();
    await expect(errorDialog(page)).toBeVisible();
    await closeError(page);
    await source.fill('{"mcpServers":{"fixture":{"httpUrl":"https://example.test/mcp"}}}');
    await importer.getByRole("button", { name: "Fill fields" }).click();
    await expect(dialog.getByLabel("Endpoint URL")).toHaveValue(connection.url);
    await dialog.getByLabel("Title", { exact: true }).fill("Remote");
    desktop.reply(
        { type: "add", key: "fixture", name: "Remote", connection },
        { servers: [{ ...fixtureServer, name: "Remote", connection }] },
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("row").filter({ hasText: "fixture" })).toContainText("Remote");
});

test("reorders agent cards by dragging and keyboard and restores the order", async ({
    page,
    desktop,
}) => {
    const pi = { ...codex, id: "pi", name: "Pi", config_file: null };
    const gemini = { ...codex, id: "gemini", name: "Gemini", config_file: null };
    await desktop.open({ agents: [codex, pi, gemini], servers: [fixtureServer] });
    const openSettings = () => page.getByRole("button", { name: "Settings", exact: true }).click();
    const cards = page
        .getByRole("region", { name: "Agents", exact: true })
        .getByRole("heading", { level: 3 });
    await openSettings();
    await expect(cards).toHaveText(["Codex", "Pi", "Gemini"]);
    await expect(page.getByTitle("/fixture/.codex/config.toml")).toContainText("config.toml");
    const icon = page.getByRole("region", { name: "Codex" }).locator(".agent-icon img");
    await expect(icon).toBeVisible();
    await expect
        .poll(() => icon.evaluate((image: HTMLImageElement) => image.naturalWidth))
        .toBeGreaterThan(0);

    desktop.reply(
        { type: "agent_order", ids: ["pi", "codex", "gemini"] },
        { agents: [pi, codex, gemini] },
    );
    const dragHandle = page.getByRole("button", { name: "Reorder agent · Codex" });
    await page.getByRole("region", { name: "Agents", exact: true }).scrollIntoViewIfNeeded();
    const handle = await dragHandle.boundingBox();
    const sourceSlot = page.locator('[data-agent-card="codex"]');
    const sourceCard = sourceSlot.getByRole("region", { name: "Codex" });
    const beforeDrag = await sourceCard.boundingBox();
    const piCard = await page.locator('[data-agent-card="pi"]').boundingBox();
    const geminiCard = page.locator('[data-agent-card="gemini"]');
    const geminiBounds = await geminiCard.boundingBox();
    expect(handle && piCard && geminiBounds).toBeTruthy();
    await page.mouse.move(handle!.x + handle!.width / 2, handle!.y + handle!.height / 2);
    await page.mouse.down();
    await page.mouse.move(
        (piCard!.x + piCard!.width + geminiBounds!.x) / 2,
        piCard!.y + piCard!.height / 2,
        { steps: 5 },
    );
    await expect(geminiCard).toHaveAttribute("data-drop-target", "before");
    await expect(sourceCard).toHaveAttribute("data-dragging", "true");
    expect((await sourceCard.boundingBox())!.x).toBeGreaterThan(beforeDrag!.x);
    expect((await sourceSlot.boundingBox())!.x).toBe(beforeDrag!.x);
    await page.mouse.up();
    await expect(geminiCard).not.toHaveAttribute("data-drop-target");
    await expect(sourceCard).not.toHaveAttribute("data-dragging");
    await expect(cards).toHaveText(["Pi", "Codex", "Gemini"]);
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    const assignments = page.getByRole("switch", { name: /^(Pi|Codex) · fixture$/ });
    await expect(assignments.nth(0)).toHaveAccessibleName("Pi · fixture");
    await expect(assignments.nth(1)).toHaveAccessibleName("Codex · fixture");

    await page.reload();
    await openSettings();
    await expect(cards).toHaveText(["Pi", "Codex", "Gemini"]);

    desktop.reply(
        { type: "agent_order", ids: ["codex", "pi", "gemini"] },
        { agents: [codex, pi, gemini] },
    );
    await page.getByRole("button", { name: "Reorder agent · Codex" }).press("ArrowUp");
    await expect(cards).toHaveText(["Codex", "Pi", "Gemini"]);

    await page.reload();
    await openSettings();
    await expect(cards).toHaveText(["Codex", "Pi", "Gemini"]);
});

test("previews the saved MCP configuration after hovering over the server name", async ({
    page,
    desktop,
}) => {
    await desktop.open({ servers: [fixtureServer] });
    await page.getByRole("button", { name: "MCP", exact: true }).click();

    const name = page.getByRole("rowheader", { name: fixtureServer.name });
    const preview = page.locator(".server-json-preview");
    await name.getByText(fixtureServer.name, { exact: true }).hover();
    await expect(preview).toBeHidden();
    await expect(preview).toBeVisible();
    const json = await preview.locator("pre").innerText();
    expect(JSON.parse(json)).toEqual({
        mcpServers: { [fixtureServer.key]: fixtureServer.connection },
    });
    await page.keyboard.press("Escape");
    await expect(preview).toBeHidden();
});

test("synchronizes SSE fields and JSON and keeps catalog links out of the connection", async ({
    page,
    desktop,
}) => {
    const claude = { ...codex, id: "claude_code", name: "Claude Code", supports_sse: true };
    await desktop.open({ agents: [codex, claude] });
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    await page.getByRole("button", { name: "Add server" }).click();
    const dialog = page.getByRole("dialog");
    const id = dialog.getByRole("textbox", { name: "ID", exact: true });
    const title = dialog.getByRole("textbox", { name: "Title" });
    await id.fill("bad id");
    expect(await id.evaluate((input: HTMLInputElement) => input.validity.patternMismatch)).toBe(
        true,
    );
    await id.fill("news-feed");
    await title.fill("Лента новостей");
    const homepage = "https://example.test/";
    const documentation = "https://example.test/docs";
    await dialog.getByLabel("Homepage").fill(homepage);
    await dialog.getByLabel("Documentation").fill(documentation);
    await dialog.getByRole("combobox", { name: "Transport" }).click();
    await page.getByRole("option", { name: "SSE", exact: true }).click();
    await dialog.getByLabel("Endpoint URL").fill("https://example.test/sse");
    await dialog.getByRole("tab", { name: "JSON" }).click();
    const json = dialog.getByRole("textbox", { name: "JSON", exact: true });
    expect(JSON.parse(await json.inputValue())).toEqual({
        mcpServers: { "news-feed": { type: "sse", url: "https://example.test/sse" } },
    });
    await json.fill("{");
    await expect(json).toHaveAttribute("aria-invalid", "true");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(errorDialog(page)).toBeVisible();
    await closeError(page);
    await expect(dialog).toBeVisible();
    const connection = { type: "sse", url: "https://example.test/other" } as const;
    await json.fill(JSON.stringify({ mcpServers: { "news-feed": connection } }));
    await dialog.getByRole("tab", { name: "Fields" }).click();
    await expect(dialog.getByLabel("Endpoint URL")).toHaveValue(connection.url);
    await dialog.getByRole("tab", { name: "JSON" }).click();
    const details = {
        key: "news-feed",
        name: "Лента новостей",
        homepage,
        documentation,
        connection,
    };
    desktop.reply({ type: "add", ...details }, { servers: [{ ...fixtureServer, ...details }] });
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    const row = page.getByRole("row").filter({ hasText: details.name });
    await expect(row.getByRole("cell", { name: "SSE" })).toBeVisible();
    await expect(row.getByRole("switch", { name: `Codex · ${details.name}` })).toBeDisabled();
    await expect(row.getByRole("switch", { name: `Claude Code · ${details.name}` })).toBeEnabled();
});

test("imports HTTP headers as environment references and saves them from fields", async ({
    page,
    desktop,
}) => {
    await desktop.open();
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    await page.getByRole("button", { name: "Add server" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Import from JSON", exact: true }).click();
    const importer = page.getByRole("dialog", { name: "Import from JSON" });
    const source = importer.getByRole("textbox", { name: "Import from JSON" });
    const connection = {
        type: "http",
        url: "https://example.test/mcp",
        headers: { "X-API-Key": { env: "MCP_API_KEY" } },
    } as const;
    const native = {
        type: "remote",
        url: connection.url,
        oauth: false,
    };
    await source.fill(
        JSON.stringify({ example: { ...native, headers: { "X-API-Key": "literal-secret" } } }),
    );
    await importer.getByRole("button", { name: "Fill fields" }).click();
    await expect(errorDialog(page)).toBeVisible();
    await closeError(page);

    await source.fill(
        `"example": ${JSON.stringify({
            ...native,
            headers: { "X-API-Key": "{env:MCP_API_KEY}" },
        })}`,
    );
    await importer.getByRole("button", { name: "Fill fields" }).click();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(dialog.getByLabel("Endpoint URL")).toHaveValue(connection.url);
    await expect(dialog.getByLabel("Header name")).toHaveValue("X-API-Key");
    await expect(dialog.getByLabel("Environment variable")).toHaveValue("MCP_API_KEY");
    await dialog.getByRole("tab", { name: "JSON" }).click();
    const editor = dialog.locator("[data-server-json]");
    await editor.fill(
        JSON.stringify({
            mcpServers: {
                example: { url: connection.url, headers: { "X-API-Key": "${MCP_API_KEY}" } },
            },
        }),
    );
    await expect(editor).toHaveAttribute("aria-invalid", "false");
    await editor.fill(
        JSON.stringify({
            mcpServers: {
                example: { url: connection.url, env_http_headers: { "X-API-Key": "MCP_API_KEY" } },
            },
        }),
    );
    await expect(editor).toHaveAttribute("aria-invalid", "false");
    await dialog.locator("[data-server-json]").fill(
        JSON.stringify({
            mcpServers: {
                example: {
                    ...native,
                    type: "http",
                    headers: { "X-API-Key": "{env:MCP_API_KEY}" },
                },
            },
        }),
    );
    await expect(page.getByRole("alert")).toHaveCount(0);
    await dialog.getByRole("tab", { name: "Fields" }).click();
    await dialog.getByLabel("Environment variable").fill("CONTEXT7_API_KEY");
    await dialog.getByRole("button", { name: "Add header" }).click();
    await dialog.getByLabel("Header name").nth(1).fill("x-api-key");
    await dialog.getByLabel("Environment variable").nth(1).fill("DUPLICATE");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(errorDialog(page)).toContainText("Enter a unique HTTP header name");
    await closeError(page);
    await dialog.getByRole("button", { name: "Remove header · x-api-key", exact: true }).click();
    await dialog.getByRole("tab", { name: "JSON" }).click();
    const edited = {
        ...connection,
        headers: { "X-API-Key": { env: "CONTEXT7_API_KEY" } },
    };
    expect(JSON.parse(await editor.inputValue())).toEqual({ mcpServers: { example: edited } });
    await dialog.getByRole("tab", { name: "Fields" }).click();
    desktop.reply(
        { type: "add", key: "example", name: "example", connection: edited },
        { servers: [{ ...fixtureServer, key: "example", name: "example", connection: edited }] },
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    await page.getByRole("button", { name: "Edit server" }).click();
    await expect(dialog.getByLabel("Environment variable")).toHaveValue("CONTEXT7_API_KEY");
});

test("shows backend and form errors in the active locale", async ({ page, desktop }) => {
    await desktop.open();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    desktop.reply(
        { type: "settings", theme: "dark", locale: "ru" },
        {
            locale: "ru",
            servers: [fixtureServer],
            issues: [
                {
                    agent: "codex",
                    server: fixtureServer.id,
                    message:
                        "Configuration conflict: the entry exists or was changed outside Patchbay",
                },
            ],
        },
    );
    await page.getByRole("combobox", { name: "Language" }).click();
    await page.getByRole("option", { name: "Русский", exact: true }).click();
    const issues = page.getByRole("dialog", { name: "Изменения требуют внимания" });
    await expect(issues).toContainText("Запись MCP уже существует или была изменена вне Patchbay.");
    await expect(issues).not.toContainText("Configuration conflict");
    await issues.getByRole("button", { name: "Закрыть" }).click();
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    await page.getByRole("button", { name: "Добавить сервер" }).click();
    await page.getByRole("button", { name: "Сохранить" }).click();
    const validation = page.getByRole("dialog", { name: "Ошибка", exact: true });
    await expect(validation).toContainText("Заполните обязательное поле.");
});

test("collapses the sidebar and keeps navigation available by icon", async ({ page, desktop }) => {
    await desktop.open();
    const nav = page.getByRole("navigation");
    const toggle = page.getByRole("button", { name: "Collapse sidebar" });
    const library = nav.getByRole("button", { name: "MCP", exact: true });
    const expanded = (await nav.boundingBox())!;
    await expect(toggle).toHaveAttribute("aria-expanded", "true");

    await toggle.press("Enter");
    const expand = page.getByRole("button", { name: "Expand sidebar" });
    await expect(expand).toBeFocused();
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await expect(library.getByText("MCP")).toBeHidden();
    expect((await nav.boundingBox())!.width).toBeLessThan(expanded.width);
    await library.hover();
    await expect(page.getByRole("tooltip")).toHaveText("MCP");
    await library.click();
    await expect(page.getByRole("heading", { name: "MCP", exact: true })).toBeVisible();
    await expect(library).toHaveAttribute("aria-current", "page");
    const button = (await library.boundingBox())!;
    const icon = (await library.locator("svg").boundingBox())!;
    expect(button.width).toBeCloseTo(button.height);
    expect(icon.width).toBeCloseTo(22);
    expect(icon.x - button.x).toBeCloseTo((button.width - icon.width) / 2);

    await expand.click();
    await expect(library.getByText("MCP")).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
});

test("sets an agent connection without changing the default connection", async ({
    desktop,
    page,
}) => {
    const agent = { ...codex, id: "claude_desktop", name: "Claude Desktop", supports_http: false };
    const disabledAgent = { ...codex, id: "gemini", name: "Gemini CLI", enabled: false };
    const server = {
        ...fixtureServer,
        connection: { type: "http", url: "https://example.test/mcp" },
    } as const;
    const connection = { type: "stdio", command: "/usr/bin/true", args: [] } as const;
    await desktop.open({ agents: [codex, agent, disabledAgent], servers: [server] });
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    const assignment = page.getByRole("switch", { name: "Claude Desktop · fixture" });
    await expect(assignment).toBeDisabled();
    await page.getByRole("button", { name: "Edit server", exact: true }).click();
    const editor = page.getByRole("dialog");
    const scope = editor.getByRole("combobox", { name: "Connection for" });
    await expect(scope).toHaveText("Default connection");
    await scope.click();
    await expect(page.getByRole("option", { name: "Gemini CLI" })).toHaveCount(0);
    await page.getByRole("option", { name: "Claude Desktop" }).click();
    await editor.getByRole("tab", { name: "JSON" }).click();
    await editor.locator("[data-server-json]").fill(JSON.stringify(connection));
    desktop.reply(
        {
            type: "agent_connection",
            server: server.id,
            agent: agent.id,
            connection: { ...connection, args: [] },
        },
        {
            servers: [
                { ...server, agent_connections: { [agent.id]: { ...connection, args: [] } } },
            ],
        },
    );
    await editor.getByRole("button", { name: "Save", exact: true }).click();
    await expect(editor).toBeHidden();
    await expect(assignment).toBeEnabled();
    await page.getByRole("button", { name: "Edit server", exact: true }).click();
    await expect(editor.getByRole("textbox", { name: "Endpoint URL" })).toHaveValue(
        server.connection.url,
    );
});

test("MCP toolbar stays compact in Russian", async ({ page, desktop }) => {
    await page.setViewportSize({ width: 1180, height: 800 });
    await desktop.open({
        locale: "ru",
        servers: [fixtureServer],
    });
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    const toolbar = page.locator("#managed-servers").locator("..");
    const buttons = toolbar.getByRole("button");
    const verifyToolbar = async (width: number) => {
        await page.setViewportSize({ width, height: 800 });
        await expect(buttons).toHaveCount(3);
        const heading = toolbar.getByRole("heading");
        const items = [heading, ...(await buttons.all())];
        await Promise.all(
            items.map(async (item) => {
                await expect(item).toBeVisible();
                await expect(item).toBeInViewport({ ratio: 1 });
                expect(
                    await item.evaluate(
                        (el) =>
                            el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
                    ),
                ).toBe(true);
            }),
        );
        const bounds = await toolbar.evaluate((el) => {
            const rects = Array.from(el.querySelectorAll("h2, button"), (item) =>
                item.getBoundingClientRect(),
            );
            return {
                height: el.getBoundingClientRect().height,
                tallestButton: Math.max(...rects.slice(1).map((rect) => rect.height)),
                overlap: rects.some((a, i) =>
                    rects
                        .slice(i + 1)
                        .some(
                            (b) =>
                                a.left < b.right &&
                                b.left < a.right &&
                                a.top < b.bottom &&
                                b.top < a.bottom,
                        ),
                ),
            };
        });
        expect(bounds.tallestButton).toBeLessThan(40);
        expect(bounds.overlap).toBe(false);
        expect(bounds.height).toBeLessThan(width === 1180 ? 40 : 80);
    };
    await verifyToolbar(1180);
    await verifyToolbar(760);
});

test("bb shows its gateway and only accepts remote HTTP globally", async ({ page, desktop }) => {
    const bb = {
        ...codex,
        id: "bb",
        name: "bb",
        folder: "/fixture/.bb",
        config_file: null,
        mcp_gateway: true,
        supports_sse: true,
        supports_env_headers: true,
    };
    const remote = { type: "http", url: "https://example.test/mcp" } as const;
    const servers = [
        fixtureServer.connection,
        { ...remote, url: "http://localhost:9000" },
        { ...remote, type: "sse" as const },
        { ...remote, headers: { Authorization: { env: "TOKEN" } } },
        remote,
    ].map((connection, i) => ({
        enabled: true,
        agents: [],
        id: String(i),
        key: "test" + i,
        name: "Server " + i,
        connection,
    }));
    await desktop.open({ agents: [bb], servers });
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(page.getByText("MCP Gateway · HTTP")).toBeVisible();
    await expect(page.getByRole("button", { name: "View MCP configuration · bb" })).toBeVisible();
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    await Promise.all(
        servers.map((server, i) =>
            expect(page.getByRole("switch", { name: "bb · " + server.name })).toBeEnabled({
                enabled: i === 4,
            }),
        ),
    );
});

test("normalizes native MCP entries and rejects mixed transports or lost arguments", () => {
    const url = "https://example.test/mcp";
    for (const config of [
        { mcp_servers: { docs: { url } } },
        { mcpServers: { docs: { serverUrl: url, disabled: false } } },
        { mcpServers: { docs: { url, enabled: true } } },
        { serverName: "docs", transport: "streamable-http", url },
        { mcp: { servers: { docs: { type: "remote", url } } } },
    ]) {
        expect(parseServerJson(JSON.stringify(config))).toMatchObject({
            key: "docs",
            transport: "http",
            url,
        });
    }
    for (const config of [
        { type: "local", command: ["run"], args: ["lost"] },
        { type: "local", command: [] },
        { url, serverUrl: url },
        { command: "run", transport: "streamable-http" },
        { url, disabled: true },
        { mcp_servers: { docs: { url } }, mcpServers: { docs: { url } } },
    ]) {
        expect(() => parseServerJson(JSON.stringify(config))).toThrow();
    }
});

test("review: rejects duplicate server names and nested JSON keys", () => {
    for (const input of [
        '{"mcpServers":{"foo":{"command":"a"},"foo":{"command":"b"}}}',
        '{"url":"https://first.test","url":"https://last.test"}',
        String.raw`{"url":"https://first.test","\u0075rl":"https://last.test"}`,
    ]) {
        expect.soft(() => parseServerJson(input)).toThrow();
    }
    expect(parseServerJson('{"command":"demo","args":["a,b","a,b"]}').args).toBe("a,b\na,b");
});

test("review: switching agents preserves unsaved MCP fields and raw JSON", async ({
    page,
    desktop,
}) => {
    await desktop.open({
        servers: [{ ...fixtureServer, connection: { type: "http", url: "https://old.test" } }],
    });
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    await page.getByRole("button", { name: "Edit server", exact: true }).click();
    const editor = page.getByRole("dialog");
    async function select(name: string) {
        await editor.getByRole("combobox", { name: "Connection for" }).click();
        await page.getByRole("option", { name, exact: true }).click();
    }
    const url = editor.getByRole("textbox", { name: "Endpoint URL" });
    await url.fill("https://changed.test");
    await select("Codex");
    await expect(url).toHaveValue("https://old.test");
    await editor.getByRole("tab", { name: "JSON" }).click();
    const json = editor.locator("[data-server-json]");
    await json.fill('{"url":');
    await select("Default connection");
    expect.soft(await url.inputValue()).toBe("https://changed.test");
    await select("Codex");
    await expect(json).toHaveValue('{"url":');
});

test("review: Russian MCP headers fit at minimum width with large text", async ({
    page,
    desktop,
}) => {
    await page.setViewportSize({ width: 760, height: 540 });
    await desktop.open({ locale: "ru", text_size: "large", servers: [fixtureServer] });
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    const transport = page.getByRole("columnheader", { name: "Транспорт" });
    await expect(transport).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const gap = await transport.evaluate((cell) => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        return (
            cell.nextElementSibling!.getBoundingClientRect().left -
            range.getBoundingClientRect().right
        );
    });
    expect(gap).toBeGreaterThanOrEqual(4);
});
