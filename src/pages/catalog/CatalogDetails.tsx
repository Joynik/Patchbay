import { ExternalLink } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/shadcn/button";
import { Input } from "@/components/shadcn/input";

import { openCatalogRepository, transportLabel } from "../../app/api";
import { ErrorDialog } from "../../components/ui/ErrorDialog";
import { Modal } from "../../components/ui/Modal";
import type { Messages } from "../../i18n";
import { type Draft, draftFor, type Entry } from "./registry";

export function CatalogDetails({
    entry,
    t,
    close,
    add,
}: {
    entry: Entry;
    t: Messages;
    close: () => void;
    add: (draft: Draft) => void;
}) {
    const [index, setIndex] = useState(0);
    const [linkError, setLinkError] = useState(false);
    const selected = entry.options[index];
    const { repository } = entry;

    return (
        <Modal
            open
            wide
            title={entry.title}
            closeLabel={t.close}
            setOpen={(open) => !open && close()}
        >
            <div className="stack mt-4">
                {entry.title !== entry.name && <code className="muted">{entry.name}</code>}
                {entry.description && <p className="catalog-description">{entry.description}</p>}
                {repository && (
                    <Button
                        className="button justify-self-start"
                        type="button"
                        onClick={() =>
                            void openCatalogRepository(repository).catch(() => setLinkError(true))
                        }
                    >
                        <ExternalLink size={15} aria-hidden="true" />
                        {repository.replace("https://", "")}
                    </Button>
                )}
                {selected ? (
                    <>
                        <fieldset className="stack">
                            <legend>{t.transport}</legend>
                            {entry.options.map(({ connection, environment }, optionIndex) => (
                                <label
                                    className="catalog-connection"
                                    key={JSON.stringify([connection, environment])}
                                >
                                    <Input
                                        type="radio"
                                        name="catalog-connection"
                                        checked={optionIndex === index}
                                        onChange={() => setIndex(optionIndex)}
                                    />
                                    <code>
                                        {connection.type === "stdio"
                                            ? `stdio · ${connection.command} ${connection.args.join(" ")}`
                                            : `${transportLabel(connection.type)} · ${connection.url}`}
                                    </code>
                                </label>
                            ))}
                        </fieldset>
                        {selected.environment.length > 0 && (
                            <div>
                                <p>{t.catalogEnvironment}</p>
                                <p className="muted">{t.catalogEnvironmentHint}</p>
                                <ul className="list-disc pl-5">
                                    {selected.environment.map((name) => (
                                        <li key={name}>
                                            <code>{name}</code>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}
                    </>
                ) : (
                    <p className="muted">{t.catalogUnsupported}</p>
                )}
                <div className="actions">
                    <Button
                        type="button"
                        variant="default"
                        onClick={() => add(draftFor(entry, selected?.connection))}
                    >
                        {selected ? t.catalogAdd : t.catalogManual}
                    </Button>
                </div>
            </div>
            {linkError && (
                <ErrorDialog t={t} close={() => setLinkError(false)}>
                    {t.catalogFailed}
                </ErrorDialog>
            )}
        </Modal>
    );
}
