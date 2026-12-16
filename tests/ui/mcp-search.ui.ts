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
        const list = page.getByRole("button", { name: "Таблица серверов" });
        await expect(list).toHaveAttribute("aria-pressed", "true");
        await list.press("Enter");
        await expect(list).toHaveAttribute("aria-pressed", "true");
        await expect(
            page.getByRole("columnheader", { name: "Название", exact: true }),
        ).toBeInViewport();
        await expect(rows.getByRole("cell", { name: "notes-prod", exact: true })).toBeInViewport();
        await expect(rows).toHaveCount(1);
        await expect(search).toHaveValue(" NOTES-PROD ");
        const cards = page.getByRole("button", { name: "Карточки серверов" });
        await cards.click();
        await expect(cards).toHaveAttribute("aria-pressed", "true");
        await expect(rows).toHaveCount(1);
        await search.fill("http");
        await expect(rows).toHaveCount(1);
        await expect(rows).toContainText("Figma");
        await search.fill("no-match");
        await expect(rows).toHaveCount(0);
        await search.fill("memory");
        await expect(rows.locator(".agent-assignment")).toHaveAttribute("aria-checked", "true");
        await search.fill("");
        await expect(rows).toHaveCount(2);
        await page.getByRole("navigation").getByRole("button", { name: "Дашборд" }).click();
        await page
            .getByRole("navigation")
            .getByRole("button", { name: "MCP", exact: true })
            .click();
        await expect(cards).toHaveAttribute("aria-pressed", "true");
        const verifyReload = async (mode: typeof cards) => {
            await mode.click();
            await expect(mode).toHaveAttribute("aria-pressed", "true");
            await page.reload();
            await page
                .getByRole("navigation")
                .getByRole("button", { name: "MCP", exact: true })
                .click();
            await expect(mode).toHaveAttribute("aria-pressed", "true");
            await expect(rows).toHaveCount(2);
            const positions = await rows.evaluateAll((items) =>
                items.map((item) => item.getBoundingClientRect()),
            );
            if (mode === cards) {
                expect(positions[1].left).toBeGreaterThanOrEqual(positions[0].right);
            } else {
                expect(positions[1].top).toBeGreaterThanOrEqual(positions[0].bottom);
            }
        };
        await verifyReload(cards);
        await verifyReload(list);
    });
}
