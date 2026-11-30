import { expect } from "@playwright/test";

import type { Sections } from "../../src/app/api";
import { installOptions } from "../../src/pages/catalog/install-options";
import { test } from "./fixture";

const sections: Sections = {
    projects: false,
    catalog: true,
    hooks: true,
    subagents: true,
    official: true,
    github: true,
};

test("keeps each registry search separate and imports the chosen connection disabled", async ({
    page,
    desktop,
}) => {
    const offer = {
        name: "io.example/notes",
        title: "Notes",
        description: "Search notes",
        remotes: [{ type: "streamable-http", url: "https://example.test/mcp" }],
        packages: [
            {
                identifier: "notes-mcp",
                version: "1.2.3",
                environment_variables: [
                    { name: "NOTES_API_KEY", is_required: true, is_secret: true },
                ],
                package_arguments: [
                    { type: "named", name: "--workspace", default: "my workspace" },
                ],
            },
        ],
    };
    await page.route("https://registry.modelcontextprotocol.io/**", async (route) => {
        const params = new URL(route.request().url()).searchParams;
        expect(params.get("limit")).toBe("10");
        const query = params.get("search");
        await route.fulfill({ json: { servers: query === "notes" ? [{ server: offer }] : [] } });
    });
    let failGithub = true;
    let githubRequests = 0;
    await page.route("https://api.mcp.github.com/**", async (route) => {
        githubRequests += 1;
        if (failGithub) {
            failGithub = false;
            await route.fulfill({ status: 503 });
            return;
        }
        const params = new URL(route.request().url()).searchParams;
        expect(params.get("cursor")).toBeNull();
        if (!params.has("page")) {
            expect(params.get("limit")).toBe("10");
            await route.fulfill({
                json: {
                    servers: Array.from({ length: 11 }, (_, index) => ({
                        name: `fixture/server-${index + 1}`,
                    })),
                    metadata: { total_pages: 2 },
                },
            });
            return;
        }
        expect(params.get("per_page")).toBe("100");
        await route.fulfill({
            json:
                params.get("page") === "2"
                    ? {
                          servers: [
                              {
                                  ...offer,
                                  title: "GitHub Notes",
                                  repository: { url: "https://github.com/example/notes" },
                                  _meta: {
                                      "io.modelcontextprotocol.registry/publisher-provided": {
                                          github: { stargazer_count: 45 },
                                      },
                                  },
                              },
                          ],
                      }
                    : {
                          servers: [{ name: "fixture/unrelated" }],
                          metadata: { total_pages: 2, next_cursor: "invalid-cursor" },
                      },
        });
    });

    await desktop.open();
    await expect(page.getByRole("button", { name: "Projects", exact: true })).toBeHidden();
    const nav = page.getByRole("navigation");
    await expect(nav.getByRole("button", { name: "MCP Catalog", exact: true })).toHaveCount(0);
    await nav.getByRole("button", { name: "MCP", exact: true }).click();
    const openCatalog = page.getByRole("button", { name: "Open catalog" });
    const catalog = page.getByRole("dialog", { name: "MCP Catalog" });
    await openCatalog.click();
    await expect(catalog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(catalog).toBeHidden();
    await expect(openCatalog).toBeFocused();
    await openCatalog.click();
    await expect(page.getByRole("searchbox")).toBeDisabled();
    await expect(page.getByRole("table")).toHaveCount(0);
    expect(githubRequests).toBe(0);
    await expect(page.getByRole("button", { name: "Refresh", exact: true })).toHaveCount(0);
    const searchWidth = (await page.getByRole("searchbox").boundingBox())?.width;
    expect(searchWidth).toBeGreaterThan(0);
    await page.getByRole("button", { name: "Load", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveText("Could not load data");
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(page.getByRole("tab").first()).toHaveText("GitHub MCP Registry");
    await expect(page.getByRole("tab", { name: "GitHub MCP Registry" })).toHaveAttribute(
        "aria-selected",
        "true",
    );
    await expect(page.getByText("Curated by GitHub", { exact: true })).toBeVisible();
    await expect(page.getByRole("rowheader")).toHaveCount(10);
    expect(githubRequests).toBe(2);
    const loadButton = page.getByRole("button", { name: "Load", exact: true });
    await expect(loadButton).toBeVisible();
    expect((await page.getByRole("searchbox").boundingBox())?.width).toBe(searchWidth);
    await loadButton.click();
    await expect.poll(() => githubRequests).toBe(3);

    await page.getByRole("tab", { name: "MCP Registry", exact: true }).click();
    await expect(page.getByText("Added by the community. Review before running.")).toBeVisible();
    await expect(page.getByRole("searchbox")).toBeDisabled();
    await page.getByRole("button", { name: "Load", exact: true }).click();
    await page.getByRole("searchbox", { name: "Search servers" }).fill("notes");
    await expect(
        page.getByRole("button", { name: "View details · Notes", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /GitHub Notes/ })).toHaveCount(0);
    await page.getByRole("tab", { name: "GitHub MCP Registry" }).click();
    await expect(page.getByRole("searchbox")).toHaveValue("");
    await page.getByRole("searchbox").fill("GitHub Notes");
    await expect(page.getByRole("row", { name: /GitHub Notes.*45/ })).toBeVisible();
    await expect(page.getByText("fixture/unrelated")).toBeHidden();
    await page.getByRole("tab", { name: "MCP Registry", exact: true }).click();
    await expect(page.getByRole("searchbox")).toHaveValue("notes");
    await page.getByRole("button", { name: "View details · Notes", exact: true }).click();
    await expect(page.getByText("Search notes", { exact: true })).toBeVisible();
    const details = page.getByRole("dialog", { name: "Notes", exact: true });
    const stdio = details.getByRole("radio", { name: /npx/ });
    await stdio.check();
    const gap = await stdio.evaluate((radio) => {
        const control = radio.getBoundingClientRect();
        const text = radio.nextElementSibling!.getBoundingClientRect();
        return text.left - control.right;
    });
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThan(24);
    await expect(details.getByText("NOTES_API_KEY", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Add to MCP" }).click();
    await expect(catalog).toBeHidden();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("textbox", { name: "ID", exact: true })).toHaveValue("notes");
    await expect(dialog.getByLabel("Command", { exact: true })).toHaveValue("npx");
    const args = ["-y", "notes-mcp@1.2.3", "--workspace", "my workspace"];
    await expect(dialog.getByLabel("Arguments, one per line")).toHaveValue(args.join("\n"));
    const connection = { type: "stdio" as const, command: "npx", args };
    const fields = { name: "Notes", description: "", connection };
    desktop.reply(
        { type: "add", key: "notes", disabled: true, ...fields },
        { servers: [{ ...fields, id: "notes", key: "notes", enabled: false, agents: [] }] },
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("switch", { name: /Enable MCP server · Notes/ })).not.toBeChecked();
});

test("converts authenticated HTTP, SSE, PyPI and Docker registry connections", () => {
    const options = installOptions({
        remotes: [
            {
                transport_type: "streamable-http",
                url: "https://example.test/mcp",
                headers: [{ name: "Authorization", value: "Bearer {EXAMPLE_TOKEN}" }],
            },
            { type: "sse", url: "https://example.test/sse" },
        ],
        packages: [
            { registry_type: "pypi", identifier: "notes-mcp", version: "1.0" },
            {
                identifier: "ghcr.io/example/notes",
                version: "1.0",
                environment_variables: [{ name: "NOTES_API_KEY", is_secret: true }],
            },
            {
                registryType: "npm",
                identifier: "needs-input",
                packageArguments: [{ type: "named", name: "--account", isRequired: true }],
            },
            { registryType: "mcpb", identifier: "https://example.test/notes.mcpb" },
        ],
    });
    expect(options).toEqual([
        {
            connection: {
                type: "http",
                url: "https://example.test/mcp",
                headers: { Authorization: { env: "EXAMPLE_TOKEN" } },
            },
            environment: ["EXAMPLE_TOKEN"],
        },
        { connection: { type: "sse", url: "https://example.test/sse" }, environment: [] },
        {
            connection: { type: "stdio", command: "uvx", args: ["notes-mcp==1.0"] },
            environment: [],
        },
        {
            connection: {
                type: "stdio",
                command: "docker",
                args: ["run", "-i", "--rm", "-e", "NOTES_API_KEY", "ghcr.io/example/notes:1.0"],
            },
            environment: ["NOTES_API_KEY"],
        },
    ]);
});

test("hides Catalog when all sources are disabled and restores it independently of Projects", async ({
    page,
    desktop,
}) => {
    await desktop.open();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const catalogGroup = page.getByRole("group", { name: "MCP Catalog" });
    await expect(catalogGroup.getByRole("switch")).toHaveCount(3);
    await expect(page.locator(".preferences .preference-row").last()).toContainText("Version");
    const officialOff = { ...sections, official: false };
    const sourcesOff = { ...officialOff, github: false };
    desktop.reply({ type: "sections", sections: officialOff }, { sections: officialOff });
    await page.getByRole("switch", { name: "MCP Registry", exact: true }).click();
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    await expect(page.getByRole("button", { name: "Open catalog" })).toBeVisible();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    desktop.reply({ type: "sections", sections: sourcesOff }, { sections: sourcesOff });
    await page.getByRole("switch", { name: "GitHub MCP Registry" }).click();
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    await expect(page.getByRole("button", { name: "Open catalog" })).toBeHidden();
    await page.getByRole("button", { name: "Settings", exact: true }).click();

    const projectsOn = { ...sourcesOff, projects: true };
    desktop.reply({ type: "sections", sections: projectsOn }, { sections: projectsOn });
    await page.getByRole("switch", { name: "Projects" }).click();
    await expect(page.getByRole("button", { name: "Projects", exact: true })).toBeVisible();
    const restored = { ...projectsOn, github: true };
    desktop.reply({ type: "sections", sections: restored }, { sections: restored });
    await page.getByRole("switch", { name: "GitHub MCP Registry" }).click();
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    await expect(page.getByRole("button", { name: "Open catalog" })).toBeVisible();
});
