import { X } from "lucide-react";
import { Dialog } from "radix-ui";
import type { ReactNode } from "react";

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
        <Dialog.Root open={open} onOpenChange={setOpen}>
            {trigger && <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>}
            <Dialog.Portal>
                <Dialog.Overlay className="overlay" />
                <Dialog.Content
                    className={`modal${wide ? " modal-wide" : ""} ${className}`}
                    aria-describedby={undefined}
                >
                    <div className="flex items-center justify-between gap-4">
                        <Dialog.Title className="text-xl font-semibold">{title}</Dialog.Title>
                        {showCloseIcon && (
                            <Dialog.Close className="icon-button" aria-label={closeLabel}>
                                <X size={18} />
                            </Dialog.Close>
                        )}
                    </div>
                    {children}
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
}
