import {
    Select as SelectRoot,
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/shadcn/select";
const emptyOption = "__patchbay_empty_option__";

export function Select({
    id,
    labelledBy,
    value,
    options,
    disabled,
    onChange,
}: {
    id: string;
    labelledBy?: string;
    value: string;
    options: [value: string, label: string][];
    disabled?: boolean;
    onChange: (value: string) => void;
}) {
    const hasEmptyOption = options.some(([key]) => key === "");
    return (
        <SelectRoot
            value={hasEmptyOption && value === "" ? emptyOption : value}
            onValueChange={(next) => onChange(next === emptyOption ? "" : next)}
            disabled={disabled}
        >
            <SelectTrigger id={id} aria-labelledby={labelledBy} className="select-trigger">
                <SelectValue />
            </SelectTrigger>

            <SelectContent position="popper" sideOffset={5} className="select-menu">
                <SelectGroup>
                    {options.map(([key, label]) => (
                        <SelectItem key={key} value={key || emptyOption} className="select-option">
                            {label}
                        </SelectItem>
                    ))}
                </SelectGroup>
            </SelectContent>
        </SelectRoot>
    );
}
