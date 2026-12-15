import { Activity, CircleCheck, CircleX, LoaderCircle } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/shadcn/button";

import { type ProbeError, probeServer, type Server } from "../../app/api";
import { HoverTooltip } from "../../components/ui/HoverTooltip";
import type { Messages } from "../../i18n";

type Status = "running" | "connected" | ProbeError;
type Result = { connection: string; status: Status };

function statusMessage(status: Status, t: Messages) {
    if (status === "connected") {
        return t.probeConnected;
    }
    if (status === "running") {
        return t.probeRunning;
    }
    switch (status.kind) {
        case "unavailable":
            return t.probeUnavailable;
        case "launch":
            return t.probeLaunch;
        case "unauthorized":
            return t.probeAuth;
        case "network":
            return t.probeNetwork;
        case "timeout":
            return t.probeTimeout;
        case "http_status":
            return `HTTP ${status.status}`;
        default:
            return t.probeInvalid;
    }
}

export function useServerChecks(servers: Server[], t: Messages) {
    const [results, setResults] = useState<Record<string, Result>>({});
    const [run, setRun] = useState<{ ids: string[]; bulk: boolean }>();
    const [open, setOpen] = useState(false);
    const active = useRef(false);
    const running = useRef(false);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        active.current = true;
        return () => {
            active.current = false;
        };
    }, []);

    function statusFor(server: Server) {
        const result = results[server.id];
        return result?.connection === JSON.stringify(server.connection) ? result.status : undefined;
    }

    async function check(items: Server[], bulk: boolean) {
        if (running.current || items.length === 0) {
            return;
        }
        running.current = true;
        setBusy(true);
        setOpen(true);
        setRun({ ids: items.map(({ id }) => id), bulk });
        setResults((previous) => ({
            ...previous,
            ...Object.fromEntries(
                items.map((server) => [
                    server.id,
                    { connection: JSON.stringify(server.connection), status: "running" as const },
                ]),
            ),
        }));
        const queue = [...items];

        async function checkNext(): Promise<void> {
            const server = active.current ? queue.shift() : undefined;
            if (!server) {
                return;
            }
            let status: Status = "connected";
            try {
                await probeServer(server);
            } catch (error) {
                status =
                    typeof error === "object" && error !== null && "kind" in error
                        ? (error as ProbeError)
                        : { kind: "unavailable" };
            }
            if (active.current) {
                setResults((previous) => ({
                    ...previous,
                    [server.id]: { connection: JSON.stringify(server.connection), status },
                }));
            }
            await checkNext();
        }

        try {
            await Promise.all(Array.from({ length: Math.min(3, items.length) }, () => checkNext()));
        } finally {
            running.current = false;
            if (active.current) {
                setBusy(false);
            }
        }
    }

    const tested = run ? servers.filter((server) => run.ids.includes(server.id)) : [];
    const statuses = tested.flatMap((server) => statusFor(server) ?? []);
    const completed = statuses.filter((status) => status !== "running");
    const connected = completed.filter((status) => status === "connected").length;
    let summary = "";
    if (run?.bulk && (busy || completed.length)) {
        const progress = busy ? ` · ${completed.length}/${run.ids.length}` : "";
        summary = `${t.probeConnected}: ${connected} · ${t.probeFailed}: ${completed.length - connected}${progress}`;
    } else if (tested.length === 1 && statuses[0]) {
        summary = `${tested[0].name} · ${statusMessage(statuses[0], t)}`;
    }

    const details = tested.flatMap((server) => {
        const status = statusFor(server);
        return status
            ? [{ id: server.id, name: server.name, message: statusMessage(status, t) }]
            : [];
    });

    return { busy, check, statusFor, summary, open, setOpen, bulk: run?.bulk, details };
}

export function ServerCheckButton({
    server,
    status,
    disabled,
    t,
    check,
}: {
    server: Server;
    status: Status | undefined;
    disabled: boolean;
    t: Messages;
    check: (items: Server[], bulk: boolean) => Promise<void>;
}) {
    const statusId = useId();
    const failed = status !== undefined && typeof status === "object";
    const Icon =
        status === "running"
            ? LoaderCircle
            : status === "connected"
              ? CircleCheck
              : failed
                ? CircleX
                : Activity;
    const message = status ? statusMessage(status, t) : t.probeOne;
    return (
        <HoverTooltip content={message}>
            <Button
                type="button"
                className="icon-button server-check"
                data-result={failed ? "failed" : status}
                disabled={disabled}
                aria-describedby={statusId}
                aria-label={`${t.probeOne} · ${server.name}`}
                onClick={() => void check([server], false)}
            >
                <Icon size={15} aria-hidden="true" />
                <span id={statusId} hidden>
                    {message}
                </span>
            </Button>
        </HoverTooltip>
    );
}
