import { History, Undo2 } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/shadcn/button";
import { Input } from "@/components/shadcn/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/shadcn/tabs";

import type { Action, Server, Snapshot } from "../../app/api";
import { Modal } from "../../components/ui/Modal";
import { Select } from "../../components/ui/Select";
import type { Messages } from "../../i18n";
import { backendError } from "../../i18n/errors";

type Props = {
    data: Snapshot;
    t: Messages;
    busy: boolean;
    act: (action: Action) => Promise<boolean>;
    check: (servers: Server[], bulk: boolean) => Promise<void>;
};

export function Workflows({ data, t, busy, act, check }: Props) {
    const [open, setOpen] = useState(false);
    const [selected, setSelected] = useState<string[]>([]);
    const [name, setName] = useState("");
    const [target, setTarget] = useState("");
    const [source, setSource] = useState("");
    const workflow = data.workflow;
    const agents = useMemo(
        () => data.agents.filter((a) => a.enabled && a.folder && !a.mcp_gateway),
        [data.agents],
    );
    const agentNames = useMemo(
        () => new Map(data.agents.map((item) => [item.id, item.name])),
        [data.agents],
    );
    const options = useMemo<[string, string][]>(() => agents.map((a) => [a.id, a.name]), [agents]);
    const sources = useMemo<[string, string][]>(
        () => [["", t.noTransfer], ...options],
        [t.noTransfer, options],
    );
    const trigger = useMemo(
        () => (
            <Button variant="outline" disabled={busy}>
                <History size={16} />
                {t.changes}
            </Button>
        ),
        [busy, t.changes],
    );
    if (!workflow) {
        return null;
    }
    const agent = agents.find((a) => a.id === target)?.id ?? agents[0]?.id ?? "";
    const selection = new Set(selected);
    const items = data.servers.filter((s) => selection.has(s.id));
    const ids = items.map((s) => s.id);
    const blocked = busy || !items.length;
    const batch = (enabled: boolean) => {
        void act({
            type: "batch",
            servers: ids,
            agent,
            enabled,
            ...(source ? { from: source } : {}),
        }).then((ok) => {
            if (ok) {
                setSelected([]);
                setSource("");
            }
            return ok;
        });
    };
    return (
        <Modal
            wide
            className="workflow"
            open={open}
            setOpen={setOpen}
            title={t.changes}
            closeLabel={t.close}
            trigger={trigger}
        >
            <Tabs defaultValue={data.issues.length ? "conflicts" : "batch"} className="mt-4">
                <TabsList className="server-editor-tabs flex-wrap w-full">
                    {(["batch", "profiles", "conflicts", "history"] as const).map((tab) => (
                        <TabsTrigger className="button" key={tab} value={tab}>
                            {t[tab]}
                            {tab === "conflicts" &&
                                data.issues.length > 0 &&
                                " · " + data.issues.length}
                        </TabsTrigger>
                    ))}
                </TabsList>
                <TabsContent value="batch" className="stack">
                    <div className="flex items-center justify-between">
                        <label className="flex items-center gap-2">
                            <input
                                type="checkbox"
                                checked={!!items.length && items.length === data.servers.length}
                                onChange={(e) =>
                                    setSelected(
                                        e.target.checked ? data.servers.map((s) => s.id) : [],
                                    )
                                }
                            />
                            {t.managedServers} · {items.length}/{data.servers.length}
                        </label>
                        <Button
                            variant="outline"
                            disabled={blocked}
                            onClick={() => {
                                setOpen(false);
                                void check(items, true);
                            }}
                        >
                            {t.testSelected}
                        </Button>
                    </div>
                    <div className="batch-servers">
                        {data.servers.map((s) => (
                            <label
                                key={s.id}
                                className="flex items-center gap-2 rounded-md px-1.5 py-1"
                            >
                                <input
                                    type="checkbox"
                                    checked={selection.has(s.id)}
                                    onChange={(e) =>
                                        setSelected(
                                            e.target.checked
                                                ? [...ids, s.id]
                                                : ids.filter((id) => id !== s.id),
                                        )
                                    }
                                />
                                {s.name}
                                <span className="muted ml-auto">
                                    {s.agents.map((id) => agentNames.get(id) ?? id).join(" · ")}
                                </span>
                            </label>
                        ))}
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                        <div className="field">
                            <label htmlFor="batch-source">{t.fromAgent}</label>
                            <Select
                                id="batch-source"
                                value={source}
                                options={sources}
                                onChange={setSource}
                            />
                        </div>
                        <div className="field">
                            <label htmlFor="batch-target">{t.toAgent}</label>
                            <Select
                                id="batch-target"
                                value={agent}
                                options={options}
                                onChange={setTarget}
                            />
                        </div>
                    </div>
                    <div className="actions justify-end">
                        {!source && (
                            <Button
                                variant="outline"
                                disabled={blocked || !agent}
                                onClick={() => batch(false)}
                            >
                                {t.batchOff}
                            </Button>
                        )}
                        <Button
                            variant="default"
                            disabled={
                                blocked ||
                                !agent ||
                                source === agent ||
                                (!!source && items.some((s) => !s.agents.includes(source)))
                            }
                            onClick={() => batch(true)}
                        >
                            {source ? t.moveTo : t.batchOn}
                        </Button>
                    </div>
                </TabsContent>
                <TabsContent value="profiles" className="stack">
                    <p className="muted">{t.profileHint}</p>
                    {workflow.profile_error && <p role="alert">profiles.json · {t.issues}</p>}
                    <form
                        className="profile-form"
                        onSubmit={(e) => {
                            e.preventDefault();
                            void act({ type: "profile", mode: "save", name: name.trim() }).then(
                                (ok) => {
                                    if (ok) {
                                        setName("");
                                    }
                                    return ok;
                                },
                            );
                        }}
                    >
                        <Input
                            aria-label={t.profileName}
                            placeholder={t.profileName}
                            value={name}
                            maxLength={64}
                            onChange={(e) => setName(e.target.value)}
                        />
                        <Button
                            variant="default"
                            disabled={
                                busy ||
                                !name.trim() ||
                                workflow.profiles.includes(name.trim()) ||
                                workflow.profile_error
                            }
                        >
                            {t.save}
                        </Button>
                    </form>
                    {workflow.profiles.map((profile) => (
                        <div key={profile} className="actions flex-wrap items-center">
                            <strong className="mr-auto wrap-anywhere">{profile}</strong>
                            <Button
                                variant="outline"
                                disabled={busy}
                                onClick={() =>
                                    void act({ type: "profile", mode: "delete", name: profile })
                                }
                            >
                                {t.deleteProfile}
                            </Button>
                            <Button
                                variant="default"
                                disabled={busy}
                                onClick={() =>
                                    void act({ type: "profile", mode: "apply", name: profile })
                                }
                            >
                                {t.applyChanges}
                            </Button>
                        </div>
                    ))}
                </TabsContent>
                <TabsContent value="conflicts" className="stack">
                    {!data.issues.length && <p className="muted">{t.noChanges}</p>}
                    {data.issues.map(({ agent: id, server, message, path }) => {
                        const resolve = (mode: "external" | "restore" | "release") =>
                            void act({ type: "resolve", agent: id, server, mode });
                        return (
                            <div className="stack" key={id + "/" + server}>
                                <strong>
                                    {agentNames.get(id) ?? id} ·{" "}
                                    {data.servers.find((s) => s.id === server)?.name}
                                </strong>
                                <p>{backendError(message, t, data.locale)}</p>
                                {path && <code className="break-all">{path}</code>}
                                <div className="actions flex-wrap">
                                    <Button
                                        variant="outline"
                                        disabled={busy}
                                        onClick={() => resolve("release")}
                                    >
                                        {t.release}
                                    </Button>
                                    {path && id !== "bb" && (
                                        <>
                                            <Button
                                                variant="outline"
                                                disabled={busy}
                                                onClick={() => resolve("external")}
                                            >
                                                {t.acceptExternal}
                                            </Button>
                                            <Button
                                                variant="default"
                                                disabled={busy}
                                                onClick={() => resolve("restore")}
                                            >
                                                {t.restoreManaged}
                                            </Button>
                                        </>
                                    )}
                                    <Button
                                        variant="outline"
                                        disabled={busy}
                                        onClick={() =>
                                            void act({
                                                type: "retry_assignment",
                                                server,
                                                agent: id,
                                            })
                                        }
                                    >
                                        {t.retry}
                                    </Button>
                                </div>
                            </div>
                        );
                    })}
                </TabsContent>
                <TabsContent value="history" className="stack">
                    <p className="muted">{t.sessionHint}</p>
                    {!workflow.history.length && <p>{t.noChanges}</p>}
                    {workflow.history.map((entry) => (
                        <div key={entry.id} className="flex justify-between items-start gap-3">
                            <div>
                                <strong>
                                    {new Date(entry.time * 1000).toLocaleString(data.locale)}
                                </strong>
                                {entry.files.map((file) => (
                                    <code key={file} className="muted block break-all">
                                        {file}
                                    </code>
                                ))}
                            </div>
                            <Button
                                variant="outline"
                                disabled={busy}
                                onClick={() => void act({ type: "undo", id: entry.id })}
                            >
                                <Undo2 size={15} />
                                {t.undo}
                            </Button>
                        </div>
                    ))}
                </TabsContent>
            </Tabs>
        </Modal>
    );
}
