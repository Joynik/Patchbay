import { Download, Eye, Info, Search, Star } from "lucide-react";
import { Tabs } from "radix-ui";
import { useEffect, useRef, useState } from "react";

import type { Sections } from "../app/api";
import { ErrorDialog } from "../components/ui/ErrorDialog";
import { HoverTooltip } from "../components/ui/HoverTooltip";
import type { Messages } from "../i18n";
import { CatalogDetails } from "./catalog/CatalogDetails";
import {
    CATALOG_LIMIT,
    type Draft,
    type Entry,
    fetchStars,
    githubEntries,
    invalidateGithubCache,
    registryPage,
    type Source,
} from "./catalog/registry";

function entryId(entry: Entry) {
    return `${entry.source}:${entry.name}`;
}

export function Catalog({
    sections,
    t,
    add,
    search,
    setSearch,
    source,
    setSource,
}: {
    sections: Sections;
    t: Messages;
    add: (draft: Draft) => void;
    search: Record<Source, string>;
    setSearch: (source: Source, query: string) => void;
    source: Source;
    setSource: (source: Source) => void;
}) {
    const selected = sections[source] ? source : sections.official ? "official" : "github";
    const sources = (["github", "official"] as const).filter((item) => sections[item]);

    const [loaded, setLoaded] = useState({ github: 0, official: 0 });
    const [input, setInput] = useState(search);
    const timers = useRef<Partial<Record<Source, ReturnType<typeof setTimeout>>>>({});

    useEffect(() => {
        const pending = timers.current;
        return () => Object.values(pending).forEach(clearTimeout);
    }, []);

    function searchAfterPause(value: string) {
        clearTimeout(timers.current[selected]);
        timers.current[selected] = setTimeout(() => setSearch(selected, value.trim()), 250);
    }

    return (
        <Tabs.Root
            className="stack"
            value={selected}
            onValueChange={(value) => setSource(value === "github" ? "github" : "official")}
        >
            <output className="catalog-source-note" data-source={selected}>
                <Info size={16} aria-hidden="true" />
                {selected === "github" ? t.githubRegistryNote : t.communityRegistryNote}
            </output>
            <div className="table-frame catalog-controls">
                <Tabs.List className="server-editor-tabs catalog-tabs" aria-label={t.catalog}>
                    {sources.map((item) => (
                        <Tabs.Trigger key={item} value={item} className="button">
                            {item === "github" ? "GitHub MCP Registry" : t.officialRegistry}
                        </Tabs.Trigger>
                    ))}
                </Tabs.List>
                <form
                    key={selected}
                    className="catalog-search"
                    onSubmit={(event) => {
                        event.preventDefault();
                        clearTimeout(timers.current[selected]);
                        setSearch(selected, input[selected].trim());
                    }}
                >
                    <button
                        className="button primary"
                        type="button"
                        onClick={() => {
                            if (selected === "github") {
                                invalidateGithubCache();
                            }
                            setLoaded((previous) => ({
                                ...previous,
                                [selected]: previous[selected] + 1,
                            }));
                        }}
                    >
                        <Download size={16} aria-hidden="true" />
                        {t.catalogLoad}
                    </button>
                    <input
                        disabled={!loaded[selected]}
                        type="search"
                        value={input[selected]}
                        onChange={(event) => {
                            const value = event.target.value;
                            setInput((previous) => ({ ...previous, [selected]: value }));
                            if (!(
                                event.nativeEvent instanceof InputEvent &&
                                event.nativeEvent.isComposing
                            )) {
                                searchAfterPause(value);
                            }
                        }}
                        onCompositionStart={() => clearTimeout(timers.current[selected])}
                        onCompositionEnd={(event) => searchAfterPause(event.currentTarget.value)}
                        aria-label={t.catalogSearch}
                        placeholder={t.catalogSearch}
                    />
                    <button
                        className="icon-button"
                        type="submit"
                        disabled={!loaded[selected]}
                        aria-label={t.catalogSearch}
                        title={t.catalogSearch}
                    >
                        <Search size={17} aria-hidden="true" />
                    </button>
                </form>
            </div>
            {loaded[selected] > 0 && (
                <Tabs.Content key={selected} value={selected}>
                    <CatalogSearch
                        key={JSON.stringify([selected, search[selected], loaded[selected]])}
                        source={selected}
                        t={t}
                        add={add}
                        search={search[selected]}
                    />
                </Tabs.Content>
            )}
        </Tabs.Root>
    );
}

function CatalogSearch({
    source,
    t,
    add,
    search,
}: {
    source: Source;
    t: Messages;
    add: (draft: Draft) => void;
    search: string;
}) {
    const isOfficial = source === "official";
    const [results, setResults] = useState<Entry[]>();
    const [selected, setSelected] = useState("");
    const [attempt, setAttempt] = useState(0);
    const [failed, setFailed] = useState(false);
    const [starCounts, setStarCounts] = useState<Record<string, number>>({});
    const [dismissedLoadError, setDismissedLoadError] = useState(false);
    const query = search.toLowerCase();
    const entries = (results ?? [])
        .filter(
            (entry) =>
                isOfficial ||
                `${entry.name} ${entry.title} ${entry.description}`.toLowerCase().includes(query),
        )
        .slice(0, CATALOG_LIMIT);
    const selectedEntry = entries.find((entry) => entryId(entry) === selected);
    const repository = selectedEntry?.repository;
    const repositoryStars = new Map(
        entries.flatMap((entry) =>
            entry.repository && entry.stars !== undefined
                ? [[entry.repository, entry.stars] as const]
                : [],
        ),
    );
    const knownStars = repository
        ? (starCounts[repository] ?? repositoryStars.get(repository))
        : undefined;
    const selectedStars = selectedEntry?.stars;

    useEffect(() => {
        const controller = new AbortController();
        async function load() {
            try {
                const loadedEntries =
                    source === "github" && search
                        ? await githubEntries(controller.signal)
                        : (await registryPage(source, search, "", controller.signal)).entries;
                if (!controller.signal.aborted) {
                    setResults(loadedEntries);
                }
            } catch {
                if (!controller.signal.aborted) {
                    setFailed(true);
                }
            }
        }
        void load();
        return () => controller.abort();
        // eslint-disable-next-line react-hooks/exhaustive-effect-dependencies -- retry restarts this fetch.
    }, [source, search, attempt]);

    useEffect(() => {
        if (!repository || knownStars !== undefined || selectedStars !== undefined) {
            return undefined;
        }
        const controller = new AbortController();
        async function loadStars(url: string) {
            const count = await fetchStars(url, controller.signal);
            if (!controller.signal.aborted && count !== undefined) {
                setStarCounts((counts) => ({ ...counts, [url]: count }));
            }
        }
        void loadStars(repository).catch(() => undefined);
        return () => controller.abort();
    }, [repository, knownStars, selectedStars]);

    const loading = !results && !failed;

    function retryLoad() {
        setDismissedLoadError(false);
        setFailed(false);
        setAttempt((previous) => previous + 1);
    }

    // eslint-disable-next-line react-perf/jsx-no-jsx-as-prop -- ErrorDialog takes an action slot.
    const retryAction = (
        <button className="button" type="button" onClick={retryLoad}>
            {t.catalogRetry}
        </button>
    );

    return (
        <section className="stack">
            <section className="table-frame catalog-list">
                <table>
                    <thead>
                        <tr>
                            <th scope="col">{t.servers}</th>
                            <th scope="col">
                                <span className="sr-only">{t.actions}</span>
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {entries.map((entry) => {
                            const stars =
                                entry.stars ??
                                (entry.repository
                                    ? (starCounts[entry.repository] ??
                                      repositoryStars.get(entry.repository))
                                    : undefined);
                            return (
                                <tr key={entryId(entry)}>
                                    <th scope="row">
                                        <div className="catalog-result">
                                            <span>{entry.title}</span>
                                            {stars !== undefined && (
                                                <span className="catalog-stars">
                                                    <Star size={13} aria-hidden="true" />
                                                    {stars.toLocaleString()}
                                                </span>
                                            )}
                                        </div>
                                    </th>
                                    <td>
                                        <HoverTooltip content={t.catalogDetails}>
                                            <button
                                                type="button"
                                                className="icon-button"
                                                aria-haspopup="dialog"
                                                aria-label={`${t.catalogDetails} · ${entry.title}`}
                                                onClick={() => setSelected(entryId(entry))}
                                            >
                                                <Eye size={16} aria-hidden="true" />
                                            </button>
                                        </HoverTooltip>
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
                {!loading && !failed && entries.length === 0 && (
                    <p className="muted">{t.catalogEmpty}</p>
                )}
                {loading && <output className="muted">{t.catalogLoading}</output>}
            </section>
            {selectedEntry && (
                <CatalogDetails
                    key={selected}
                    entry={selectedEntry}
                    t={t}
                    close={() => setSelected("")}
                    add={(draft) => {
                        setSelected("");
                        add(draft);
                    }}
                />
            )}
            {failed && !loading && !dismissedLoadError && (
                <ErrorDialog t={t} close={() => setDismissedLoadError(true)} action={retryAction}>
                    {t.catalogFailed}
                </ErrorDialog>
            )}
        </section>
    );
}
