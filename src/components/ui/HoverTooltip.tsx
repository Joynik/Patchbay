import { Tooltip } from "radix-ui";
import type { ReactElement, ReactNode } from "react";

export const tooltipDelay = 500;

export function HoverTooltip({
    content,
    children,
}: {
    content: ReactNode;
    children: ReactElement;
}) {
    return (
        <Tooltip.Provider delayDuration={tooltipDelay} skipDelayDuration={0}>
            <Tooltip.Root>
                <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
                <Tooltip.Portal>
                    <Tooltip.Content className="hover-tooltip" sideOffset={6}>
                        {content}
                    </Tooltip.Content>
                </Tooltip.Portal>
            </Tooltip.Root>
        </Tooltip.Provider>
    );
}
