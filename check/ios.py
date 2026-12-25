import json,time,base64,urllib.request,sys
def call(m,p,b=None):
  r=urllib.request.Request("http://127.0.0.1:4777"+p,method=m,data=json.dumps(b).encode() if b is not None else None,headers={"Content-Type":"application/json"}); return json.load(urllib.request.urlopen(r,timeout=300))["value"]
s=call("POST","/session",{"capabilities":{"alwaysMatch":{"browserName":"safari","platformName":"iOS","safari:useSimulator":True,"safari:deviceType":"iPhone"}}})["sessionId"]; S="/session/"+s
run=lambda j:call("POST",S+"/execute/sync",{"script":j,"args":[]}); out=[]
def shot(n): open("shots/"+n+".png","wb").write(base64.b64decode(call("GET",S+"/screenshot")))
for n,u in (("ios-en","landing.html"),("ios-th","th.html")):
  call("POST",S+"/url",{"url":"http://127.0.0.1:8822/"+u}); time.sleep(4); shot(n+"-top"); out.append(n+" "+json.dumps(run("return [innerWidth,innerHeight,document.getElementById('sky').clientHeight,navigator.userAgent]")))
  for i in range(4):
    run("document.querySelectorAll('[data-beat]')[%d].click()"%i); time.sleep(3)
    if i==1: run("document.querySelector('#beat-1 .study-opt').click()"); time.sleep(1)
    if i==2: run("document.querySelector('#beat-2 .flip').click()"); time.sleep(1)
    out.append(n+" beat %d "%i+json.dumps(run("return [[].findIndex.call(document.querySelectorAll('.beat'),function(b){return b.classList.contains('is-now')}),Math.round(document.getElementById('sky').getBoundingClientRect().top),document.documentElement.scrollWidth-innerWidth]"))); shot(n+"-%d"%i)
call("DELETE",S); open("shots/ios.txt","w").write("\n".join(out)); print("\n".join(out))
