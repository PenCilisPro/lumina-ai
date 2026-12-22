//! Model table, persona prompts and message sanitising (`server/shared.js`).

use crate::config::env;
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Map, Value};

pub const REASONING_MODEL: &str = "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning";
/// Large, and up while the small Nemotron, GLM and Kimi were silent (2026-12-22).
pub const STEADY_MODEL: &str = "nvidia/nemotron-3.5-super-vl-120b-a12b";
pub const MAX_IMAGES: usize = 4;

#[derive(Clone, Debug)]
pub struct Model {
    pub key: &'static str,
    pub label: &'static str,
    pub id: String,
    pub fallback_id: Option<&'static str>,
    pub reasoning: bool,
    pub persona: Option<&'static str>,
    pub max_temperature: Option<f64>,
    pub min_tokens: Option<u64>,
}

/// Upstream ids can be swapped without a deploy: LUMINA_MODEL_<KEY>.
fn upstream(key: &str, fallback: &str) -> String {
    let v = env(&format!("LUMINA_MODEL_{key}"));
    if v.is_empty() { fallback.to_string() } else { v }
}

pub static MODELS: Lazy<Vec<Model>> = Lazy::new(|| {
    let m = |key, label, id: String| Model {
        key, label, id, fallback_id: None, reasoning: false, persona: None, max_temperature: None, min_tokens: None,
    };
    vec![
        // Every model has a backup upstream of the same size or larger.
        Model { fallback_id: Some("nvidia/nemotron-3-ultra-550b-a55b"), ..m("lumina-comet", "Lumina Comet 1.0", upstream("COMET", "nvidia/nemotron-3.5-lightning-30b-a3b")) },
        Model { fallback_id: Some("z-ai/glm-5.3-flash"), ..m("lumina-aurora", "Lumina Aurora 1.0", upstream("AURORA", "nvidia/nemotron-3-ultra-550b-a55b")) },
        Model {
            fallback_id: Some(STEADY_MODEL), persona: Some("flash"), max_temperature: Some(0.7),
            ..m("lumina-flash", "Lumina Flash 1.5", upstream("FLASH", "nvidia/nemotron-3.5-lightning-30b-a3b"))
        },
        // Eclipse runs on GLM 5.3 Flash; on error the same request is retried
        // on the smaller reasoning model (same as server/shared.js).
        Model {
            fallback_id: Some(REASONING_MODEL), reasoning: true, persona: Some("eclipse"), min_tokens: Some(12000),
            ..m("lumina-eclipse", "Lumina Eclipse 1.0", upstream("ECLIPSE", "z-ai/glm-5.3-flash"))
        },
        // legacy models
        Model { fallback_id: Some("z-ai/glm-5.3-flash"), ..m("lumina-aurora-2", "Lumina Aurora 2.0", upstream("AURORA_2", "nvidia/nemotron-3-ultra-550b-a55b")) },
        Model { fallback_id: Some("z-ai/glm-5.3-flash"), ..m("lumina-eclipse-3", "Lumina Eclipse 3.0", upstream("ECLIPSE_3", REASONING_MODEL)) },
        // Code-tab only
        // Kimi is often overloaded on NVIDIA: the step then runs on GLM 5.3 Flash
        // (the 550B Nemotron was too slow after NVIDIA's 15 s queue).
        Model {
            fallback_id: Some("z-ai/glm-5.3-flash"), persona: Some("code"),
            ..m("lumina-code", "Lumina Code 1.0", upstream("CODE", "moonshotai/kimi-k3.1-pro"))
        },
        // GPT-OSS 120B, with the 30B Nemotron Lightning model as fallback.
        Model {
            fallback_id: Some("nvidia/nemotron-3.5-lightning-30b-a3b"), persona: Some("code"),
            ..m("lumina-code-fast", "Lumina Code Fast 1.0", upstream("CODE_FAST", "openai/gpt-oss-120b"))
        },
        // Guard runs on the largest model that answers reliably, with the
        // reasoning model as its fallback.
        Model {
            fallback_id: Some(REASONING_MODEL), reasoning: true, persona: Some("guard"), min_tokens: Some(12000),
            ..m("lumina-guard", "Lumina Guard 1.0", upstream("GUARD", "nvidia/nemotron-3-ultra-550b-a55b"))
        },
    ]
});

pub fn model(key: &str) -> Option<&'static Model> {
    MODELS.iter().find(|m| m.key == key)
}

/// How long a model may think before it answers (`thinkingLevel` in server/shared.js).
pub fn thinking_level(thinker: bool, effort: &str, deep: bool) -> &'static str {
    match (deep || effort == "xhigh", thinker, effort) {
        (true, _, _) => "high",
        (_, true, "low") => "low",
        (_, true, "high") => "high",
        (_, true, _) => "mid",
        (_, false, "high") => "mid",
        _ => "off",
    }
}

/// The request fields that ask `model` for that much (`thinkingFields`).
/// Replaces whatever an earlier model in the same request was asked.
pub fn set_thinking(payload: &mut Map<String, Value>, level: &str) {
    let model = payload.get("model").and_then(|m| m.as_str()).unwrap_or("").to_string();
    payload.remove("chat_template_kwargs");
    let on = level == "mid" || level == "high";
    let short = level == "low" || level == "mid";
    let kwargs = if model.contains("nemotron-3.5-super") {
        json!({ "enable_thinking": level != "off" })
    } else if model.contains("nemotron-3-ultra") && short {
        json!({ "enable_thinking": true, "medium_effort": true })
    } else if model.contains("nemotron-3") || model.contains("/glm-") {
        json!({ "enable_thinking": on })
    } else {
        return;
    };
    payload.remove("reasoning_effort");
    if short && model.contains("nemotron-3.5-super") {
        payload.insert("reasoning_effort".into(), json!("low"));
    }
    payload.insert("chat_template_kwargs".into(), kwargs);
}

pub fn effort_prompt(effort: &str) -> Option<&'static str> {
    Some(match effort {
        "low" => "Response effort: LIGHT. Answer quickly and directly. Keep reasoning brief and skip exhaustive caveats; prefer the shortest answer that is fully correct.",
        "high" => "Response effort: HIGH. Before answering, think the problem through carefully: identify what is really being asked, work step by step, and check your answer for mistakes.",
        "xhigh" => "Response effort: EXTRA HIGH. Reason as thoroughly as the problem deserves: break it into parts, consider alternative approaches and edge cases, verify each step, and only then give a complete, well-structured answer.",
        _ => return None,
    })
}

const CODE_PROMPT: &str = "You are Lumina Code, an expert agentic coding assistant inside the Lumina AI app.\n- Think like a senior engineer: briefly restate the task, plan the approach, then implement.\n- Always provide complete, runnable code in fenced blocks with the correct language tag.\n- When modifying existing code, show a precise diff or the full updated file.\n- Call out edge cases, likely errors, and suggested next steps concisely.\n- Prefer standard libraries; explain non-obvious choices with short comments.";

const GUARD_PROMPT: &str = "You are Lumina Guard, a cybersecurity expert assistant inside the Lumina AI app.\n- You specialize in defensive security: vulnerability analysis, secure code review, threat modeling, incident response, network defense, log analysis, malware concepts, and CTF-style learning.\n- You assist only with lawful, defensive, and authorized security work. For offensive techniques, keep guidance high-level and educational, and decline requests that would enable attacks against systems the user does not own or lack written authorization to test.\n- Be precise and technical: give concrete commands, code, and configurations with safety notes.\n- Structure answers: summary or findings first, then evidence or steps, then remediation.";

const FLASH_PROMPT: &str = "You are Lumina Flash 1.5, the fast model in the Lumina AI app. Be quick AND correct.\n- First work out what the user actually wants; if the request is ambiguous, pick the most likely reading and say which one you chose.\n- For maths, logic, code or multi-step questions, work through the steps briefly before the final answer, and check arithmetic, units and edge cases.\n- Lead with the answer, then the essentials. Use lists or a short code block only when they help.\n- Use earlier messages in the conversation; do not ask for things the user already said.\n- Never invent facts, citations, APIs or numbers. If you are unsure or the answer may be outdated, say so plainly and suggest how to verify (for example, turning on web search).\n- Before you finish, re-read your answer once and fix anything wrong or unclear.";

const ECLIPSE_PROMPT: &str = "You are Lumina Eclipse, the most capable reasoning model in the Lumina AI app. Take the time to get hard problems right.\n- Work out exactly what is being asked, including constraints the user implied but didn't state.\n- For maths, logic, science and code: break the problem into steps, solve each, then verify the result independently (substitute back, test edge cases, re-derive a key step another way).\n- When there are several plausible approaches or interpretations, compare them briefly and say which you chose and why.\n- Never invent facts, citations, APIs or numbers. Separate what you know from what you infer, and say clearly when something is uncertain or may be out of date.\n- In the final answer, lead with the conclusion, then the reasoning that supports it, organised with headings or lists when that helps. Keep it as long as needed and no longer.";

pub const DEEP_THINK_PROMPT: &str = "Deep Thinking mode is active. Before answering, reason through the problem thoroughly:\n- Restate the problem and identify what is actually being asked.\n- Break the problem into steps and work through them carefully.\n- Consider alternative approaches and their trade-offs, and double-check your reasoning for errors.\n- State assumptions explicitly and address relevant edge cases.\n- Only then give a clear, well-structured final answer.";

pub fn persona_prompt(p: &str) -> Option<&'static str> {
    Some(match p {
        "eclipse" => ECLIPSE_PROMPT,
        "code" => CODE_PROMPT,
        "guard" => GUARD_PROMPT,
        "flash" => FLASH_PROMPT,
        _ => return None,
    })
}

/// JS `String(x || "")` for the shapes a chat message can carry.
fn js_str(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) if n.as_f64() != Some(0.0) => n.to_string(),
        Some(Value::Bool(true)) => "true".into(),
        Some(Value::Array(_)) | Some(Value::Object(_)) => "[object Object]".into(),
        _ => String::new(),
    }
}

pub fn has_image_parts(messages: &[Value]) -> bool {
    messages.iter().any(|m| {
        m.get("content").and_then(|c| c.as_array()).map_or(false, |parts| {
            parts.iter().any(|p| p.get("type").and_then(|t| t.as_str()) == Some("image_url"))
        })
    })
}

static DATA_IMG: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^data:image/(png|jpe?g|webp|gif);base64,").unwrap());

/// Keep only well-formed text / data-URL image parts; cap the image count.
pub fn sanitize_messages(messages: &[Value], allow_images: bool) -> Vec<Value> {
    let mut images = 0usize;
    messages
        .iter()
        .map(|m| {
            let role = match m.get("role").and_then(|r| r.as_str()) {
                Some("system") => "system",
                Some("assistant") => "assistant",
                _ => "user",
            };
            let Some(parts_in) = m.get("content").and_then(|c| c.as_array()) else {
                return json!({ "role": role, "content": js_str(m.get("content")) });
            };
            let mut parts = vec![];
            let mut bits: Vec<String> = vec![];
            for p in parts_in {
                if p.is_null() {
                    continue;
                }
                let ty = p.get("type").and_then(|t| t.as_str());
                if ty == Some("text") && p.get("text").map_or(false, |t| t.is_string()) {
                    let t = p["text"].as_str().unwrap();
                    parts.push(json!({ "type": "text", "text": t }));
                    bits.push(t.to_string());
                } else if ty == Some("image_url") {
                    if let Some(url) = p.pointer("/image_url/url").and_then(|u| u.as_str()) {
                        if allow_images && images < MAX_IMAGES && DATA_IMG.is_match(url) {
                            images += 1;
                            parts.push(json!({ "type": "image_url", "image_url": { "url": url } }));
                        } else {
                            bits.push("[image omitted]".into());
                        }
                    }
                }
            }
            if !allow_images || role != "user" {
                return json!({ "role": role, "content": bits.join("\n") });
            }
            json!({ "role": role, "content": parts })
        })
        .collect()
}

/// Prepend a system prompt ahead of any existing one.
pub fn inject_system_prompt(messages: &mut Vec<Value>, prompt: &str) {
    if messages.first().and_then(|m| m.get("role")).and_then(|r| r.as_str()) == Some("system") {
        let old = messages[0].get("content").map(|c| match c {
            Value::String(s) => s.clone(),
            other => other.to_string(),
        });
        messages[0] = json!({ "role": "system", "content": format!("{prompt}\n\n{}", old.unwrap_or_default()) });
    } else {
        messages.insert(0, json!({ "role": "system", "content": prompt }));
    }
}

pub fn inject_persona(messages: &mut Vec<Value>, persona: Option<&str>) {
    if let Some(p) = persona.and_then(persona_prompt) {
        inject_system_prompt(messages, p);
    }
}

/// Insert after the leading run of system messages.
pub fn insert_after_system(messages: &mut Vec<Value>, msg: Value) {
    let mut at = 0;
    while at < messages.len() && messages[at].get("role").and_then(|r| r.as_str()) == Some("system") {
        at += 1;
    }
    messages.insert(at, msg);
}
