import Foundation

/// Screenshot mode (DemoMode): sample background jobs, their feed and files.
/// Screens: jobs, job-new, job-detail, artifact, chat-job (a job offered in chat).
extension DemoMode {
    static func jobs() -> [BotJob] {
        var watch = BotJob(id: "demo-inbox", title: "Client email watch", goal: "Every morning, check my inbox for new email from clients and tell me only if one needs an answer today.",
                           status: .done, steps: 3, summary: "Mai from Northwind asked to move Friday's call to 15:00. Nothing else needs an answer today.", ago: 3 * 3600)
        watch.taskID = "demo-task"
        watch.quiet = true
        return [
            BotJob(id: "demo-trip", title: "Plan a weekend in Chiang Mai", goal: "Plan a two-day weekend in Chiang Mai in January for two people, mid budget, and make a day-by-day doc.",
                   status: .waiting, steps: 4, question: "Do you want to rent a scooter, or should I plan around taxis and Grab?", ago: 120),
            BotJob(id: "demo-slides", title: "8 slides on this week's AI news", goal: "Make 8 slides on this week's AI news for my team stand-up.",
                   status: .running, steps: 6, ago: 30),
            BotJob(id: "demo-crm", title: "Compare three CRMs", goal: "Compare HubSpot, Pipedrive and Attio for a three-person agency: price, the free tier, email sync and the mobile app. Make a table and a short recommendation.",
                   status: .done, steps: 9, summary: "Pipedrive fits a three-person agency best: the cheapest paid plan with full email sync and a good phone app. Attio is the most flexible but costs more per seat; HubSpot's free tier is generous but the useful parts are in its paid hubs.", ago: 26 * 60),
            watch
        ]
    }

    static func jobEvents() -> [String: [JobEvent]] {
        [
            "demo-crm": [
                JobEvent(id: 1, jobID: "demo-crm", kind: "start", text: "Compare HubSpot, Pipedrive and Attio for a three-person agency.", ago: 40 * 60),
                JobEvent(id: 2, jobID: "demo-crm", kind: "step", text: "Plan: check each one's pricing page, then email sync and the mobile apps, then put it in a table.", ago: 39 * 60),
                JobEvent(id: 3, jobID: "demo-crm", kind: "tool", text: "Searched: Pipedrive pricing 2026 per seat", ago: 38 * 60),
                JobEvent(id: 4, jobID: "demo-crm", kind: "tool", text: "Read: https://www.pipedrive.com/en/pricing", ago: 37 * 60),
                JobEvent(id: 5, jobID: "demo-crm", kind: "tool", text: "Searched: Attio pricing plans seats", ago: 35 * 60),
                JobEvent(id: 6, jobID: "demo-crm", kind: "tool", text: "Read: https://attio.com/pricing", ago: 34 * 60),
                JobEvent(id: 7, jobID: "demo-crm", kind: "artifact", text: "sheet: CRM comparison", ago: 28 * 60),
                JobEvent(id: 8, jobID: "demo-crm", kind: "artifact", text: "doc: Which CRM to pick", ago: 27 * 60),
                JobEvent(id: 9, jobID: "demo-crm", kind: "done", text: "Pipedrive fits a three-person agency best.", ago: 26 * 60)
            ],
            "demo-slides": [
                JobEvent(id: 10, jobID: "demo-slides", kind: "start", text: "Make 8 slides on this week's AI news.", ago: 300),
                JobEvent(id: 11, jobID: "demo-slides", kind: "tool", text: "Searched: AI news this week", ago: 240),
                JobEvent(id: 12, jobID: "demo-slides", kind: "tool", text: "Read: a model release announcement", ago: 120),
                JobEvent(id: 13, jobID: "demo-slides", kind: "step", text: "Six stories so far. Checking dates so nothing is older than this week.", ago: 30)
            ],
            "demo-trip": [
                JobEvent(id: 14, jobID: "demo-trip", kind: "start", text: "Plan a two-day weekend in Chiang Mai.", ago: 600),
                JobEvent(id: 15, jobID: "demo-trip", kind: "tool", text: "Searched: Chiang Mai weekend itinerary January", ago: 500),
                JobEvent(id: 16, jobID: "demo-trip", kind: "question", text: "Do you want to rent a scooter, or should I plan around taxis and Grab?", ago: 120)
            ]
        ]
    }

    static func jobArtifacts() -> [JobArtifact] {
        [
            JobArtifact(id: "demo-sheet", jobID: "demo-crm", kind: .sheet, title: "CRM comparison"),
            JobArtifact(id: "demo-doc", jobID: "demo-crm", kind: .doc, title: "Which CRM to pick")
        ]
    }

    static func artifactBody(_ a: JobArtifact) -> String {
        if a.kind == .sheet {
            return """
            CRM,Paid plan from (per seat/month),Free tier,Email sync,Phone app
            Pipedrive,$14,No (14-day trial),Two-way on every paid plan,Good (iOS and Android)
            Attio,$29,"Yes, up to 3 seats",Two-way,Basic
            HubSpot,$20,"Yes, generous",Two-way (paid for sequences),Good
            """
        }
        return """
        # Which CRM to pick

        **Short answer: Pipedrive.** For three people who mostly need a clean pipeline and email that syncs both ways, it's the cheapest paid option that does both well.

        ## Why
        - Two-way email sync comes with every paid plan.
        - The phone app is good enough to update deals between meetings.
        - Attio is more flexible, but you'd pay about twice as much per seat.

        ## Watch out for
        1. Pipedrive has no free tier, only a 14-day trial.
        2. HubSpot's free CRM is generous, but sequences and reporting are in paid hubs.

        > Prices are from each company's pricing page this week. Check them again before you buy.
        """
    }
}
