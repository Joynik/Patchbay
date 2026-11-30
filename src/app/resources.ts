import { invoke } from "@tauri-apps/api/core";

export interface RuleDocument {
    display_path: string;
    text: string | null;
    revision: string;
}

export type HookGroup = Record<string, unknown>;

export interface ManagedHook {
    event: string;
    group: HookGroup;
    enabled: boolean;
}

export interface HooksDocument {
    path: string;
    revision: string;
    managed: Record<string, ManagedHook>;
    found: Record<string, unknown[]>;
    hidden: Record<string, boolean[]>;
}

export type HookAction =
    | { type: "remove_found"; event: string; group: unknown }
    | { type: "visibility"; event: string; group: unknown; hidden: boolean }
    | { type: "adopt"; event: string; group: unknown }
    | { type: "save"; id: string | null; disabled?: boolean; event: string; group: HookGroup }
    | { type: "enable"; id: string; enabled: boolean }
    | { type: "remove" | "release"; id: string };

export const readRules = (agent: string) => invoke<RuleDocument>("read_rules", { agent });

export const saveRules = (agent: string, revision: string, text: string) =>
    invoke<RuleDocument>("save_rules", { agent, revision, text });

export const readHooks = (agent: string, project: string | null) =>
    invoke<HooksDocument>("read_hooks", { agent, project });

export const editHooks = (
    agent: string,
    project: string | null,
    revision: string,
    action: HookAction,
) => invoke<HooksDocument>("edit_hooks", { agent, project, revision, action });

export type MemoryEntry = { id: string; display_path: string; editable: boolean };
export const listMemory = (agent: string) => invoke<MemoryEntry[]>("list_memory", { agent });
export const readMemory = (agent: string, id: string) =>
    invoke<RuleDocument>("read_memory", { agent, id });
export const saveMemory = (agent: string, id: string, revision: string, text: string) =>
    invoke<RuleDocument>("save_memory", { agent, id, revision, text });
