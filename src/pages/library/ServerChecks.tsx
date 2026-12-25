import { Activity, CircleCheck, CircleX, LoaderCircle } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { Button } from "@/components/shadcn/button";
import { isRecord } from "@/lib/utils";

import { connectionFor, type ProbeError, probeServer, type Server } from "../../app/api";
import { HoverTooltip } from "../../components/ui/HoverTooltip";
import type { Messages } from "../../i18n";

type Status = "running" | "connected" | ProbeError;
type Result = { connection: string; status: Status; ms?: number };
function isProbeError(error: unknown): error is ProbeError {
    if (!isRecord(error)) {
        return false;
    }
    return error.kind === "http_status"
        ? typeof error.status === "number"
        : typeof error.kind === "string" &&
              [
                  "unavailable",
                  "launch",
                  "no_response",
                  "invalid_response",
                  "protocol",
                  "unauthorized",
                  "network",
                  "timeout",
              ].includes(error.kind);
}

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
    const [agentResult, setAgentResult] = useState<Result>();
    const [run, setRun] = useState<{ ids: Set<string>; bulk: boolean; agent?: string }>();
    const connections = useMemo(
        () => new Map(servers.map((server) => [server.id, JSON.stringify(server.connection)])),
        [servers],
    );
    const [previousConnections, setPrevious] = useState(connections);
    if (previousConnections !== connections) {
        setPrevious(connections);
        setResults(
            Object.fromEntries(
                Object.entries(results).filter(
                    ([id, result]) => connections.get(id) === result.connection,
                ),
            ),
        );
    }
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
        return result?.connection === connections.get(server.id) ? result?.status : undefined;
    }

    async function check(items: Server[], bulk: boolean, agent?: string) {
        if (running.current || items.length === 0) {
            return;
        }
        running.current = true;
        setBusy(true);
        setOpen(true);
        setRun({ ids: new Set(items.map(({ id }) => id)), bulk, agent });
        const key = (server: Server) =>
            agent
                ? JSON.stringify(connectionFor(server, agent))
                : (connections.get(server.id) ?? "");
        if (agent) {
            setAgentResult({ connection: key(items[0]), status: "running" });
        } else {
            setAgentResult(undefined);
            setResults((previous) => ({
                ...previous,
                ...Object.fromEntries(
                    items.map((server) => [
                        server.id,
                        { connection: key(server), status: "running" as const },
                    ]),
                ),
            }));
        }
        let cursor = 0;

        async function checkNext(): Promise<void> {
            while (active.current) {
                const server = items[cursor++];
                if (!server) {
                    return;
                }
                const start = performance.now();
                let status: Status = "connected";
                try {
                    // eslint-disable-next-line no-await-in-loop -- each worker runs one process at a time.
                    await probeServer(server, agent);
                } catch (error) {
                    status = isProbeError(error) ? error : { kind: "unavailable" };
                }
                if (active.current) {
                    const result = {
                        connection: key(server),
                        status,
                        ms: Math.round(performance.now() - start),
                    };
                    if (agent) {
                        setAgentResult(result);
                    } else {
                        setResults((previous) => ({ ...previous, [server.id]: result }));
                    }
                }
            }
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

    const tested = run ? servers.filter((server) => run.ids.has(server.id)) : [];
    function checked(server: Server) {
        const result = agentResult;
        if (!run?.agent) {
            return statusFor(server);
        }
        return result?.connection === JSON.stringify(connectionFor(server, run.agent))
            ? result.status
            : undefined;
    }
    const statuses = tested.flatMap((server) => checked(server) ?? []);
    const completed = statuses.filter((status) => status !== "running");
    const connected = completed.filter((status) => status === "connected").length;
    let summary = "";
    if (run?.bulk && (busy || completed.length)) {
        const progress = busy ? ` · ${completed.length}/${run.ids.size}` : "";
        summary = `${t.probeConnected}: ${connected} · ${t.probeFailed}: ${completed.length - connected}${progress}`;
    } else if (tested.length === 1 && statuses[0]) {
        summary = `${tested[0].name} · ${statusMessage(statuses[0], t)}`;
    }

    const details = tested.flatMap((server) => {
        const status = checked(server);
        return status
            ? [
                  {
                      id: server.id,
                      name: server.name,
                      message: statusMessage(status, t),
                      ms: run?.agent ? agentResult?.ms : results[server.id]?.ms,
                  },
              ]
            : [];
    });

    return {
        busy,
        check,
        single: !run?.bulk ? tested[0] : undefined,
        agent: run?.agent,
        statusFor,
        summary,
        open,
        setOpen,
        bulk: run?.bulk,
        details,
    };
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
