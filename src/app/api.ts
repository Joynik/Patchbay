import { invoke } from "@tauri-apps/api/core";

import type { SubagentAction, SubagentSnapshot } from "./subagents";

export type EnvHeaders = Record<string, { env: string }>;

export type Connection =
    | { type: "stdio"; command: string; args: string[] }
    | { type: "http"; url: string; headers?: EnvHeaders }
    | { type: "sse"; url: string };

interface ServerDetails {
    name: string;
    homepage?: string;
    documentation?: string;
    connection: Connection;
}

export function transportLabel(type: Connection["type"]) {
    return type === "stdio" ? type : type.toUpperCase();
}

export interface Server extends ServerDetails {
    id: string;
    key: string;
    enabled: boolean;
    agents: string[];
    agent_connections?: Record<string, Connection>;
}

export function connectionFor(server: Server, agent: string): Connection {
    return server.agent_connections?.[agent] ?? server.connection;
}

export type TextSize = "small" | "default" | "large";

export interface Agent {
    id: string;
    name: string;
    folder: string | null;
    display_folder?: string | null;
    rules_file?: string | null;
    supports_hooks?: boolean;
    mcp_gateway?: boolean;
    override_folder: string | null;
    config_file: string | null;
    enabled: boolean;
    supports_http: boolean;
    supports_sse?: boolean;
    supports_env_headers?: boolean;
    discovered: {
        key: string;
        supported: boolean;
        connection?: Connection | null;
        revision?: string;
        removable?: boolean;
        hidden?: boolean;
    }[];
    applied: number;
    error: string | null;
}

export function supportsGlobalTransport(agent: Agent, connection: Connection) {
    if (!agent.mcp_gateway) {
        return supportsTransport(agent, connection);
    }
    if (connection.type !== "http" || Object.keys(connection.headers ?? {}).length) {
        return false;
    }
    try {
        const url = new URL(connection.url);
        const host = url.hostname.replace(/\.+$/, "");
        return (
            ["http:", "https:"].includes(url.protocol) &&
            !url.username &&
            !url.password &&
            !/^(localhost|.*\.localhost|127\..*|0\.0\.0\.0|\[::1?\]|\[::ffff:(7f..:.*|0:0)\])$/.test(
                host,
            )
        );
    } catch {
        return false;
    }
}

export function supportsTransport(agent: Agent, connection: Connection) {
    if (connection.type === "http") {
        return (
            agent.supports_http &&
            (!Object.keys(connection.headers ?? {}).length || !!agent.supports_env_headers)
        );
    }
    return connection.type === "stdio" || !!agent.supports_sse;
}

export interface Project {
    id: string;
    name: string;
    folder: string;
    agents: Record<
        string,
        {
            path: string | null;
            error: string | null;
            servers: Record<
                string,
                {
                    state:
                        | "local"
                        | "approval"
                        | "global"
                        | "missing"
                        | "conflict"
                        | "duplicate"
                        | "disabled";
                    owned: boolean;
                    shared_with?: string | null;
                    message: string | null;
                }
            >;
        }
    >;
}

export interface Sections {
    projects: boolean;
    hooks: boolean;
    subagents: boolean;
    catalog: boolean;
    official: boolean;
    github: boolean;
}

export interface ProjectHook {
    unavailable?: boolean;
    id: string;
    agent: string;
    event: string;
    matcher: string | null;
    enabled: boolean;
    applied: boolean;
}

export interface Preview {
    id: string;
    files: { path: string; removed: number; added: number }[];
    targets?: { agent: string | null; key: string; enabled: boolean }[];
    gateway: boolean;
    undoable: boolean;
}
export interface Snapshot {
    gateway_pending?: boolean;
    workflow?: {
        profiles: string[];
        profile_error: boolean;
        history: { id: string; time: number; files: string[] }[];
    };
    subagents?: SubagentSnapshot;
    hook_counts: {
        total: number;
        enabled: number;
        applied: Record<string, { global: number; local: number }>;
        projects: Record<string, ProjectHook[]>;
    } | null;
    sections: Sections;
    format_markdown: boolean;
    formatter_available: boolean;
    projects: Project[];
    servers: Server[];
    agents: Agent[];
    theme: string;
    locale: string;
    text_size: TextSize;
    issues: { agent: string; server: string; message: string; path?: string | null }[];
}

export type Action =
    | { type: "batch"; servers: string[]; agent: string; enabled: boolean; from?: string }
    | { type: "profile"; name: string; mode: "apply" | "save" | "delete" }
    | { type: "resolve"; server: string; agent: string; mode: "release" | "external" | "restore" }
    | { type: "undo"; id: string }
    | { type: "subagents"; action: SubagentAction }
    | ({ type: "add"; key: string; disabled?: boolean } & ServerDetails)
    | ({ type: "edit"; server: string } & ServerDetails)
    | { type: "agent_connection"; server: string; agent: string; connection: Connection | null }
    | { type: "remove"; server: string }
    | { type: "release"; server: string }
    | { type: "global"; server: string; enabled: boolean }
    | { type: "assign"; server: string; agent: string; enabled: boolean }
    | { type: "manage"; agent: string; enabled: boolean }
    | { type: "folder"; agent: string; folder: string | null }
    | { type: "adopt"; agents: string[]; key: string; expected?: Connection }
    | { type: "remove_discovered"; key: string; targets: { agent: string; revision: string }[] }
    | { type: "discovery_visibility"; key: string; agents: string[]; hidden: boolean }
    | { type: "settings"; theme: string; locale: string }
    | { type: "sections"; sections: Sections }
    | { type: "format_markdown"; enabled: boolean }
    | { type: "text_size"; size: TextSize }
    | { type: "agent_order"; ids: string[] }
    | { type: "save_project"; id: string | null; name: string; folder: string }
    | { type: "remove_project"; id: string }
    | { type: "release_project_hook"; project: string; agent: string; id: string }
    | { type: "project_release"; project: string; server: string; agent: string }
    | { type: "project_assign"; project: string; server: string; agent: string; enabled: boolean }
    | { type: "retry" }
    | { type: "retry_assignment"; server: string; agent: string };

export interface AgentMcpSection {
    path: string;
    entries: Record<string, unknown>;
}

export const readAgentMcpSections = (agent: string) =>
    invoke<AgentMcpSection[]>("agent_mcp_sections", { agent });

export const pickProjectFolder = () => invoke<string | null>("pick_project_folder");
export const syncWindowAppearance = (theme: string, background: string, initial: boolean) =>
    invoke<void>(initial ? "show_main_window" : "set_window_appearance", { theme, background });
export const load = (initial = false) => invoke<Snapshot>("snapshot", { initial });
export const previewChange = (action: Action) => invoke<Preview>("preview_change", { action });
export const confirmChange = (id: string, cancel: boolean) =>
    invoke<Snapshot | null>("confirm_change", { id, cancel });
export const change = (action: Action) =>
    invoke<
        Snapshot | Pick<Snapshot, "theme" | "locale" | "text_size" | "sections" | "format_markdown">
    >("change", { action });

export const openCatalogRepository = (url: string) => invoke("open_catalog_repository", { url });

export type ProbeError =
    | { kind: "http_status"; status: number }
    | {
          kind:
              | "unavailable"
              | "launch"
              | "no_response"
              | "invalid_response"
              | "protocol"
              | "unauthorized"
              | "network"
              | "timeout";
      };

export const probeServer = (server: Server, agent?: string) =>
    invoke<void>("probe_server", {
        server: server.id,
        agent,
        expected: agent ? connectionFor(server, agent) : server.connection,
    });
