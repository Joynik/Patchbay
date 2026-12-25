import { Bot, Eye, Globe2, Pencil, SlidersHorizontal, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/shadcn/button";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/shadcn/table";
import { EmptyState } from "@/components/ui/EmptyState";

import type { Action, Snapshot } from "../../app/api";
import {
    assignmentFor,
    type SubagentEntry,
    type SubagentOptions,
    type SubagentTarget,
} from "../../app/subagents";
import { AgentIcon } from "../../components/ui/AgentIcon";
import { HoverTooltip } from "../../components/ui/HoverTooltip";
import type { Messages } from "../../i18n";
import { AssignmentEditor } from "./AssignmentEditor";
import { SubagentPreview } from "./SubagentPreview";

const defaultOptions: SubagentOptions = { supplement: "", permissions: null };

export type TableProps = {
    data: Snapshot;
    t: Messages;
    busy: boolean;
    act: (action: Action) => Promise<boolean>;
};

export function SubagentTable({
    data,
    t,
    busy,
    act,
    project = null,
    edit,
    remove,
}: TableProps & {
    project?: string | null;
    edit?: (entry: SubagentEntry) => void;
    remove?: (entry: SubagentEntry) => void;
}) {
    const [editing, setEditing] = useState<{ entry: SubagentEntry; target: SubagentTarget }>();
    const [previewing, setPreviewing] = useState<SubagentEntry>();
    const view = data.subagents;
    const entries = view?.entries ?? [];
    const previewAgents = useMemo(
        () =>
            data.agents.filter(
                ({ id, enabled }) => enabled && Object.hasOwn(view?.adapters ?? {}, id),
            ),
        [data.agents, view?.adapters],
    );
    if (!view || entries.length === 0) {
        return <EmptyState message={t.subagentEmpty} />;
    }
    function assign(entry: SubagentEntry, target: SubagentTarget, options: SubagentOptions | null) {
        return act({
            type: "subagents",
            action: { type: "assign", id: entry.definition.id, target, options },
        });
    }

    return (
        <>
            <div className="table-frame resource-list">
                <Table className="subagent-table">
                    <TableHeader>
                        <TableRow>
                            <TableHead scope="col" className="sr-only">
                                ID
                            </TableHead>
                            <TableHead scope="col">{t.name}</TableHead>
                            <TableHead scope="col">{t.agents}</TableHead>
                            {project === null && (
                                <TableHead scope="col" className="subagent-global">
                                    {t.subagentGlobal}
                                </TableHead>
                            )}
                            {edit && (
                                <TableHead scope="col">
                                    <span className="sr-only">{t.actions}</span>
                                </TableHead>
                            )}
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {entries.map((entry) => {
                            const { id, name } = entry.definition;
                            const agents = data.agents.filter(
                                (agent) =>
                                    Object.hasOwn(view.adapters, agent.id) &&
                                    (agent.enabled || assignmentFor(entry, agent.id, project)),
                            );
                            return (
                                <TableRow key={id}>
                                    <TableCell className="path">{id}</TableCell>
                                    <TableHead scope="row">
                                        <span className="resource-node">
                                            <Bot aria-hidden size={16} />
                                        </span>
                                        {name}
                                    </TableHead>
                                    <TableCell>
                                        <div className="agent-assignments">
                                            {agents.map((agent) => {
                                                const target = { agent: agent.id, project };
                                                const local = assignmentFor(
                                                    entry,
                                                    agent.id,
                                                    project,
                                                );
                                                const inherited =
                                                    project !== null &&
                                                    assignmentFor(entry, agent.id, null)?.active;
                                                const hint = local?.conflict
                                                    ? t.errorConfigChanged
                                                    : inherited
                                                      ? t.globallyEnabled
                                                      : undefined;
                                                const label = `${agent.name} · ${name}`;
                                                return (
                                                    <span
                                                        key={agent.id}
                                                        className="flex items-center gap-1"
                                                    >
                                                        <HoverTooltip
                                                            content={
                                                                project === null
                                                                    ? agent.name
                                                                    : (hint ?? agent.name)
                                                            }
                                                        >
                                                            <Button
                                                                className="agent-assignment"
                                                                type="button"
                                                                role="switch"
                                                                aria-label={label}
                                                                aria-checked={!!local}
                                                                disabled={
                                                                    busy ||
                                                                    (!agent.enabled && !local)
                                                                }
                                                                onClick={() =>
                                                                    void assign(
                                                                        entry,
                                                                        target,
                                                                        local
                                                                            ? null
                                                                            : {
                                                                                  supplement: "",
                                                                                  permissions: null,
                                                                              },
                                                                    )
                                                                }
                                                            >
                                                                <AgentIcon id={agent.id} />
                                                                {inherited && !local && (
                                                                    <Globe2
                                                                        size={12}
                                                                        aria-label={
                                                                            t.globallyEnabled
                                                                        }
                                                                    />
                                                                )}
                                                            </Button>
                                                        </HoverTooltip>
                                                        {local && (
                                                            <HoverTooltip
                                                                content={
                                                                    hint ?? t.subagentAssignment
                                                                }
                                                            >
                                                                <Button
                                                                    variant="ghost"
                                                                    type="button"
                                                                    disabled={busy}
                                                                    aria-label={`${t.subagentAssignment} · ${label}`}
                                                                    onClick={() =>
                                                                        setEditing({
                                                                            entry,
                                                                            target,
                                                                        })
                                                                    }
                                                                >
                                                                    <SlidersHorizontal
                                                                        size={14}
                                                                        aria-hidden="true"
                                                                    />
                                                                </Button>
                                                            </HoverTooltip>
                                                        )}
                                                    </span>
                                                );
                                            })}
                                        </div>
                                    </TableCell>
                                    {project === null && (
                                        <TableCell className="subagent-global">
                                            <HoverTooltip content={`${t.subagentGlobal} · ${name}`}>
                                                <Button
                                                    type="button"
                                                    role="switch"
                                                    aria-checked={entry.enabled}
                                                    disabled={busy}
                                                    className="switch"
                                                    aria-label={`${t.subagentGlobal} · ${name}`}
                                                    onClick={() =>
                                                        void act({
                                                            type: "subagents",
                                                            action: {
                                                                type: "enable",
                                                                id,
                                                                enabled: !entry.enabled,
                                                            },
                                                        })
                                                    }
                                                >
                                                    <span className="switch-thumb" />
                                                </Button>
                                            </HoverTooltip>
                                        </TableCell>
                                    )}
                                    {edit && (
                                        <TableCell aria-label={t.actions}>
                                            <div className="flex justify-end gap-1">
                                                <HoverTooltip content={t.subagentViewAction}>
                                                    <Button
                                                        variant="ghost"
                                                        type="button"
                                                        aria-label={`${t.subagentViewAction} · ${name}`}
                                                        onClick={() => setPreviewing(entry)}
                                                    >
                                                        <Eye size={15} aria-hidden="true" />
                                                    </Button>
                                                </HoverTooltip>
                                                <HoverTooltip
                                                    content={`${t.subagentEditDefinition} · ${name}`}
                                                >
                                                    <Button
                                                        variant="ghost"
                                                        type="button"
                                                        disabled={busy}
                                                        aria-label={`${t.subagentEditDefinition} · ${name}`}
                                                        onClick={() => edit(entry)}
                                                    >
                                                        <Pencil size={15} aria-hidden="true" />
                                                    </Button>
                                                </HoverTooltip>
                                                <HoverTooltip
                                                    content={`${t.subagentRemove} · ${name}`}
                                                >
                                                    <Button
                                                        variant="ghost"
                                                        type="button"
                                                        disabled={busy}
                                                        aria-label={`${t.subagentRemove} · ${name}`}
                                                        onClick={() => remove?.(entry)}
                                                    >
                                                        <Trash2 size={15} aria-hidden="true" />
                                                    </Button>
                                                </HoverTooltip>
                                            </div>
                                        </TableCell>
                                    )}
                                </TableRow>
                            );
                        })}
                    </TableBody>
                </Table>
            </div>
            {previewing && (
                <SubagentPreview
                    definition={previewing.definition}
                    agents={previewAgents}
                    close={() => setPreviewing(undefined)}
                    locale={data.locale}
                    t={t}
                />
            )}
            {editing && (
                <AssignmentEditor
                    title={`${t.subagentAssignment} · ${editing.entry.definition.name}`}
                    initial={
                        assignmentFor(editing.entry, editing.target.agent, editing.target.project)
                            ?.options ?? defaultOptions
                    }
                    project={project !== null}
                    tools={view.adapters[editing.target.agent]}
                    agent={editing.target.agent}
                    save={(options) => assign(editing.entry, editing.target, options)}
                    close={() => setEditing(undefined)}
                    {...{ busy, t }}
                />
            )}
        </>
    );
}
