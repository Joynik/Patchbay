use super::*;

pub(super) const ADAPTER: Adapter = Adapter {
    global: "agents",
    project: ".gemini/agents",
    format: "md",
    name_from_filename: false,
    tools: Some([
        &["read_file"],
        &["glob", "grep_search"],
        &["replace", "write_file"],
        &["run_shell_command"],
        &[],
    ]),
    template: include_str!("../../../../../resources/subagent-templates/gemini.json"),
    render,
    markdown,
};

fn render(
    definition: &Definition,
    prompt: &str,
    permissions: Option<&[String]>,
) -> Result<String, String> {
    let mut fields = fields(definition);
    if let Some(permissions) = permissions {
        fields.insert("tools".into(), json!(native_tools(&ADAPTER, permissions)?));
    }
    markdown(fields, prompt)
}
