import { type ReactNode, useState } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/shadcn/tabs";
import { EmptyState } from "@/components/ui/EmptyState";

import type { Agent } from "../../app/api";
import { AgentIcon } from "../../components/ui/AgentIcon";
import type { Messages } from "../../i18n";

export function AgentTabs({
    agents,
    children,
    preserveDrafts = false,
    t,
}: {
    agents: Agent[];
    children: (agent: Agent) => ReactNode;
    preserveDrafts?: boolean;
    t: Messages;
}) {
    const [visited, setVisited] = useState<string[]>([]);
    if (!agents.length) {
        return <EmptyState message={t.resourceNoAgents} />;
    }
    return (
        <Tabs
            defaultValue={agents[0].id}
            key={agents.map((agent) => agent.id).join(",")}
            onValueChange={(value) => {
                if (preserveDrafts) {
                    setVisited((previous) => [...new Set([agents[0].id, ...previous, value])]);
                }
            }}
        >
            <TabsList className="server-editor-tabs agent-tabs flex-wrap" aria-label={t.agents}>
                {agents.map((agent) => (
                    <TabsTrigger className="button" value={agent.id} key={agent.id}>
                        <AgentIcon id={agent.id} />
                        {agent.name}
                    </TabsTrigger>
                ))}
            </TabsList>
            {agents.map((agent) => (
                <TabsContent
                    className="resource-tab"
                    forceMount={preserveDrafts && visited.includes(agent.id) ? true : undefined}
                    key={agent.id}
                    value={agent.id}
                >
                    {children(agent)}
                </TabsContent>
            ))}
        </Tabs>
    );
}
