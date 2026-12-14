// Generated from server/connectors.js (CATALOG) by ios/scripts/gen-connector-catalog.js.
// Logos are in Assets.xcassets/Connectors. Don't edit by hand: change the catalog and run the script.

import Foundation

extension ConnectorInfo {
    static let catalog: [ConnectorInfo] = [
        ConnectorInfo(id: "github", kind: "github", label: "GitHub", summary: "Repos, issues and pull requests", url: "", color: "#181717", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "google", kind: "google", label: "Google", summary: "Gmail, Drive and Calendar (read-only)", url: "", color: "#4285F4", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "sentry", kind: "mcp", label: "Sentry", summary: "Errors, issues and releases", url: "https://mcp.sentry.dev/mcp", color: "#7553FF", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "vercel", kind: "mcp", label: "Vercel", summary: "Projects, deployments and logs", url: "https://mcp.vercel.com", color: "#555555", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "supabase", kind: "mcp", label: "Supabase", summary: "Projects, tables and logs (read-only)", url: "https://mcp.supabase.com/mcp?read_only=true", color: "#3ECF8E", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "neon", kind: "mcp", label: "Neon", summary: "Postgres projects and branches", url: "https://mcp.neon.tech/mcp", color: "#00B894", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "huggingface", kind: "mcp", label: "Hugging Face", summary: "Models, datasets and Spaces", url: "https://huggingface.co/mcp", color: "#FFB000", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "firestore", kind: "mcp", label: "Firebase (Firestore)", summary: "Firestore databases, collections and documents", url: "https://firestore.googleapis.com/mcp", color: "#FFA000", hasLogo: true, needsApp: true),
        ConnectorInfo(id: "context7", kind: "mcp", label: "Context7", summary: "Up-to-date library docs. No sign-in", url: "https://mcp.context7.com/mcp", color: "#10B981", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "deepwiki", kind: "mcp", label: "DeepWiki", summary: "Ask about any public GitHub repo. No sign-in", url: "https://mcp.deepwiki.com/mcp", color: "#6366F1", hasLogo: false, needsApp: false),
        ConnectorInfo(id: "gitlab", kind: "mcp", label: "GitLab", summary: "Projects, issues and merge requests (GitLab.com)", url: "https://gitlab.com/api/v4/mcp", color: "#FC6D26", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "cloudflare", kind: "mcp", label: "Cloudflare", summary: "Workers, DNS, logs and the rest of your account", url: "https://mcp.cloudflare.com/mcp", color: "#F38020", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "prisma", kind: "mcp", label: "Prisma Postgres", summary: "Databases, backups and migrations", url: "https://mcp.prisma.io/mcp", color: "#2D3748", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "jam", kind: "mcp", label: "Jam", summary: "Bug reports with console logs and network requests", url: "https://mcp.jam.dev/mcp", color: "#7C3AED", hasLogo: false, needsApp: false),
        ConnectorInfo(id: "cloudflare-docs", kind: "mcp", label: "Cloudflare Docs", summary: "Search Cloudflare's developer docs. No sign-in", url: "https://docs.mcp.cloudflare.com/mcp", color: "#F38020", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "mslearn", kind: "mcp", label: "Microsoft Learn", summary: "Microsoft and Azure docs and code samples. No sign-in", url: "https://learn.microsoft.com/api/mcp", color: "#0078D4", hasLogo: false, needsApp: false),
        ConnectorInfo(id: "aws-knowledge", kind: "mcp", label: "AWS Knowledge", summary: "AWS docs, guides and regional availability. No sign-in", url: "https://knowledge-mcp.global.api.aws", color: "#FF9900", hasLogo: false, needsApp: false),
        ConnectorInfo(id: "notion", kind: "mcp", label: "Notion", summary: "Pages, databases and notes", url: "https://mcp.notion.com/mcp", color: "#787774", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "airtable", kind: "mcp", label: "Airtable", summary: "Bases, tables and records", url: "https://mcp.airtable.com/mcp", color: "#18BFFF", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "dropbox", kind: "mcp", label: "Dropbox", summary: "Files and folders", url: "https://mcp.dropbox.com/mcp", color: "#0061FF", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "box", kind: "mcp", label: "Box", summary: "Files, folders and search", url: "https://mcp.box.com", color: "#0075C9", hasLogo: true, needsApp: true),
        ConnectorInfo(id: "granola", kind: "mcp", label: "Granola", summary: "Meeting notes and transcripts", url: "https://mcp.granola.ai/mcp", color: "#2F6B4F", hasLogo: false, needsApp: false),
        ConnectorInfo(id: "linear", kind: "mcp", label: "Linear", summary: "Issues, projects and cycles", url: "https://mcp.linear.app/mcp", color: "#5E6AD2", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "atlassian", kind: "mcp", label: "Jira & Confluence", summary: "Issues, pages and spaces", url: "https://mcp.atlassian.com/v1/mcp", color: "#2684FF", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "monday", kind: "mcp", label: "monday.com", summary: "Boards, items and updates", url: "https://mcp.monday.com/mcp", color: "#FF3D57", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "clickup", kind: "mcp", label: "ClickUp", summary: "Tasks, docs and goals", url: "https://mcp.clickup.com/mcp", color: "#7B68EE", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "asana", kind: "mcp", label: "Asana", summary: "Tasks, projects and portfolios", url: "https://mcp.asana.com/v2/mcp", color: "#F06A6A", hasLogo: true, needsApp: true),
        ConnectorInfo(id: "todoist", kind: "mcp", label: "Todoist", summary: "Tasks, projects and due dates", url: "https://ai.todoist.net/mcp", color: "#E44332", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "slack", kind: "mcp", label: "Slack", summary: "Channels, messages and search", url: "https://mcp.slack.com/mcp", color: "#4A154B", hasLogo: true, needsApp: true),
        ConnectorInfo(id: "intercom", kind: "mcp", label: "Intercom", summary: "Conversations and contacts", url: "https://mcp.intercom.com/mcp", color: "#1F8DED", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "canva", kind: "mcp", label: "Canva", summary: "Designs and brand assets", url: "https://mcp.canva.com/mcp", color: "#00C4CC", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "webflow", kind: "mcp", label: "Webflow", summary: "Sites, pages and CMS", url: "https://mcp.webflow.com/mcp", color: "#146EF5", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "sanity", kind: "mcp", label: "Sanity", summary: "Content and datasets", url: "https://mcp.sanity.io", color: "#F36458", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "miro", kind: "mcp", label: "Miro", summary: "Boards, sticky notes and diagrams", url: "https://mcp.miro.com/", color: "#FFD02F", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "posthog", kind: "mcp", label: "PostHog", summary: "Product analytics and flags", url: "https://mcp.posthog.com/mcp", color: "#F54E00", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "amplitude", kind: "mcp", label: "Amplitude", summary: "Charts, events and cohorts", url: "https://mcp.amplitude.com/mcp", color: "#1E61F0", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "mixpanel", kind: "mcp", label: "Mixpanel", summary: "Events, funnels and reports", url: "https://mcp.mixpanel.com/mcp", color: "#7856FF", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "stripe", kind: "mcp", label: "Stripe", summary: "Customers, payments and invoices", url: "https://mcp.stripe.com", color: "#635BFF", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "hubspot", kind: "mcp", label: "HubSpot", summary: "Contacts, companies and deals", url: "https://mcp.hubspot.com/", color: "#FF7A59", hasLogo: true, needsApp: true),
        ConnectorInfo(id: "attio", kind: "mcp", label: "Attio", summary: "CRM records and lists", url: "https://mcp.attio.com/mcp", color: "#4B6BFB", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "exa", kind: "mcp", label: "Exa", summary: "Web search built for AI. No sign-in", url: "https://mcp.exa.ai/mcp", color: "#3B82F6", hasLogo: true, needsApp: false),
        ConnectorInfo(id: "coingecko", kind: "mcp", label: "CoinGecko", summary: "Crypto prices, markets and coin data. No sign-in", url: "https://mcp.api.coingecko.com/mcp", color: "#8DC63F", hasLogo: false, needsApp: false),
        ConnectorInfo(id: "kiwi", kind: "mcp", label: "Kiwi.com", summary: "Search flights and fares. No sign-in", url: "https://mcp.kiwi.com", color: "#00A991", hasLogo: false, needsApp: false)
    ]
}
