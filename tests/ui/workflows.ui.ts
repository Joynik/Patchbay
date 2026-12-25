import { expect } from "@playwright/test";

import { type Connection, supportsGlobalTransport } from "../../src/app/api";
import cases from "../transport.json" with { type: "json" };
import { codex, fixtureServer, test } from "./fixture";

test("global transport contract", () => {
    for (const entry of cases) {
        const [id, candidate, expected] = entry;
        if (
            typeof id !== "string" ||
            typeof expected !== "boolean" ||
            typeof candidate !== "object" ||
            (candidate.type !== "sse" && candidate.type !== "http")
        ) {
            throw new Error("Invalid transport case");
        }
        const connection: Connection =
            candidate.type === "sse"
                ? { type: "sse", url: candidate.url }
                : {
                      type: "http",
                      url: candidate.url,
                      headers: "headers" in candidate ? candidate.headers : undefined,
                  };
        expect(
            supportsGlobalTransport(
                { ...codex, id, mcp_gateway: id === "bb", supports_sse: id === "claude_code" },
                connection,
            ),
        ).toBe(expected);
    }
});

for (const theme of ["light", "dark"]) {
    test(
        "reviews a batch at minimum width and cancels without committing in " + theme,
        async ({ page, desktop }) => {
            await page.setViewportSize({ width: 760, height: 600 });
            await desktop.open({
                theme,
                servers: [fixtureServer],
                workflow: { profiles: ["Work"], profile_error: false, history: [] },
            });
            await page.getByRole("button", { name: "MCP", exact: true }).click();
            await page.getByRole("button", { name: "Changes", exact: true }).click();
            const dialog = page.getByRole("dialog", { name: "Changes", exact: true });
            await dialog.getByRole("checkbox", { name: "fixture" }).check();
            desktop.resourceReply(
                "preview_change",
                { action: { type: "batch", servers: ["server-1"], agent: "codex", enabled: true } },
                {
                    id: "p",
                    files: [{ path: "~/.codex/config.toml", added: 3, removed: 1 }],
                    gateway: false,
                    undoable: true,
                },
            );
            desktop.resourceReply("confirm_change", { id: "p", cancel: true }, null);
            await dialog.getByRole("button", { name: "Enable for agent" }).click();
            const review = page.getByRole("dialog", { name: "Review changes" });
            await expect(review.getByText("~/.codex/config.toml")).toBeVisible();
            await expect(review.getByText("+3 −1")).toBeVisible();
            await review.getByRole("button", { name: "Cancel", exact: true }).last().click();
            await expect(review).toBeHidden();
            await dialog.getByRole("tab", { name: "Profiles" }).click();
            await expect(dialog.getByText("Work", { exact: true })).toBeVisible();
            await expect(
                dialog.getByRole("button", { name: "Apply", exact: true }),
            ).toBeInViewport();
            expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        },
    );
}
test("checks the agent override with its actual transport", async ({ page, desktop }) => {
    const connection = { type: "http" as const, url: "https://fixture.test/mcp" };
    const server = {
        ...fixtureServer,
        agents: ["codex"],
        agent_connections: { codex: connection },
    };
    await desktop.open({ servers: [server] });
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    desktop.probe(server);
    await page.getByRole("button", { name: "Test server · fixture" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("fixture · Connected")).toBeVisible();
    desktop.probe({ ...server, connection }, { kind: "timeout" });
    await dialog.getByRole("button", { name: "Codex · HTTP" }).click();
    await expect(dialog.getByText(/Codex · HTTP · \d+ ms/)).toBeVisible();
    await expect(dialog.getByText("fixture · Connected")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(
        page.getByRole("button", { name: "Test server · fixture" }),
    ).toHaveAccessibleDescription("Connected");
});

test("applies an assignment only after confirmation and opens its history", async ({
    desktop,
    page,
}) => {
    const workflow = { profiles: [], profile_error: false, history: [] };
    await desktop.open({ servers: [fixtureServer], workflow });
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    await page.getByRole("button", { name: "Changes", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Changes", exact: true });
    await dialog.getByRole("checkbox", { name: "fixture" }).check();
    const path = "~/.codex/config.toml";
    const id = "preview-id";
    desktop.resourceReply(
        "preview_change",
        { action: { type: "batch", servers: ["server-1"], agent: "codex", enabled: true } },
        {
            id,
            targets: [{ key: "fixture", agent: "codex", enabled: true }],
            files: [{ path, added: 1, removed: 0 }],
            gateway: false,
            undoable: true,
        },
    );
    await dialog.getByRole("button", { name: "Enable for agent" }).click();
    const review = page.getByRole("dialog", { name: "Review changes" });
    await expect(review.getByText("fixture · Codex", { exact: true }).first()).toBeVisible();
    desktop.resourceReply(
        "confirm_change",
        { id, cancel: false },
        {
            agents: [codex],
            servers: [{ ...fixtureServer, agents: ["codex"] }],
            projects: [],
            issues: [],
            hook_counts: null,
            sections: {
                catalog: true,
                projects: false,
                hooks: true,
                subagents: true,
                official: true,
                github: true,
            },
            locale: "en",
            theme: "dark",
            text_size: "small",
            format_markdown: true,
            formatter_available: false,
            workflow: { ...workflow, history: [{ id, time: 1000, files: [path] }] },
        },
    );
    await review.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(review).toBeHidden();
    await dialog.getByRole("tab", { name: "History" }).click();
    await expect(dialog.getByText(path)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Undo" })).toBeEnabled();
});
