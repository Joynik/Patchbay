use super::*;

pub(super) const ADAPTER: Adapter = Adapter {
    global: "agents",
    project: ".opencode/agents",
    format: "md",
    name_from_filename: true,
    tools: Some([
        &["read"],
        &["glob", "grep"],
        &["edit"],
        &["shell"],
        &["git *"],
    ]),
    template: include_str!("../../../../../resources/subagent-templates/opencode.json"),
    render,
    markdown,
};

pub(super) const COLORS: &[(&str, &str)] = &[
    ("red", "#ef4444"),
    ("blue", "#3b82f6"),
    ("green", "#22c55e"),
    ("yellow", "#eab308"),
    ("purple", "#a855f7"),
    ("orange", "#f97316"),
    ("pink", "#ec4899"),
    ("cyan", "#06b6d4"),
];

fn render(
    definition: &Definition,
    prompt: &str,
    permissions: Option<&[String]>,
) -> Result<String, String> {
    let mut fields = fields(definition);
    fields.remove("name");
    fields.insert("mode".into(), json!("subagent"));
    if let Some(color) = definition.color.as_deref()
        && let Some((_, hex)) = COLORS.iter().find(|(name, _)| *name == color)
    {
        fields.insert("color".into(), json!(hex));
    }
    if let Some(permissions) = permissions {
        let mut rules = vec![json!({"action":"*", "resource":"*", "effect":"deny"})];
        for action in native_tools(&ADAPTER, permissions)? {
            let (action, resource) = if action == "git *" {
                ("shell", "git *")
            } else {
                (action, "*")
            };
            rules.push(json!({"action":action, "resource":resource, "effect":"ask"}));
        }
        fields.insert("permissions".into(), json!(rules));
    }
    markdown(fields, prompt)
}

pub(super) fn decode_rules(rules: &Value) -> Option<Vec<&str>> {
    let (first, rest) = rules.as_array()?.split_first()?;
    if first != &json!({"action":"*", "resource":"*", "effect":"deny"}) {
        return None;
    }
    rest.iter()
        .map(|rule| {
            let record = rule.as_object()?;
            if record.len() != 3 || record.get("effect")?.as_str()? != "ask" {
                return None;
            }
            let action = record.get("action")?.as_str()?;
            match (action, record.get("resource")?.as_str()?) {
                ("shell", "git *") => Some("git *"),
                (_, "*") => Some(action),
                _ => None,
            }
        })
        .collect()
}
