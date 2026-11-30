import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

export function HiddenItems({
    label,
    count,
    children,
}: {
    label: string;
    count: number;
    children: ReactNode;
}) {
    if (!count) {
        return null;
    }
    return (
        <details className="table-frame hidden-items">
            <summary>
                <ChevronRight size={16} aria-hidden="true" />
                <span>
                    {label} · {count}
                </span>
            </summary>
            {children}
        </details>
    );
}
