import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/shadcn/button";

import type { Messages } from "../../i18n";
import { Modal } from "./Modal";

export function ErrorDialog({
    t,
    title,
    children,
    close,
    action,
}: {
    t: Messages;
    title?: string;
    children: ReactNode;
    close: () => void;
    action?: ReactNode;
}) {
    return (
        <Modal
            open
            className="review-dialog"
            showCloseIcon={false}
            title={title ?? t.errorTitle}
            closeLabel={t.close}
            setOpen={(open) => {
                if (!open) {
                    close();
                }
            }}
        >
            <div role="alert" className="error error-notice review-content">
                <CircleAlert size={18} aria-hidden />
                <div>{children}</div>
            </div>
            <div className="actions">
                {action}
                <Button type="button" variant="outline" onClick={close}>
                    {t.close}
                </Button>
            </div>
        </Modal>
    );
}
