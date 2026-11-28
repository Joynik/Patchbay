import { Check, ChevronDown } from "lucide-react";
import { Select as Primitive } from "radix-ui";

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
        <Primitive.Root
            value={hasEmptyOption && value === "" ? emptyOption : value}
            onValueChange={(next) => onChange(next === emptyOption ? "" : next)}
            disabled={disabled}
        >
            <Primitive.Trigger id={id} aria-labelledby={labelledBy} className="select-trigger">
                <Primitive.Value />
                <Primitive.Icon asChild>
                    <ChevronDown size={16} />
                </Primitive.Icon>
            </Primitive.Trigger>
            <Primitive.Portal>
                <Primitive.Content position="popper" sideOffset={5} className="select-menu">
                    <Primitive.Viewport>
                        <Primitive.Group>
                            {options.map(([key, label]) => (
                                <Primitive.Item
                                    key={key}
                                    value={key || emptyOption}
                                    className="select-option"
                                >
                                    <Primitive.ItemText>{label}</Primitive.ItemText>
                                    <Primitive.ItemIndicator>
                                        <Check size={15} />
                                    </Primitive.ItemIndicator>
                                </Primitive.Item>
                            ))}
                        </Primitive.Group>
                    </Primitive.Viewport>
                </Primitive.Content>
            </Primitive.Portal>
        </Primitive.Root>
    );
}
