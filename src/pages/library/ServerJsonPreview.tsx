import type { ReactNode } from "react";

import { Button } from "@/components/shadcn/button";
import {
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger,
} from "@/components/shadcn/tooltip";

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
        <TooltipProvider delayDuration={tooltipDelay} skipDelayDuration={0}>
            <Tooltip>
                <TooltipTrigger asChild>
                    <Button type="button" className="server-json-trigger">
                        {children}
                    </Button>
                </TooltipTrigger>

                <TooltipContent className="server-json-preview" align="start" sideOffset={6}>
                    {configs.map(({ agent, connection }) => (
                        <div key={agent ?? serverKey}>
                            {agent && <div className="muted">{agent}</div>}
                            <pre>
                                <code>{formatServerJson(serverKey, connection)}</code>
                            </pre>
                        </div>
                    ))}
                </TooltipContent>
            </Tooltip>
        </TooltipProvider>
    );
}
