import { Download, Eye, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import type { SubagentDefinition, SubagentDiscovery, SubagentEntry } from "../app/subagents";
import { HoverTooltip } from "../components/ui/HoverTooltip";
import { Modal } from "../components/ui/Modal";
import { DefinitionEditor } from "./subagents/DefinitionEditor";
import { SubagentTable, type TableProps } from "./subagents/SubagentTable";

const noAdapters = {};

export function Subagents({ data, t, busy, act }: TableProps) {
    const [editing, setEditing] = useState<SubagentEntry | null>();
    const [removing, setRemoving] = useState<SubagentEntry>();
    const [importing, setImporting] = useState<SubagentDefinition>();
    const [deleting, setDeleting] = useState<SubagentDiscovery>();
    const [discovery, setDiscovery] = useState<SubagentDiscovery>();
    const agentNames = Object.fromEntries(
        data.agents.filter(({ enabled }) => enabled).map(({ id, name }) => [id, name]),
    );
    const discovered = data.subagents?.discovered ?? [];
    const current = data.subagents?.entries.find(
        ({ definition }) => definition.id === discovery?.id,
    );
    const origin = (item: SubagentDiscovery) =>
        [
            data.agents.find((agent) => agent.id === item.target.agent)?.name ?? item.target.agent,
            data.projects.find(({ id }) => id === item.target.project)?.name ?? t.subagentGlobal,
        ].join(" · ");

    function importCopy(item: SubagentDiscovery) {
        const entries = data.subagents?.entries ?? [];
        const stem = item.id
            .toLowerCase()
            .replace(/[^a-z0-9-]+/g, "-")
            .slice(0, 49);
        const base = /^[a-z]/.test(stem) ? `${stem}-copy` : "subagent-copy";
        let id = base;
        for (let suffix = 2; entries.some(({ definition }) => definition.id === id); suffix++) {
            id = `${base}-${suffix}`;
        }
        setDiscovery(undefined);
        setImporting({
            id,
            name: item.definition?.name ?? item.id,
            description: item.import_description ?? "",
            instructions: item.import_instructions,
            color: item.definition?.color ?? null,
            permissions: item.permissions,
            profiles:
                item.definition?.profiles ??
                (item.import_settings && Object.keys(item.import_settings).length
                    ? { [item.target.agent]: item.import_settings }
                    : undefined),
        });
    }

    async function changeDiscovered(type: "adopt" | "delete_discovered", item: SubagentDiscovery) {
        return act({
            type: "subagents",
            action: { type, id: item.id, target: item.target, revision: item.revision },
        });
    }

    return (
        <section className="stack">
            <div className="actions">
                <button
                    className="button primary"
                    type="button"
                    disabled={busy}
                    onClick={() => setEditing(null)}
                >
                    <Plus size={16} aria-hidden="true" /> {t.subagentAdd}
                </button>
            </div>
            <SubagentTable {...{ data, t, busy, act }} edit={setEditing} remove={setRemoving} />
            <h2 className="section-heading subagent-discovery-heading">{t.subagentDiscovered}</h2>
            {discovered.length === 0 ? (
                <p className="panel muted">{t.subagentNoDiscovered}</p>
            ) : (
                <div className="table-frame">
                    <table>
                        <thead>
                            <tr>
                                <th scope="col">ID</th>
                                <th scope="col">{t.agents}</th>
                                <th scope="col">
                                    <span className="sr-only">{t.actions}</span>
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {discovered.map((item) => (
                                <tr key={JSON.stringify([item.id, item.target])}>
                                    <th scope="row">{item.id}</th>
                                    <td>{origin(item)}</td>
                                    <td aria-label={t.actions}>
                                        <div className="flex justify-end gap-1">
                                            <HoverTooltip
                                                content={`${t.catalogDetails} · ${item.id} · ${origin(item)}`}
                                            >
                                                <button
                                                    type="button"
                                                    className="icon-button"
                                                    aria-label={`${t.catalogDetails} · ${item.id} · ${origin(item)}`}
                                                    onClick={() => setDiscovery(item)}
                                                >
                                                    <Eye size={16} aria-hidden="true" />
                                                </button>
                                            </HoverTooltip>
                                            <HoverTooltip
                                                content={`${t.subagentImport} · ${item.id} · ${origin(item)}`}
                                            >
                                                <button
                                                    type="button"
                                                    className="icon-button"
                                                    aria-label={`${t.subagentImport} · ${item.id} · ${origin(item)}`}
                                                    onClick={() =>
                                                        item.definition
                                                            ? setDiscovery(item)
                                                            : importCopy(item)
                                                    }
                                                >
                                                    <Download size={16} aria-hidden="true" />
                                                </button>
                                            </HoverTooltip>
                                            <HoverTooltip
                                                content={`${t.subagentRemove} · ${item.id} · ${origin(item)}`}
                                            >
                                                <button
                                                    type="button"
                                                    className="icon-button"
                                                    disabled={busy}
                                                    aria-label={`${t.subagentRemove} · ${item.id} · ${origin(item)}`}
                                                    onClick={() => setDeleting(item)}
                                                >
                                                    <Trash2 size={16} aria-hidden="true" />
                                                </button>
                                            </HoverTooltip>
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {(editing !== undefined || importing) && (
                <DefinitionEditor
                    value={importing ?? editing?.definition ?? null}
                    importing={!!importing}
                    agentNames={agentNames}
                    adapters={data.subagents?.adapters ?? noAdapters}
                    close={() => {
                        setEditing(undefined);
                        setImporting(undefined);
                    }}
                    save={(definition) =>
                        act({
                            type: "subagents",
                            action: {
                                type: "save",
                                previous: editing?.definition.id ?? null,
                                definition,
                            },
                        })
                    }
                    {...{ t, busy }}
                />
            )}
            {removing && (
                <Modal
                    open
                    title={t.subagentRemove}
                    closeLabel={t.close}
                    setOpen={(open) => !open && !busy && setRemoving(undefined)}
                >
                    <div className="stack mt-4">
                        <p>{removing.definition.name}</p>
                        <p>{t.subagentConfirmRemove}</p>
                        <div className="actions">
                            <button
                                type="button"
                                className="button danger"
                                disabled={busy}
                                onClick={async () => {
                                    if (
                                        await act({
                                            type: "subagents",
                                            action: { type: "remove", id: removing.definition.id },
                                        })
                                    ) {
                                        setRemoving(undefined);
                                    }
                                }}
                            >
                                {t.subagentRemove}
                            </button>
                        </div>
                    </div>
                </Modal>
            )}
            {discovery && (
                <Modal
                    open
                    wide
                    title={discovery.id}
                    closeLabel={t.close}
                    setOpen={(open) => !open && !busy && setDiscovery(undefined)}
                >
                    <div className="stack mt-4">
                        <p>{origin(discovery)}</p>
                        <pre className="panel max-h-96 overflow-auto whitespace-pre-wrap break-words">
                            {discovery.raw}
                        </pre>
                        {current && (
                            <>
                                <h3>{t.subagents}</h3>
                                <p>{current.definition.description}</p>
                                <pre className="panel whitespace-pre-wrap">
                                    {current.definition.instructions}
                                </pre>
                            </>
                        )}
                        {!discovery.definition && <p>{t.subagentNativeUnsupported}</p>}
                        <div className="actions">
                            <button
                                className="button"
                                type="button"
                                disabled={busy}
                                onClick={() => importCopy(discovery)}
                            >
                                {t.subagentImport}
                            </button>
                            {discovery.definition && (
                                <button
                                    type="button"
                                    className="button primary"
                                    disabled={busy}
                                    onClick={async () => {
                                        if (await changeDiscovered("adopt", discovery)) {
                                            setDiscovery(undefined);
                                        }
                                    }}
                                >
                                    {t.manage}
                                </button>
                            )}
                        </div>
                    </div>
                </Modal>
            )}
            {deleting && (
                <Modal
                    open
                    title={t.subagentRemove}
                    closeLabel={t.close}
                    setOpen={(open) => !open && !busy && setDeleting(undefined)}
                >
                    <div className="stack mt-4">
                        <p>
                            {deleting.id} · {origin(deleting)}
                        </p>
                        <p>{t.subagentConfirmDeleteFile}</p>
                        <div className="actions">
                            <button
                                type="button"
                                className="button danger"
                                disabled={busy}
                                onClick={async () => {
                                    if (await changeDiscovered("delete_discovered", deleting)) {
                                        setDeleting(undefined);
                                    }
                                }}
                            >
                                {t.subagentRemove}
                            </button>
                        </div>
                    </div>
                </Modal>
            )}
        </section>
    );
}
