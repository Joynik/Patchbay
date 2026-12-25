import { expect, type Locator } from "@playwright/test";

import { codex, fixtureServer, test } from "./fixture";

function agent([id, name]: string[]) {
    return { ...codex, id, name };
}
const agents = [
    ["codex", "Codex"],
    ["claude_code", "Claude Code"],
    ["opencode", "OpenCode"],
    ["pi", "Pi"],
    ["antigravity", "Antigravity"],
    ["gemini", "Gemini CLI"],
    ["oh_my_pi", "Oh My Pi"],
].map(agent);
const workflow = { profiles: ["Work"], profile_error: false, history: [] };
const large = { locale: "ru", text_size: "large", agents, workflow } as const;
const servers = Array.from({ length: 8 }, (_, i) => ({
    ...fixtureServer,
    id: String(i),
    name: "PostgreSQL " + i,
    key: "postgresql-" + i,
    agents: ["claude_code", "gemini"],
}));
test.use({ viewport: { width: 760, height: 540 } });

async function fits(element: Locator) {
    await expect(element).toBeVisible();
    expect
        .soft(await element.evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBeLessThanOrEqual(1);
}

for (const size of ["small", "default", "large"] as const) {
    test(
        "keeps MCP commands and actions in view with " + size + " text",
        async ({ page, desktop }) => {
            await desktop.open({ ...large, servers, text_size: size });
            await page.getByRole("button", { name: "MCP", exact: true }).click();
            await fits(page.locator("main .table-frame").first());
            const positions = await page
                .getByRole("button", { name: "Добавить сервер" })
                .evaluate((el) =>
                    Array.from(
                        el.parentElement!.querySelectorAll("button"),
                        (button) => button.getBoundingClientRect().top,
                    ),
                );
            expect(Math.max(...positions) - Math.min(...positions)).toBeLessThan(2);
        },
    );
}
test("fits subagent assignments and seven editor tabs at minimum width", async ({
    page,
    desktop,
}) => {
    const definition = {
        id: "docs",
        name: "Специалист по документации",
        description: "Docs",
        instructions: "Read files",
        color: null,
        permissions: [],
        profiles: {},
    };
    await desktop.open({
        ...large,
        subagents: {
            entries: [{ definition, enabled: true, assignments: [] }],
            discovered: [],
            adapters: Object.fromEntries(agents.map((a) => [a.id, {}])),
        },
    });
    await page.getByRole("button", { name: "Субагенты", exact: true }).click();
    await fits(page.locator("main .table-frame").first());
    await page.getByRole("button", { name: "Добавить субагента" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("tab")).toHaveCount(7);
    await fits(dialog);
    await fits(dialog.getByRole("tablist"));
    // Each tab replaces the visible panel, so measure before switching to the next one.
    for (const { name } of agents) {
        // oxlint-disable-next-line no-await-in-loop
        await dialog.getByRole("tab", { name, exact: true }).click();
        // oxlint-disable-next-line no-await-in-loop
        await fits(dialog.getByRole("tabpanel"));
    }
});

test("names assignments and aligns batch selectors and profile controls", async ({
    page,
    desktop,
}) => {
    await desktop.open({ ...large, servers });
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    await page.getByRole("button", { name: "Изменения", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect
        .soft(dialog.getByRole("checkbox").nth(1))
        .toHaveAccessibleName(/Claude Code.*Gemini CLI/);
    const source = dialog.getByRole("combobox").first();
    await expect.soft(source).toHaveText("Без переноса");
    expect
        .soft(await source.evaluate((el) => el.parentElement!.clientWidth - el.clientWidth))
        .toBeLessThan(5);
    await dialog.getByRole("tab", { name: "Профили" }).click();
    const input = await dialog.getByRole("textbox").boundingBox();
    const save = await dialog.getByRole("button", { name: "Сохранить" }).boundingBox();
    expect(Math.abs(input!.y - save!.y)).toBeLessThan(5);
});

test("keeps preview actions visible and restores keyboard focus after Escape", async ({
    page,
    desktop,
}) => {
    await desktop.open({ agents, workflow, servers, text_size: "large" });
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    await page.getByRole("button", { name: "Changes", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Changes", exact: true });
    await dialog.getByRole("checkbox").first().check();
    desktop.resourceReply(
        "preview_change",
        {
            action: {
                type: "batch",
                servers: servers.map((s) => s.id),
                agent: "codex",
                enabled: true,
            },
        },
        {
            id: "batch",
            files: [
                "~/.codex/config.toml",
                "~/.config/patchbay/applied.json",
                "~/.config/patchbay/mcp.json",
            ].map((path) => ({ path, added: 8, removed: 0 })),
            gateway: false,
            undoable: false,
            targets: servers.map((s) => ({ key: s.key, agent: "codex", enabled: true })),
        },
    );
    desktop.resourceReply("confirm_change", { id: "batch", cancel: true }, null);
    const trigger = dialog.getByRole("button", { name: "Enable for agent" });
    await trigger.focus();
    await page.keyboard.press("Enter");
    const preview = page.getByRole("dialog", { name: "Review changes" });
    await expect(preview).toBeVisible();
    await expect
        .soft(preview.getByRole("button", { name: "Apply", exact: true }))
        .toBeInViewport({ ratio: 1 });
    await expect.soft(preview.getByRole("alert")).toBeInViewport({ ratio: 1 });
    await expect(preview.getByText("Servers · 8 · Codex")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(preview).toBeHidden();
    await expect(trigger).toBeFocused();
});

test("shows complete agent names at large text size", async ({ page, desktop }) => {
    await desktop.open({
        ...large,
        agents: [
            { ...codex, id: "claude_desktop", name: "Claude Desktop" },
            { ...codex, id: "deepseek", name: "DeepSeek Harness" },
        ],
    });
    await page.getByRole("button", { name: "Настройки", exact: true }).click();
    await Promise.all(
        ["Claude Desktop", "DeepSeek Harness"].map((name) =>
            fits(page.getByRole("heading", { name, exact: true })),
        ),
    );
});

test("aligns empty library messages and offers only available next steps", async ({
    page,
    desktop,
}) => {
    await desktop.open();
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    const starts = await Promise.all(
        ["No servers in the library", "No unmanaged servers found"].map((text) =>
            page.getByText(text, { exact: true }).evaluate((el) => {
                const range = document.createRange();
                range.selectNodeContents(el);
                return range.getBoundingClientRect().left;
            }),
        ),
    );
    expect.soft(Math.abs(starts[0] - starts[1])).toBeLessThan(1);
    await expect(page.getByText(/add a server manually.*catalog/i)).toBeVisible();
});

test("project section headings retain the shared heading typography", async ({ page, desktop }) => {
    await desktop.open({
        sections: {
            projects: true,
            catalog: true,
            hooks: true,
            subagents: true,
            official: true,
            github: true,
        },
        projects: [{ name: "Work", id: "work", folder: "/fixture/work", agents: {} }],
    });
    await page.getByRole("button", { name: "Projects", exact: true }).click();
    await page.getByRole("button", { name: "Work", exact: true }).click();
    const heading = (name: string) =>
        page.getByRole("heading", { name, exact: true }).evaluate((el) => {
            const style = getComputedStyle(el);
            return [style.fontSize, style.fontWeight];
        });
    const local = await heading("Local MCP");
    expect(parseFloat(local[0])).toBeLessThan(parseFloat((await heading("Work"))[0]));
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    expect(local).toEqual(await heading("Managed servers"));
});

test("keeps Japanese navigation labels on one line with large text", async ({ page, desktop }) => {
    await desktop.open({ locale: "ja", text_size: "large" });
    const link = page.getByRole("button", { name: "サブエージェント", exact: true });
    await link.click();
    const label = link.getByText("サブエージェント");
    await fits(label);
    const lines = await label.evaluate(
        (el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight),
    );
    expect(lines).toBeLessThan(1.1);
});

test("keeps synchronization errors and recovery controls usable below the macOS title bar", async ({
    page,
    desktop,
}) => {
    await page.setViewportSize({ width: 760, height: 508 });
    await desktop.open({ ...large, servers });
    desktop.nextSnapshot({
        issues: servers.map((s) => ({
            agent: "codex",
            server: s.id,
            message: "Configuration conflict: the entry exists or was changed outside Patchbay",
            path: "/example/long/project/folder/.codex/config.toml",
        })),
    });
    await page.getByRole("button", { name: "Обновить", exact: true }).click();
    const dialog = page.getByRole("dialog");
    const close = dialog.getByRole("button", { name: "Закрыть", exact: true });
    await expect.soft(close).toBeInViewport({ ratio: 1 });
    await expect
        .soft(dialog.getByRole("button", { name: "Повторить применение", exact: true }))
        .toBeInViewport({ ratio: 1 });
    await dialog
        .getByRole("button", { name: /Codex · PostgreSQL/ })
        .last()
        .focus();
    await expect(dialog.getByRole("heading")).toBeInViewport();
    await expect(close).toBeInViewport({ ratio: 1 });
    await close.click();
    await expect(dialog).toBeHidden();
});

test("shows missing folder status and keeps the file extension together in agent cards", async ({
    page,
    desktop,
}) => {
    await desktop.open({
        ...large,
        agents: [
            { ...codex, folder: null, config_file: null, enabled: false },
            {
                ...codex,
                id: "claude_desktop",
                name: "Claude Desktop",
                config_file: "/example/claude_desktop_config.json",
            },
        ],
    });
    await page.getByRole("button", { name: "Настройки", exact: true }).click();
    await fits(page.getByText("Папка настроек не найдена", { exact: true }));
    const lines = await page.getByText(/claude_desktop_config\.json/).evaluate((el) => {
        const text = Array.from(el.childNodes).find((child) =>
            child.textContent?.includes(".json"),
        )!;
        const range = document.createRange();
        range.setStart(text, text.textContent!.indexOf(".json"));
        range.setEnd(text, text.textContent!.length);
        return range.getClientRects().length;
    });
    expect(lines).toBe(1);
});

test("updates the native window colors when switching themes without reopening it", async ({
    page,
    desktop,
}) => {
    await desktop.open({ theme: "light" });
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    desktop.reply({ type: "settings", theme: "dark", locale: "en" }, { theme: "dark" });
    await page.getByText("Dark", { exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect
        .poll(() => desktop.appearances)
        .toEqual([{ theme: "dark", background: "#121317" }]);
    expect(desktop.shown).toEqual(["#f7f7f8"]);
});

test("keeps eight MCP assignments together at the initial macOS window size", async ({
    page,
    desktop,
}) => {
    await page.setViewportSize({ width: 1180, height: 728 });
    await desktop.open({
        ...large,
        text_size: "default",
        agents: [...agents, { ...codex, id: "claude_desktop", name: "Claude Desktop" }],
        servers: [fixtureServer],
    });
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    const switches = page
        .getByRole("row")
        .filter({ hasText: "fixture" })
        .getByRole("switch", { name: / · fixture/ });
    const icons = switches.filter({ has: page.locator("img") });
    await expect(icons).toHaveCount(8);
    const tops = await icons.evaluateAll((buttons) =>
        buttons.map((el) => el.getBoundingClientRect().top),
    );
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(1);
});
