export function EmptyState({ message, hint }: { message: string; hint?: string }) {
    return (
        <div className="panel muted empty-state">
            <p>{message}</p>
            {hint && <p className="mt-1">{hint}</p>}
        </div>
    );
}
