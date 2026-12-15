import { expect } from "@playwright/test";

import { codex, fixtureServer, test } from "./fixture";

for (const theme of ["dark", "light"] as const) {
    test(`filters managed MCP servers without changing assignments (${theme})`, async ({
        page,
        desktop,
    }) => {
        await page.setViewportSize({ width: 1160, height: 740 });
        await desktop.open({
            theme,
            locale: "ru",
            servers: [
                { ...fixtureServer, key: "notes-prod", name: "Basic Memory", agents: [codex.id] },
                {
                    ...fixtureServer,
                    id: "remote",
                    key: "design",
                    name: "Figma",
                    connection: { type: "http", url: "https://example.org/mcp" },
                },
            ],
        });
        await page.getByRole("button", { name: "MCP", exact: true }).click();
        if (theme === "light") {
            await page.getByRole("button", { name: "Свернуть боковое меню" }).click();
        }
        const rows = page.locator(".managed-table tbody tr");
        const search = page.getByRole("searchbox");
        await search.fill(" NOTES-PROD ");
        await expect(rows).toHaveCount(1);
        await expect(rows).toContainText("Basic Memory");
        await search.fill("http");
        await expect(rows).toHaveCount(1);
        await expect(rows).toContainText("Figma");
        await search.fill("no-match");
        await expect(rows).toHaveCount(0);
        await search.fill("memory");
        await expect(rows.locator(".agent-assignment")).toHaveAttribute("aria-checked", "true");
        await search.fill("");
        await expect(rows).toHaveCount(2);
    });
}
