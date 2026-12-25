/* Lumina AI — more plugins made for Lumina, offered on the marketplace page.
   Only data, in the same format as any plugin file (js/plugins.js reads it
   through the same checks, and every install shows what it can do first).
   index.html doesn't load this: an installed plugin is saved whole.       */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const BTN_ROW = 'style="display:flex;gap:6px;margin-top:8px"';

  LM.pluginSamples = [
    {
      name: "study-desk", displayName: "Study desk", version: "1.0.0", author: "Lumina",
      description: "Notes, flashcards and quizzes from whatever you're studying, with Padlet and Notion.",
      skills: [
        { name: "Study partner", description: "Explains, then checks that you got it",
          prompt: "Help the user study. Explain one idea at a time in plain words with an everyday example, and say what every symbol and term means the first time. After each idea ask one short question that checks it, wait for the answer, and explain anything they missed. Keep a list of what they got wrong and come back to it at the end." }
      ],
      commands: {
        notes: { description: "Turn text into study notes", argumentHint: "[paste your text or topic]",
          content: "Turn this into short study notes: a heading per topic, one idea per bullet, key words in bold, and every term explained in plain words. End with five things to remember for the test.\n\n$ARGUMENTS" },
        cards: { description: "Make flashcards", argumentHint: "[paste your notes]",
          content: "Make flashcards from this. Each card has one question and an answer of at most two sentences. Number them and group them by topic.\n\n$ARGUMENTS" },
        quiz: { description: "Quiz me, one question at a time", argumentHint: "[topic or notes]",
          content: "Quiz me on this, one question at a time. Wait for my answer, tell me if it was right and why, then ask the next one. After ten questions give me my score and what to review.\n\n$ARGUMENTS" }
      },
      connectors: ["padlet", "notion"]
    },
    {
      name: "focus-timer", displayName: "Focus timer", version: "1.0.0", author: "Lumina",
      description: "A 25-minute timer beside the chat, with a 5-minute break after each round.",
      panel: {
        title: "Focus timer",
        html: '<div style="text-align:center"><div id="t" style="font-size:34px;font-weight:600;font-variant-numeric:tabular-nums">25:00</div><div id="m" style="color:var(--text-muted);font-size:12px">Focus</div></div>' +
          "<div " + BTN_ROW + '><button id="go" style="flex:1">Start</button><button id="re" style="flex:1">Reset</button></div>' +
          '<p id="c" style="color:var(--text-muted);margin:8px 0 0;font-size:12px;text-align:center"></p>' +
          "<script>var F=1500,B=300,left=F,work=true,end=0,iv=0,done=0,first=true,d=function(i){return document.getElementById(i);};" +
          "function day(){return new Date().toDateString();}" +
          "function draw(){var s=Math.max(0,left);d('t').textContent=String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');d('m').textContent=work?'Focus':'Break';d('go').textContent=iv?'Pause':'Start';d('c').textContent=done?done+(done===1?' round':' rounds')+' today':'';}" +
          "function stop(){clearInterval(iv);iv=0;}" +
          "function tick(){left=Math.round((end-Date.now())/1000);if(left<=0){stop();if(work){done++;lumina.save(day()+'|'+done);lumina.toast('Round finished. Take five minutes.');}else lumina.toast('Break over.');work=!work;left=work?F:B;}draw();}" +
          "d('go').onclick=function(){if(iv){stop();}else{end=Date.now()+left*1000;iv=setInterval(tick,500);}draw();};" +
          "d('re').onclick=function(){stop();work=true;left=F;draw();};" +
          "lumina.onUpdate(function(st){if(first){first=false;var p=String(st.notes||'').split('|');if(p[0]===day())done=+p[1]||0;draw();}});draw();</script>"
      }
    },
    {
      name: "word-goal", displayName: "Word goal", version: "1.0.0", author: "Lumina",
      description: "Set a word target for your draft and watch the bar fill as you write.",
      panel: {
        title: "Word goal",
        html: '<label style="font-size:12px;color:var(--text-muted)">Words to write<input id="g" type="number" min="1" max="100000" value="500" style="margin-top:4px"></label>' +
          '<textarea id="n" rows="8" placeholder="Write here" style="margin-top:8px"></textarea>' +
          '<div style="height:6px;border-radius:9px;background:var(--border);margin-top:8px;overflow:hidden"><div id="b" style="height:100%;width:0;background:var(--accent-primary)"></div></div>' +
          '<p id="s" style="color:var(--text-muted);margin:6px 0 0;font-size:12px"></p><div ' + BTN_ROW + '><button id="i">Put in message</button></div>' +
          "<script>var d=function(i){return document.getElementById(i);},t=0,first=true;" +
          "function n(){var v=d('n').value.trim();return v?v.split(/\\s+/).length:0;}" +
          "function draw(){var g=Math.max(1,+d('g').value||1),w=n();d('b').style.width=Math.min(100,w/g*100)+'%';d('s').textContent=w>=g?w+' words. You made it.':w+' of '+g+' words';}" +
          "function save(){clearTimeout(t);t=setTimeout(function(){lumina.save(d('g').value+'|'+d('n').value.slice(0,18000));},400);draw();}" +
          "d('n').oninput=save;d('g').oninput=save;d('i').onclick=function(){if(d('n').value.trim())lumina.insert(d('n').value.trim());};" +
          "lumina.onUpdate(function(st){if(first){first=false;var v=String(st.notes||''),k=v.indexOf('|');if(k>0){d('g').value=v.slice(0,k);d('n').value=v.slice(k+1);}draw();}});draw();</script>"
      }
    },
    {
      name: "creator-kit", displayName: "Creator kit", version: "1.0.0", author: "Lumina",
      description: "Hooks, scripts and captions for short videos, with Canva, ElevenLabs and Buffer.",
      skills: [
        { name: "Short video editor", description: "Judges a script the way a viewer would",
          prompt: "Act as an editor for short videos. When the user shares a script or idea, first say where a viewer would scroll away and why. Then fix the first three seconds, cut everything that repeats, and make each line easy to say out loud. Keep the user's voice and facts, keep it suitable for all ages, and never add a claim they didn't make." }
      ],
      commands: {
        hook: { description: "Ten opening lines", argumentHint: "[what the video is about]",
          content: "Write ten opening lines for a short video about this. Each takes under three seconds to say, raises a real question or shows something surprising, and doesn't greet anyone. Mark the best two and say why.\n\n$ARGUMENTS" },
        script: { description: "A 60-second script", argumentHint: "[topic and facts]",
          content: "Write a 60-second video script about this: a hook, short spoken sentences with one idea per line, what's on screen in [brackets], and a last line that pays off the hook. Use only facts I give you, and mark anything I should check.\n\n$ARGUMENTS" },
        captions: { description: "Three captions and hashtags", argumentHint: "[what the post shows]",
          content: "Write three captions for this post: one plain, one playful, one very short. Add at most five hashtags that really describe it.\n\n$ARGUMENTS" }
      },
      connectors: ["canva", "elevenlabs", "buffer"]
    },
    {
      name: "writers-desk", displayName: "Writer's desk", version: "1.0.0", author: "Lumina",
      description: "Commands that tighten, retitle and check a draft without taking over your voice.",
      commands: {
        tighten: { description: "Cut the length, keep the meaning", argumentHint: "[paste your text]",
          content: "Tighten this text by about a third. Keep my voice, every fact and the order of ideas. Give the new version first, then one line on what you cut.\n\n$ARGUMENTS" },
        titles: { description: "Eight title ideas", argumentHint: "[paste your text or topic]",
          content: "Suggest eight titles for this, from plain to bold, each under ten words and true to the text. Mark the one you'd use and say why.\n\n$ARGUMENTS" },
        gaps: { description: "What a reader will still ask", argumentHint: "[paste your text]",
          content: "Read this as someone who knows nothing about it. List the questions it leaves open, the claims that need proof and the part where you'd stop reading. Don't rewrite it.\n\n$ARGUMENTS" }
      }
    },
    {
      name: "meeting-kit", displayName: "Meeting kit", version: "1.0.0", author: "Lumina",
      description: "Summaries, tasks and follow-up messages from your meetings, with Fireflies and Granola.",
      commands: {
        summary: { description: "Decisions, tasks and open questions", argumentHint: "[paste the transcript]",
          content: "Turn this meeting into: one sentence on what came of it, the decisions, the tasks with who and by when, and the open questions. Write 'no owner' or 'no date' where nobody said one.\n\n$ARGUMENTS" },
        followup: { description: "A follow-up message", argumentHint: "[paste the notes]",
          content: "Write a short follow-up message to everyone who was in this meeting: what we decided, who does what by when, and the one thing still open. Don't add anything that isn't in the notes.\n\n$ARGUMENTS" },
        agenda: { description: "An agenda that fits the time", argumentHint: "[goal, people, minutes]",
          content: "Write an agenda for this meeting. Give each point a time, a person and what should come out of it, and keep a few minutes free. If it should be a message instead of a meeting, say so.\n\n$ARGUMENTS" }
      },
      connectors: ["fireflies", "granola", "calendly"]
    },
    {
      name: "data-desk", displayName: "Data desk", version: "1.0.0", author: "Lumina",
      description: "Ask questions of your database and explain what comes back, with Supabase, Neon and PostHog.",
      skills: [
        { name: "Data analyst", description: "Checks the numbers before explaining them",
          prompt: "Act as a careful data analyst. Look at the tables before writing a query. Write readable SQL, one clause per line, and only read data unless the user asks for a change. Check the result for missing rows, duplicates and odd dates before you explain it. Lead with the answer in one sentence, then the figures behind it, then what could make it wrong. Never invent a column or a number." }
      ],
      commands: {
        query: { description: "Write a query", argumentHint: "[what you want to know]",
          content: "Write a read-only SQL query that answers this. Say which tables and columns you used, and what I should check before trusting the result.\n\n$ARGUMENTS" },
        explain: { description: "Explain a query or its result", argumentHint: "[paste it]",
          content: "Explain this in plain words: what it does step by step, what the result says, and anything that looks wrong or slow.\n\n$ARGUMENTS" }
      },
      connectors: ["supabase", "neon", "posthog"]
    },
    {
      name: "launch-kit", displayName: "Launch kit", version: "1.0.0", author: "Lumina",
      description: "Release notes, launch posts and a last check before you ship, with GitHub, Vercel and Sentry.",
      commands: {
        "release-notes": { description: "Release notes people will read", argumentHint: "[changes or commits]",
          content: "Write release notes from these changes for the people who use the app. Group them as New, Better and Fixed, say what each one means for them, and leave out internal work.\n\n$ARGUMENTS" },
        checklist: { description: "What to check before shipping", argumentHint: "[what you're releasing]",
          content: "Write a short check list for releasing this: what to test, what could break, how to tell that it broke and how to go back. Most important first, ten points at most.\n\n$ARGUMENTS" },
        post: { description: "A launch post", argumentHint: "[what it does and for whom]",
          content: "Write a launch post for this. Start with the problem it solves, say what it does in one sentence, show one concrete example and end with where to try it. No hype words, and nothing I didn't tell you.\n\n$ARGUMENTS" }
      },
      connectors: ["github", "vercel", "sentry"]
    },
    {
      name: "secret-guard", displayName: "Secret guard", version: "1.0.0", author: "Lumina",
      description: "Lumina Code asks before it opens or changes files that usually hold passwords and keys.",
      hooks: [
        { tool: "Read|Write|Edit", match: "(\\.env(\\.|$|\")|id_rsa|id_ed25519|\\.pem(\"|$)|\\.p12(\"|$)|credentials\\.json|service-account)", action: "ask", reason: "This file usually holds passwords or keys." },
        { tool: "Bash", match: "(cat|type|less|more|head|tail|Get-Content)\\s[^|;&]*(\\.env\\b|id_rsa|id_ed25519|\\.pem\\b|credentials\\.json)", action: "ask", reason: "This would show passwords or keys." },
        { tool: "Bash", match: "\\b(printenv|gh\\s+auth\\s+token|vercel\\s+env\\s+pull)\\b", action: "ask", reason: "This prints or downloads secrets." },
        { tool: "Bash", match: "git\\s+add\\b[^|;&]*(\\.env\\b|id_rsa|\\.pem\\b)", action: "block", reason: "Secrets don't belong in a repository." }
      ]
    },
    {
      name: "ask-first", displayName: "Ask first", version: "1.0.0", author: "Lumina",
      description: "Lumina Code asks before every command and file change, even in auto mode.",
      hooks: [
        { tool: "Bash", action: "ask", reason: "You asked to approve every command." },
        { tool: "Write|Edit", action: "ask", reason: "You asked to approve every file change." }
      ]
    },
    {
      name: "forest", displayName: "Forest", version: "1.0.0", author: "Lumina",
      description: "A deep green theme with a soft lime accent.",
      theme: { base: "dark", accent: "#4ade80", accent2: "#14b8a6", vars: { "bg-app": "#0b120d", "bg-primary": "#101912", "bg-secondary": "#162219" } }
    },
    {
      name: "ocean", displayName: "Ocean", version: "1.0.0", author: "Lumina",
      description: "A dark blue theme with a bright cyan accent.",
      theme: { base: "dark", accent: "#22d3ee", accent2: "#3b82f6", vars: { "bg-app": "#08111a", "bg-primary": "#0d1823", "bg-secondary": "#122130" } }
    },
    {
      name: "paper", displayName: "Paper", version: "1.0.0", author: "Lumina",
      description: "A warm light theme, easy on the eyes for long reading.",
      theme: { base: "light", accent: "#b45309", accent2: "#be123c", vars: { "bg-app": "#f5f0e6", "bg-primary": "#fbf8f1", "bg-secondary": "#f1ebdf", "text-muted": "#625d54" } }
    }
  ];
})();
