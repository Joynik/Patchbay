import type { ReactElement, ReactNode } from "react";

import {
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger,
} from "@/components/shadcn/tooltip";

export const tooltipDelay = 500;

export function HoverTooltip({
    content,
    children,
}: {
    content: ReactNode;
    children: ReactElement;
}) {
    return (
        <TooltipProvider delayDuration={tooltipDelay} skipDelayDuration={0}>
            <Tooltip>
                <TooltipTrigger asChild>{children}</TooltipTrigger>

                <TooltipContent className="hover-tooltip" sideOffset={6}>
                    {content}
                </TooltipContent>
            </Tooltip>
        </TooltipProvider>
    );
}
