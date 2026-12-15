import { X } from "lucide-react";
import type { ReactNode } from "react";

import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogTitle,
    DialogTrigger,
} from "@/components/shadcn/dialog";

export function Modal({
    title,
    open,
    setOpen,
    children,
    trigger,
    closeLabel,
    wide = false,
    className = "",
    showCloseIcon = true,
}: {
    title: string;
    open: boolean;
    setOpen: (open: boolean) => void;
    children: ReactNode;
    trigger?: ReactNode;
    closeLabel: string;
    wide?: boolean;
    className?: string;
    showCloseIcon?: boolean;
}) {
    return (
        <Dialog open={open} onOpenChange={setOpen}>
            {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}

            <DialogContent
                className={`modal${wide ? " modal-wide" : ""} ${className}`}
                aria-describedby={undefined}
            >
                <div className="flex items-center justify-between gap-4">
                    <DialogTitle className="text-xl font-semibold">{title}</DialogTitle>
                    {showCloseIcon && (
                        <DialogClose className="icon-button" aria-label={closeLabel}>
                            <X size={18} />
                        </DialogClose>
                    )}
                </div>
                {children}
            </DialogContent>
        </Dialog>
    );
}
