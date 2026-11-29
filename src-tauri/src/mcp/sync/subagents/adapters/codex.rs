use super::*;

pub(super) const ADAPTER: Adapter = Adapter {
    global: "agents",
    project: ".codex/agents",
    format: "toml",
    name_from_filename: false,
    tool_agent: None,
    // Subagent field reference: https://learn.chatgpt.com/docs/agent-configuration/subagents
    template: include_str!("../../../../../resources/subagent-templates/codex.json"),
    render,
    markdown,
};

fn render(definition: &Definition, prompt: &str, _: Option<&[String]>) -> Result<String, String> {
    let mut document = toml_edit::DocumentMut::new();
    document["name"] = toml_edit::value(&definition.id);
    document["description"] = toml_edit::value(&definition.description);
    document["developer_instructions"] = toml_edit::value(prompt);
    Ok(document.to_string())
}
