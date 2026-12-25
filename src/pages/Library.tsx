import {
    Activity,
    Compass,
    Globe,
    LayoutGrid,
    Pencil,
    Plus,
    Rows3,
    Search,
    Terminal,
    Trash2,
    Unplug,
} from "lucide-react";
import { type FormEvent, lazy, Suspense, useEffect, useId, useMemo, useState } from "react";

import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { Input } from "@/components/shadcn/input";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/shadcn/table";
import { EmptyState } from "@/components/ui/EmptyState";
import { formText } from "@/lib/utils";

import {
    type Action,
    type Connection,
    connectionFor,
    type Project,
    type Server,
    type Snapshot,
    supportsGlobalTransport,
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
import { parseEnvHeaders } from "./library/server-json";
import { parseArguments, validArgument, validCommand } from "./library/server-validation";
import { ServerCheckButton, useServerChecks } from "./library/ServerChecks";
import { type EditorDrafts, ServerFields } from "./library/ServerFields";
import { ServerJsonPreview } from "./library/ServerJsonPreview";
import { Workflows } from "./library/Workflows";

import styles from "./library/deck.module.css";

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
            <Button type="button" variant="outline" disabled={busy} aria-label={t.openCatalog}>
                <Compass size={17} aria-hidden="true" />
                <span className={styles.full}>{t.openCatalog}</span>
                <span className={styles.short}>{t.catalogShort}</span>
            </Button>
        ),
        [busy, t.openCatalog, t.catalogShort],
    );
    const [server, setServer] = useState<Server | null>(null);
    const [drafts] = useState<EditorDrafts>(() => new Map());
    useEffect(() => {
        const ids = new Set(data.servers.map((item) => item.id));
        for (const id of drafts.keys()) {
            if (!ids.has(id)) {
                drafts.delete(id);
            }
        }
    }, [data.servers, drafts]);
    function editServer(item: Server) {
        if (!drafts.has(item.id)) {
            drafts.set(item.id, new Map());
        }
        setServer(item);
        setConnectionAgent("");
        setVisitedScopes([""]);
        setDialog("edit");
    }
    function dismiss() {
        if (dialog === "edit" && server) {
            drafts.delete(server.id);
        }
        setDialog(null);
    }
    const connectionScopeId = useId();
    const [connectionAgent, setConnectionAgent] = useState("");
    const [visitedScopes, setVisitedScopes] = useState([""]);
    function selectConnection(agent: string) {
        setConnectionAgent(agent);
        setFormError("");
        setVisitedScopes((current) => (current.includes(agent) ? current : [...current, agent]));
    }
    const scopedServers = useMemo(
        () =>
            server
                ? visitedScopes.map((scope) => ({
                      scope,
                      item: { ...server, connection: connectionFor(server, scope) },
                  }))
                : [],
        [server, visitedScopes],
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
    const agents = data.agents.filter((agent) => agent.enabled);
    const servers = useMemo(() => {
        const byName = new Intl.Collator(data.locale, { sensitivity: "base", numeric: true });
        // eslint-disable-next-line unicorn/no-array-sort -- toSorted is outside the current TypeScript target.
        return [...data.servers].sort((first, second) => byName.compare(first.name, second.name));
    }, [data.servers, data.locale]);
    const searchId = useId();
    const [cards, setCards] = useState(() => localStorage.getItem("patchbay.mcpView") === "cards");
    function selectView(next: boolean) {
        setCards(next);
        localStorage.setItem("patchbay.mcpView", next ? "cards" : "list");
    }
    const [serverQuery, setServerQuery] = useState("");
    const term = serverQuery.trim().toLowerCase();
    const visibleServers = servers.filter((item) =>
        [item.name, item.key, transportLabel(item.connection.type)].some((value) =>
            value.toLowerCase().includes(term),
        ),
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
        if (form.querySelector('[data-server-json][aria-invalid="true"]:enabled')) {
            setFormError(t.invalidJson);
            return;
        }
        if (form.querySelector('[name="http-headers"][aria-invalid="true"]:enabled')) {
            setFormError(t.invalidHttpHeaders);
            return;
        }
        const fields = new FormData(form);
        const field = (key: string) => formText(fields, key);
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
                              ? { headers: parseEnvHeaders(JSON.parse(headers)) }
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
            if (dialog === "edit" && server) {
                drafts.get(server.id)?.delete(connectionAgent);
            }
            if (dialog === "add" || dialog === "edit") {
                setServerQuery("");
            }
            setDialog(null);
        }
    }

    return (
        <div className={`library-layout ${styles.library}`}>
            <section className="stack" aria-labelledby="managed-servers">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 id="managed-servers" className="section-heading">
                        {t.managedServers}
                    </h2>
                    <div className={`actions flex-wrap whitespace-nowrap ${styles.toolbar}`}>
                        <Workflows
                            data={data}
                            t={t}
                            busy={busy || checks.busy}
                            act={act}
                            check={checks.check}
                        />
                        <Button
                            type="button"
                            variant="outline"
                            disabled={busy || checks.busy || servers.length === 0}
                            onClick={() => void checks.check(servers, true)}
                        >
                            <Activity size={17} aria-hidden="true" /> {t.probeAll}
                        </Button>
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
                        <Button
                            variant="default"
                            aria-label={t.add}
                            disabled={busy}
                            onClick={() => {
                                setCatalogDraft(undefined);
                                setServer(null);
                                setDialog("add");
                            }}
                        >
                            <Plus size={17} />
                            <span className={styles.full}>{t.add}</span>
                            <span className={styles.short}>{t.addShort}</span>
                        </Button>
                    </div>
                </div>
                {data.servers.length === 0 ? (
                    <EmptyState
                        message={t.empty}
                        hint={catalogAvailable ? t.emptyCatalogHint : t.emptyManualHint}
                    />
                ) : (
                    <Card className={cards ? styles.deck : styles.list}>
                        <div className="server-filter">
                            <div className={styles.search}>
                                <label htmlFor={searchId}>
                                    <Search aria-hidden size={15} />
                                    {t.catalogSearch}
                                </label>
                                <Input
                                    type="search"
                                    id={searchId}
                                    value={serverQuery}
                                    onChange={(event) => setServerQuery(event.target.value)}
                                />
                            </div>
                            <output>
                                {t.enabled}{" "}
                                <strong>
                                    {visibleServers.filter((item) => item.enabled).length}
                                </strong>{" "}
                                / {visibleServers.length}
                            </output>
                            <div className={styles.views}>
                                <Button
                                    type="button"
                                    aria-label={t.mcpTable}
                                    title={t.mcpTable}
                                    aria-pressed={!cards}
                                    onClick={() => selectView(false)}
                                >
                                    <Rows3 size={16} />
                                </Button>
                                <Button
                                    type="button"
                                    aria-label={t.mcpCards}
                                    title={t.mcpCards}
                                    aria-pressed={cards}
                                    onClick={() => selectView(true)}
                                >
                                    <LayoutGrid size={15} />
                                </Button>
                            </div>
                        </div>
                        <div className="table-frame">
                            <Table className="managed-table">
                                <TableHeader className={cards ? "sr-only" : undefined}>
                                    <TableRow>
                                        <TableHead scope="col" className="sr-only">
                                            ID
                                        </TableHead>
                                        <TableHead scope="col">{t.serverTitle}</TableHead>
                                        <TableHead scope="col">{t.transport}</TableHead>
                                        <TableHead scope="col">{t.agents}</TableHead>
                                        <TableHead scope="col">
                                            <span className="sr-only">{t.enableMcpServer}</span>
                                        </TableHead>
                                        <TableHead scope="col">{t.actions}</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {visibleServers.map((item) => (
                                        <TableRow key={item.id} data-enabled={item.enabled}>
                                            <HoverTooltip content={item.key}>
                                                <TableCell className="server-id">
                                                    {item.key}
                                                </TableCell>
                                            </HoverTooltip>
                                            <TableHead scope="row">
                                                <span aria-hidden className={styles.node}>
                                                    {item.connection.type === "stdio" ? (
                                                        <Terminal size={18} />
                                                    ) : (
                                                        <Globe size={17} />
                                                    )}
                                                </span>
                                                <ServerJsonPreview
                                                    serverKey={item.key}
                                                    configuration={item.connection}
                                                >
                                                    {item.name}
                                                </ServerJsonPreview>
                                            </TableHead>
                                            <TableCell>
                                                <Badge
                                                    variant="outline"
                                                    data-transport={item.connection.type}
                                                >
                                                    {transportLabel(item.connection.type)}
                                                </Badge>
                                            </TableCell>
                                            <TableCell>
                                                <div className="agent-assignments">
                                                    {agents.map((agent) => (
                                                        <HoverTooltip
                                                            key={agent.id}
                                                            content={
                                                                supportsGlobalTransport(
                                                                    agent,
                                                                    connectionFor(item, agent.id),
                                                                )
                                                                    ? agent.name
                                                                    : `${agent.name} · ${t.unsupported}${agent.mcp_gateway ? " · HTTP" : ""}`
                                                            }
                                                        >
                                                            <Button
                                                                type="button"
                                                                role="switch"
                                                                className="agent-assignment"
                                                                aria-checked={item.agents.includes(
                                                                    agent.id,
                                                                )}

                                                                disabled={
                                                                    busy ||
                                                                    !agent.folder ||
                                                                    !supportsGlobalTransport(
                                                                        agent,
                                                                        connectionFor(
                                                                            item,
                                                                            agent.id,
                                                                        ),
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
                                                            </Button>
                                                        </HoverTooltip>
                                                    ))}
                                                </div>
                                            </TableCell>
                                            <TableCell aria-label={t.enableMcpServer}>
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
                                            </TableCell>
                                            <TableCell>
                                                <div className="flex justify-end gap-1">
                                                    <ServerCheckButton
                                                        server={item}
                                                        status={checks.statusFor(item)}
                                                        disabled={busy || checks.busy}
                                                        t={t}
                                                        check={checks.check}
                                                    />
                                                    <HoverTooltip content={t.edit}>
                                                        <Button
                                                            variant="ghost"
                                                            disabled={busy}

                                                            aria-label={t.edit}
                                                            onClick={() => editServer(item)}
                                                        >
                                                            <Pencil size={15} />
                                                        </Button>
                                                    </HoverTooltip>
                                                    <HoverTooltip content={t.release}>
                                                        <Button
                                                            variant="ghost"
                                                            disabled={busy}

                                                            aria-label={t.release}
                                                            onClick={() => {
                                                                setServer(item);
                                                                setDialog("release");
                                                            }}
                                                        >
                                                            <Unplug size={15} />
                                                        </Button>
                                                    </HoverTooltip>
                                                    <HoverTooltip content={t.remove}>
                                                        <Button
                                                            variant="ghost"
                                                            disabled={busy}

                                                            aria-label={t.remove}
                                                            onClick={() => {
                                                                setServer(item);
                                                                setDialog("remove");
                                                            }}
                                                        >
                                                            <Trash2 size={15} />
                                                        </Button>
                                                    </HoverTooltip>
                                                </div>
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                            {visibleServers.length === 0 && <EmptyState message={t.catalogEmpty} />}
                        </div>
                    </Card>
                )}
            </section>
            <Modal
                open={checks.open}
                setOpen={checks.setOpen}
                title={checks.bulk ? t.probeAll : t.probeOne}
                closeLabel={t.close}
            >
                <output className="block mt-4">{checks.summary}</output>
                {checks.single && (
                    <div className="stack mt-3">
                        <p className="muted">
                            {data.agents.find((a) => a.id === checks.agent)?.name ?? t.default} ·{" "}
                            {transportLabel(connectionFor(checks.single, checks.agent ?? "").type)}
                            {checks.details[0]?.ms !== undefined &&
                                " · " + checks.details[0].ms + " ms"}
                        </p>
                        <div className="actions flex-wrap">
                            {data.agents
                                .filter(
                                    (a) =>
                                        checks.single?.agents.includes(a.id) ||
                                        checks.single?.agent_connections?.[a.id],
                                )
                                .map((a) => (
                                    <Button
                                        key={a.id}
                                        variant="outline"
                                        disabled={checks.busy}
                                        onClick={() => {
                                            if (checks.single) {
                                                void checks.check([checks.single], false, a.id);
                                            }
                                        }}
                                    >
                                        {a.name} ·{" "}
                                        {transportLabel(connectionFor(checks.single!, a.id).type)}
                                    </Button>
                                ))}
                        </div>
                    </div>
                )}
                {checks.bulk && (
                    <ul className="probe-results mt-4">
                        {checks.details.map(({ id, name, message, ms }) => (
                            <li key={id}>
                                <strong>{name}</strong>
                                <span>
                                    {message}
                                    {ms !== undefined && " · " + ms + " ms"}
                                </span>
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
                            <Button
                                key={project.id}
                                type="button"
                                variant="outline"
                                onClick={() => openProject(project.id)}
                            >
                                {project.name}
                            </Button>
                        ))}
                        <div className="actions">
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => setProjectConflict(undefined)}
                            >
                                {t.cancel}
                            </Button>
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
                editServer={editServer}
            />
            <Modal
                wide={!confirmation}
                open={dialog !== null}
                setOpen={(open) => {
                    if (!open) {
                        dismiss();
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
                                onChange={selectConnection}
                            />
                        </div>
                    )}
                    {confirmation ? (
                        <p>{dialog === "release" ? t.confirmRelease : t.confirmRemove}</p>
                    ) : dialog === "edit" && server ? (
                        scopedServers.map(({ scope, item }) => (
                            <fieldset
                                key={scope}
                                className={scope === connectionAgent ? "contents" : "hidden"}
                                disabled={scope !== connectionAgent}
                            >
                                <ServerFields
                                    drafts={drafts.get(server.id)}
                                    scope={scope}
                                    connectionOnly={!!scope}
                                    t={t}
                                    busy={busy}
                                    editing
                                    onError={setFormError}
                                    server={item}
                                />
                            </fieldset>
                        ))
                    ) : (
                        <ServerFields
                            t={t}
                            busy={busy}
                            editing={false}
                            onError={setFormError}
                            server={catalogDraft}
                        />
                    )}
                    <div className="actions">
                        {dialog === "edit" &&
                            server &&
                            server.agent_connections?.[connectionAgent] && (
                                <Button
                                    type="button"
                                    variant="outline"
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
                                            drafts.get(server.id)?.delete(connectionAgent);
                                            setDialog(null);
                                        }
                                    }}
                                >
                                    {t.defaultConnection}
                                </Button>
                            )}
                        <Button type="button" variant="outline" onClick={dismiss}>
                            {t.cancel}
                        </Button>
                        <Button
                            className={dialog === "remove" ? "button danger" : "button primary"}
                            disabled={busy}
                        >
                            {confirmation ? title : t.save}
                        </Button>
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
