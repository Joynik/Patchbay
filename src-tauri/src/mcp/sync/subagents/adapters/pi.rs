use super::*;

pub(super) const ADAPTER: Adapter = Adapter {
    global: "agents",
    project: ".pi/agents",
    format: "md",
    name_from_filename: false,
    tool_agent: Some("pi"),
    // Subagent field reference: https://github.com/nicobailon/pi-subagents/blob/main/docs/agents.md#frontmatter-reference
    template: include_str!("../../../../../resources/subagent-templates/pi.json"),
    render,
    markdown: pi_markdown,
};

fn render(
    definition: &Definition,
    prompt: &str,
    permissions: Option<&[String]>,
) -> Result<String, String> {
    let mut fields = fields(definition);
    if let Some(permissions) = permissions {
        fields.insert(
            "tools".into(),
            json!(native_tools(&ADAPTER, permissions)?.join(", ")),
        );
    }
    pi_markdown(fields, prompt)
}

fn pi_markdown(fields: Map<String, Value>, prompt: &str) -> Result<String, String> {
    let mut text = String::from("---\n");
    for (key, value) in ordered_fields(fields) {
        if templates::list_field(ADAPTER.template, &key)
            && let Value::Array(items) = value
        {
            let names = items
                .iter()
                .map(|item| {
                    item.as_str()
                        .filter(|name| !name.contains([',', '\r', '\n']))
                        .ok_or("Invalid subagent setting: Pi requires simple list entries")
                })
                .collect::<Result<Vec<_>, _>>()?;
            write_scalar(&mut text, &key, &names.join(", "));
        } else if let Value::String(value) = value {
            write_scalar(&mut text, &key, &value);
        } else {
            text.push_str(&format!("{key}: {value}\n"));
        }
    }
    text.push_str("---\n\n");
    text.push_str(prompt);
    text.push('\n');
    Ok(text)
}

fn write_scalar(text: &mut String, key: &str, value: &str) {
    if value.is_empty() {
        text.push_str(&format!("{key}: \"\"\n"));
    } else {
        text.push_str(&format!("{key}: |-\n"));
        for line in value.lines() {
            text.push_str("  ");
            text.push_str(line);
            text.push('\n');
        }
    }
}
