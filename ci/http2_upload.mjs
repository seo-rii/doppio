// An isolated HTTP/2 transport diagnostic. The ephemeral key and certificate
// stay in memory. Only this test browser trusts the key, and only the local
// server's exact origin is granted to its guest VM.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createSecureServer} from 'node:http2';
import {X509Certificate,createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright';
import {createAssetServer} from './java_compatibility_browser.mjs';
import {validateToolchains} from './run_java_compatibility.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const marker = JSON.parse(fs.readFileSync('build/java-compatibility-toolchains/toolchains.json'));
const lock = fs.readFileSync('ci/java_compatibility_toolchains.lock.json');
validateToolchains(marker,JSON.parse(lock),hash(lock),[21,25]);
const revision = () => execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const source = path.resolve('ci/library_probes/HttpUploadProbe.java');
const folder = fs.mkdtempSync(path.resolve('build/http2-upload-'));
const ledger = {commit:revision(),source:hash(fs.readFileSync(source)),rows:[]};
const save = () => fs.writeFileSync(path.join(folder,'results.json'),JSON.stringify(ledger,null,2)+'\n');
console.log(folder);

const pem = execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout','-',
  '-out','-','-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1'],
  {stdio:['ignore','pipe','ignore'],timeout:30000});
const cert = pem.subarray(pem.indexOf('-----BEGIN CERTIFICATE-----'));
const key = new X509Certificate(cert).publicKey.export({format:'der',type:'spki'});
const pin = createHash('sha256').update(key).digest('base64');
const assets = await createAssetServer({repoRoot:process.cwd(),runtimePath:'build/release/doppio.js'});
let active;
const server = createSecureServer({key:pem,cert,allowHTTP1:false},(req,res)=>{
  const run = active;
  if (!run || req.httpVersion!=='2.0') return res.writeHead(400).end();
  run.requests.push(req.method+' '+req.url);
  res.setHeader('Access-Control-Allow-Origin',assets.baseUrl);
  res.setHeader('Timing-Allow-Origin',assets.baseUrl);
  res.setHeader('Access-Control-Allow-Headers','content-type');
  res.setHeader('Access-Control-Allow-Methods','POST, GET, OPTIONS');
  if (req.method==='OPTIONS') return res.writeHead(204).end();
  if (req.method==='GET' && req.url==='/prime') return res.end('h2');
  if (req.method==='POST' && req.url==='/upload') {
    let text = '';
    req.on('data',chunk=>{
      text += chunk.toString();
      if (text.length>16) return req.destroy();
      run.received(text);
    });
    req.once('end',()=>{
      run.events.push('/upload '+text);
      res.end(text);
    });
  } else if (req.method==='GET' && req.url==='/prefix') {
    run.first.then(text=>{
      run.events.push('/prefix '+text);
      res.end(text);
    });
  } else res.writeHead(404).end();
});

async function launch({base,registered,origin}) {
  const BFS = window.BrowserFS;
  const load = (url,root)=>new Promise((resolve,reject)=>
    BFS.FileSystem.XmlHttpRequest.FromURL(url,(error,fs)=>error?reject(error):resolve(fs),root));
  const runtime = await load(base+'/runtime/listings.json',base+'/runtime/');
  const classes = await load(registered.listingUrl,registered.fileBaseUrl);
  const filesystem = new BFS.FileSystem.MountableFileSystem();
  BFS.initialize(filesystem);
  filesystem.mount('/sys',runtime);
  filesystem.mount('/classes',classes);
  filesystem.mount('/work',new BFS.FileSystem.InMemory());
  filesystem.mount('/tmp',new BFS.FileSystem.InMemory());
  const proc = BFS.BFSRequire('process');
  proc.initializeTTYs();
  proc.stdin.push(null);
  proc.chdir('/work');
  proc.env.LANG='C.UTF-8';
  proc.env.TZ='UTC';
  let delivery = Promise.resolve();
  for (const stream of ['stdout','stderr']) {
    proc[stream].on('data',data=>{
      delivery = delivery.then(()=>window.capture(stream,data.toString('utf8')));
    });
  }
  await new Promise(resolve=>proc.nextTick(resolve));
  const args = ['-Ddoppio.http.origin='+origin,'-cp','/classes',
    'classes.modern_test.HttpUploadProbe',origin,'chromium-h2'];
  return new Promise((resolve,reject)=>window.Doppio.VM.CLI(args,
    {doppioHomePath:'/sys',tmpDir:'/tmp'},code=>new Promise(r=>proc.nextTick(r))
      .then(()=>delivery).then(()=>resolve(code),reject)));
}

let browser;
try {
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });
  const origin = 'https://127.0.0.1:'+server.address().port;
  const executablePath = process.env.DOPPIO_CHROMIUM_EXECUTABLE || chromium.executablePath();
  browser = await chromium.launch({executablePath,headless:true,
    args:['--ignore-certificate-errors-spki-list='+pin]});
  ledger.browser = browser.version();
  for (const release of [21,25]) {
    const directory = path.join(folder,String(release));
    fs.mkdirSync(directory);
    const home = marker.toolchains.find(t=>t.feature===release).home;
    execFileSync(path.join(home,'bin/javac'),['--release',String(release),'-proc:none','-g','-d',directory,source],
      {cwd:directory,timeout:60000});
    const registered = assets.registerClasses(directory);
    const context = await browser.newContext({locale:'en-US',timezoneId:'UTC'});
    const page = await context.newPage();
    const row = {release,requests:[],events:[],errors:[],stdout:'',stderr:''};
    ledger.rows.push(row);
    let received;
    const first = new Promise(resolve=>{received=resolve;});
    active = {...row,first,received};
    let timer;
    try {
      page.on('pageerror',e=>row.errors.push(e.message));
      page.on('console',m=>{if (m.type()==='error') row.errors.push(m.text());});
      page.on('requestfailed',r=>row.errors.push(r.failure()?.errorText+' '+r.url()));
      await page.goto(assets.baseUrl);
      await page.exposeFunction('capture',(stream,text)=>{
        assert.ok(stream==='stdout' || stream==='stderr');
        assert.ok(row[stream].length+text.length<=1048576);
        row[stream]+=text;
      });
      row.status = await Promise.race([
        page.evaluate(launch,{base:assets.baseUrl,registered,origin}),
        new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('HTTP/2 upload timed out')),90000);})
      ]);
      row.protocols = await page.evaluate(origin=>performance.getEntriesByType('resource')
        .filter(e=>e.name.startsWith(origin+'/')).map(e=>[new URL(e.name).pathname,e.nextHopProtocol]),origin);
      console.log(release,row.status,row.stdout.trim(),row.events,row.protocols);
      assert.equal(row.status,0);
      assert.equal(row.stdout,'h2 streamed\n');
      assert.equal(row.stderr,'');
      assert.deepEqual(row.errors,[]);
      assert.deepEqual(row.events,['/prefix a','/upload abc']);
      assert.deepEqual([...row.requests].sort(),['GET /prefix','GET /prime','OPTIONS /upload','POST /upload']);
      assert.ok(row.protocols.some(([url,p])=>url==='/upload' && p==='h2'));
    } finally {
      clearTimeout(timer);
      active = null;
      save();
      assets.unregisterClasses(registered.id);
      await context.close();
    }
  }
  assert.equal(ledger.commit,revision());
  assert.equal(ledger.source,hash(fs.readFileSync(source)));
  ledger.integrity = assets.verifyIntegrity();
  save();
} finally {
  if (browser) await browser.close();
  server.close();
  await assets.close();
}
