import {
    ArrowLeft,
    Check,
    CircleAlert,
    FolderOpen,
    Globe,
    Globe2,
    Terminal,
    X,
} from "lucide-react";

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

import {
    type Action,
    type Agent,
    connectionFor,
    type Project,
    type Server,
    type Snapshot,
    supportsTransport,
} from "../../app/api";
import { AgentIcon } from "../../components/ui/AgentIcon";
import type { Messages } from "../../i18n";
import { backendError } from "../../i18n/errors";

export function ProjectServers({
    project,
    back,
    data,
    t,
    busy,
    act,
}: {
    project: Project;
    back: () => void;
    data: Snapshot;
    t: Messages;
    busy: boolean;
    act: (action: Action) => Promise<boolean>;
}) {
    const agents = data.agents.filter((agent) => {
        const state = project.agents[agent.id];
        return state && (agent.enabled || Object.values(state.servers).some(({ owned }) => owned));
    });
    const byName = new Intl.Collator(data.locale, { sensitivity: "base", numeric: true });
    // eslint-disable-next-line unicorn/no-array-sort -- toSorted is outside the current TypeScript target.
    const servers = [...data.servers].sort((a, b) => byName.compare(a.name, b.name));

    return (
        <section className="stack" aria-labelledby="project-name">
            <div>
                <Button type="button" variant="outline" onClick={back}>
                    <ArrowLeft size={15} aria-hidden="true" />
                    {t.backToProjects}
                </Button>
            </div>
            <div className="project-identity">
                <FolderOpen size={21} aria-hidden />
                <h2 id="project-name" className="section-heading">
                    {project.name}
                </h2>
                <p className="path muted">{project.folder}</p>
            </div>
            <h3 className="section-heading">{t.projectLocalServers}</h3>
            {servers.length === 0 ? (
                <EmptyState message={t.empty} />
            ) : (
                <div className="table-frame resource-list">
                    <Table className="project-mcp-table">
                        <TableHeader>
                            <TableRow>
                                <TableHead scope="col" className="sr-only">
                                    ID
                                </TableHead>
                                <TableHead scope="col">{t.name}</TableHead>
                                <TableHead scope="col">{t.agents}</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {servers.map((server) => (
                                <TableRow key={server.id}>
                                    <TableCell className="server-id">{server.key}</TableCell>
                                    <TableHead scope="row">
                                        <span className="resource-node" aria-hidden>
                                            {server.connection.type === "stdio" ? (
                                                <Terminal size={18} />
                                            ) : (
                                                <Globe size={17} />
                                            )}
                                        </span>
                                        {server.name}
                                    </TableHead>
                                    <TableCell>
                                        <div className="agent-assignments">
                                            {agents.map((agent) => (
                                                <ProjectAssignment
                                                    key={agent.id}
                                                    locale={data.locale}
                                                    shared={
                                                        data.agents.find(
                                                            (other) =>
                                                                other.id ===
                                                                project.agents[agent.id].servers[
                                                                    server.id
                                                                ]?.shared_with,
                                                        )?.name
                                                    }
                                                    {...{ agent, server, project, t, busy, act }}
                                                />
                                            ))}
                                        </div>
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                </div>
            )}
        </section>
    );
}

function ProjectAssignment({
    shared,
    agent,
    server,
    project,
    locale,
    t,
    busy,
    act,
}: {
    shared?: string;
    agent: Agent;
    locale: string;
    server: Server;
    project: Project;
    t: Messages;
    busy: boolean;
    act: (action: Action) => Promise<boolean>;
}) {
    const scope = project.agents[agent.id];
    const status = scope.servers[server.id];
    const state = status?.state;
    const selected = state === "local" || state === "approval" || state === "duplicate";
    const agentUnavailable = !agent.enabled || !agent.folder;
    const transportUnsupported = !supportsTransport(agent, connectionFor(server, agent.id));
    const configurationError = scope.error ?? (!selected ? agent.error : null);
    const labels = {
        global: t.globallyEnabled,
        approval: t.projectApproval,
        conflict: t.projectConflict,
        duplicate: t.globallyEnabled,
        disabled: t.projectClaudeDisabled,
        missing: t.projectMissing,
        local: t.projectEnabled,
    };
    const translated = status?.message && backendError(status.message, t, locale);
    const detail = translated && translated !== t.errorUnknown ? translated : undefined;
    const label =
        (configurationError ? backendError(configurationError, t, locale) : null) ??
        (shared ? t.sharedWith.replace("{agent}", shared) : null) ??
        detail ??
        (state
            ? labels[state]
            : agentUnavailable
              ? t.projectAgentDisabled
              : transportUnsupported
                ? t.unsupported
                : "");
    const warning =
        configurationError ||
        (state && ["approval", "conflict", "duplicate", "disabled", "missing"].includes(state));
    const Badge = warning ? CircleAlert : state === "global" ? Globe2 : selected ? Check : null;
    const name = `${agent.name} · ${server.name}`;
    const description = `project-status-${server.id}-${agent.id}`;

    return (
        <>
            <span
                className="project-agent"
                data-state={configurationError ? "conflict" : state}
                title={label ? `${name} · ${label}` : name}
            >
                <Button
                    type="button"
                    role="switch"
                    className="agent-assignment"
                    aria-label={name}
                    aria-describedby={label ? description : undefined}
                    aria-checked={selected || state === "global"}
                    disabled={
                        busy ||
                        Boolean(configurationError) ||
                        (selected && !status.owned) ||
                        state === "global" ||
                        state === "conflict" ||
                        (!selected && (agentUnavailable || transportUnsupported))
                    }
                    onClick={() =>
                        void act({
                            type: "project_assign",
                            project: project.id,
                            server: server.id,
                            agent: agent.id,
                            enabled: !selected,
                        })
                    }
                >
                    <AgentIcon id={agent.id} />
                </Button>
                {label && (
                    <span className="sr-only" id={description}>
                        {label}
                    </span>
                )}
                {Badge && <Badge className="project-agent-badge" size={13} aria-hidden="true" />}
            </span>
            {selected && !status.owned && !shared && state !== "duplicate" && (
                <Button
                    type="button"
                    variant="outline"
                    disabled={busy || agentUnavailable || transportUnsupported}
                    aria-label={t.manage + " · " + name}
                    onClick={() =>
                        void act({
                            type: "project_assign",
                            project: project.id,
                            server: server.id,
                            agent: agent.id,
                            enabled: true,
                        })
                    }
                >
                    {t.manage}
                </Button>
            )}
            {state === "conflict" && status.owned && (
                <Button
                    type="button"
                    variant="outline"
                    aria-label={`${t.release} · ${name}`}
                    disabled={busy}
                    onClick={() => {
                        if (window.confirm(t.projectReleaseConfirm)) {
                            void act({
                                type: "project_release",
                                project: project.id,
                                server: server.id,
                                agent: agent.id,
                            });
                        }
                    }}
                >
                    {t.release}
                </Button>
            )}
            {state === "missing" && status.owned && (
                <Button
                    type="button"
                    variant="ghost"
                    aria-label={`${t.projectRemoveAssignment} · ${name}`}
                    title={t.projectRemoveAssignment}
                    disabled={busy || Boolean(scope.error)}
                    onClick={() =>
                        void act({
                            type: "project_assign",
                            project: project.id,
                            server: server.id,
                            agent: agent.id,
                            enabled: false,
                        })
                    }
                >
                    <X size={14} aria-hidden="true" />
                </Button>
            )}
        </>
    );
}
