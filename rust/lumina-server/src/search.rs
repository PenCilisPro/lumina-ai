//! Keyless DuckDuckGo web search (`webSearch` in `server/shared.js`).
//! The fetch target is a fixed https host; result URLs are validated before
//! they are returned as citation links.

use once_cell::sync::Lazy;
use regex::Regex;
use std::time::Duration;

const SEARCH_HOST: &str = "html.duckduckgo.com";

pub struct SearchResult {
    pub title: String,
    pub url: String,
    pub snippet: String,
}

pub fn is_public_http_url(raw: &str) -> bool {
    let Ok(u) = url::Url::parse(raw) else { return false };
    if u.scheme() != "https" && u.scheme() != "http" {
        return false;
    }
    let h = u.host_str().unwrap_or("").to_lowercase();
    if h == "localhost" || h.ends_with(".localhost") || h.ends_with(".local") {
        return false;
    }
    static PRIVATE: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r"^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.0\.0\.0$|::1$)").unwrap()
    });
    !PRIVATE.is_match(&h)
}

fn decode_entities(s: &str) -> String {
    static TAGS: Lazy<Regex> = Lazy::new(|| Regex::new(r"<[^>]*>").unwrap());
    TAGS.replace_all(s, "")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#x27;", "'")
        .replace("&#39;", "'")
        .replace("&nbsp;", " ")
}

fn unwrap_ddg_url(href: &str) -> String {
    static UDDG: Lazy<Regex> = Lazy::new(|| Regex::new(r"[?&]uddg=([^&]+)").unwrap());
    let mut u = href.to_string();
    if let Some(c) = UDDG.captures(href) {
        u = urlencoding::decode(&c[1]).map(|s| s.into_owned()).unwrap_or_else(|_| href.to_string());
    }
    if u.starts_with("//") {
        u = format!("https:{u}");
    }
    u
}

pub fn parse_results(html: &str) -> Vec<SearchResult> {
    static LINK: Lazy<Regex> = Lazy::new(|| Regex::new(r#"class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)</a>"#).unwrap());
    static SNIP: Lazy<Regex> = Lazy::new(|| Regex::new(r#"class="result__snippet"[^>]*>([\s\S]*?)</a>"#).unwrap());
    let mut titles = vec![];
    for m in LINK.captures_iter(html) {
        if titles.len() >= 6 {
            break;
        }
        let url = unwrap_ddg_url(&m[1]);
        if !is_public_http_url(&url) {
            continue;
        }
        titles.push((url, decode_entities(&m[2]).trim().to_string()));
    }
    let snippets: Vec<String> = SNIP
        .captures_iter(html)
        .take(6)
        .map(|m| decode_entities(&m[1]).trim().to_string())
        .collect();
    titles
        .into_iter()
        .enumerate()
        .map(|(i, (url, title))| SearchResult { title, url, snippet: snippets.get(i).cloned().unwrap_or_default() })
        .filter(|r| !r.title.is_empty() && !r.url.is_empty())
        .collect()
}

pub async fn web_search(http: &reqwest::Client, query: &str) -> Vec<SearchResult> {
    let q: String = query.chars().take(400).collect();
    // LUMINA_SEARCH_URL exists for tests only (the Node server is pointed at a mock by e2e/rewrite-fetch.cjs)
    let base = std::env::var("LUMINA_SEARCH_URL").unwrap_or_else(|_| format!("https://{SEARCH_HOST}/html/"));
    let Ok(mut target) = url::Url::parse(&base) else { return vec![] };
    target.query_pairs_mut().append_pair("q", &q);
    let res = http
        .get(target)
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36")
        .header("Accept", "text/html")
        .timeout(Duration::from_secs(9))
        .send()
        .await;
    let Ok(res) = res else { return vec![] };
    if !res.status().is_success() {
        return vec![];
    }
    match res.text().await {
        Ok(t) => parse_results(&t),
        Err(_) => vec![],
    }
}

pub fn format_search_block(query: &str, results: &[SearchResult]) -> String {
    let now = chrono::Utc::now().format("%a, %d %b %Y %H:%M:%S GMT");
    let mut b = format!("Web search results for \"{query}\" (retrieved {now}):\n\n");
    for (i, r) in results.iter().enumerate() {
        b.push_str(&format!("[{}] {}\n{}\n{}\n\n", i + 1, r.title, r.url, r.snippet));
    }
    if results.is_empty() {
        b.push_str("(No results found.)\n\n");
    }
    b.push_str(
        "Use these results to answer the user's latest message. Citation format rules — follow them exactly:\n\
1. NEVER use special citation brackets like 【2†L1-L3】 or [2†source]. Only standard markdown links.\n\
2. Cite relevant results inline in your answer as markdown links, like: ([Formula1.com](https://...))\n\
3. End with a 'Sources:' section where EVERY entry is a markdown link to the result URL, like:\n\
   - [2026 Spanish Grand Prix report](https://www.formula1.com/...)\n\
If the results are insufficient to answer, say so plainly and list the sources you tried.",
    );
    b
}
