import { Braces, Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/shadcn/button";
import { Input } from "@/components/shadcn/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/shadcn/tabs";
import { Textarea } from "@/components/shadcn/textarea";

import type { Connection, Server } from "../../app/api";
import { Modal } from "../../components/ui/Modal";
import { Select } from "../../components/ui/Select";
import type { Messages } from "../../i18n";
import { formatServerJson, parseHeaderEntries, parseServerJson } from "./server-json";
import { parseArguments, serverNamePattern } from "./server-validation";

const transports: [string, string][] = [
    ["stdio", "stdio"],
    ["http", "Streamable HTTP"],
    ["sse", "SSE"],
];

export type EditorDraft = {
    transport: string;
    command: string;
    args: string;
    url: string;
    serverTitle: string;
    headerRows: { id: number; name: string; env: string }[];
    mode: string;
    json?: string;
    invalidJson: boolean;
    homepage: string;
    documentation: string;
};
export type EditorDrafts = Map<string, Map<string, EditorDraft>>;
export function ServerFields({
    drafts,
    scope = "",
    t,
    busy,
    editing,
    connectionOnly = false,
    onError,
    server,
}: {
    drafts?: Map<string, EditorDraft>;
    scope?: string;
    t: Messages;
    busy: boolean;
    editing: boolean;
    connectionOnly?: boolean;
    onError: (message: string) => void;
    server?: Omit<Server, "id" | "enabled" | "agents">;
}) {
    const transportId = useId();
    const keyId = useId();
    const jsonId = useId();
    const connection = server?.connection;
    const [draft] = useState(() => drafts?.get(scope));
    const [homepage, setHomepage] = useState(draft?.homepage ?? server?.homepage ?? "");
    const [documentation, setDocumentation] = useState(
        draft?.documentation ?? server?.documentation ?? "",
    );
    const [key, setKey] = useState(server?.key ?? "");
    const [serverTitle, setServerTitle] = useState(draft?.serverTitle ?? server?.name ?? "");
    const [transport, setTransport] = useState<string>(
        draft?.transport ?? connection?.type ?? "stdio",
    );
    const [command, setCommand] = useState(
        draft?.command ?? (connection?.type === "stdio" ? connection.command : ""),
    );
    const [args, setArgs] = useState(
        draft?.args ?? (connection?.type === "stdio" ? connection.args.join("\n") : ""),
    );
    const [url, setUrl] = useState(
        draft?.url ?? (connection && connection.type !== "stdio" ? connection.url : ""),
    );
    const [headerRows, setHeaderRows] = useState(
        () =>
            draft?.headerRows ??
            Object.entries(connection?.type === "http" ? (connection.headers ?? {}) : {}).map(
                ([name, { env }], id) => ({ name, env, id }),
            ),
    );
    const nextHeaderId = useRef(Math.max(0, ...headerRows.map((row) => row.id + 1)));
    const [mode, setMode] = useState(draft?.mode ?? "fields");
    const [json, setJson] = useState<string | undefined>(draft?.json);
    const [invalidJson, setInvalidJson] = useState(draft?.invalidJson ?? false);
    const original = useRef<EditorDraft | undefined>(undefined);
    useEffect(() => {
        if (!drafts) {
            return;
        }
        const next = {
            transport,
            command,
            args,
            url,
            serverTitle,
            headerRows,
            mode,
            json,
            invalidJson,
            homepage,
            documentation,
        };
        original.current ??= next;
        if (
            draft ||
            Object.entries(next).some(
                ([field, v]) => field !== "mode" && Reflect.get(original.current!, field) !== v,
            )
        ) {
            drafts.set(scope, next);
        } else {
            drafts.delete(scope);
        }
    }, [
        draft,
        drafts,
        scope,
        transport,
        command,
        args,
        url,
        serverTitle,
        headerRows,
        mode,
        json,
        invalidJson,
        homepage,
        documentation,
    ]);
    const [source, setSource] = useState("");
    const [invalidImport, setInvalidImport] = useState(false);
    const [importOpen, setImportOpen] = useState(false);
    let headers: ReturnType<typeof parseHeaderEntries> | undefined;
    try {
        headers = parseHeaderEntries(headerRows.map(({ name, env }) => [name, { env }]));
    } catch {
        // Keep incomplete and duplicate rows in the form until the user corrects them.
    }
    const invalidHeaders = transport === "http" && !headers;
    const hasHeaders = headers && Object.keys(headers).length > 0;
    const preview: Connection =
        transport === "http" || transport === "sse"
            ? { type: transport, url, ...(transport === "http" && hasHeaders ? { headers } : {}) }
            : { type: "stdio", command, args: parseArguments(args) };

    function applyJson(value: string, importing: boolean) {
        try {
            const fields = parseServerJson(value);
            if (editing && fields.key !== undefined && fields.key !== key) {
                return false;
            }
            if (fields.key !== undefined) {
                setKey(fields.key);
            }
            if (fields.name !== undefined || importing) {
                setServerTitle(fields.name ?? (serverTitle || fields.key || ""));
            }
            setTransport(fields.transport);
            setHeaderRows(
                Object.entries(fields.headers ?? {}).map(([name, { env }], id) => ({
                    name,
                    env,
                    id,
                })),
            );
            nextHeaderId.current = Object.keys(fields.headers ?? {}).length;
            if (fields.transport === "stdio") {
                setCommand(fields.command ?? "");
                setArgs(fields.args ?? "");
            } else {
                setUrl(fields.url ?? "");
            }
            return true;
        } catch {
            return false;
        }
    }

    function fillFromJson() {
        if (!applyJson(source, true)) {
            setInvalidImport(true);
            onError(t.invalidJson);
            return;
        }
        setSource("");
        setInvalidImport(false);
        setInvalidJson(false);
        setJson(undefined);
        setMode("fields");
        setImportOpen(false);
    }

    // eslint-disable-next-line react-perf/jsx-no-jsx-as-prop -- Modal uses a Radix trigger slot to restore focus.
    const importTrigger = (
        <Button className="button justify-self-start" type="button" disabled={busy}>
            <Braces size={17} aria-hidden="true" />
            {t.importJson}
        </Button>
    );

    return (
        <>
            <input
                type="hidden"
                name="http-headers"
                aria-invalid={invalidHeaders}
                value={hasHeaders ? JSON.stringify(headers) : ""}
            />
            {!connectionOnly && (
                <>
                    <div className="server-field-row">
                        <label htmlFor={keyId} className="field">
                            ID
                            <Input
                                id={keyId}
                                name="key"
                                required
                                readOnly={editing}
                                pattern={editing ? undefined : serverNamePattern}
                                title={t.invalidServerName}
                                value={key}
                                onChange={(event) => {
                                    setKey(event.target.value);
                                    if (!invalidJson) {
                                        setJson(undefined);
                                    }
                                }}
                            />
                        </label>
                        <label className="field">
                            {t.serverTitle}
                            <Input
                                name="name"
                                value={serverTitle}
                                onChange={(event) => setServerTitle(event.target.value)}
                            />
                        </label>
                    </div>
                    <div className="server-field-row">
                        <label className="field">
                            {t.homepage}
                            <Input
                                name="homepage"
                                type="url"
                                value={homepage}
                                onChange={(event) => setHomepage(event.target.value)}
                            />
                        </label>
                        <label className="field">
                            {t.documentation}
                            <Input
                                name="documentation"
                                type="url"
                                value={documentation}
                                onChange={(event) => setDocumentation(event.target.value)}
                            />
                        </label>
                    </div>
                </>
            )}
            <Tabs
                value={mode}
                className="stack"
                onValueChange={(next) => {
                    if (next === "json" && invalidHeaders) {
                        onError(t.invalidHttpHeaders);
                        return;
                    }
                    if (!invalidJson) {
                        setJson(undefined);
                        setMode(next);
                    }
                }}
            >
                <TabsList className="server-editor-tabs" aria-label={t.transport}>
                    <TabsTrigger value="fields" className="button" disabled={invalidJson}>
                        {t.editorFields}
                    </TabsTrigger>
                    <TabsTrigger value="json" className="button">
                        JSON
                    </TabsTrigger>
                </TabsList>
                <input type="hidden" name="transport" value={transport} />
                <TabsContent value="fields" className="stack">
                    <div className="field">
                        <label htmlFor={transportId}>{t.transport}</label>
                        <Select
                            id={transportId}
                            value={transport}
                            options={transports}
                            disabled={busy}
                            onChange={setTransport}
                        />
                    </div>
                    {transport === "stdio" ? (
                        <>
                            <label className="field">
                                {t.command}
                                <Input
                                    name="command"
                                    required
                                    value={command}
                                    onChange={(event) => setCommand(event.target.value)}
                                />
                            </label>
                            <label className="field">
                                {t.args}
                                <Textarea
                                    name="args"
                                    rows={3}
                                    value={args}
                                    onChange={(event) => setArgs(event.target.value)}
                                />
                            </label>
                        </>
                    ) : (
                        <label className="field">
                            {t.url}
                            <Input
                                name="url"
                                type="url"
                                required
                                value={url}
                                onChange={(event) => setUrl(event.target.value)}
                            />
                        </label>
                    )}
                    {transport === "http" && (
                        <fieldset className="stack">
                            <legend>{t.httpHeaders}</legend>
                            {headerRows.map(({ id, name, env }) => (
                                <div key={id} className="flex items-end gap-2">
                                    <label className="field min-w-0 flex-1">
                                        {t.httpHeaderName}
                                        <Input
                                            className="mono"
                                            value={name}
                                            onChange={(event) => {
                                                const value = event.target.value;
                                                setHeaderRows((rows) =>
                                                    rows.map((row) =>
                                                        row.id === id
                                                            ? { ...row, name: value }
                                                            : row,
                                                    ),
                                                );
                                            }}
                                        />
                                    </label>
                                    <label className="field min-w-0 flex-1">
                                        {t.httpHeaderEnv}
                                        <Input
                                            className="mono"
                                            value={env}
                                            onChange={(event) => {
                                                const value = event.target.value;
                                                setHeaderRows((rows) =>
                                                    rows.map((row) =>
                                                        row.id === id
                                                            ? { ...row, env: value }
                                                            : row,
                                                    ),
                                                );
                                            }}
                                        />
                                    </label>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        aria-label={
                                            name
                                                ? `${t.removeHttpHeader} · ${name}`
                                                : t.removeHttpHeader
                                        }
                                        disabled={busy}
                                        onClick={() =>
                                            setHeaderRows((rows) =>
                                                rows.filter((row) => row.id !== id),
                                            )
                                        }
                                    >
                                        <Trash2 size={16} aria-hidden="true" />
                                    </Button>
                                </div>
                            ))}
                            <Button
                                type="button"
                                className="button justify-self-start"
                                disabled={busy}
                                onClick={() => {
                                    const id = nextHeaderId.current++;
                                    setHeaderRows((rows) => [...rows, { id, name: "", env: "" }]);
                                }}
                            >
                                <Plus size={16} aria-hidden="true" />
                                {t.addHttpHeader}
                            </Button>
                        </fieldset>
                    )}
                </TabsContent>
                <TabsContent value="json" className="stack">
                    <label htmlFor={jsonId} className="field">
                        JSON
                        <Textarea
                            id={jsonId}
                            data-server-json=""
                            className="mono"
                            spellCheck={false}
                            rows={10}
                            aria-invalid={invalidJson}
                            value={json ?? formatServerJson(key, preview)}
                            onChange={(event) => {
                                setJson(event.target.value);
                                setInvalidJson(!applyJson(event.target.value, false));
                            }}
                        />
                    </label>
                    <input type="hidden" name="command" value={command} />
                    <input type="hidden" name="args" value={args} />
                    <input type="hidden" name="url" value={url} />
                </TabsContent>
            </Tabs>
            <Modal
                title={t.importJson}
                open={importOpen}
                setOpen={setImportOpen}
                closeLabel={t.close}
                trigger={importTrigger}
            >
                <div className="stack mt-4">
                    <Textarea
                        className="mono"
                        aria-label={t.importJson}
                        aria-invalid={invalidImport}
                        value={source}
                        rows={7}
                        placeholder={'{ "my-server": { "command": "my-command" } }'}
                        onChange={(event) => {
                            setSource(event.target.value);
                            setInvalidImport(false);
                        }}
                    />
                    <Button
                        type="button"
                        className="button primary justify-self-end"
                        disabled={busy || !source.trim()}
                        onClick={fillFromJson}
                    >
                        {t.fillFields}
                    </Button>
                </div>
            </Modal>
        </>
    );
}
