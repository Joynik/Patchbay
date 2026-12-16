import { expect } from "@playwright/test";

import { codex, test } from "./fixture";

for (const width of [760, 1160]) {
    test(`keeps dashboard labels and navigation usable at ${width}px`, async ({
        desktop,
        page,
    }) => {
        await page.setViewportSize({ width, height: 800 });
        await desktop.open({ locale: "ru", agents: [codex] });
        await expect(page.locator("#dashboard-mcp")).toBeVisible();
        await expect(page.locator(".sidebar-header button")).toBeInViewport({ ratio: 1 });
        const labels = page.locator(".dashboard-server-metrics dt, .dashboard-agents thead th");
        await expect(labels.first()).toBeVisible();
        const wrapped = await labels.evaluateAll((elements) =>
            elements
                .filter((element) => {
                    const range = document.createRange();
                    range.selectNodeContents(element);
                    return range.getClientRects().length !== 1;
                })
                .map((element) => element.textContent),
        );
        expect(wrapped).toEqual([]);
    });
}
