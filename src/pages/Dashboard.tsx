import { CircleCheck, CircleMinus, Layers, Plug } from "lucide-react";

import type { Snapshot } from "../app/api";
import { AgentIcon } from "../components/ui/AgentIcon";
import type { Messages } from "../i18n";

export function Dashboard({ data, t }: { data: Snapshot; t: Messages }) {
    const enabled = data.servers.filter((server) => server.enabled).length;
    const managedAgents = data.agents.filter((agent) => agent.enabled);
    const serverMetrics = [
        [t.dashboardTotal, data.servers.length],
        [t.enabled, enabled, CircleCheck],
        [t.disabled, data.servers.length - enabled, CircleMinus],
    ] as const;

    return (
        <div className="stack dashboard-layout">
            <div className="metrics">
                <section className="panel dashboard-server-metrics" aria-labelledby="dashboard-mcp">
                    <h2 id="dashboard-mcp">
                        <Layers size={16} aria-hidden="true" />
                        {t.dashboardMcpTotal}
                    </h2>
                    <dl>
                        {serverMetrics.map(([label, value, Icon]) => (
                            <div key={label}>
                                <dt>
                                    {Icon && <Icon size={14} aria-hidden="true" />}
                                    {label}
                                </dt>
                                <dd>{value}</dd>
                            </div>
                        ))}
                    </dl>
                </section>
                <dl className="panel dashboard-agent-metric">
                    <dt>
                        <Plug size={16} aria-hidden="true" />
                        {t.agents}
                    </dt>
                    <dd>{managedAgents.length}</dd>
                </dl>
                <div className="panel" aria-hidden="true" />
            </div>
            <section className="stack" aria-labelledby="applied-servers">
                <h2 id="applied-servers">{t.applied}</h2>
                <div className="table-frame">
                    <table className="dashboard-agents">
                        <thead>
                            <tr>
                                <th scope="col">{t.agents}</th>
                                <th scope="col">{t.dashboardMcpTotal}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {managedAgents.map((agent) => (
                                <tr key={agent.id}>
                                    <th scope="row">
                                        <span className="flex items-center gap-2">
                                            <AgentIcon id={agent.id} />
                                            {agent.name}
                                        </span>
                                    </th>
                                    <td className="mono">{agent.applied}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </section>
        </div>
    );
}
