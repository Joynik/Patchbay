import { ArrowLeft, Check, CircleAlert, Globe2, X } from "lucide-react";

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
                <button type="button" className="button" onClick={back}>
                    <ArrowLeft size={15} aria-hidden="true" />
                    {t.backToProjects}
                </button>
            </div>
            <div>
                <h2 id="project-name" className="section-heading">
                    {project.name}
                </h2>
                <p className="path muted">{project.folder}</p>
            </div>
            <h3 className="section-heading">{t.projectLocalServers}</h3>
            {servers.length === 0 ? (
                <p className="panel muted">{t.empty}</p>
            ) : (
                <div className="table-frame">
                    <table className="project-mcp-table">
                        <thead>
                            <tr>
                                <th scope="col">ID</th>
                                <th scope="col">{t.name}</th>
                                <th scope="col">{t.agents}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {servers.map((server) => (
                                <tr key={server.id}>
                                    <td className="server-id">{server.key}</td>
                                    <th scope="row">{server.name}</th>
                                    <td>
                                        <div className="agent-assignments">
                                            {agents.map((agent) => (
                                                <ProjectAssignment
                                                    key={agent.id}
                                                    locale={data.locale}
                                                    {...{ agent, server, project, t, busy, act }}
                                                />
                                            ))}
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}

function ProjectAssignment({
    agent,
    server,
    project,
    locale,
    t,
    busy,
    act,
}: {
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
                <button
                    type="button"
                    role="switch"
                    className="agent-assignment"
                    aria-label={name}
                    aria-describedby={label ? description : undefined}
                    aria-checked={selected || state === "global"}
                    disabled={
                        busy ||
                        Boolean(configurationError) ||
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
                </button>
                {label && (
                    <span className="sr-only" id={description}>
                        {label}
                    </span>
                )}
                {Badge && <Badge className="project-agent-badge" size={13} aria-hidden="true" />}
            </span>
            {state === "conflict" && status.owned && (
                <button
                    type="button"
                    className="button"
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
                </button>
            )}
            {state === "missing" && status.owned && (
                <button
                    type="button"
                    className="icon-button"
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
                </button>
            )}
        </>
    );
}
