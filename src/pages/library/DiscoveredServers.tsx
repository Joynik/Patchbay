import { EyeOff, Plug, Radar, Trash2 } from "lucide-react";
import { useState } from "react";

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

import type { Action, Agent, Connection, Server } from "../../app/api";
import { AgentIcon } from "../../components/ui/AgentIcon";
import { HoverTooltip } from "../../components/ui/HoverTooltip";
import { Modal } from "../../components/ui/Modal";
import type { Messages } from "../../i18n";
import { type AdoptionOption, AdoptionReview, sameConnection } from "./AdoptionReview";
import {
    type DiscoveryVisibility,
    HiddenDiscoveries,
    VisibilityDialog,
} from "./DiscoveryVisibility";
import { ServerJsonPreview } from "./ServerJsonPreview";

type Entry = {
    agent: Agent;
    supported: boolean;
    connection?: Connection | null;
    revision?: string;
    removable?: boolean;
};

export function DiscoveredServers({
    agents,
    servers,
    editServer,
    t,
    busy,
    act,
}: {
    agents: Agent[];
    servers: Server[];
    editServer: (server: Server) => void;
    t: Messages;
    busy: boolean;
    act: (action: Action) => Promise<boolean>;
}) {
    const [review, setReview] = useState<{
        key: string;
        existing?: Server;
        options: AdoptionOption[];
    }>();
    const [removal, setRemoval] = useState<{ key: string; entries: Entry[] }>();
    const [visibility, setVisibility] = useState<DiscoveryVisibility>();
    const groups = new Map<string, Entry[]>();
    const hiddenGroups = new Map<string, Agent[]>();
    for (const agent of agents) {
        for (const {
            key,
            supported,
            connection,
            revision,
            removable,
            hidden,
        } of agent.discovered) {
            if (hidden) {
                const hiddenAgents = hiddenGroups.get(key) ?? [];
                hiddenAgents.push(agent);
                hiddenGroups.set(key, hiddenAgents);
                continue;
            }
            const entries = groups.get(key) ?? [];
            entries.push({ agent, supported, connection, revision, removable });
            groups.set(key, entries);
        }
    }

    function changeVisibility(key: string, candidates: Agent[], hidden: boolean) {
        if (candidates.length === 1) {
            void act({ type: "discovery_visibility", key, agents: [candidates[0].id], hidden });
            return;
        }
        setVisibility({ key, candidates, hidden });
    }

    function manage(key: string, entries: Entry[]) {
        const options: AdoptionOption[] = [];
        const supported = entries.filter((entry) => entry.supported);
        for (const { agent, connection } of supported) {
            if (!connection) {
                continue;
            }
            const option = options.find((candidate) =>
                sameConnection(candidate.connection, connection),
            );
            if (option) {
                option.agents.push(agent);
            } else {
                options.push({ connection, agents: [agent] });
            }
        }
        const existing = servers.find((server) => server.key === key);
        if (
            options.length > 1 ||
            (existing &&
                options.some(({ connection }) => !sameConnection(existing.connection, connection)))
        ) {
            setReview({ key, existing, options });
            return;
        }
        void act({
            type: "adopt",
            agents: supported.map(({ agent }) => agent.id),
            key,
            expected: options[0]?.connection,
        });
    }

    return (
        <>
            <section aria-labelledby="discovered-servers" className="stack">
                <h2 id="discovered-servers" className="section-heading">
                    <Radar size={17} />
                    {t.found}
                </h2>
                {groups.size === 0 ? (
                    <EmptyState message={t.noDiscoveries} />
                ) : (
                    <div className="table-frame">
                        <Table className="discovered-table">
                            <TableHeader>
                                <TableRow>
                                    <TableHead scope="col">{t.name}</TableHead>
                                    <TableHead scope="col">{t.agents}</TableHead>
                                    <TableHead scope="col">
                                        <span className="sr-only">{t.actions}</span>
                                    </TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {Array.from(groups, ([key, entries]) => {
                                    const removableEntries = entries.filter(
                                        ({ removable, revision }) =>
                                            removable !== false && revision,
                                    );
                                    return (
                                        <TableRow key={key}>
                                            <TableHead scope="row">
                                                <ServerJsonPreview
                                                    serverKey={key}
                                                    configuration={entries.flatMap(
                                                        ({ agent, connection }) =>
                                                            connection
                                                                ? [
                                                                      {
                                                                          agent: agent.name,
                                                                          connection,
                                                                      },
                                                                  ]
                                                                : [],
                                                    )}
                                                >
                                                    {key}
                                                </ServerJsonPreview>
                                            </TableHead>
                                            <TableCell>
                                                <ul className="discovery-agents">
                                                    {entries.map(({ agent, supported }) => (
                                                        <HoverTooltip
                                                            key={agent.id}
                                                            content={
                                                                supported
                                                                    ? agent.name
                                                                    : `${agent.name} · ${t.unsupported}`
                                                            }
                                                        >
                                                            <li
                                                                data-unsupported={
                                                                    !supported || undefined
                                                                }
                                                            >
                                                                <AgentIcon id={agent.id} />
                                                                <span className="sr-only">
                                                                    {agent.name}
                                                                    {!supported &&
                                                                        ` · ${t.unsupported}`}
                                                                </span>
                                                            </li>
                                                        </HoverTooltip>
                                                    ))}
                                                </ul>
                                            </TableCell>
                                            <TableCell aria-label={t.actions}>
                                                <div className="flex justify-end gap-1">
                                                    <HoverTooltip content={t.manage}>
                                                        <Button
                                                            type="button"
                                                            variant="ghost"

                                                            aria-label={`${t.manage} · ${key}`}
                                                            disabled={
                                                                busy ||
                                                                entries.every(
                                                                    ({ supported }) => !supported,
                                                                )
                                                            }
                                                            onClick={() => manage(key, entries)}
                                                        >
                                                            <Plug size={15} aria-hidden="true" />
                                                        </Button>
                                                    </HoverTooltip>
                                                    <HoverTooltip content={t.hideDiscovery}>
                                                        <Button
                                                            type="button"
                                                            variant="ghost"
                                                            aria-label={`${t.hideDiscovery} · ${key}`}
                                                            disabled={busy}
                                                            onClick={() =>
                                                                changeVisibility(
                                                                    key,
                                                                    entries.map(
                                                                        ({ agent }) => agent,
                                                                    ),
                                                                    true,
                                                                )
                                                            }
                                                        >
                                                            <EyeOff size={15} aria-hidden="true" />
                                                        </Button>
                                                    </HoverTooltip>
                                                    <HoverTooltip
                                                        content={
                                                            removableEntries.length
                                                                ? t.remove
                                                                : t.discoveredRemovalBlocked
                                                        }
                                                    >
                                                        <span>
                                                            <Button
                                                                type="button"
                                                                variant="ghost"
                                                                aria-label={`${t.remove} · ${key}`}

                                                                disabled={
                                                                    busy ||
                                                                    removableEntries.length === 0
                                                                }
                                                                onClick={() =>
                                                                    setRemoval({
                                                                        key,
                                                                        entries: removableEntries,
                                                                    })
                                                                }
                                                            >
                                                                <Trash2
                                                                    size={15}
                                                                    aria-hidden="true"
                                                                />
                                                            </Button>
                                                        </span>
                                                    </HoverTooltip>
                                                </div>
                                            </TableCell>
                                        </TableRow>
                                    );
                                })}
                            </TableBody>
                        </Table>
                    </div>
                )}
            </section>
            <HiddenDiscoveries
                groups={hiddenGroups}
                busy={busy}
                t={t}
                restore={(key, candidates) => changeVisibility(key, candidates, false)}
            />
            {visibility && (
                <VisibilityDialog
                    selection={visibility}
                    busy={busy}
                    t={t}
                    cancel={() => setVisibility(undefined)}
                    submit={async (selectedAgents) => {
                        if (
                            await act({
                                type: "discovery_visibility",
                                key: visibility.key,
                                agents: selectedAgents,
                                hidden: visibility.hidden,
                            })
                        ) {
                            setVisibility(undefined);
                        }
                    }}
                />
            )}
            {removal && (
                <Modal
                    open
                    title={`${t.remove} · ${removal.key}`}
                    closeLabel={t.close}
                    setOpen={(open) => {
                        if (!open && !busy) {
                            setRemoval(undefined);
                        }
                    }}
                >
                    <div className="stack mt-4">
                        <p>{t.confirmRemoveDiscovered}</p>
                        <ul className="list-disc pl-5">
                            {removal.entries.map(({ agent }) => (
                                <li key={agent.id}>{agent.name}</li>
                            ))}
                        </ul>
                        <div className="actions">
                            <Button
                                type="button"
                                variant="outline"
                                disabled={busy}
                                onClick={() => setRemoval(undefined)}
                            >
                                {t.cancel}
                            </Button>
                            <Button
                                type="button"
                                className="button remove-discovered"
                                disabled={busy}
                                onClick={async () => {
                                    const targets = removal.entries.flatMap(
                                        ({ agent, revision }) =>
                                            revision ? [{ agent: agent.id, revision }] : [],
                                    );
                                    if (targets.length === removal.entries.length) {
                                        await act({
                                            type: "remove_discovered",
                                            key: removal.key,
                                            targets,
                                        });
                                    }
                                    setRemoval(undefined);
                                }}
                            >
                                {t.remove}
                            </Button>
                        </div>
                    </div>
                </Modal>
            )}
            {review && (
                <AdoptionReview
                    serverKey={review.key}
                    existing={review.existing}
                    options={review.options}
                    busy={busy}
                    t={t}
                    close={() => setReview(undefined)}
                    editServer={(server) => {
                        setReview(undefined);
                        editServer(server);
                    }}
                    adopt={async ({ agents: sources, connection }) => {
                        await act({
                            type: "adopt",
                            key: review.key,
                            agents: sources.map(({ id }) => id),
                            expected: connection,
                        });
                        setReview(undefined);
                    }}
                />
            )}
        </>
    );
}
