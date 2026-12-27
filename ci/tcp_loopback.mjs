// Linux-only. Both endpoints are opened by this test on IPv4 loopback.
// The second endpoint records any connection escaping the VM startup grant.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {runCommand,runtimeSnapshot,validateToolchains} from './run_java_compatibility.mjs';

assert.equal(process.platform,'linux');
const root=process.cwd();
const runner=path.resolve('build/release-cli/console/runner.js');
const source=path.resolve('ci/library_probes/TcpLoopbackProbe.java');
const hash=data=>createHash('sha256').update(data).digest('hex');
const marker=JSON.parse(fs.readFileSync('build/java-compatibility-toolchains/toolchains.json'));
const lock=fs.readFileSync('ci/java_compatibility_toolchains.lock.json');
validateToolchains(marker,JSON.parse(lock),hash(lock),[21,25]);
const revision=()=>execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const folder=fs.mkdtempSync(path.resolve('build/tcp-loopback-'));
const ledger={commit:revision(),runtime:runtimeSnapshot(root,runner),source:hash(fs.readFileSync(source)),rows:[]};
const save=()=>fs.writeFileSync(path.join(folder,'results.json'),JSON.stringify(ledger,null,2)+'\n');
console.log(folder);
execFileSync(process.execPath,['--test','ci/socket_host_test.cjs'],{cwd:root,stdio:'inherit',timeout:30000});

const sockets=new Set();
let denied=0;
let events;
const other=net.createServer(socket=>{denied++;socket.destroy();});
const server=net.createServer({allowHalfOpen:true},socket=>{
  const log=events;
  sockets.add(socket);
  let command='', data=Buffer.alloc(0);
  socket.on('data',chunk=>{
    if (!command) command=String.fromCharCode(chunk[0]);
    if (chunk.length+data.length>32768) return socket.destroy();
    data=Buffer.concat([data,chunk]);
    if (command!=='E') socket.write(chunk);
  });
  socket.on('end',()=>{
    if (command==='E') socket.end(data);
    else socket.end();
  });
  socket.on('error',error=>{
    if (error.code!=='ECONNRESET') log.push(error.code);
  });
  socket.on('close',()=>{
    sockets.delete(socket);
    log.push(command+' closed '+data.length);
  });
});

async function listen(server) {
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });
  return String(server.address().port);
}

try {
  const port=await listen(server), blocked=await listen(other);
  for (const release of [21,25]) {
    const directory=path.join(folder,String(release));
    fs.mkdirSync(directory);
    const home=marker.toolchains.find(t=>t.feature===release).home;
    execFileSync(path.join(home,'bin/javac'),['--release',String(release),'-proc:none','-g','-d',directory,source],
      {cwd:directory,timeout:60000});
    const driverHash=()=>hash(fs.readFileSync(path.join(directory,'classes/modern_test/TcpLoopbackProbe.class')));
    const driver=driverHash();
    for (const host of ['native','node','disabled']) {
      events=[];
      const grant=host==='node'?['-Ddoppio.tcp.loopback=127.0.0.1:'+port]:[];
      const result=await runCommand(host==='native'?path.join(home,'bin/java'):process.execPath,[
        ...(host==='native'?['-Xverify:all','-XX:-UsePerfData']:['--no-deprecation',runner,...grant]),
        '-cp',directory,'classes.modern_test.TcpLoopbackProbe',port,blocked,host],{cwd:directory,timeoutMs:90000});
      for (let i=0;i<100 && sockets.size;i++) await delay(25);
      ledger.rows.push({release,host,driver,result,events:[...events],denied});
      save();
      console.log(release,host,result.exitCode,result.stdout.trim(),result.stderr.slice(0,550),events);
      assert.equal(driverHash(),driver);
      assert.equal(result.exitCode,0);
      assert.equal(result.stdout,host==='disabled'?'TCP disabled\n':'TCP | timeout | binary | EOF | close | halt\n');
      assert.equal(result.stderr,'');
      assert.ok(!result.error && !result.timedOut && !result.outputLimitExceeded);
      assert.equal(denied,0);
      assert.equal(sockets.size,0);
      assert.deepEqual([...events].sort(),host==='disabled'?[]:['C closed 1','E closed 32768','H closed 1','I closed 1']);
    }
  }
  assert.equal(ledger.rows.length,6);
  assert.equal(ledger.source,hash(fs.readFileSync(source)));
  assert.equal(ledger.commit,revision());
  assert.deepEqual(ledger.runtime,runtimeSnapshot(root,runner));
  save();
} finally {
  for (const socket of sockets) socket.destroy();
  server.close();
  other.close();
}
