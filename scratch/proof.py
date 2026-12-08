import sys,os,json,subprocess,tempfile,time,urllib.request
sys.path.insert(0,'tests'); import run as R
chrome=R.find_browser(None); port=R.free_port()
srv=subprocess.Popen([sys.executable,'-m','http.server',str(port),'--bind','127.0.0.1','--directory',R.ROOT],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
base=f'http://127.0.0.1:{port}/'; cport=R.free_port()
proc=subprocess.Popen([chrome,'--headless=new','--disable-gpu','--no-first-run','--user-data-dir='+tempfile.mkdtemp(),f'--remote-debugging-port={cport}','about:blank'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
try:
    for _ in range(100):
        try: urllib.request.urlopen(f'http://127.0.0.1:{cport}/json/version',timeout=1).read();break
        except Exception: time.sleep(.2)
    s=R.Suite(base,chrome,False); s.chrome_port=cport; s.start_page(); s.set_viewport(390,844)
    # 1 rest clamp
    s.fresh(0); s.start_day(1)
    s.ev("localStorage.setItem('gymbuddy.rest',String(Date.now()+3*3600e3))"); s.page.reload(); s.sleep(.6)
    print('rest1 shown:',s.ev("(document.getElementById('rt')||{}).textContent||'none'"),'stored left s:',s.ev("Math.round((+localStorage.getItem('gymbuddy.rest')-Date.now())/1000)"))
    s.click('[data-a="rest+"]'); s.sleep(.3); print('after +15 left s:',s.ev("Math.round((+localStorage.getItem('gymbuddy.rest')-Date.now())/1000)"))
    s.ev("localStorage.setItem('gymbuddy.rest',String(Date.now()+60e3))"); s.page.reload(); s.sleep(.5); print('normal 60s shown:',s.ev("document.getElementById('rt').textContent"))
    # 2 backups
    s.fresh(0); s.ev("localStorage.setItem('gymbuddy.v1','{not json')")
    for _ in range(5): s.page.reload(); s.sleep(.4)
    print('unreadable keys (same raw):',s.ev("Object.keys(localStorage).filter(k=>k.includes('unreadable')).length"))
    for i in range(5):
        s.ev(f"localStorage.setItem('gymbuddy.v1','{{bad{i}');"); s.page.reload(); s.sleep(.4)
    print('unreadable keys (5 different):',s.ev("Object.keys(localStorage).filter(k=>k.includes('unreadable')).length"))
    # 3 pull merge
    s.fresh(0)
    s.ev("""localStorage.setItem('gymbuddy.v1',JSON.stringify({start:null,sessions:[],swims:[],seen:true,t:1000,notes:{},body:[{d:'2026-01-01',kg:60}]}))""")
    ex=s.ev("Object.keys(window.PROGRAM.ex)[0]"); ex2=s.ev("Object.keys(window.PROGRAM.ex)[1]")
    s.ev(f"localStorage.setItem('gymbuddy.v1',JSON.stringify({{start:null,sessions:[],swims:[],seen:true,t:1000,notes:{{'{ex}':'local note','{ex2}':'keep'}},body:[{{d:'2026-01-01',kg:60}}]}}))")
    s.page.call('Page.addScriptToEvaluateOnNewDocument',source="""const _f=window.fetch;window.fetch=function(u,o){u=String(u);if(u.includes('/rest/v1/snapshots')&&(!o||!o.method||o.method==='GET'))return Promise.resolve(new Response(JSON.stringify([{data:{sessions:[],swims:[],t:2000,start:null,notes:{%s:'remote note'}}}]),{status:200,headers:{'content-type':'application/json'}}));if(u.includes('supabase'))return Promise.reject(new Error('blocked'));return _f.apply(this,arguments)}""" % json.dumps(ex))
    s.page.reload(); s.sleep(1.2)
    st=s.ev("JSON.parse(localStorage.getItem('gymbuddy.v1'))"); print('after pull t:',st.get('t'),'notes:',st.get('notes'),'body:',st.get('body'))
    print('(case remote has none) ')
finally:
    proc.kill(); srv.kill()
