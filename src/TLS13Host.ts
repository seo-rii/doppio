import type {Socket} from 'net';
import type * as JVMTypes from '../includes/JVMTypes';
import type {JVMThread} from './threading';
import {LoopbackGrant, parseLoopbackGrant} from './LoopbackAddress';
import {initString} from './util';

type Identity = {cert: Buffer; key: Buffer; chain: string};
type Profile = {
  connect?: LoopbackGrant;
  listen?: LoopbackGrant;
  ca?: Buffer;
  client?: Identity;
  server?: Identity;
  requireClientAuth: boolean;
};
const profiles = new WeakMap<object, Profile>();
const marked = new WeakMap<object,object>();
const native = (name: string) => (<any>process).getBuiltinModule('node:' + name);

/** Read the host-selected material once, before any guest code runs. The
 * path, PEM keys, and certificate store are never Java system properties. */
export function configureTLS13(vm: object, properties: {[key: string]: string}): {[key: string]: string} {
  const option = 'doppio.tls13.profile';
  if (!properties || properties[option] === undefined) return properties;
  const proc = typeof process !== 'undefined' && <any>process;
  if (typeof window !== 'undefined' || typeof self !== 'undefined' || !proc || proc.platform !== 'linux' ||
      !proc.versions?.node || typeof proc.getBuiltinModule !== 'function' ||
      properties['doppio.tcp.guest'] !== undefined) {
    throw new TypeError('TLS 1.3 profiles require Linux Node without isolated TCP');
  }
  try {
    const read = (file: string): Buffer => {
      if (typeof file !== 'string' || !native('path').isAbsolute(file)) throw new Error();
      return native('fs').readFileSync(file);
    };
    const data = JSON.parse(read(properties[option]).toString('utf8'));
    // OpenSSL can accept a CA buffer with no usable certificates. Validate
    // each PEM block at startup and retain the complete public identity
    // chain separately because TLSSocket.getCertificate() returns a leaf.
    const certificates = (pem: Buffer): string => {
      const text = pem.toString('utf8');
      const blocks = text.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
      if (!blocks || blocks.length !== (text.match(/-----BEGIN CERTIFICATE-----/g) || []).length) throw new Error();
      const X509 = native('crypto').X509Certificate;
      return blocks.map(block => new X509(block).raw.toString('base64')).join('\n');
    };
    const identity = (files: {cert: string; key: string}): Identity => {
      const cert = read(files.cert);
      return {cert,key:read(files.key),chain:certificates(cert)};
    };
    const profile: Profile = {requireClientAuth:data.requireClientAuth === true};
    if (Object.keys(data).some(key=>['connect','listen','ca','client','server','requireClientAuth'].indexOf(key) < 0) ||
        (data.requireClientAuth !== undefined && typeof data.requireClientAuth !== 'boolean')) throw new Error();
    if (data.ca !== undefined) {
      profile.ca = read(data.ca);
      certificates(profile.ca);
    }
    if (data.connect !== undefined) {
      if (typeof data.connect !== 'string') throw new Error();
      profile.connect = parseLoopbackGrant(data.connect);
      if (!profile.connect) throw new Error();
      if (data.client !== undefined) profile.client = identity(data.client);
    }
    if (data.listen !== undefined) {
      if (typeof data.listen !== 'string') throw new Error();
      profile.listen = parseLoopbackGrant(data.listen,true);
      if (!profile.listen) throw new Error();
      profile.server = identity(data.server);
    }
    if ((!profile.connect && !profile.listen) || (data.client && !profile.connect) ||
        (!profile.listen && (data.server || profile.requireClientAuth))) throw new Error();
    // Fail closed on an invalid identity, including a key/certificate mismatch.
    for (const entry of [profile.client,profile.server]) {
      if (entry) native('tls').createSecureContext({...entry,minVersion:'TLSv1.3',maxVersion:'TLSv1.3'});
    }
    profiles.set(vm,profile);
  } catch (error) {
    throw new TypeError('Invalid host TLS 1.3 profile');
  }
  const visible = {...properties};
  delete visible[option];
  return visible;
}

// The Java cache holds only opaque object identities. The authenticated
// metadata and single-use ticket stay in the host and are scoped to the
// startup profile (one client endpoint) that authenticated the connection.
type ClientTicket = {
  profile: Profile; peer: any; cipher: string; local: string; session: Buffer; issued: number;
};
const incoming = new WeakMap<object,ClientTicket[]>();
const tickets = new WeakMap<object,ClientTicket>();
const newId = () => native('crypto').randomBytes(32).toString('base64');

function claim(profile: Profile, handle: object, ciphers: string[]): ClientTicket {
  const ticket = tickets.get(handle);
  if (!ticket || ticket.profile !== profile) return;
  tickets.delete(handle);
  const now = Date.now();
  if (ciphers.indexOf(ticket.cipher) < 0 || now - ticket.issued >= 7 * 86400000) return;
  // A resumed connection can omit the certificate chain. Only reuse a
  // previously verified chain under the same trust settings while valid.
  const seen = new Set();
  for (let cert = ticket.peer; cert && !seen.has(cert); cert = cert.issuerCertificate) {
    if (!(Date.parse(cert.valid_from) <= now && now <= Date.parse(cert.valid_to))) return;
    seen.add(cert);
  }
  return ticket;
}

export class TLS13Settings {
  public static 'ticket0(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/String;'(
      thread: JVMThread, socket: object, handle: object): JVMTypes.java_lang_String {
    const queue = incoming.get(socket);
    if (!queue?.length || !handle || queue[0].profile !== profiles.get(thread.getJVM())) return null;
    tickets.set(handle,queue.shift());
    return initString(thread.getBsCl(),newId());
  }

  public static 'enabled0()Z'(thread: JVMThread): boolean {
    return profiles.has(thread.getJVM());
  }

  public static 'mark0(Ljava/lang/Object;)V'(thread: JVMThread, view: object): void {
    if (!profiles.has(thread.getJVM())) return thread.throwNewException('Ljava/net/SocketException;', 'TLS 1.3 unavailable');
    marked.set(view,thread.getJVM());
  }

  public static 'requireClientAuth0()Z'(thread: JVMThread): boolean {
    return profiles.get(thread.getJVM())?.requireClientAuth || false;
  }
}

export function tls13Profile(vm: object, view: object): Profile {
  return marked.get(view) === vm ? profiles.get(vm) : undefined;
}

export type TLS13Transport = {profile: Profile; server: boolean; verified: boolean; cancel?: () => void};
type Strings = JVMTypes.JVMArray<JVMTypes.java_lang_String>;
type View = {[name:string]: any};

/** Accept certificates through the host verifier. No private key, session
 * ticket, traffic secret or native socket handle crosses into the VM. */
function chain(leaf: any): string {
  const parts: string[] = [];
  while (leaf?.raw) {
    const current = leaf.raw.toString('base64');
    if (parts.indexOf(current) >= 0) break;
    parts.push(current);
    leaf = leaf.issuerCertificate;
  }
  return parts.join('\n');
}

export function handshakeTLS13(thread: JVMThread, view: View, state: TLS13Transport, address: string,
    raw: Socket, cipherNames: Strings, alpn: Strings, need: boolean, create: boolean, handle: object,
    finish: (secure?: Socket) => void): void {
  const tls = native('tls');
  const {profile,server} = state;
  const requirePeer = !server || need || profile.requireClientAuth;
  const ciphers = cipherNames.array.map(name=>name.toString());
  const protocols = alpn.array.map(name=>name.toString());
  if (!ciphers.length || ciphers.some(name=>['TLS_AES_128_GCM_SHA256','TLS_AES_256_GCM_SHA384',
      'TLS_CHACHA20_POLY1305_SHA256'].indexOf(name) < 0) || protocols.some(name=>!/^[!-~]{1,255}$/.test(name))) {
    finish();
    return;
  }
  const offered = !server && handle ? claim(profile,handle,ciphers) : undefined;
  if (!create && !offered) return finish();
  const identity = server ? profile.server : profile.client;
  const options: any = {
    ...(identity ? {cert:identity.cert,key:identity.key} : {}),
    minVersion:'TLSv1.3',maxVersion:'TLSv1.3',ciphers:ciphers.join(':'),
    rejectUnauthorized:true,allowHalfOpen:true
  };
  if (profile.ca) options.ca = profile.ca;
  if (protocols.length) options.ALPNProtocols = protocols;
  let done = false;
  state.cancel = () => { done = true; };
  const fail = (error?: {code?: string}) => {
    if (done) return;
    done = true;
    state.cancel = null;
    // Report only the failure category. Native diagnostics may include
    // certificate details or host paths that do not belong in the VM.
    if (error && /^(ERR_TLS_CERT_|UNABLE_TO_(VERIFY_|GET_ISSUER_CERT)|CERT_|SELF_SIGNED_|DEPTH_ZERO_)/.test(error.code)) {
      view['javax/net/ssl/DoppioTLS13Socket/certificateRejected'] = 1;
    }
    finish();
  };
  const checked = (socket: any) => {
    if (done) return socket.destroy();
    try {
      const resumed = socket.isSessionReused();
      const supplied = socket.getPeerCertificate(true);
      // OpenSSL can report no peer chain on the resumed client socket.
      // Never substitute cached metadata on a fresh handshake.
      if ((resumed && (!offered || (supplied?.raw && !supplied.raw.equals(offered.peer.raw)))) ||
          (!resumed && !create)) {
        socket.destroy();
        return fail();
      }
      const peer = resumed ? offered.peer : supplied;
      const cipher = socket.getCipher().standardName;
      const application = socket.alpnProtocol || '';
      const mismatch = !server && peer?.raw && tls.checkServerIdentity(address,peer);
      if (socket.getProtocol() !== 'TLSv1.3' || ciphers.indexOf(cipher) < 0 ||
          (application && protocols.indexOf(application) < 0) ||
          (requirePeer && (!socket.authorized || !peer?.raw)) ||
          mismatch) {
        socket.destroy();
        return fail(mismatch || undefined);
      }
      const put = (name: string, value: string) => {
        view['javax/net/ssl/DoppioTLS13Socket/' + name] = initString(thread.getBsCl(),value);
      };
      put('cipher',cipher);
      put('application',application);
      put('remoteChain',requirePeer ? chain(peer) : '');
      // Node reports the configured client certificate even when it was not requested.
      // In TLS 1.3 a client learns the peer's signature schemes from CertificateRequest.
      const selected = server || socket.getSharedSigalgs().length > 0;
      const local = resumed ? offered.local : selected && identity && socket.getCertificate()?.raw ? identity.chain : '';
      put('localChain',local);
      put('identifier',newId());
      view['javax/net/ssl/DoppioTLS13Socket/sessionReused'] = resumed ? 1 : 0;
      if (!server) {
        const queue: ClientTicket[] = [];
        incoming.set(view,queue);
        // TLS 1.3 issues tickets after secureConnect. Bound unread tickets
        // independently of the configurable Java session cache.
        socket.on('session',(session: Buffer) => {
          if (queue.length < 10) queue.push({profile,peer,cipher,local,session,issued:Date.now()});
        });
      }
    } catch (error) {
      socket.destroy();
      return fail();
    }
    done = true;
    state.cancel = null;
    finish(socket);
  };
  try {
    if (server) {
      // Use a real tls.Server to authenticate the accepted stream. No data
      // reaches a guest read until Node emits secureConnection.
      const verifier = tls.createServer({...options,requestCert:requirePeer},checked);
      verifier.on('tlsClientError',fail);
      verifier.on('error',fail);
      verifier.emit('connection',raw);
    } else {
      if (offered) options.session = offered.session;
      const socket = tls.connect({...options,host:address,socket:raw},()=>checked(socket));
      socket.on('error',fail);
      socket.once('close',fail);
    }
  } catch (error) {
    fail();
  }
}
