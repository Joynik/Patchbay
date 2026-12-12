import { Activity, Cable, Compass, Pencil, Plus, Trash2, Undo2, Unplug } from "lucide-react";
import { type FormEvent, lazy, Suspense, useId, useMemo, useState } from "react";

import {
    type Action,
    type Connection,
    connectionFor,
    type Project,
    type Server,
    type Snapshot,
    supportsTransport,
    transportLabel,
} from "../app/api";
import { AgentIcon } from "../components/ui/AgentIcon";
import { ErrorDialog } from "../components/ui/ErrorDialog";
import { HoverTooltip } from "../components/ui/HoverTooltip";
import { Modal } from "../components/ui/Modal";
import { Select } from "../components/ui/Select";
import { Switch } from "../components/ui/Switch";
import type { Messages } from "../i18n";
import { inputError } from "../i18n/errors";
import type { Draft, Source } from "./catalog/registry";
import { DiscoveredServers } from "./library/DiscoveredServers";
import { parseArguments, validArgument, validCommand } from "./library/server-validation";
import { ServerCheckButton, useServerChecks } from "./library/ServerChecks";
import { ServerFields } from "./library/ServerFields";
import { ServerJsonPreview } from "./library/ServerJsonPreview";

const Catalog = lazy(() => import("./Catalog").then((module) => ({ default: module.Catalog })));

export function Library({
    data,
    t,
    act,
    busy,
    openProject,
}: {
    data: Snapshot;
    t: Messages;
    act: (action: Action) => Promise<boolean>;
    busy: boolean;
    openProject: (id: string) => void;
}) {
    const [dialog, setDialog] = useState<"add" | "edit" | "remove" | "release" | null>(null);
    const [catalogDraft, setCatalogDraft] = useState<Draft>();
    const [catalogOpen, setCatalogOpen] = useState(false);
    const [catalogSearch, setCatalogSearch] = useState({ official: "", github: "" });
    const [catalogSource, setCatalogSource] = useState<Source>("github");
    const catalogAvailable =
        data.sections.catalog && (data.sections.github || data.sections.official);
    const catalogTrigger = useMemo(
        () => (
            <button type="button" className="button" disabled={busy}>
                <Compass size={17} aria-hidden="true" /> {t.openCatalog}
            </button>
        ),
        [busy, t.openCatalog],
    );
    const [server, setServer] = useState<Server | null>(null);
    const connectionScopeId = useId();
    const [connectionAgent, setConnectionAgent] = useState("");
    const editedConnection = useMemo(
        () =>
            server ? { ...server, connection: connectionFor(server, connectionAgent) } : undefined,
        [server, connectionAgent],
    );
    const connectionScopes = useMemo<[string, string][]>(
        () => [
            ["", t.defaultConnection],
            ...data.agents
                .filter(
                    (agent) =>
                        agent.enabled && (agent.folder || server?.agent_connections?.[agent.id]),
                )
                .map((agent): [string, string] => [agent.id, agent.name]),
        ],
        [data.agents, server?.agent_connections, t.defaultConnection],
    );
    const [formError, setFormError] = useState("");
    const [projectConflict, setProjectConflict] = useState<Project[]>();
    function setGlobalAssignment(
        action: Extract<Action, { type: "assign" | "global" }>,
        item: Server,
    ) {
        if (action.enabled && (action.type === "global" || item.enabled)) {
            const targets = action.type === "assign" ? [action.agent] : item.agents;
            const conflicts = data.projects.filter((project) =>
                targets.some((id) => project.agents[id]?.servers[item.id]?.owned),
            );
            if (conflicts.length > 0) {
                setProjectConflict(conflicts);
                return;
            }
        }
        void act(action);
    }
    const agents = data.agents.filter((agent) => agent.enabled && !agent.project_only);
    const byName = new Intl.Collator(data.locale, { sensitivity: "base", numeric: true });
    // eslint-disable-next-line unicorn/no-array-sort -- toSorted is outside the current TypeScript target.
    const servers = [...data.servers].sort((first, second) =>
        byName.compare(first.name, second.name),
    );

    const checks = useServerChecks(servers, t);
    const confirmation = dialog === "remove" || dialog === "release";
    const title =
        dialog === "edit"
            ? t.edit
            : dialog === "remove"
              ? t.remove
              : dialog === "release"
                ? t.release
                : t.add;

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const form = event.currentTarget;
        if (form.querySelector('[data-server-json][aria-invalid="true"]')) {
            setFormError(t.invalidJson);
            return;
        }
        if (form.querySelector('[name="http-headers"][aria-invalid="true"]')) {
            setFormError(t.invalidHttpHeaders);
            return;
        }
        const fields = new FormData(form);
        const field = (key: string) => String(fields.get(key) ?? "");
        let action: Action;
        if (confirmation && server) {
            action = { type: dialog, server: server.id };
        } else {
            const original =
                dialog === "edit" && server ? connectionFor(server, connectionAgent) : undefined;
            const inputArgs = field("args");
            const command = field("command");
            const originalStdio = original?.type === "stdio" ? original : undefined;
            const keptArgs = originalStdio && inputArgs === originalStdio.args.join("\n");
            const args = keptArgs ? originalStdio.args : parseArguments(inputArgs);
            const transport = field("transport");
            if (transport === "stdio") {
                if (command !== originalStdio?.command && !validCommand(command)) {
                    setFormError(t.invalidServerCommand);
                    return;
                }
                if (!keptArgs && !args.every(validArgument)) {
                    setFormError(t.invalidServerArgs);
                    return;
                }
            }
            const headers = field("http-headers");
            const connection: Connection =
                transport === "http" || transport === "sse"
                    ? {
                          type: transport,
                          url: field("url").trim(),
                          ...(transport === "http" && headers
                              ? { headers: JSON.parse(headers) }
                              : {}),
                      }
                    : {
                          type: "stdio",
                          command,
                          args,
                      };
            const values = {
                name: field("name").trim() || field("key"),
                ...(field("homepage") || server?.homepage ? { homepage: field("homepage") } : {}),
                ...(field("documentation") || server?.documentation
                    ? { documentation: field("documentation") }
                    : {}),
                connection,
            };
            action =
                dialog === "edit" && server
                    ? connectionAgent
                        ? {
                              type: "agent_connection",
                              server: server.id,
                              agent: connectionAgent,
                              connection,
                          }
                        : { type: "edit", server: server.id, ...values }
                    : {
                          type: "add",
                          key: field("key"),
                          ...values,
                          ...(catalogDraft ? { disabled: true } : {}),
                      };
        }
        if (await act(action)) {
            setDialog(null);
        }
    }

    return (
        <div className="library-layout">
            <section className="stack" aria-labelledby="managed-servers">
                <div className="flex items-center justify-between gap-3">
                    <h2 id="managed-servers" className="section-heading">
                        <Cable size={17} />
                        {t.managedServers}
                    </h2>
                    <div className="actions">
                        <button
                            type="button"
                            className="button"
                            disabled={busy || checks.busy || servers.length === 0}
                            onClick={() => void checks.check(servers, true)}
                        >
                            <Activity size={17} aria-hidden="true" /> {t.probeAll}
                        </button>
                        {data.undo_assignment && (
                            <button
                                type="button"
                                className="button"
                                disabled={busy}
                                onClick={() => void act({ type: "undo_assignment" })}
                            >
                                <Undo2 size={16} aria-hidden="true" /> {t.undoAssignment}
                            </button>
                        )}
                        {catalogAvailable && (
                            <Modal
                                open={catalogOpen}
                                setOpen={setCatalogOpen}
                                title={t.catalog}
                                closeLabel={t.close}
                                className="catalog-modal"
                                trigger={catalogTrigger}
                            >
                                <Suspense fallback={t.catalogLoading}>
                                    <Catalog
                                        sections={data.sections}
                                        t={t}
                                        search={catalogSearch}
                                        setSearch={(source, query) =>
                                            setCatalogSearch((previous) => ({
                                                ...previous,
                                                [source]: query,
                                            }))
                                        }
                                        source={catalogSource}
                                        setSource={setCatalogSource}
                                        add={(draft) => {
                                            setCatalogOpen(false);
                                            setCatalogDraft(draft);
                                            setServer(null);
                                            setDialog("add");
                                        }}
                                    />
                                </Suspense>
                            </Modal>
                        )}
                        <button
                            className="button primary"
                            disabled={busy}
                            onClick={() => {
                                setCatalogDraft(undefined);
                                setServer(null);
                                setDialog("add");
                            }}
                        >
                            <Plus size={17} />
                            {t.add}
                        </button>
                    </div>
                </div>
                {data.servers.length === 0 ? (
                    <div className="panel empty">{t.empty}</div>
                ) : (
                    <div className="table-frame">
                        <table className="managed-table">
                            <thead>
                                <tr>
                                    <th scope="col">ID</th>
                                    <th scope="col">{t.serverTitle}</th>
                                    <th scope="col">{t.transport}</th>
                                    <th scope="col">{t.agents}</th>
                                    <th scope="col">
                                        <span className="sr-only">{t.enableMcpServer}</span>
                                    </th>
                                    <th scope="col">
                                        <span className="sr-only">{t.actions}</span>
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {servers.map((item) => (
                                    <tr key={item.id}>
                                        <HoverTooltip content={item.key}>
                                            <td className="server-id">{item.key}</td>
                                        </HoverTooltip>
                                        <th scope="row">
                                            <ServerJsonPreview
                                                serverKey={item.key}
                                                configuration={item.connection}
                                            >
                                                {item.name}
                                            </ServerJsonPreview>
                                        </th>
                                        <td>{transportLabel(item.connection.type)}</td>
                                        <td>
                                            <div className="agent-assignments">
                                                {agents.map((agent) => (
                                                    <HoverTooltip
                                                        key={agent.id}
                                                        content={
                                                            supportsTransport(
                                                                agent,
                                                                connectionFor(item, agent.id),
                                                            )
                                                                ? agent.name
                                                                : `${agent.name} · ${t.unsupported}`
                                                        }
                                                    >
                                                        <button
                                                            type="button"
                                                            role="switch"
                                                            className="agent-assignment"
                                                            aria-checked={item.agents.includes(
                                                                agent.id,
                                                            )}

                                                            disabled={
                                                                busy ||
                                                                !agent.folder ||
                                                                !supportsTransport(
                                                                    agent,
                                                                    connectionFor(item, agent.id),
                                                                )
                                                            }
                                                            aria-label={`${agent.name} · ${item.name}`}
                                                            onClick={() =>
                                                                setGlobalAssignment(
                                                                    {
                                                                        type: "assign",
                                                                        server: item.id,
                                                                        agent: agent.id,
                                                                        enabled:
                                                                            !item.agents.includes(
                                                                                agent.id,
                                                                            ),
                                                                    },
                                                                    item,
                                                                )
                                                            }
                                                        >
                                                            <AgentIcon id={agent.id} />
                                                        </button>
                                                    </HoverTooltip>
                                                ))}
                                            </div>
                                        </td>
                                        <td aria-label={t.enableMcpServer}>
                                            <HoverTooltip content={t.enableMcpServer}>
                                                <span className="inline-flex align-middle">
                                                    <Switch
                                                        checked={item.enabled}
                                                        disabled={busy}
                                                        aria-label={`${t.enableMcpServer} · ${item.name}`}
                                                        onCheckedChange={(enabled) =>
                                                            setGlobalAssignment(
                                                                {
                                                                    type: "global",
                                                                    server: item.id,
                                                                    enabled,
                                                                },
                                                                item,
                                                            )
                                                        }
                                                    />
                                                </span>
                                            </HoverTooltip>
                                        </td>
                                        <td>
                                            <div className="flex justify-end gap-1">
                                                <ServerCheckButton
                                                    server={item}
                                                    status={checks.statusFor(item)}
                                                    disabled={busy || checks.busy}
                                                    t={t}
                                                    check={checks.check}
                                                />
                                                <HoverTooltip content={t.edit}>
                                                    <button
                                                        className="icon-button"
                                                        disabled={busy}

                                                        aria-label={t.edit}
                                                        onClick={() => {
                                                            setServer(item);
                                                            setConnectionAgent("");
                                                            setDialog("edit");
                                                        }}
                                                    >
                                                        <Pencil size={15} />
                                                    </button>
                                                </HoverTooltip>
                                                <HoverTooltip content={t.release}>
                                                    <button
                                                        className="icon-button"
                                                        disabled={busy}

                                                        aria-label={t.release}
                                                        onClick={() => {
                                                            setServer(item);
                                                            setDialog("release");
                                                        }}
                                                    >
                                                        <Unplug size={15} />
                                                    </button>
                                                </HoverTooltip>
                                                <HoverTooltip content={t.remove}>
                                                    <button
                                                        className="icon-button"
                                                        disabled={busy}

                                                        aria-label={t.remove}
                                                        onClick={() => {
                                                            setServer(item);
                                                            setDialog("remove");
                                                        }}
                                                    >
                                                        <Trash2 size={15} />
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
            </section>
            <Modal
                open={checks.open}
                setOpen={checks.setOpen}
                title={checks.bulk ? t.probeAll : t.probeOne}
                closeLabel={t.close}
            >
                <output className="block mt-4">{checks.summary}</output>
                {checks.bulk && (
                    <ul className="probe-results mt-4">
                        {checks.details.map(({ id, name, message }) => (
                            <li key={id}>
                                <strong>{name}</strong>
                                <span>{message}</span>
                            </li>
                        ))}
                    </ul>
                )}
            </Modal>
            {projectConflict && (
                <Modal
                    open
                    title={t.projectAssignmentConflict}
                    closeLabel={t.close}
                    setOpen={(open) => {
                        if (!open) {
                            setProjectConflict(undefined);
                        }
                    }}
                >
                    <div className="stack mt-4">
                        <p>{t.projectAssignmentConflictHelp}</p>
                        {projectConflict.map((project) => (
                            <button
                                key={project.id}
                                type="button"
                                className="button"
                                onClick={() => openProject(project.id)}
                            >
                                {project.name}
                            </button>
                        ))}
                        <div className="actions">
                            <button
                                type="button"
                                className="button"
                                onClick={() => setProjectConflict(undefined)}
                            >
                                {t.cancel}
                            </button>
                        </div>
                    </div>
                </Modal>
            )}
            <DiscoveredServers
                agents={data.agents}
                servers={data.servers}
                t={t}
                busy={busy}
                act={act}
                editServer={(item) => {
                    setServer(item);
                    setConnectionAgent("");
                    setDialog("edit");
                }}
            />
            <Modal
                wide={!confirmation}
                open={dialog !== null}
                setOpen={(open) => {
                    if (!open) {
                        setDialog(null);
                    }
                }}
                closeLabel={t.close}
                title={title}
            >
                <form
                    key={dialog}
                    className="stack mt-4"
                    onSubmit={submit}
                    onInvalid={(event) => {
                        event.preventDefault();
                        if (
                            event.target instanceof HTMLInputElement ||
                            event.target instanceof HTMLTextAreaElement
                        ) {
                            setFormError(inputError(event.target, t));
                        }
                    }}
                >
                    {dialog === "edit" && server && (
                        <div className="field">
                            <label htmlFor={connectionScopeId}>{t.connectionScope}</label>
                            <Select
                                id={connectionScopeId}
                                value={connectionAgent}
                                disabled={busy}
                                options={connectionScopes}
                                onChange={setConnectionAgent}
                            />
                        </div>
                    )}
                    {confirmation ? (
                        <p>{dialog === "release" ? t.confirmRelease : t.confirmRemove}</p>
                    ) : (
                        <ServerFields
                            key={connectionAgent}
                            connectionOnly={dialog === "edit" && !!connectionAgent}
                            t={t}
                            busy={busy}
                            editing={dialog === "edit"}
                            onError={setFormError}
                            server={dialog === "edit" ? editedConnection : catalogDraft}
                        />
                    )}
                    <div className="actions">
                        {dialog === "edit" &&
                            server &&
                            server.agent_connections?.[connectionAgent] && (
                                <button
                                    type="button"
                                    className="button"
                                    disabled={busy}
                                    onClick={async () => {
                                        if (
                                            await act({
                                                type: "agent_connection",
                                                server: server.id,
                                                agent: connectionAgent,
                                                connection: null,
                                            })
                                        ) {
                                            setDialog(null);
                                        }
                                    }}
                                >
                                    {t.defaultConnection}
                                </button>
                            )}
                        <button type="button" className="button" onClick={() => setDialog(null)}>
                            {t.cancel}
                        </button>
                        <button
                            className={dialog === "remove" ? "button danger" : "button primary"}
                            disabled={busy}
                        >
                            {confirmation ? title : t.save}
                        </button>
                    </div>
                </form>
            </Modal>
            {formError && (
                <ErrorDialog t={t} close={() => setFormError("")}>
                    {formError}
                </ErrorDialog>
            )}
        </div>
    );
}
