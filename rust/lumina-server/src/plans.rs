//! Plans and usage limits. Mirror of `js/plans.js`, which the browser UI also
//! loads. `tests/plans_parity.rs` parses that file and fails if the two drift.

use chrono::{Datelike, TimeZone, Utc};

pub const MAX_COST: u32 = 5;

pub fn cost_of(model: &str) -> u32 {
    match model {
        "lumina-flash" => 1,
        "lumina-comet" | "lumina-code-fast" => 2,
        "lumina-aurora" | "lumina-aurora-2" | "lumina-code" => 3,
        "lumina-eclipse" | "lumina-eclipse-3" | "lumina-guard" => 5,
        "lumina-image" => 4,
        _ => MAX_COST,
    }
}

pub const COST_TABLE: &[(&str, u32)] = &[
    ("lumina-flash", 1),
    ("lumina-comet", 2),
    ("lumina-code-fast", 2),
    ("lumina-aurora", 3),
    ("lumina-aurora-2", 3),
    ("lumina-code", 3),
    ("lumina-eclipse", 5),
    ("lumina-eclipse-3", 5),
    ("lumina-guard", 5),
    ("lumina-image", 4),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Plan {
    Free,
    Pro,
    Max,
    Ultra,
}

pub const ORDER: [Plan; 4] = [Plan::Free, Plan::Pro, Plan::Max, Plan::Ultra];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Model,
    Space,
}

impl Plan {
    pub fn normalize(s: Option<&str>) -> Plan {
        match s.unwrap_or("").to_lowercase().as_str() {
            "pro" => Plan::Pro,
            "max" => Plan::Max,
            "ultra" => Plan::Ultra,
            _ => Plan::Free,
        }
    }
    pub fn id(self) -> &'static str {
        match self {
            Plan::Free => "free",
            Plan::Pro => "pro",
            Plan::Max => "max",
            Plan::Ultra => "ultra",
        }
    }
    pub fn label(self) -> &'static str {
        match self {
            Plan::Free => "Free",
            Plan::Pro => "Pro",
            Plan::Max => "Max",
            Plan::Ultra => "Ultra",
        }
    }
    pub fn daily(self) -> i64 {
        match self {
            Plan::Free => 40,
            Plan::Pro => 600,
            Plan::Max => 3000,
            Plan::Ultra => 9000,
        }
    }
    pub fn task_limit(self) -> usize {
        match self {
            Plan::Free => 0,
            Plan::Pro => 10,
            Plan::Max => 25,
            Plan::Ultra => 50,
        }
    }
    /// `None` = every model.
    pub fn models(self) -> Option<&'static [&'static str]> {
        match self {
            Plan::Free => Some(&["lumina-comet", "lumina-flash"]),
            _ => None,
        }
    }
    /// `None` = every space.
    pub fn spaces(self) -> Option<&'static [&'static str]> {
        match self {
            Plan::Free => Some(&["chat"]),
            _ => None,
        }
    }
    pub fn can_use_model(self, model: &str) -> bool {
        self.models().map_or(true, |l| l.contains(&model))
    }
    pub fn can_use_space(self, space: &str) -> bool {
        self.spaces().map_or(true, |l| l.contains(&space))
    }
}

/// The cheapest plan that unlocks a model / space (for "Upgrade to Pro").
pub fn cheapest_for(kind: Kind, item: &str) -> Plan {
    for p in ORDER {
        let ok = match kind {
            Kind::Model => p.can_use_model(item),
            Kind::Space => p.can_use_space(item),
        };
        if ok {
            return p;
        }
    }
    Plan::Pro
}

/// Usage resets at 00:00 UTC. Milliseconds since the epoch, like `Date.UTC`.
pub fn next_reset() -> i64 {
    let n = Utc::now();
    let d = Utc
        .with_ymd_and_hms(n.year(), n.month(), n.day(), 0, 0, 0)
        .unwrap()
        + chrono::Duration::days(1);
    d.timestamp_millis()
}
