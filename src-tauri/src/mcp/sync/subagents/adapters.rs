mod antigravity;
mod claude_code;
mod codex;
mod gemini;
mod oh_my_pi;
mod opencode;
mod pi;

use super::{Definition, templates};
use crate::mcp::adapters::yaml;
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

pub(super) const CAPABILITIES: &[&str] = &["read", "search", "edit", "shell", "git"];

type Markdown = fn(Map<String, Value>, &str) -> Result<String, String>;

type Render = fn(&Definition, &str, Option<&[String]>) -> Result<String, String>;

pub(super) struct Adapter {
    pub global: &'static str,
    pub project: &'static str,
    pub format: &'static str,
    pub name_from_filename: bool,
    pub tool_agent: Option<&'static str>,
    pub template: &'static str,
    pub render: Render,
    pub markdown: Markdown,
}

impl Adapter {
    pub fn available_tools(&self) -> BTreeMap<&'static str, Vec<&'static str>> {
        let Some(agent) = self.tool_agent else {
            return BTreeMap::new();
        };
        tool_mappings()
            .groups
            .iter()
            .filter_map(|(group, tools)| {
                let names: Vec<_> = tools
                    .iter()
                    .filter(|(_, native)| native.contains_key(agent))
                    .map(|(name, _)| name.as_str())
                    .collect();
                (!names.is_empty()).then_some((group.as_str(), names))
            })
            .collect()
    }

    pub fn path(&self, folder: &Path, project: bool, id: &str) -> PathBuf {
        folder
            .join(if project { self.project } else { self.global })
            .join(format!("{id}.{}", self.format))
    }
}

pub(super) fn get(agent: &str) -> Option<&'static Adapter> {
    Some(match agent {
        "codex" => &codex::ADAPTER,
        "claude_code" => &claude_code::ADAPTER,
        "opencode" => &opencode::ADAPTER,
        "pi" => &pi::ADAPTER,
        "gemini" => &gemini::ADAPTER,
        "antigravity" => &antigravity::ADAPTER,
        "oh_my_pi" => &oh_my_pi::ADAPTER,
        _ => return None,
    })
}

type NativeNames = BTreeMap<String, String>;
type ToolGroups = BTreeMap<String, BTreeMap<String, NativeNames>>;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ToolMappings {
    groups: ToolGroups,
    legacy_group_exclusions: BTreeMap<String, Vec<String>>,
}

fn tool_mappings() -> &'static ToolMappings {
    static MAPPINGS: std::sync::OnceLock<ToolMappings> = std::sync::OnceLock::new();
    MAPPINGS.get_or_init(|| {
        serde_json::from_str(include_str!("../../../../resources/subagent-tools.json"))
            .expect("valid bundled subagent tool mappings")
    })
}

fn legacy_group(agent: &str, group: &str) -> impl Iterator<Item = &'static str> {
    let mappings = tool_mappings();
    let excluded = mappings.legacy_group_exclusions.get(agent);
    mappings
        .groups
        .get(group)
        .into_iter()
        .flatten()
        .filter_map(move |(name, native)| {
            (!excluded.is_some_and(|names| names.contains(name)))
                .then(|| native.get(agent).map(String::as_str))
                .flatten()
        })
}

pub(super) fn valid_permission(permission: &str) -> bool {
    CAPABILITIES.contains(&permission)
        || permission.strip_prefix("tool:").is_some_and(|name| {
            !name.is_empty()
                && name.len() <= 128
                && name
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"_.:/-".contains(&byte))
        })
}

fn native_tools<'a>(adapter: &Adapter, permissions: &'a [String]) -> Result<Vec<&'a str>, String> {
    let agent = adapter
        .tool_agent
        .ok_or("Subagent permissions are unsupported by this agent")?;
    let groups = &tool_mappings().groups;
    let mut selected = Vec::new();
    for permission in permissions {
        if !valid_permission(permission) {
            return Err("Invalid subagent permission".into());
        }
        if let Some(name) = permission.strip_prefix("tool:") {
            let mapped = groups.values().find_map(|tools| tools.get(name));
            if let Some(native) = mapped {
                selected.extend(native.get(agent).map(String::as_str));
            } else {
                selected.push(name);
            }
        } else {
            let before = selected.len();
            for name in legacy_group(agent, permission) {
                selected.push(name);
            }
            if before == selected.len() {
                return Err("Subagent permissions are unsupported by this agent".into());
            }
        }
    }
    let mut seen = std::collections::BTreeSet::new();
    selected.retain(|name| seen.insert(*name));
    if selected.is_empty() {
        return Err("Subagent permissions are unsupported by this agent".into());
    }
    Ok(selected)
}

fn fields(definition: &Definition) -> Map<String, Value> {
    Map::from_iter([
        ("name".into(), json!(definition.id)),
        ("description".into(), json!(definition.description)),
    ])
}

fn ordered_fields<T>(fields: impl IntoIterator<Item = (String, T)>) -> Vec<(String, T)> {
    let mut fields: Vec<_> = fields.into_iter().collect();
    fields.sort_by_key(|(key, _)| match key.as_str() {
        "name" => 0,
        "description" => 1,
        "model" | "models" => 2,
        "effort" | "thinking" | "thinking-level" | "model_reasoning_effort" => 3,
        "model_reasoning_summary" => 4,
        "model_verbosity" => 5,
        "mode" | "mainAgent" | "subagent" => 6,
        "tools" | "disallowedTools" | "permissions" | "permissionMode" => 7,
        "developer_instructions" => 9,
        _ => 8,
    });
    fields
}

fn render_tools(
    adapter: &Adapter,
    definition: &Definition,
    prompt: &str,
    permissions: Option<&[String]>,
) -> Result<String, String> {
    let mut fields = fields(definition);
    if let Some(permissions) = permissions {
        fields.insert("tools".into(), json!(native_tools(adapter, permissions)?));
    }
    markdown(fields, prompt)
}

fn markdown(fields: Map<String, Value>, prompt: &str) -> Result<String, String> {
    // JSON values are valid YAML flow values. Quote strings to preserve literal content.
    let mut text = String::from("---\n");
    for (key, value) in ordered_fields(fields) {
        text.push_str(&format!("{key}: {value}\n"));
    }
    text.push_str("---\n\n");
    text.push_str(prompt);
    text.push('\n');
    Ok(text)
}

fn split_source(adapter: &Adapter, raw: &str) -> Option<(Map<String, Value>, String)> {
    Some(if adapter.format == "toml" {
        let mut metadata = toml_edit::de::from_str::<Map<String, Value>>(raw).ok()?;
        let prompt = metadata
            .remove("developer_instructions")?
            .as_str()?
            .to_owned();
        (metadata, prompt)
    } else {
        let raw = raw
            .strip_prefix("---\n")
            .or_else(|| raw.strip_prefix("---\r\n"))?;
        let end = raw
            .split_inclusive('\n')
            .scan(0, |offset, line| {
                let current = *offset;
                *offset += line.len();
                Some((current, line))
            })
            .find(|(_, line)| line.trim_end_matches(['\r', '\n']) == "---")?;
        let document = yaml::document(&raw[..end.0], "{}\n").ok()?;
        let root = document.documents().next()?.as_mapping()?;
        (
            yaml::entries(&root).ok()?,
            raw[end.0 + end.1.len()..].trim().to_owned(),
        )
    })
}

pub(super) fn import_fields(
    adapter: &Adapter,
    raw: &str,
) -> Option<(Option<String>, String, templates::Settings)> {
    let Some((mut fields, prompt)) = split_source(adapter, raw) else {
        return Some((None, raw.to_owned(), Map::new()));
    };
    if fields.get("mode").and_then(Value::as_str) == Some("primary")
        || fields.get("mainAgent").and_then(Value::as_bool) == Some(true)
        || fields.get("subagent").and_then(Value::as_bool) == Some(false)
    {
        return None;
    }
    let description = fields
        .get("description")
        .and_then(Value::as_str)
        .map(str::to_owned);
    if !adapter.name_from_filename
        && let Some(tools) = fields
            .get("tools")
            .and_then(|value| read_tools(adapter, value))
        && !tools.is_empty()
        && tools
            .iter()
            .all(|tool| import_tool(adapter, tool).is_some())
    {
        fields.remove("tools");
    }
    Some((
        description,
        prompt,
        templates::read(adapter.template, &mut fields),
    ))
}

pub(super) fn parse(
    adapter: &Adapter,
    agent: &str,
    expected: &str,
    raw: &str,
) -> Option<(Definition, Option<Vec<String>>)> {
    let (mut metadata, prompt) = split_source(adapter, raw)?;
    let name = metadata.remove("name");
    if adapter.name_from_filename {
        if name.is_some_and(|value| value.as_str() != Some(expected))
            || metadata.remove("mode").as_ref().and_then(Value::as_str) != Some("subagent")
        {
            return None;
        }
    } else if name.as_ref().and_then(Value::as_str) != Some(expected) {
        return None;
    }
    let description = metadata.remove("description")?.as_str()?.to_owned();
    if metadata
        .remove("mainAgent")
        .is_some_and(|value| value != json!(false))
        || metadata
            .remove("subagent")
            .is_some_and(|value| value != json!(true))
    {
        return None;
    }
    let color = metadata
        .get("color")
        .and_then(Value::as_str)
        .and_then(|value| {
            if adapter.name_from_filename {
                opencode::colors()
                    .iter()
                    .find(|(_, hex)| hex.eq_ignore_ascii_case(value))
                    .map(|(name, _)| name.as_str())
            } else if agent == "claude_code" {
                Some(value)
            } else {
                None
            }
        })
        .map(str::to_owned);
    if color.is_some() {
        metadata.remove("color");
    }
    let tool_key = if adapter.name_from_filename {
        "permissions"
    } else {
        "tools"
    };
    let permissions = metadata
        .get(tool_key)
        .and_then(|value| read_tools(adapter, value))
        .and_then(|tools| decode_tools(adapter, &tools));
    if permissions.is_some() {
        metadata.remove(tool_key);
    }
    let settings = templates::read(adapter.template, &mut metadata);
    // Preserve unsupported native settings by refusing to take ownership of the file.
    if !metadata.is_empty() {
        return None;
    }
    let definition = Definition {
        id: expected.into(),
        name: expected.into(),
        description,
        instructions: prompt,
        color,
        permissions: None,
        settings: Map::new(),
        profiles: if settings.is_empty() {
            Default::default()
        } else {
            [(agent.to_owned(), settings)].into()
        },
    };
    definition.validate().ok()?;
    Some((definition, permissions))
}

pub(super) fn render(
    adapter: &Adapter,
    definition: &Definition,
    prompt: &str,
    permissions: Option<&[String]>,
    profile: &templates::Settings,
) -> Result<String, String> {
    let tools_key = if adapter.name_from_filename {
        "permissions"
    } else {
        "tools"
    };
    let has_native_tools = profile
        .get(tools_key)
        .or_else(|| definition.settings.get(tools_key))
        .is_some_and(|value| !value.is_null());
    let raw = (adapter.render)(
        definition,
        prompt,
        if has_native_tools { None } else { permissions },
    )?;
    if definition.settings.is_empty() && profile.is_empty() {
        return Ok(raw);
    }
    let (mut metadata, _) =
        split_source(adapter, &raw).ok_or("Invalid generated subagent settings")?;
    templates::write(
        adapter.template,
        &definition.settings,
        profile,
        &mut metadata,
    )?;
    if adapter.name_from_filename
        && let Some(hex) = metadata
            .get("color")
            .and_then(Value::as_str)
            .and_then(|color| opencode::colors().get(color))
    {
        metadata.insert("color".into(), json!(hex));
    }
    if adapter.format == "toml" {
        metadata.insert("developer_instructions".into(), json!(prompt));
        let document = toml_edit::ser::to_document(&metadata).map_err(|error| error.to_string())?;
        let mut ordered = toml_edit::DocumentMut::new();
        for (key, item) in ordered_fields(document.into_table()) {
            // Inline tables keep subsequent keys at the TOML document root.
            ordered[&key] = toml_edit::Item::Value(
                item.into_value()
                    .map_err(|_| "Invalid generated subagent setting")?,
            );
        }
        Ok(ordered.to_string())
    } else {
        (adapter.markdown)(metadata, prompt)
    }
}

fn read_tools<'a>(adapter: &Adapter, value: &'a Value) -> Option<Vec<&'a str>> {
    if adapter.name_from_filename {
        return opencode::decode_rules(value);
    }
    match value {
        Value::Array(values) => values.iter().map(Value::as_str).collect(),
        Value::String(value) => Some(value.split(',').map(str::trim).collect()),
        _ => None,
    }
}

pub(super) fn import_permissions(adapter: &Adapter, raw: &str) -> Option<Vec<String>> {
    let (fields, _) = split_source(adapter, raw)?;
    let key = if adapter.name_from_filename {
        "permissions"
    } else {
        "tools"
    };
    let tools = read_tools(adapter, fields.get(key)?)?;
    let permissions: Vec<_> = tools
        .into_iter()
        .filter_map(|tool| import_tool(adapter, tool))
        .collect();
    (!permissions.is_empty()).then_some(permissions)
}

fn import_tool(adapter: &Adapter, tool: &str) -> Option<String> {
    if let Some(mapped) = mapped_tool(adapter.tool_agent?, tool) {
        return Some(mapped);
    }
    let custom = format!("tool:{tool}");
    // The custom name must round-trip without being mistaken for a mapped tool.
    native_tools(adapter, std::slice::from_ref(&custom))
        .is_ok_and(|native| native == [tool])
        .then_some(custom)
}

fn decode_tools(adapter: &Adapter, tools: &[&str]) -> Option<Vec<String>> {
    let agent = adapter.tool_agent?;
    let selected: Vec<String> = CAPABILITIES
        .iter()
        .filter(|group| {
            let mut native = legacy_group(agent, group).peekable();
            native.peek().is_some() && native.all(|name| tools.contains(&name))
        })
        .map(|group| (*group).into())
        .collect();
    if let Ok(native) = native_tools(adapter, &selected)
        && tools.len() == native.len()
        && tools.iter().all(|tool| native.contains(tool))
    {
        return Some(selected);
    }
    tools
        .iter()
        .map(|tool| mapped_tool(agent, tool))
        .collect::<Option<Vec<_>>>()
        .filter(|tools| !tools.is_empty())
}

fn mapped_tool(agent: &str, tool: &str) -> Option<String> {
    tool_mappings().groups.values().find_map(|group| {
        group.iter().find_map(|(name, native)| {
            (native.get(agent).map(String::as_str) == Some(tool)).then(|| format!("tool:{name}"))
        })
    })
}
