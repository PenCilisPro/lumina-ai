/* Screenshot-only branch: seeds a demo conversation and theme from the URL.
   ?theme=light|lumina-dark  Not for main. */
(function(){
  try {
    var q=new URLSearchParams(location.search);
    const now = Date.now();
    const answer = `Here's a quick way to debounce a search box in plain JavaScript:
    
    \`\`\`js
    function debounce(fn, ms = 250) {
      let t;
      return (...args) => {
        clearTimeout(t);
        t = setTimeout(() => fn(...args), ms);
      };
    }
    \`\`\`
    
    | Delay | Feels | Use for |
    |---|---|---|
    | 100 ms | Instant | Filters |
    | 250 ms | Snappy | Search |
    | 500 ms | Calm | API calls |
    
    **Tip:** pair it with an \`AbortController\` so a slow request never overwrites a newer one.`;
    const conv = [
     { id: 'c1', title: 'Debounce a search input', updatedAt: now, messages: [
       { id:'m1', role:'user', content:'How do I debounce a search box in vanilla JS?', ts: now-60000 },
       { id:'m2', role:'assistant', content: answer, ts: now-50000, model:'comet' } ] },
     { id: 'c2', title: 'Plan a 3-day trip to Chiang Mai', updatedAt: now-3600e3, messages: [] },
     { id: 'c3', title: 'Summarise chapter 4 notes', updatedAt: now-86400e3, messages: [] },
     { id: 'c4', title: 'Fix a CSS grid overflow', updatedAt: now-3*86400e3, messages: [] },
     { id: 'c5', title: 'Thai football quiz ideas', updatedAt: now-4*86400e3, messages: [] },
    ];
    
    if (!localStorage.getItem("lumina.conversations.v1")) localStorage.setItem("lumina.conversations.v1", JSON.stringify(conv));
    var t=q.get("theme");
    if (t) localStorage.setItem("lumina.settings.v1", JSON.stringify({appearance:{theme:t}}));
  } catch(e){}
})();
