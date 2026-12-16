import { expect } from "@playwright/test";

import { codex, test } from "./fixture";

for (const width of [760, 1160]) {
    test(`keeps dashboard labels and navigation usable at ${width}px`, async ({
        desktop,
        page,
    }) => {
        await page.setViewportSize({ width, height: 800 });
        await desktop.open({
            locale: "ru",
            agents: [
                codex,
                { ...codex, id: "claude_code", name: "Claude Code" },
                { ...codex, id: "claude_desktop", name: "Claude Desktop" },
            ],
        });
        await expect(page.locator("#dashboard-mcp")).toBeVisible();
        await expect(page.locator(".sidebar-header button")).toBeInViewport({ ratio: 1 });
        const widths = await page
            .locator(".dashboard-server-metrics dl")
            .evaluateAll((groups) =>
                groups.map((group) =>
                    Array.from(group.children, (column) => column.getBoundingClientRect().width),
                ),
            );
        expect(widths).toHaveLength(3);
        for (const columns of widths) {
            expect(columns).toHaveLength(3);
            expect(Math.max(...columns) - Math.min(...columns)).toBeLessThan(1);
        }
        const labels = page.locator(
            ".dashboard-server-metrics dt, .dashboard-agents thead th, .dashboard-agents tbody th span.flex",
        );
        await expect(page.locator(".dashboard-server-metrics dt")).toHaveCount(9);
        await expect(page.locator(".dashboard-agents tbody th span.flex")).toHaveCount(3);
        await expect(page.locator(".dashboard-agents thead th").first()).toBeVisible();
        const wrapped = await labels.evaluateAll((elements) =>
            elements
                .filter((element) => {
                    const range = document.createRange();
                    range.selectNodeContents(element.lastChild ?? element);
                    return range.getClientRects().length !== 1;
                })
                .map((element) => element.textContent),
        );
        expect(wrapped).toEqual([]);
    });
}
