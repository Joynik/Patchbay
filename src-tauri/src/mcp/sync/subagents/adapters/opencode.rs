use super::*;

pub(super) const ADAPTER: Adapter = Adapter {
    global: "agents",
    project: ".opencode/agents",
    format: "md",
    name_from_filename: true,
    tool_agent: Some("opencode"),
    // Subagent field reference: https://opencode.ai/docs/agents/#options
    template: include_str!("../../../../../resources/subagent-templates/opencode.json"),
    render,
    markdown: render_markdown,
};

fn render_markdown(mut fields: Map<String, Value>, prompt: &str) -> Result<String, String> {
    if let Some(variant) = fields.remove("modelVariant") {
        let model = fields
            .get("model")
            .and_then(Value::as_str)
            .ok_or("Invalid subagent setting: model")?;
        let id = model.split_once('#').map_or(model, |(id, _)| id);
        let variant = variant
            .as_str()
            .ok_or("Invalid subagent setting: modelVariant")?;
        fields.insert("model".into(), json!(format!("{id}#{variant}")));
    }
    markdown(fields, prompt)
}

pub(super) fn colors() -> &'static BTreeMap<String, String> {
    static COLORS: std::sync::OnceLock<BTreeMap<String, String>> = std::sync::OnceLock::new();
    COLORS.get_or_init(|| {
        serde_json::from_str(include_str!(
            "../../../../../resources/subagent-colors.json"
        ))
        .expect("valid bundled subagent palette")
    })
}

fn render(
    definition: &Definition,
    prompt: &str,
    permissions: Option<&[String]>,
) -> Result<String, String> {
    let mut fields = fields(definition);
    fields.remove("name");
    fields.insert("mode".into(), json!("subagent"));
    if let Some(color) = definition.color.as_deref()
        && let Some(hex) = colors().get(color)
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
