//! POST /api/images — NVIDIA genai image generation (`server/images.js`).

use crate::plans::{self, Kind};
use crate::state::{err, err_code, Api, AppState};
use serde_json::{json, Value};
use std::time::{Duration, Instant};

const MAX_PROMPT: usize = 1000;
const BUDGET_MS: u128 = 52000;

pub fn size_of(aspect: &str) -> Option<(u32, u32)> {
    Some(match aspect {
        "1:1" => (1024, 1024),
        "16:9" => (1344, 768),
        "9:16" => (768, 1344),
        "4:3" => (1152, 896),
        "3:4" => (896, 1152),
        _ => return None,
    })
}

pub fn style_hint(style: &str) -> Option<&'static str> {
    Some(match style {
        "none" => "",
        "photo" => "photorealistic photograph, natural light, sharp focus, high detail",
        "illustration" => "digital illustration, clean lines, rich color",
        "anime" => "anime style, cel shading, vibrant colors",
        "3d" => "stylized 3D animated film still, cartoon character with expressive eyes and rounded shapes, smooth shading, soft global illumination, Pixar-style render",
        "watercolor" => "watercolor painting, soft washes, paper texture",
        "pixel" => "pixel art, 16-bit, crisp pixels",
        _ => return None,
    })
}

fn mime_of(b64: &str) -> &'static str {
    if b64.starts_with("iVBOR") {
        "image/png"
    } else if b64.starts_with("UklGR") {
        "image/webp"
    } else {
        "image/jpeg"
    }
}

/// NVIDIA genai answers `{artifacts:[{base64,finishReason,seed}]}` (FLUX, SDXL)
/// or `{image, finish_reason, seed}` (SD 3.x).
fn pick_image(d: &Value) -> (String, String, Value) {
    if let Some(a) = d.get("artifacts").and_then(|a| a.get(0)) {
        return (
            a["base64"].as_str().unwrap_or("").into(),
            a["finishReason"].as_str().unwrap_or("").into(),
            a.get("seed").cloned().unwrap_or(Value::Null),
        );
    }
    if let Some(i) = d.get("image").and_then(|i| i.as_str()) {
        return (i.into(), d["finish_reason"].as_str().unwrap_or("").into(), d.get("seed").cloned().unwrap_or(Value::Null));
    }
    (String::new(), String::new(), Value::Null)
}

pub async fn generate(state: &AppState, body: &Value, auth: Option<&str>) -> Api {
    if state.cfg.nvidia_key.is_empty() {
        return err(500, "NVIDIA_API_KEY is not configured on the server.");
    }
    let account = match state.identify(auth).await {
        Ok(a) => a,
        Err(e) => return e,
    };
    if !account.plan.can_use_space("images") {
        let need = plans::cheapest_for(Kind::Space, "images");
        return (403, json!({ "error": { "message": format!("Images is included with {} and above.", need.label()), "code": "plan_required", "plan": need.id() } }));
    }
    let prompt: String = body.get("prompt").and_then(|p| p.as_str()).unwrap_or("").trim().chars().take(MAX_PROMPT).collect();
    if prompt.is_empty() {
        return err_code(400, "Describe the image you want.", "bad_prompt");
    }
    let aspect = body.get("aspect").and_then(|a| a.as_str()).filter(|a| size_of(a).is_some()).unwrap_or("1:1").to_string();
    let style = body.get("style").and_then(|a| a.as_str()).filter(|a| style_hint(a).is_some()).unwrap_or("none").to_string();
    let seed: u64 = match body.get("seed").and_then(|s| s.as_u64()) {
        Some(s) if s < 4294967296 => s,
        _ => rand::random::<u32>() as u64 % 4294967295,
    };

    if !account.local {
        let cost = plans::cost_of("lumina-image");
        if state.over_limit(&account, cost).await.is_some() {
            return (429, json!({ "error": {
                "message": format!("You've used today's limit on your {} plan. Each image uses {} units. Your limit resets at 00:00 UTC.", account.plan.label(), cost),
                "code": "usage_limit", "limit": account.plan.daily(), "resetsAt": plans::next_reset(), "plan": account.plan.id()
            } }));
        }
    }

    let (w, h) = size_of(&aspect).unwrap();
    let hint = style_hint(&style).unwrap();
    let full_prompt = if hint.is_empty() { prompt.clone() } else { format!("{prompt}. {hint}") };
    // Each call gets what's left of a 52 s budget, so a slow upstream ends in
    // a clear "busy" message instead of the platform killing the request.
    let started = Instant::now();
    let call = |model: String, b: Value, cap_ms: Option<u128>| {
        let state = state.clone();
        async move {
            let left = BUDGET_MS.saturating_sub(started.elapsed().as_millis()).min(cap_ms.unwrap_or(BUDGET_MS)).max(1000);
            let r = state
                .http
                .post(format!("{}{}", state.cfg.genai_base, model))
                .bearer_auth(&state.cfg.nvidia_key)
                .header("Accept", "application/json")
                .timeout(Duration::from_millis(left as u64))
                .json(&b)
                .send()
                .await?;
            let st = r.status();
            let t = r.text().await?;
            Ok::<_, reqwest::Error>((st.as_u16(), t))
        }
    };

    let mut result: Option<(u16, String)> = None;
    let mut used_seed = json!(seed);
    // squares: klein first (its schema rejects unknown fields, so no seed)
    if aspect == "1:1" && !state.cfg.image_model_fast.is_empty() {
        match call(state.cfg.image_model_fast.clone(), json!({ "prompt": full_prompt, "width": 1024, "height": 1024, "steps": 4, "cfg_scale": 1 }), Some(25000)).await {
            Ok((st, t)) => {
                if !(200..300).contains(&st) || regex::Regex::new(r#""finishReason"\s*:\s*"ERROR""#).unwrap().is_match(&t) {
                    tracing::warn!("fast image model {st}, falling back: {}", t.chars().take(200).collect::<String>());
                } else {
                    used_seed = Value::Null;
                    result = Some((st, t));
                }
            }
            Err(e) => tracing::warn!("fast image model failed: {}", if e.is_timeout() { "timed out".into() } else { e.to_string() }),
        }
    }
    let (status, text) = match result {
        Some(r) => r,
        None => match call(state.cfg.image_model.clone(), json!({ "prompt": full_prompt, "width": w, "height": h, "seed": seed, "steps": 4 }), None).await {
            Ok(r) => r,
            Err(e) => {
                let slow = e.is_timeout();
                tracing::warn!("image model {}", if slow { "timed out".into() } else { format!("unreachable: {e}") });
                return (
                    if slow { 504 } else { 502 },
                    json!({ "error": {
                        "message": if slow { "The image service is slow right now. Try again in a moment." } else { "Could not reach the image service. Try again in a moment." },
                        "code": "upstream_error"
                    } }),
                );
            }
        },
    };
    if !(200..300).contains(&status) {
        tracing::warn!("image upstream {status}: {}", text.chars().take(300).collect::<String>());
        let busy = status == 429 || status == 503;
        return (502, json!({ "error": {
            "message": if busy { "The image service is busy. Try again in a moment.".to_string() } else { format!("Image generation failed ({status}). Try again.") },
            "code": "upstream_error"
        } }));
    }
    let data: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    let (b64, finish, up_seed) = pick_image(&data);
    if finish.to_lowercase().contains("filter") {
        return err_code(422, "That prompt was blocked by the safety filter. Try describing it differently.", "content_filtered");
    }
    if b64.is_empty() {
        return err_code(502, "The image service returned no image. Try again.", "upstream_error");
    }
    (200, json!({
        "image": format!("data:{};base64,{}", mime_of(&b64), b64),
        "width": w, "height": h, "aspect": aspect, "style": style,
        "seed": if up_seed.is_number() { up_seed } else { used_seed },
        "prompt": prompt
    }))
}
