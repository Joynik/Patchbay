use serde::Deserialize;
use serde_json::{Map, Value};

#[derive(Deserialize)]
pub(super) struct Field {
    key: String,
    native: String,
    kind: String,
    #[serde(default)]
    choices: Vec<String>,
    #[serde(default)]
    aliases: Vec<String>,
}

pub(super) type Settings = Map<String, Value>;

pub(super) fn fields(template: &str) -> Vec<Field> {
    serde_json::from_str(template).expect("valid bundled subagent template")
}

fn valid(field: &Field, value: &Value) -> bool {
    match field.kind.as_str() {
        "text" => value.as_str().is_some_and(|value| !value.trim().is_empty()),
        "variant" => value.as_str().is_some_and(|value| {
            !value.is_empty() && !value.contains('#') && !value.contains(char::is_whitespace)
        }),
        "select" => value
            .as_str()
            .is_some_and(|value| field.choices.iter().any(|choice| choice == value)),
        "integer" => value.as_u64().is_some_and(|value| value > 0),
        "nonnegative" => value.as_u64().is_some(),
        "number" => value.is_number(),
        "boolean" => value.is_boolean(),
        "models" => value.is_string() || string_list(value),
        "list" => value.is_string() || string_list(value),
        "permissions" => value.as_array().is_some_and(|rules| {
            rules.iter().all(|rule| {
                rule.as_object().is_some_and(|rule| {
                    rule.len() == 3
                        && ["action", "resource"].into_iter().all(|key| {
                            rule.get(key)
                                .and_then(Value::as_str)
                                .is_some_and(|value| !value.is_empty())
                        })
                        && matches!(
                            rule.get("effect").and_then(Value::as_str),
                            Some("allow" | "deny" | "ask")
                        )
                })
            })
        }),
        "json" => true,
        _ => false,
    }
}

fn string_list(value: &Value) -> bool {
    value.as_array().is_some_and(|items| {
        items
            .iter()
            .all(|item| item.as_str().is_some_and(|name| !name.trim().is_empty()))
    })
}

pub(super) fn read(template: &str, metadata: &mut Settings) -> Settings {
    let fields = fields(template);
    let mut settings: Settings = fields
        .iter()
        .filter(|field| field.kind != "variant")
        .filter_map(|field| {
            let mut keys = std::iter::once(&field.native)
                .chain(&field.aliases)
                .filter(|key| metadata.contains_key(*key));
            let key = keys.next()?;
            if keys.next().is_some() || !valid(field, metadata.get(key)?) {
                return None;
            }
            Some((field.key.clone(), metadata.remove(key)?))
        })
        .collect();
    if let Some(field) = fields.iter().find(|field| field.kind == "variant")
        && let Some((model, variant)) = settings
            .get("model")
            .and_then(Value::as_str)
            .and_then(|value| value.split_once('#'))
        && !model.is_empty()
    {
        let variant = Value::String(variant.into());
        if valid(field, &variant) {
            let model = Value::String(model.into());
            settings.insert("model".into(), model);
            settings.insert(field.key.clone(), variant);
        }
    }
    settings
}

pub(super) fn write(
    template: &str,
    common: &Settings,
    overrides: &Settings,
    metadata: &mut Settings,
) -> Result<(), String> {
    for field in fields(template) {
        let Some(value) = overrides.get(&field.key).or_else(|| common.get(&field.key)) else {
            continue;
        };
        if value.is_null() {
            metadata.remove(&field.native);
            continue;
        }
        if !valid(&field, value) {
            return Err(format!("Invalid subagent setting: {}", field.native));
        }
        metadata.insert(field.native, value.clone());
    }
    Ok(())
}

pub(super) fn validate_profile(template: &str, settings: &Settings) -> Result<(), String> {
    let fields = fields(template);
    for (key, value) in settings {
        if !fields
            .iter()
            .any(|field| &field.key == key && (value.is_null() || valid(field, value)))
        {
            return Err(format!("Invalid subagent setting: {key}"));
        }
    }
    Ok(())
}

pub(super) fn list_field(template: &str, native: &str) -> bool {
    fields(template)
        .iter()
        .any(|field| field.native == native && field.kind == "list")
}
