import { expect } from "@playwright/test";

import type { Server } from "../../src/app/api";
import { fixtureServer, test } from "./fixture";

test("tests a single server and all library configurations, including disabled servers", async ({
    page,
    desktop,
}) => {
    const remote: Server = {
        ...fixtureServer,
        id: "remote",
        key: "remote",
        name: "Remote",
        enabled: false,
        connection: { type: "http", url: "https://example.test/mcp" },
    };
    await desktop.open({ servers: [fixtureServer, remote] });
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    const localCheck = page.getByRole("button", { name: "Test server · fixture" });
    const remoteCheck = page.getByRole("button", { name: "Test server · Remote" });
    desktop.probe(fixtureServer);
    await localCheck.click();
    const dialog = page.getByRole("dialog", { name: "Test server" });
    await expect(dialog.getByText("fixture · Connected", { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();
    await expect(localCheck).toHaveAccessibleDescription("Connected");

    desktop.probe(fixtureServer);
    desktop.probe(remote, { kind: "unauthorized" });
    await page.getByRole("button", { name: "Test all", exact: true }).click();
    const bulk = page.getByRole("dialog", { name: "Test all" });
    await expect(bulk.getByText("Connected: 1 · Failed: 1", { exact: true })).toBeVisible();
    await expect(bulk.getByRole("listitem").filter({ hasText: "Remote" })).toContainText(
        "The endpoint requires authorization or denied access",
    );
    await bulk.getByRole("button", { name: "Close" }).click();
    await expect(remoteCheck).toHaveAccessibleDescription(
        "The endpoint requires authorization or denied access",
    );
    await expect(
        page.getByRole("switch", { name: "Enable MCP server · Remote" }),
    ).not.toBeChecked();

    desktop.nextSnapshot({
        servers: [
            fixtureServer,
            { ...remote, connection: { type: "sse", url: "https://example.test/sse" } },
        ],
    });
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(remoteCheck).toHaveAccessibleDescription("Test server");
});
