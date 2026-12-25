import { expect, test as base } from "@playwright/test";

import type {
    Action,
    Agent,
    AgentMcpSection,
    Connection,
    ProbeError,
    Server,
    Snapshot,
} from "../../src/app/api";
import { labels } from "../../src/i18n";

declare global {
    interface Window {
        patchbayFixture: (command: string, args: unknown) => Promise<unknown>;
        __TAURI_INTERNALS__: { invoke: (command: string, args: unknown) => Promise<unknown> };
        holdSave: () => Promise<void>;
    }
}

export const codex: Agent = {
    id: "codex",
    name: "Codex",
    folder: "/fixture/.codex",
    override_folder: null,
    config_file: "/fixture/.codex/config.toml",
    enabled: true,
    supports_http: true,
    discovered: [],
    applied: 0,
    error: null,
};

export const fixtureServer: Server = {
    id: "server-1",
    key: "fixture",
    name: "fixture",
    enabled: true,
    connection: { type: "stdio", command: "/usr/bin/true", args: [] },
    agents: [],
};

type Reply = { action: Action; result: Partial<Snapshot> | Error };

type Desktop = {
    shown: string[];
    appearances: unknown[];
    chooseFolder: (folder: string) => void;
    nextSnapshot: (result: Partial<Snapshot>) => void;
    open: (initial?: Partial<Snapshot>) => Promise<void>;
    resourceReply: (command: string, args: Record<string, unknown>, result: unknown) => void;
    agentMcp: (agent: string, sections: AgentMcpSection[]) => void;
    probe: (server: Server, result?: ProbeError) => void;
    reply: (action: Action, result: Reply["result"]) => void;
};

export const test = base.extend<{ desktop: Desktop }>({
    desktop: async ({ page }, use) => {
        const agentMcpSections = new Map<string, AgentMcpSection[]>();
        const probes = new Map<string, { connection: Connection; error?: ProbeError }>();
        const replies: Reply[] = [];
        const resourceReplies: {
            command: string;
            args: Record<string, unknown>;
            result: unknown;
        }[] = [];
        const shown: string[] = [];
        const appearances: unknown[] = [];
        let selectedFolder: string | undefined;
        let nextSnapshot: Partial<Snapshot> | undefined;
        const unexpected: unknown[] = [];
        let state: Snapshot = {
            agents: [codex],
            hook_counts: { total: 0, enabled: 0, applied: {}, projects: {} },
            projects: [],
            sections: {
                projects: false,
                catalog: true,
                hooks: true,
                subagents: true,
                official: true,
                github: true,
            },
            servers: [],
            locale: "en",
            theme: "dark",
            text_size: "small",
            format_markdown: true,
            formatter_available: false,
            issues: [],
        };

        await page.exposeFunction(
            "patchbayFixture",
            (
                command: string,
                args?: {
                    action?: Action;
                    agent?: string | null;
                    project?: string;
                    background?: string;
                    server?: string;
                    expected?: Connection;
                },
            ) => {
                if (command === "snapshot") {
                    state = { ...state, ...nextSnapshot };
                    nextSnapshot = undefined;
                    return state;
                }
                if (command === "pick_project_folder") {
                    const folder = selectedFolder;
                    selectedFolder = undefined;
                    return folder ?? null;
                }
                if (command === "show_main_window") {
                    shown.push(args?.background ?? "");
                    return null;
                }
                if (command === "set_window_appearance") {
                    appearances.push(args);
                    return null;
                }
                if (command === "agent_mcp_sections" && args?.agent) {
                    const sections = agentMcpSections.get(args.agent);
                    if (sections) {
                        agentMcpSections.delete(args.agent);
                        return sections;
                    }
                }
                if (command === "probe_server") {
                    const probe = probes.get(args?.server ?? "");
                    try {
                        expect(probe).toBeDefined();
                        expect(args?.expected).toEqual(probe?.connection);
                    } catch (error) {
                        unexpected.push(error);
                        throw error;
                    }
                    probes.delete(args?.server ?? "");
                    return probe?.error ?? null;
                }
                if (
                    [
                        "read_rules",
                        "save_rules",
                        "read_hooks",
                        "edit_hooks",
                        "preview_subagent",
                        "preview_change",
                        "confirm_change",
                    ].includes(command)
                ) {
                    if (
                        command === "read_rules" &&
                        args?.agent === null &&
                        args.project &&
                        state.projects?.some((project) => project.id === args.project) &&
                        resourceReplies[0]?.command !== "read_rules"
                    ) {
                        return { display_path: "AGENTS.md", text: null, revision: "missing" };
                    }
                    const resource = resourceReplies.shift();
                    try {
                        expect(resource?.command).toBe(command);
                        expect(args).toEqual(resource?.args);
                    } catch (error) {
                        unexpected.push(error);
                        throw error;
                    }
                    if (resource?.result instanceof Error) {
                        throw resource.result;
                    }
                    return resource?.result;
                }
                const reply = replies.shift();
                try {
                    expect(command).toBe("change");
                    expect(args?.action).toEqual(reply?.action);
                    if (!reply) {
                        throw new Error("Unexpected desktop command");
                    }
                } catch (error) {
                    unexpected.push(error);
                    throw error;
                }
                if (reply.result instanceof Error) {
                    throw reply.result;
                }
                state = { ...state, ...reply.result };
                return state;
            },
        );
        await page.addInitScript(() => {
            Object.defineProperty(window, "__TAURI_INTERNALS__", {
                value: {
                    async invoke(command: string, args: unknown) {
                        const fixture = window.patchbayFixture;
                        const result = await fixture(command, args);
                        if (command === "probe_server" && result) {
                            // Tauri returns the serialized ProbeError value to the caller.
                            // eslint-disable-next-line @typescript-eslint/only-throw-error
                            throw result;
                        }
                        return result;
                    },
                },
            });
        });
        await use({
            shown,
            appearances,
            chooseFolder: (folder) => {
                selectedFolder = folder;
            },
            nextSnapshot: (result) => {
                nextSnapshot = result;
            },
            open: async (initial) => {
                state = { ...state, ...initial };
                await page.goto("/");
                const refresh = labels(state.locale).refresh;
                await expect(page.getByRole("button", { name: refresh })).toBeEnabled();
            },
            agentMcp: (agent, sections) => agentMcpSections.set(agent, sections),
            probe: (server, error) =>
                probes.set(server.id, { connection: server.connection, error }),
            reply: (action, result) => replies.push({ action, result }),
            resourceReply: (command, args, result) =>
                resourceReplies.push({ command, args, result }),
        });
        expect(selectedFolder).toBeUndefined();
        expect(nextSnapshot).toBeUndefined();
        expect(replies).toHaveLength(0);
        expect(resourceReplies).toHaveLength(0);
        expect(agentMcpSections.size).toBe(0);
        expect(probes.size).toBe(0);
        expect(unexpected).toEqual([]);
    },
});
