/* eslint-disable react-perf/jsx-no-new-array-as-prop -- Dashboard summaries are derived for non-memoized children. */
import { Bot, Folder, Layers, Plug, Workflow } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/shadcn/table";

import type { Agent, Snapshot } from "../app/api";
import { AgentIcon } from "../components/ui/AgentIcon";
import type { Messages } from "../i18n";

type Metric = readonly [label: string, value: number | string];

function ResourceMetrics({
    id,
    title,
    icon: Icon,
    metrics,
}: {
    id: string;
    title: string;
    icon: LucideIcon;
    metrics: readonly Metric[];
}) {
    const total = metrics[0][1];
    const enabled = metrics[1][1];
    return (
        <section className="panel dashboard-server-metrics" aria-labelledby={id}>
            <h2 id={id}>
                <Icon size={16} aria-hidden="true" />
                {title}
            </h2>
            <dl>
                {metrics.map(([label, value]) => (
                    <div key={label}>
                        <dt>{label}</dt>
                        <dd>{value}</dd>
                    </div>
                ))}
            </dl>
            {typeof total === "number" && typeof enabled === "number" && (
                <meter aria-hidden="true" min={0} max={total || 1} value={enabled} />
            )}
        </section>
    );
}

function AppliedTable({
    id,
    title,
    agents,
    columns,
    count,
    t,
}: {
    id: string;
    title: string;
    agents: Agent[];
    columns: string[];
    count: (agent: Agent) => (number | string)[];
    t: Messages;
}) {
    return (
        <section className="stack" aria-labelledby={id}>
            <h2 id={id}>{title}</h2>
            <div className="table-frame">
                <Table className="dashboard-agents">
                    <TableHeader>
                        <TableRow>
                            <TableHead scope="col">{t.agents}</TableHead>
                            {columns.map((column) => (
                                <TableHead key={column} scope="col">
                                    {column}
                                </TableHead>
                            ))}
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {agents.map((agent) => (
                            <TableRow key={agent.id}>
                                <TableHead scope="row">
                                    <span className="flex items-center gap-2">
                                        <AgentIcon id={agent.id} />
                                        {agent.name}
                                    </span>
                                </TableHead>
                                {count(agent).map((value, index) => (
                                    <TableCell className="mono" key={columns[index]}>
                                        {value}
                                    </TableCell>
                                ))}
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            </div>
        </section>
    );
}

export function Dashboard({ data, t }: { data: Snapshot; t: Messages }) {
    const serversEnabled = data.servers.filter((server) => server.enabled).length;
    const agents = data.agents.filter((agent) => agent.enabled);
    const subagents = data.subagents?.entries ?? [];
    const subagentsEnabled = subagents.filter((entry) => entry.enabled).length;
    const activeByAgent = new Map<string, { global: number; local: number }>();
    const projects = new Set(data.projects.map((project) => project.id));
    for (const entry of subagents) {
        for (const { active, target } of entry.assignments) {
            if (
                !active ||
                (!entry.enabled && target.project === null) ||
                (target.project !== null && !projects.has(target.project))
            ) {
                continue;
            }
            const counts = activeByAgent.get(target.agent) ?? { global: 0, local: 0 };
            counts[target.project === null ? "global" : "local"] += 1;
            activeByAgent.set(target.agent, counts);
        }
    }
    const hooks = data.hook_counts;
    const scopeColumns = [t.hooksGlobal, t.dashboardLocal];
    const localMcpByAgent = new Map<string, number>();
    for (const project of data.projects) {
        for (const [agent, configuration] of Object.entries(project.agents)) {
            const applied = Object.values(configuration.servers).filter(
                (server) => server.owned && server.state === "local",
            ).length;
            localMcpByAgent.set(agent, (localMcpByAgent.get(agent) ?? 0) + applied);
        }
    }

    return (
        <div className="stack dashboard-layout">
            <div className="metrics">
                <ResourceMetrics
                    id="dashboard-mcp"
                    title={t.dashboardMcpTotal}
                    icon={Layers}
                    metrics={[
                        [t.dashboardTotal, data.servers.length],
                        [t.enabled, serversEnabled],
                        [t.disabled, data.servers.length - serversEnabled],
                    ]}
                />
                {data.sections.hooks && (
                    <ResourceMetrics
                        id="dashboard-hooks"
                        title={t.hooks}
                        icon={Workflow}
                        metrics={[
                            [t.dashboardTotal, hooks?.total ?? "—"],
                            [t.enabled, hooks?.enabled ?? "—"],
                            [t.disabled, hooks ? hooks.total - hooks.enabled : "—"],
                        ]}
                    />
                )}
                <ResourceMetrics
                    id="dashboard-subagents"
                    title={t.subagents}
                    icon={Bot}
                    metrics={[
                        [t.dashboardTotal, subagents.length],
                        [t.enabled, subagentsEnabled],
                        [t.disabled, subagents.length - subagentsEnabled],
                    ]}
                />
                <dl className="panel dashboard-agent-metric">
                    <dt>
                        <Plug size={16} aria-hidden="true" />
                        {t.agents}
                    </dt>
                    <dd>{agents.length}</dd>
                </dl>
                <dl className="panel dashboard-agent-metric">
                    <dt>
                        <Folder size={16} aria-hidden="true" />
                        {t.projects}
                    </dt>
                    <dd>{data.projects.length}</dd>
                </dl>
            </div>
            <div className="applied-grid">
                <AppliedTable
                    id="applied-servers"
                    title={t.applied}
                    agents={agents}
                    columns={scopeColumns}
                    count={(agent) => [agent.applied, localMcpByAgent.get(agent.id) ?? 0]}
                    t={t}
                />
                {data.sections.hooks && (
                    <AppliedTable
                        id="applied-hooks"
                        title={t.appliedHooks}
                        agents={agents.filter((agent) => agent.supports_hooks)}
                        columns={scopeColumns}
                        count={(agent) => {
                            const counts = hooks?.applied[agent.id];
                            return hooks ? [counts?.global ?? 0, counts?.local ?? 0] : ["—", "—"];
                        }}
                        t={t}
                    />
                )}
                <AppliedTable
                    id="applied-subagents"
                    title={t.appliedSubagents}
                    agents={agents.filter((agent) => data.subagents?.adapters[agent.id])}
                    columns={scopeColumns}
                    count={(agent) => {
                        const counts = activeByAgent.get(agent.id);
                        return [counts?.global ?? 0, counts?.local ?? 0];
                    }}
                    t={t}
                />
            </div>
        </div>
    );
}
