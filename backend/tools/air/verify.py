from pathlib import Path
import os,shutil,subprocess,tempfile,signal,socket,time,json,urllib.request,sys
root=Path(__file__).resolve().parents[2]
base=Path(sys.argv[1]) if len(sys.argv)>1 else root/'.air/verify'
base.mkdir(parents=True,exist_ok=True)
out=Path(tempfile.mkdtemp(prefix='verify-',dir=base))
(out/'fake-home').mkdir()
version=next(line.split('=',1)[1] for line in (root/'tools/air/dev.sh').read_text().splitlines() if line.startswith('version='))
tool=Path(os.environ.get('AIR_BIN',str(root/f'.air/tools/{version}/air')))
if not tool.is_file():
 raise SystemExit(f'Air {version} missing. From backend/: mkdir -p .air/tools/{version}; GOBIN="$PWD/.air/tools/{version}" go install github.com/air-verse/air@{version}')
print('Evidence:',out,flush=True)
fixture=Path(tempfile.mkdtemp(prefix='fixture-',dir=out))
(fixture/'tools').mkdir();shutil.copytree(root/'tools/air',fixture/'tools/air')
(fixture/f'.air/tools/{version}').mkdir(parents=True)
shutil.copy2(tool,fixture/f'.air/tools/{version}/air')
(fixture/'go.mod').write_text('module fixture\n\ngo 1.27.5\n\nrequire gopkg.in/yaml.v3 v3.0.1\n')
(fixture/'go.sum').write_text('\n'.join(x for x in (root/'go.sum').read_text().splitlines() if x.startswith('gopkg.in/yaml.v3 v3.0.1'))+'\n')
(fixture/'pkg/marker').mkdir(parents=True);(fixture/'pkg/marker/marker.go').write_text('package marker\nconst Text = "shared-a"\n')
(fixture/'api').mkdir();(fixture/'services/other/internal').mkdir(parents=True)
(fixture/'services/other/internal/other.go').write_text('package internal\nconst Other = "a"\n')
svc=fixture/'services/product';cmd=svc/'cmd/server';cmd.mkdir(parents=True)
(svc/'configs').mkdir();(svc/'tmp').mkdir()
port_sock=socket.socket();port_sock.bind(('127.0.0.1',0));port=port_sock.getsockname()[1];port_sock.close()
(svc/'configs/dev.yml').write_text(f'server:\n  addr: "127.0.0.1:{port}"\n')
(svc/'Makefile').write_text('DEV_SERVICE_NAME := product-service\nAIR_SOURCE_CONFIG ?= configs/source.dev.yaml\ninclude ../../tools/air/service.mk\n')
(cmd/'query.sql').write_text('select-one');(cmd/'page.tmpl').write_text('template-one')
main='''package main
import (
 _ "embed"
 "fmt"
 "net/http"
 "os"
 "os/signal"
 "context"
 "syscall"
 "fixture/pkg/marker"
 "gopkg.in/yaml.v3"
)
//go:embed query.sql
var sql string
//go:embed page.tmpl
var tmpl string
const version="code-a"
func main(){
 var cfg struct {Server struct {Addr string `yaml:"addr"`}`yaml:"server"`}
 b,e:=os.ReadFile(os.Getenv("CONFIG_FILE"));if e!=nil{panic(e)}
 if e=yaml.Unmarshal(b,&cfg);e!=nil{panic(e)}
 srv:=&http.Server{Addr:cfg.Server.Addr,Handler:http.HandlerFunc(func(w http.ResponseWriter,r *http.Request){fmt.Fprintf(w,"%d|%s|%s|%s|%s|%s",os.Getpid(),version,sql,tmpl,marker.Text,os.Getenv("SERVICE_NAME"))})}
 ch:=make(chan os.Signal,1);signal.Notify(ch,syscall.SIGINT,syscall.SIGTERM)
 go func(){<-ch;srv.Shutdown(context.Background())}()
 if e=srv.ListenAndServe();e!=nil&&e!=http.ErrServerClosed{panic(e)}
}
'''
(cmd/'main.go').write_text(main)
env={k:os.environ[k] for k in ['PATH','LANG','LC_ALL','SHELL'] if k in os.environ}
# Keep Go's existing caches but make HOME and dependencies synthetic/offline.
for name in ['GOCACHE','GOMODCACHE','GOPATH']:
 env[name]=subprocess.check_output(['go','env',name],text=True).strip()
env.update(HOME=str(out/'fake-home'),GOPROXY='off',GOSUMDB='off',GOTOOLCHAIN='local',GOMAXPROCS='4',GOFLAGS='-p=2')
for key in ['CONFIG_SOURCE_FILE','CONFIG_SOURCE','CONFIG_FILE','CONSUL_HTTP_TOKEN','OTEL_EXPORTER_OTLP_HEADERS','AIR_CONFIG','AIR_MODE','AIR_LISTEN_ADDR','AIR_SOURCE_CONFIG']:
 env.pop(key,None)
log=out/'fixture-air.log';results=[]
opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
def request():
 try:return opener.open(f'http://127.0.0.1:{port}',timeout=.3).read().decode()
 except Exception:return None
def wait_for(substr,oldpid=None,timeout=40):
 end=time.monotonic()+timeout
 while time.monotonic()<end:
  s=request()
  if s and substr in s and (oldpid is None or s.split('|')[0]!=oldpid):return s
  time.sleep(.05)
 raise AssertionError(f'not ready: {substr}, log tail: '+log.read_text()[-3000:])
def record(label,old=None,change=None,expect=None):
 start=time.monotonic()
 if change:change()
 r=wait_for(expect,old)
 results.append({'case':label,'response':r,'seconds':round(time.monotonic()-start,3)})
 return r.split('|')[0]
with log.open('w') as stream:
 p=subprocess.Popen(['make','air'],cwd=svc,env=env,stdout=stream,stderr=subprocess.STDOUT,start_new_session=True)
 try:
  pid=record('cold first actual HTTP',expect='code-a|select-one|template-one|shared-a|product-service')
  # Duplicate service does not start another Air or touch the original port.
  q=subprocess.run(['make','air'],cwd=svc,env=env,capture_output=True,text=True,timeout=10)
  assert q.returncode!=0 and 'already locked' in q.stderr+q.stdout,(q.returncode,q.stdout,q.stderr)
  assert request().split('|')[0]==pid
  results.append({'case':'same-service lock','exit':q.returncode,'pid_unchanged':True})
  pid=record('Go source change',pid,lambda:(cmd/'main.go').write_text(main.replace('code-a','code-b')),'code-b|select-one|template-one')
  pid=record('SQL embed change',pid,lambda:(cmd/'query.sql').write_text('select-two'),'code-b|select-two|template-one')
  pid=record('template embed change',pid,lambda:(cmd/'page.tmpl').write_text('template-two'),'code-b|select-two|template-two')
  pid=record('shared package change',pid,lambda:(fixture/'pkg/marker/marker.go').write_text('package marker\nconst Text="shared-b"\n'),'shared-b')
  (fixture/'services/other/internal/other.go').write_text('package internal\nconst Other="b"\n')
  (svc/'tmp/ignored.go').write_text('syntax error should be ignored')
  (cmd/'ignored_test.go').write_text('package main\nconst ignoredTest = true\n')
  time.sleep(1.3);assert request().split('|')[0]==pid
  results.append({'case':'unrelated service/tmp/test excluded','pid_unchanged':True,'seconds':1.3})
  (cmd/'main.go').write_text('package main\nthis is not legal Go\n')
  end=time.monotonic()+15
  while time.monotonic()<end and request() is not None:time.sleep(.05)
  assert request() is None,'old app stayed live after failed build'
  results.append({'case':'compile failure stops stale process','http_unavailable':True})
  pid=record('recovery after compile failure',pid,lambda:(cmd/'main.go').write_text(main.replace('code-a','code-c')),'code-c|select-two|template-two|shared-b')
  start=time.monotonic();os.killpg(p.pid,signal.SIGINT);p.wait(timeout=15)
  assert request() is None and not (fixture/'.air/locks/product').exists() and not list((fixture/'.air/run').iterdir()),(request(),p.returncode)
  try:os.kill(int(pid),0)
  except ProcessLookupError:pass
  else:raise AssertionError('last Go server PID survived Ctrl+C')
  results.append({'case':'Ctrl+C cleanup','seconds':round(time.monotonic()-start,3),'returncode':p.returncode,'port_released':True,'pid_reaped':True,'lock_and_session_clean':True})
 finally:
  if p.poll() is None:
   os.killpg(p.pid,signal.SIGTERM)
   try:p.wait(timeout=15)
   except subprocess.TimeoutExpired:os.killpg(p.pid,signal.SIGKILL);p.wait()
  (out/'fixture-results.json').write_text(json.dumps({'fixture':str(fixture),'port':port,'checks':results},indent=2))
# Actual occupied port is refused instead of terminating another process.
with socket.socket() as busy:
 busy.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1);busy.bind(('127.0.0.1',port));busy.listen()
 q=subprocess.run(['make','air'],cwd=svc,env=env,capture_output=True,text=True,timeout=45)
 assert q.returncode!=0 and 'port conflict' in q.stderr+q.stdout,(q.returncode,q.stdout,q.stderr)
 assert not (fixture/'.air/locks/product').exists() and not list((fixture/'.air/run').iterdir())
 results.append({'case':'occupied actual port refused','exit':q.returncode,'lock_and_session_clean':True})
(out/'fixture-results.json').write_text(json.dumps({'fixture':str(fixture),'port':port,'checks':results},indent=2))
print(json.dumps(results,indent=2))
