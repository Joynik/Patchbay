import { Tooltip } from "radix-ui";
import type { ReactNode } from "react";

import type { Connection } from "../../app/api";
import { tooltipDelay } from "../../components/ui/HoverTooltip";
import { formatServerJson } from "./server-json";

export function ServerJsonPreview({
    children,
    serverKey,
    configuration,
}: {
    children: ReactNode;
    serverKey: string;
    configuration: Connection | { agent?: string; connection: Connection }[];
}) {
    const configs = Array.isArray(configuration) ? configuration : [{ connection: configuration }];
    if (configs.length === 0) {
        return children;
    }

    return (
        <Tooltip.Provider delayDuration={tooltipDelay} skipDelayDuration={0}>
            <Tooltip.Root>
                <Tooltip.Trigger asChild>
                    <button type="button" className="server-json-trigger">
                        {children}
                    </button>
                </Tooltip.Trigger>
                <Tooltip.Portal>
                    <Tooltip.Content className="server-json-preview" align="start" sideOffset={6}>
                        {configs.map(({ agent, connection }) => (
                            <div key={agent ?? serverKey}>
                                {agent && <div className="muted">{agent}</div>}
                                <pre>
                                    <code>{formatServerJson(serverKey, connection)}</code>
                                </pre>
                            </div>
                        ))}
                    </Tooltip.Content>
                </Tooltip.Portal>
            </Tooltip.Root>
        </Tooltip.Provider>
    );
}
