export type SubagentSettings = Record<string, unknown>;

export interface SubagentDefinition {
    id: string;
    name: string;
    description: string;
    instructions: string;
    color: string | null;
    permissions?: string[] | null;
    settings?: SubagentSettings;
    profiles?: Record<string, SubagentSettings>;
}

export interface SubagentTarget {
    agent: string;
    project: string | null;
}

export interface SubagentOptions {
    supplement: string;
    permissions: string[] | null;
    settings?: SubagentSettings;
}

interface SubagentAssignment {
    target: SubagentTarget;
    options: SubagentOptions;
    active: boolean;
    conflict: boolean;
}

export interface SubagentEntry {
    definition: SubagentDefinition;
    enabled: boolean;
    assignments: SubagentAssignment[];
}

export interface SubagentDiscovery {
    raw: string;
    import_description: string | null;
    import_instructions: string;
    import_settings?: SubagentSettings;
    target: SubagentTarget;
    id: string;
    definition: SubagentDefinition | null;
    permissions: string[] | null;
    revision: string;
}

export interface SubagentSnapshot {
    entries: SubagentEntry[];
    discovered: SubagentDiscovery[];
    adapters: Record<string, Record<string, string[]>>;
}

export type SubagentAction =
    | { type: "save"; previous: string | null; definition: SubagentDefinition }
    | { type: "remove"; id: string }
    | { type: "enable"; id: string; enabled: boolean }
    | { type: "release"; id: string; target: SubagentTarget }
    | { type: "assign"; id: string; target: SubagentTarget; options: SubagentOptions | null }
    | { type: "adopt" | "delete_discovered"; id: string; target: SubagentTarget; revision: string };

export function assignmentFor(entry: SubagentEntry, agent: string, project: string | null) {
    return entry.assignments.find(
        (item) => item.target.agent === agent && item.target.project === project,
    );
}
