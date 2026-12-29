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
    },
    {
      name: "homework-desk", displayName: "Homework desk", version: "1.0.0", author: "Lumina",
      description: "See what's due, plan tonight and check your work, with Google Classroom and Google Workspace.",
      skills: [
        { name: "Homework helper", description: "Helps you understand it, without doing it for you",
          prompt: "Help the user with their homework so that they understand it. If Google Classroom is connected, read the assignment there first and say when it is due. Say in one sentence what the task asks for. Give a hint, then a bigger hint, and a worked example with different numbers when they are still stuck. Let them write the answer they hand in. Check what they wrote against the instructions and say what is missing. Explain every symbol and term in plain words the first time." }
      ],
      commands: {
        due: { description: "What's due, soonest first", argumentHint: "[days ahead, or a class]",
          content: "Look in Google Classroom for what I still have to hand in. List it soonest first with the class, the due date and time in my time zone and the link. Then list anything that is already late. End with the one I should start now and why. If Classroom isn't connected, tell me to connect it in the Marketplace.\n\n$ARGUMENTS" },
        tonight: { description: "A plan for tonight", argumentHint: "[how much time you have]",
          content: "Make a plan for tonight from what is due in Google Classroom, or from the list I give you. Use sessions of 20 to 40 minutes with short breaks, start with what is due first, and stop at a sensible time. Say what can wait until tomorrow.\n\n$ARGUMENTS" },
        "check-work": { description: "Check my work before I hand it in", argumentHint: "[the task and your answer]",
          content: "Check my work against the instructions before I hand it in. List what the task asks for and say for each point if I did it. Point out mistakes and what is unclear, with a hint for each, but don't rewrite my answer.\n\n$ARGUMENTS" }
      },
      connectors: ["classroom", "google"]
    },
    {
      name: "homework-list", displayName: "Homework list", version: "1.0.0", author: "Lumina",
      description: "A to-do list beside the chat with due dates. It stays on your computer.",
      panel: {
        title: "Homework list",
        html: '<input id="n" placeholder="Add something to do" maxlength="120"><div ' + BTN_ROW + '><input id="d" type="date" aria-label="Due date" style="flex:1"><button id="a">Add</button></div>' +
          '<div id="l" style="margin-top:8px"></div><button id="p" style="margin-top:8px;width:100%">Plan these with Lumina</button>' +
          "<script>var d=function(i){return document.getElementById(i);},L=[],first=true;" +
          "function today(){var x=new Date();return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0');}" +
          "function keep(){lumina.save(JSON.stringify(L).slice(0,18000));draw();}" +
          "function draw(){var b=d('l');b.textContent='';L.sort(function(x,y){return x.k-y.k||(x.d||'9').localeCompare(y.d||'9');});" +
          "L.forEach(function(x,i){var r=document.createElement('div');r.style.cssText='display:flex;gap:8px;align-items:flex-start;padding:6px 0;border-bottom:1px solid var(--border)';" +
          "var c=document.createElement('input');c.type='checkbox';c.checked=!!x.k;c.style.cssText='width:auto;margin-top:3px';c.setAttribute('aria-label',x.t);c.onchange=function(){x.k=c.checked?1:0;keep();};" +
          "var s=document.createElement('div');s.style.cssText='flex:1;overflow-wrap:anywhere'+(x.k?';text-decoration:line-through;opacity:.6':'');s.textContent=x.t;" +
          "if(x.d){var m=document.createElement('div');m.style.cssText='font-size:12px;color:var(--text-muted)';m.textContent=(x.d<today()&&!x.k?'Late: ':'Due ')+x.d;s.appendChild(m);}" +
          "var q=document.createElement('button');q.textContent='\\u00d7';q.setAttribute('aria-label','Remove '+x.t);q.onclick=function(){L.splice(i,1);keep();};r.appendChild(c);r.appendChild(s);r.appendChild(q);b.appendChild(r);});}" +
          "function add(){var v=d('n').value.trim();if(!v)return;L.push({t:v,d:d('d').value,k:0});d('n').value='';keep();}" +
          "d('a').onclick=add;d('n').onkeydown=function(e){if(e.key==='Enter')add();};" +
          "d('p').onclick=function(){var o=L.filter(function(x){return !x.k;});if(!o.length){lumina.toast('Nothing left to do.');return;}lumina.insert('Help me plan when to do these:\\n'+o.map(function(x){return '- '+x.t+(x.d?' (due '+x.d+')':'');}).join('\\n'));};" +
          "lumina.onUpdate(function(st){if(first){first=false;try{var v=JSON.parse(st.notes||'[]');if(Array.isArray(v))L=v;}catch(e){}draw();}});draw();</script>"
      }
    },
    {
      name: "exam-countdown", displayName: "Exam countdown", version: "1.0.0", author: "Lumina",
      description: "Counts the days to your exams, and asks Lumina for a plan that fits.",
      panel: {
        title: "Exam countdown",
        html: '<input id="n" placeholder="Exam or subject" maxlength="60"><div ' + BTN_ROW + '><input id="d" type="date" aria-label="Exam date" style="flex:1"><button id="a">Add</button></div><div id="l" style="margin-top:8px"></div>' +
          "<script>var d=function(i){return document.getElementById(i);},L=[],first=true;" +
          "function left(x){var p=x.split('-'),n=new Date();return Math.round((Date.UTC(+p[0],p[1]-1,+p[2])-Date.UTC(n.getFullYear(),n.getMonth(),n.getDate()))/864e5);}" +
          "function keep(){lumina.save(JSON.stringify(L).slice(0,18000));draw();}" +
          "function draw(){var b=d('l');b.textContent='';L.sort(function(x,y){return x.d.localeCompare(y.d);});L.forEach(function(x,i){var k=left(x.d),r=document.createElement('div');r.style.cssText='display:flex;gap:8px;align-items:center;padding:6px 0;border-bottom:1px solid var(--border)';" +
          "var c=document.createElement('strong');c.style.cssText='min-width:44px;font-size:20px;text-align:center';c.textContent=k<0?'\\u2713':k;var s=document.createElement('div');s.style.cssText='flex:1;overflow-wrap:anywhere';s.textContent=x.t;" +
          "var m=document.createElement('div');m.style.cssText='font-size:12px;color:var(--text-muted)';m.textContent=k<0?'Done':k===0?'Today':(k===1?'day left':'days left');s.appendChild(m);" +
          "var g=document.createElement('button');g.textContent='Plan';g.setAttribute('aria-label','Plan for '+x.t);g.onclick=function(){lumina.insert('My '+x.t+' exam is on '+x.d+', in '+k+' days. Ask me which topics it covers and how sure I feel in each, then make a day by day plan.');};" +
          "var q=document.createElement('button');q.textContent='\\u00d7';q.setAttribute('aria-label','Remove '+x.t);q.onclick=function(){L.splice(i,1);keep();};r.appendChild(c);r.appendChild(s);if(k>0)r.appendChild(g);r.appendChild(q);b.appendChild(r);});}" +
          "d('a').onclick=function(){var v=d('n').value.trim();if(!v||!d('d').value){lumina.toast('Type a name and pick a date.');return;}L.push({t:v,d:d('d').value});d('n').value='';keep();};" +
          "lumina.onUpdate(function(st){if(first){first=false;try{var v=JSON.parse(st.notes||'[]');if(Array.isArray(v))L=v.filter(function(x){return x&&/^\\d{4}-\\d\\d-\\d\\d$/.test(x.d);});}catch(e){}draw();}});draw();</script>"
      }
    },
    {
      name: "card-deck", displayName: "Card deck", version: "1.0.0", author: "Lumina",
      description: "Practise flashcards beside the chat. Cards you miss come back until you know them.",
      commands: {
        deck: { description: "Make cards you can paste into the deck", argumentHint: "[paste your notes]",
          content: "Make flashcards from this. Write one card per line as: question = answer. Use no numbering, no bullets and nothing before or after the cards, so I can paste them into my card deck. Keep each answer under 15 words.\n\n$ARGUMENTS" }
      },
      panel: {
        title: "Card deck",
        html: '<div id="v"><button id="c" style="width:100%;min-height:96px;white-space:normal;font-size:15px"></button><div ' + BTN_ROW + '><button id="no" style="flex:1">Again</button><button id="ok" style="flex:1">Got it</button></div><p id="s" style="color:var(--text-muted);margin:6px 0 0;font-size:12px"></p></div>' +
          '<details id="e" style="margin-top:8px"><summary>Cards</summary><textarea id="n" rows="7" placeholder="question = answer, one per line" style="margin-top:6px"></textarea></details>' +
          "<script>var d=function(i){return document.getElementById(i);},Q=[],all=0,back=false,t=0,first=true;" +
          "function load(){Q=d('n').value.split('\\n').map(function(x){var i=x.indexOf('=');return i>0?[x.slice(0,i).trim(),x.slice(i+1).trim()]:null;}).filter(function(x){return x&&x[0]&&x[1];});all=Q.length;for(var i=Q.length-1;i>0;i--){var j=Math.floor(Math.random()*(i+1)),y=Q[i];Q[i]=Q[j];Q[j]=y;}back=false;draw();}" +
          "function draw(){d('ok').disabled=d('no').disabled=!Q.length;d('c').textContent=Q.length?Q[0][back?1:0]:all?'All done. Tap to go again.':'Add cards below, or use /deck in the chat.';d('s').textContent=all?(all-Q.length)+' of '+all+' known':'';}" +
          "d('c').onclick=function(){if(Q.length){back=!back;draw();}else if(all)load();else d('e').open=true;};" +
          "d('ok').onclick=function(){Q.shift();back=false;draw();};d('no').onclick=function(){Q.push(Q.shift());back=false;draw();};" +
          "d('n').oninput=function(){clearTimeout(t);t=setTimeout(function(){lumina.save(d('n').value.slice(0,18000));load();},400);};" +
          "lumina.onUpdate(function(st){if(first){first=false;d('n').value=st.notes||'';load();}});draw();</script>"
      }
    },
    {
      name: "research-desk", displayName: "Research desk", version: "1.0.0", author: "Lumina",
      description: "Find papers, compare what they say and keep your sources straight, with OpenAlex, Consensus and Scite.",
      skills: [
        { name: "Paper reader", description: "Reads a paper and says how far to trust it",
          prompt: "Help the user read research papers. Say what the paper asked, how it was studied, what it found and how sure that is, in plain words. Give the size of the study and who paid for it when the text says so. Point out what the paper can't show, such as a cause when it only found a link. Keep what the authors claim apart from your own view. Never invent a paper, an author, a quote or a DOI, and say so when you can't find one." }
      ],
      commands: {
        papers: { description: "Find papers on a question", argumentHint: "[your question]",
          content: "Find research papers that answer this, using my connected services. Give up to eight, with title, authors, year, a link and one line on what each found. Say where they disagree. Don't list a paper you didn't find there.\n\n$ARGUMENTS" },
        compare: { description: "Compare what sources say", argumentHint: "[paste the sources or their main points]",
          content: "Compare these sources. Say what they agree on, where they differ and why that might be, and which one is stronger evidence. Use a short table, then one sentence I can use in my essay.\n\n$ARGUMENTS" },
        cite: { description: "Format my references", argumentHint: "[style, then your sources]",
          content: "Format these references in the style I name, or APA 7 if I don't. Mark anything that is missing with [missing] instead of guessing it, and put them in order.\n\n$ARGUMENTS" }
      },
      connectors: ["openalex", "consensus", "scite"]
    },
    {
      name: "video-studio", displayName: "Video studio", version: "1.0.0", author: "Lumina",
      description: "Turn long videos into clips with captions and covers, with Kapwing, Submagic and Descript.",
      skills: [
        { name: "Clip finder", description: "Picks the moments worth posting",
          prompt: "Help the user cut a long video into short ones. Read the transcript and pick the moments that make sense on their own, raise a question or surprise. For each give the start and end time, the first line, why it would hold someone and what to cut out. Rank them, and say plainly when a part isn't worth a clip. Never change what a person meant by cutting away the context, and keep it suitable for all ages." }
      ],
      commands: {
        clips: { description: "Find the best clips in a transcript", argumentHint: "[paste the transcript with times]",
          content: "Find the five best moments for clips of 20 to 60 seconds in this transcript. Give the start and end time, the opening line, a title and why each works. Best first.\n\n$ARGUMENTS" },
        shots: { description: "A shot list", argumentHint: "[the script or idea]",
          content: "Write a shot list for this video. For each shot give what we see, how close the camera is, what is said, text on screen and how long it lasts. Mark the shots I can film together.\n\n$ARGUMENTS" },
        chapters: { description: "Chapters and a description", argumentHint: "[paste the transcript with times]",
          content: "Write chapters with times, a title under 60 characters and a description of three sentences for this video. Use only what is in the transcript.\n\n$ARGUMENTS" }
      },
      connectors: ["kapwing", "submagic", "descript"]
    },
    {
      name: "language-desk", displayName: "Language desk", version: "1.0.0", author: "Lumina",
      description: "Practise a language with real talk, corrections and new words, with DeepL and Readwise.",
      commands: {
        talk: { description: "Practise a conversation", argumentHint: "[language, level and situation]",
          content: "Talk with me in the language I'm learning, in this situation. Keep to my level, write one or two sentences at a time and wait for my answer. After each answer correct at most two mistakes in one line, then carry on. After ten turns, list what I should practise.\n\n$ARGUMENTS" },
        fix: { description: "Correct my writing and say why", argumentHint: "[paste what you wrote]",
          content: "Correct what I wrote in the language I'm learning. Give the corrected version, then each change with the rule in one short line in my own language. Show one more natural way to say it.\n\n$ARGUMENTS" },
        words: { description: "Ten words for a topic", argumentHint: "[language and topic]",
          content: "Teach me ten useful words for this topic in the language I'm learning, each with how to say it, the meaning and one everyday sentence. Then test me on them one at a time.\n\n$ARGUMENTS" }
      },
      connectors: ["deepl", "readwise"]
    },
    {
      name: "roblox-kit", displayName: "Roblox kit", version: "1.0.0", author: "Lumina",
      description: "Commands for Roblox Studio: write a script, find a bug and check that players can't cheat.",
      commands: {
        script: { description: "Write a Luau script", argumentHint: "[what it should do]",
          content: "Write a Luau script for Roblox Studio that does this. Say which kind of script it is and exactly where to put it in the Explorer. Use task.wait, check for nil, and keep money, damage and saving on the server. Then tell me how to test it.\n\n$ARGUMENTS" },
        output: { description: "Explain an error from the Output window", argumentHint: "[paste the error and the script]",
          content: "Explain this error from the Roblox Studio Output window. Say which line causes it and why in plain words, give the fixed code, and tell me how to check that it works.\n\n$ARGUMENTS" },
        exploit: { description: "Find what cheaters could abuse", argumentHint: "[paste your scripts]",
          content: "Check these Roblox scripts of mine for things a cheater could abuse: RemoteEvents that trust the player, checks that only run on the client, missing limits and DataStore mistakes. Rank them and give the fixed server code for each.\n\n$ARGUMENTS" }
      }
    },
    {
      name: "midnight", displayName: "Midnight", version: "1.0.0", author: "Lumina",
      description: "An almost black theme with a soft violet accent.",
      theme: { base: "dark", accent: "#a78bfa", accent2: "#6366f1", vars: { "bg-app": "#08080c", "bg-primary": "#0e0e14", "bg-secondary": "#15151e" } }
    },
    {
      name: "sakura", displayName: "Sakura", version: "1.0.0", author: "Lumina",
      description: "A light pink theme, like spring blossom.",
      theme: { base: "light", accent: "#be185d", accent2: "#9d174d", vars: { "bg-app": "#fbeef3", "bg-primary": "#fff8fa", "bg-secondary": "#f8e6ed", "text-muted": "#6b5560" } }
    },
    {
      name: "mint", displayName: "Mint", version: "1.0.0", author: "Lumina",
      description: "A fresh light green theme.",
      theme: { base: "light", accent: "#047857", accent2: "#0e7490", vars: { "bg-app": "#e9f5ef", "bg-primary": "#f7fcf9", "bg-secondary": "#e0f0e7", "text-muted": "#4b5f56" } }
    }
  ];
})();
