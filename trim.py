import sys,re
p=sys.argv[1]; s=open(p).read()
i=s.index('            ("en-US", "en-US", [], .dictation)'); j=s.index('        ]\n',i)
s=s[:i]+'            ("en-US+search", "en-US", [], .search),\n'+s[j:]
s=s.replace("        await newer(files.map { dir.appendingPathComponent($0) })\n","")
open(p,"w").write(s)
