/*
 * Optional Linux JNI transport. Build against the embedding host's jni.h
 * and libffi. The launcher supplies one trusted library path. No library
 * path, machine pointer or calling convention comes from a guest property.
 */
#define _GNU_SOURCE
#include <jni.h>
#include <ffi.h>
#include <dlfcn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <errno.h>
#include <string.h>
#include <limits.h>
#include <pthread.h>

#define LIMIT (32u * 1024 * 1024)
#define ID(x) ((uint32_t)(uintptr_t)(x))
#define REF(x) ((jobject)(uintptr_t)(x))
#define EXPORT static JNICALL
_Static_assert(sizeof(void*) == 8 && sizeof(jvalue) == 8, "JNI bridge requires a 64-bit ABI");
#if __BYTE_ORDER__ != __ORDER_LITTLE_ENDIAN__
#error Linux JNI bridge requires little endian
#endif

/* The two control pipes are independent of the library's standard streams.
 * A round trip carries a name, four words and an optional byte sequence.
 * Object references are opaque Doppio handles, never guest addresses. */
/* The JavaVM handle starts each instance. Threads attached to a binding
 * have separate JNIEnv addresses, control streams and local frames. */
struct bridge_state {
  JavaVM handle;
  jint version;
  pthread_t owner;
  void *library;
  pthread_mutex_t lock;
  jmethodID methods;
  struct registered *registered_methods;
#ifdef DOPPIO_NODE
  napi_threadsafe_function sockets;
  char *path;
  int start_fd;
  int foreign;
  int closing;
#endif
};
static _Thread_local struct bridge_state *bridge;
static _Thread_local JNIEnv environment;
#ifdef DOPPIO_NODE
static _Thread_local int channel=-1;
static _Thread_local int call_depth;
static void disconnect(void);
static _Noreturn void stop_transport(int reason) {
  (void)reason;
  disconnect();
  pthread_exit(NULL);
}
#else
#define stop_transport _exit
#endif
static void invoke(unsigned char *, size_t);

static void transfer(int fd, void *bytes, size_t length) {
  while (length) {
#ifdef DOPPIO_NODE
    ssize_t n = fd == 3 ? read(channel,bytes,length) : send(channel,bytes,length,MSG_NOSIGNAL);
#else
    ssize_t n = fd == 3 ? read(fd,bytes,length) : write(fd,bytes,length);
#endif
    if (n < 0 && errno == EINTR) continue;
    if (n <= 0) stop_transport(0);
    bytes = (char *)bytes + n;
    length -= (size_t)n;
  }
}
static unsigned char *receive(size_t *len) {
  uint32_t n;
  transfer(3,&n,4);
  if (!n || n > LIMIT) stop_transport(71);
  unsigned char *msg = calloc(1,(size_t)n+9);
  if (!msg) stop_transport(72);
  transfer(3,msg,n);
  *len = n;
  return msg;
}
static void send_request(const char *op, uint32_t a, uint32_t b, uint32_t c, uint32_t d,
                         const void *data, size_t length) {
  struct { uint32_t size,a,b,c,d; char op[20]; } head = {length,a,b,c,d,{0}};
  if (length > LIMIT || strlen(op) >= sizeof head.op || !bridge) stop_transport(73);
  strcpy(head.op,op);
  transfer(4,&head,sizeof head);
  if (length) transfer(4,(void *)data,length);
}
static unsigned char *request(const char *op, uint32_t a, uint32_t b, uint32_t c, uint32_t d,
                              const void *data, size_t len, size_t *result_len) {
  send_request(op,a,b,c,d,data,len);
  for (;;) {
    size_t n;
    unsigned char *reply = receive(&n);
    if (*reply == 'C') {
      /* A Java callback can invoke another native on the same thread. */
      invoke(reply+1,n-1);
      free(reply);
      continue;
    }
    if (*reply != '=' && *reply != '!') stop_transport(74);
    if (*reply == '!') { free(reply); return NULL; }
    memmove(reply,reply+1,--n);
    reply[n]=0;
    if (result_len) *result_len=n;
    return reply;
  }
}
static jvalue number(const char *op, uint32_t a, uint32_t b, uint32_t c, uint32_t d, const void *data, size_t len) {
  jvalue value={.j=0};
  size_t size=0;
  unsigned char *reply=request(op,a,b,c,d,data,len,&size);
  if (reply) {
    memcpy(&value,reply,size<sizeof value ? size : sizeof value);
    free(reply);
  }
  return value;
}
#define ASK(op,a,b) number(op,ID(a),ID(b),0,0,NULL,0)
#define COPY_FLAG if (is_copy) *is_copy=JNI_TRUE

static int supported(jint v) {
  return v==JNI_VERSION_1_1 || v==JNI_VERSION_1_2 || v==JNI_VERSION_1_4 || v==JNI_VERSION_1_6 ||
    v==JNI_VERSION_1_8 || v==JNI_VERSION_9 || v==JNI_VERSION_10 ||
    (v<=bridge->version && (v==(19<<16) || v==(20<<16) || v==(21<<16) || v==(24<<16)));
}
EXPORT jint get_env(JavaVM *v, void **out, jint requested) {
  *out=NULL;
  if (!bridge || v!=&bridge->handle) return JNI_EDETACHED;
  if (!supported(requested)) return JNI_EVERSION;
  *out=&environment;
  return JNI_OK;
}
#ifdef DOPPIO_NODE
static const struct JNINativeInterface_ env_table;

static jint attach_thread(JavaVM *v,void **out,void *args,int daemon) {
  if (bridge) return get_env(v,out,bridge->version);
  *out=NULL;
  struct bridge_state *state=(struct bridge_state *)v;
  JavaVMAttachArgs *options=args;
  pthread_mutex_lock(&state->lock);
  int acquired=!state->closing && napi_acquire_threadsafe_function(state->sockets)==napi_ok;
  pthread_mutex_unlock(&state->lock);
  if (!acquired) return JNI_ERR;
  int pair[2];
  if (socketpair(AF_UNIX,SOCK_STREAM|SOCK_CLOEXEC,0,pair)!=0) {
    napi_release_threadsafe_function(state->sockets,napi_tsfn_release);
    return JNI_ERR;
  }
  bridge=state;
  channel=pair[0];
  environment=&env_table;
  if (napi_call_threadsafe_function(state->sockets,(void *)(intptr_t)(pair[1]+1),napi_tsfn_nonblocking)!=napi_ok) {
    close(pair[1]);
    disconnect();
    return JNI_ERR;
  }
  const char *name=options?options->name:NULL;
  jvalue result=number("attach",options?ID(options->group):0,daemon,name!=NULL,0,name,name?strlen(name):0);
  if (result.i!=JNI_OK) {
    disconnect();
    return result.i;
  }
  *out=&environment;
  return JNI_OK;
}
EXPORT jint attach(JavaVM *v, void **out, void *args) { return attach_thread(v,out,args,0); }
EXPORT jint attach_daemon(JavaVM *v, void **out, void *args) { return attach_thread(v,out,args,1); }
EXPORT jint detach(JavaVM *v) {
  if (!bridge || v!=&bridge->handle) return JNI_OK;
  if (call_depth || pthread_equal(bridge->owner,pthread_self())) return JNI_ERR;
  jint status=ASK("detach",0,0).i;
  if (status==JNI_OK) disconnect();
  return status;
}
#else
EXPORT jint attach(JavaVM *v, void **out, void *args) {
  /* The process helper has a single callback stream. A foreign pthread
   * has no thread-local bridge and cannot take over the owner's stream. */
  if (!bridge) { *out=NULL; return JNI_ERR; }
  return get_env(v,out,bridge->version);
}
#define attach_daemon attach
EXPORT jint detach(JavaVM *v) { return bridge && v==&bridge->handle ? JNI_ERR : JNI_OK; }
#endif
EXPORT jint get_vm(JNIEnv *e, JavaVM **out) { *out=&bridge->handle; return JNI_OK; }
EXPORT jint get_version(JNIEnv *e) { return bridge->version; }
EXPORT jclass define_class(JNIEnv *e,const char *name,jobject loader,const jbyte *bytes,jsize len) {
  size_t n=name?strlen(name):0;
  if (len<0 || n>LIMIT || (size_t)len>LIMIT-n) stop_transport(73);
  unsigned char *body=malloc(n+(size_t)len+1);
  if (!body) stop_transport(72);
  if (n) memcpy(body,name,n);
  if (len) memcpy(body+n,bytes,len);
  jclass result=(jclass)number("define",ID(loader),n,name!=NULL,0,body,n+len).l;
  free(body);
  return result;
}
EXPORT void fatal_error(JNIEnv *e,const char *message) {
  fprintf(stderr,"Fatal error in native code: %s\n",message ? message : "");
  stop_transport(1);
}
EXPORT jint destroy_vm(JavaVM *v) { return JNI_ERR; }
EXPORT jclass find_class(JNIEnv *e, const char *name) {
  return (jclass)number("find",0,0,0,0,name,strlen(name)).l;
}
EXPORT jobject new_local(JNIEnv *e,jobject obj) { return ASK("ref",obj,1).l; }
EXPORT jobject new_global(JNIEnv *e,jobject obj) { return ASK("ref",obj,2).l; }
EXPORT jweak new_weak(JNIEnv *e,jobject obj) { return ASK("ref",obj,3).l; }
EXPORT void del_ref(JNIEnv *e,jobject obj) { ASK("delete",obj,0); }
EXPORT jobjectRefType ref_type(JNIEnv *e,jobject obj) { return ASK("type",obj,0).i; }
EXPORT jboolean same(JNIEnv *e,jobject a,jobject b) { return ASK("same",a,b).z; }
EXPORT jint push_frame(JNIEnv *e,jint capacity) { return ASK("push",capacity,0).i; }
EXPORT jobject pop_frame(JNIEnv *e,jobject result) { return ASK("pop",result,0).l; }
EXPORT jint ensure_local(JNIEnv *e,jint n) { return n>=0 && n<=65536 ? JNI_OK : JNI_ERR; }
EXPORT jclass class_of(JNIEnv *e,jobject obj) { return (jclass)ASK("class",obj,0).l; }
EXPORT jclass super_of(JNIEnv *e,jclass cls) { return (jclass)ASK("super",cls,0).l; }
EXPORT jboolean instance_of(JNIEnv *e,jobject obj,jclass cls) { return ASK("instance",obj,cls).z; }
EXPORT jboolean assignable(JNIEnv *e,jclass from,jclass to) { return ASK("assignable",from,to).z; }
EXPORT jint raise_object(JNIEnv *e,jthrowable obj) { return ASK("throw",obj,0).i; }
EXPORT jint raise_new(JNIEnv *e,jclass cls,const char *msg) {
  return number("throwNew",ID(cls),msg!=NULL,0,0,msg,msg?strlen(msg):0).i;
}
EXPORT jthrowable occurred(JNIEnv *e) { return (jthrowable)ASK("exception",0,0).l; }
EXPORT jboolean check(JNIEnv *e) { return ASK("check",0,0).z; }
EXPORT void clear(JNIEnv *e) { ASK("clear",0,0); }
EXPORT void describe(JNIEnv *e) { ASK("describe",0,0); }

EXPORT jstring new_utf(JNIEnv *e,const char *s) {
  return s ? (jstring)number("newUTF",0,0,0,0,s,strlen(s)).l : NULL;
}
EXPORT jstring new_string(JNIEnv *e,const jchar *s,jsize n) {
  return (jstring)number("newString",0,0,0,0,s,(size_t)n*2).l;
}
EXPORT jsize str_len(JNIEnv *e,jstring s) { return ASK("length",s,0).i; }
EXPORT jsize utf_len(JNIEnv *e,jstring s) { return ASK("utfLength",s,0).i; }
#ifdef JNI_VERSION_24
EXPORT jlong utf_len_long(JNIEnv *e,jstring s) { return ASK("utfLength",s,0).j; }
#endif
EXPORT const jchar *chars(JNIEnv *e,jstring s,jboolean *is_copy) {
  COPY_FLAG;
  return (const jchar *)request("chars",ID(s),0,0,0,NULL,0,NULL);
}
EXPORT const char *utf(JNIEnv *e,jstring s,jboolean *is_copy) {
  COPY_FLAG;
  return (const char *)request("utf",ID(s),0,0,0,NULL,0,NULL);
}
EXPORT void release_chars(JNIEnv *e,jstring s,const jchar *p) { free((void *)p); }
EXPORT void release_utf(JNIEnv *e,jstring s,const char *p) { free((void *)p); }
static void region(jstring s,jsize start,jsize n,void *out,int utf8) {
  size_t len;
  unsigned char *p=request(utf8?"utfRegion":"charRegion",ID(s),start,n,0,NULL,0,&len);
  if (p) { if (len) memcpy(out,p,len); free(p); }
}
EXPORT void char_region(JNIEnv *e,jstring s,jsize i,jsize n,jchar *out) { region(s,i,n,out,0); }
EXPORT void utf_region(JNIEnv *e,jstring s,jsize i,jsize n,char *out) { region(s,i,n,out,1); }

EXPORT jsize array_len(JNIEnv *e,jarray a) { return ASK("arrayLength",a,0).i; }
EXPORT jobjectArray object_array(JNIEnv *e,jsize n,jclass cls,jobject init) {
  return (jobjectArray)number("newObjects",ID(cls),n,ID(init),0,NULL,0).l;
}
EXPORT jobject get_object(JNIEnv *e,jobjectArray a,jsize i) { return ASK("getObject",a,i).l; }
EXPORT void set_object(JNIEnv *e,jobjectArray a,jsize i,jobject v) {
  number("setObject",ID(a),i,ID(v),0,NULL,0);
}
static void *elements(jarray a,jboolean *is_copy) {
  COPY_FLAG;
  return request("elements",ID(a),0,0,0,NULL,0,NULL);
}
EXPORT void *critical(JNIEnv *e,jarray a,jboolean *is_copy) { return elements(a,is_copy); }
EXPORT void release_critical(JNIEnv *e,jarray a,void *ptr,jint mode) {
  if (mode!=JNI_ABORT) {
    size_t len=(size_t)ASK("arrayBytes",a,0).j;
    number("release",ID(a),0,0,0,ptr,len);
  }
  if (mode!=JNI_COMMIT) free(ptr);
}
#define ARRAY(Name,T,code) \
EXPORT T##Array make_##Name(JNIEnv *e,jsize n) { return (T##Array)ASK("newArray",n,code).l; } \
EXPORT T *get_##Name(JNIEnv *e,T##Array a,jboolean *is_copy) { return (T *)elements(a,is_copy); } \
EXPORT void release_##Name(JNIEnv *e,T##Array a,T *p,jint mode) { release_critical(e,a,p,mode); } \
EXPORT void read_##Name(JNIEnv *e,T##Array a,jsize i,jsize n,T *out) { \
  size_t size; unsigned char *p=request("read",ID(a),i,n,code,NULL,0,&size); \
  if (p) { if (size==(size_t)n*sizeof(T) && size) memcpy(out,p,size); free(p); } \
} \
EXPORT void write_##Name(JNIEnv *e,T##Array a,jsize i,jsize n,const T *p) { \
  number("write",ID(a),i,n,code,p,n<0 || (size_t)n>LIMIT/sizeof(T)?0:(size_t)n*sizeof(T)); \
}
#define PRIMITIVES(M) M(Boolean,jboolean,'Z') M(Byte,jbyte,'B') M(Char,jchar,'C') M(Short,jshort,'S') \
  M(Int,jint,'I') M(Long,jlong,'J') M(Float,jfloat,'F') M(Double,jdouble,'D')
PRIMITIVES(ARRAY)

/* The Java descriptor allows all JNI argument forms to share a slot encoding. */
struct _jmethodID {
  uint32_t id;
  unsigned argc;
  char kinds[256];
  struct _jmethodID *next;
};

static uint32_t member(jclass cls,const char *name,const char *desc,int flags) {
  size_t a=strlen(name)+1, b=strlen(desc);
  char *buf=malloc(a+b);
  if (!buf) stop_transport(72);
  memcpy(buf,name,a); memcpy(buf+a,desc,b);
  uint32_t id=number("member",ID(cls),flags,0,0,buf,a+b).i;
  free(buf);
  return id;
}
static jmethodID intern_method(uint32_t id,const char *desc) {
  if (!id) return NULL;
  pthread_mutex_lock(&bridge->lock);
  for (jmethodID m=bridge->methods;m;m=m->next) if (m->id==id) {
    pthread_mutex_unlock(&bridge->lock);
    return m;
  }
  jmethodID m=calloc(1,sizeof *m);
  if (!m) { pthread_mutex_unlock(&bridge->lock); return NULL; }
  m->id=id; m->next=bridge->methods; bridge->methods=m;
  const char *p=desc+1;
  while (*p && *p!=')') {
    if (m->argc==255) stop_transport(75);
    m->kinds[m->argc++]=*p;
    while (*p=='[') p++;
    if (*p=='L') { p=strchr(p,';'); if (!p) stop_transport(75); }
    p++;
  }
  pthread_mutex_unlock(&bridge->lock);
  return m;
}
static jmethodID lookup(jclass cls,const char *name,const char *desc,int is_static) {
  return intern_method(member(cls,name,desc,2+is_static),desc);
}
EXPORT jmethodID method(JNIEnv *e,jclass cls,const char *name,const char *desc) { return lookup(cls,name,desc,0); }
EXPORT jmethodID static_method(JNIEnv *e,jclass cls,const char *name,const char *desc) { return lookup(cls,name,desc,1); }
EXPORT jfieldID field(JNIEnv *e,jclass cls,const char *name,const char *desc) { return (jfieldID)(uintptr_t)member(cls,name,desc,0); }
EXPORT jfieldID static_field(JNIEnv *e,jclass cls,const char *name,const char *desc) { return (jfieldID)(uintptr_t)member(cls,name,desc,1); }
EXPORT jobject alloc_obj(JNIEnv *e,jclass cls) { return ASK("alloc",cls,0).l; }
static jvalue call(jobject obj,jmethodID m,const jvalue *a,int kind) {
  return number("call",ID(obj),m->id,kind,0,a,m->argc*sizeof(jvalue));
}
static jvalue call_v(jobject obj,jmethodID m,va_list args,int kind) {
  jvalue values[256]={{0}};
  for (unsigned i=0;i<m->argc;i++) switch (m->kinds[i]) {
    case 'D': values[i].d=va_arg(args,double); break;
    case 'F': values[i].f=(float)va_arg(args,double); break;
    case 'J': values[i].j=va_arg(args,jlong); break;
    case 'L': case '[': values[i].l=va_arg(args,jobject); break;
    default: values[i].i=va_arg(args,int); break;
  }
  return call(obj,m,values,kind);
}

#define VALUE(v) return (v)
#define VOID(v) (void)(v)
#define METHOD(prefix,T,slot,kind,RET) \
EXPORT T prefix##A(JNIEnv *e,jobject obj,jmethodID m,const jvalue *a) { RET(call(obj,m,a,kind).slot); } \
EXPORT T prefix##V(JNIEnv *e,jobject obj,jmethodID m,va_list a) { RET(call_v(obj,m,a,kind).slot); } \
EXPORT T prefix(JNIEnv *e,jobject obj,jmethodID m,...) { \
  va_list a; va_start(a,m); jvalue r=call_v(obj,m,a,kind); va_end(a); RET(r.slot); \
}
#define NONVIRTUAL(N,T,slot,RET) \
EXPORT T nv##N##A(JNIEnv *e,jobject obj,jclass cls,jmethodID m,const jvalue *a) { RET(call(obj,m,a,3).slot); } \
EXPORT T nv##N##V(JNIEnv *e,jobject obj,jclass cls,jmethodID m,va_list a) { RET(call_v(obj,m,a,3).slot); } \
EXPORT T nv##N(JNIEnv *e,jobject obj,jclass cls,jmethodID m,...) { \
  va_list a; va_start(a,m); jvalue r=call_v(obj,m,a,3); va_end(a); RET(r.slot); \
}
#define MEMBER(N,T,slot) \
EXPORT T read_field_##N(JNIEnv *e,jobject obj,jfieldID f) { return ASK("getField",obj,f).slot; } \
EXPORT void write_field_##N(JNIEnv *e,jobject obj,jfieldID f,T v) { \
  jvalue value={.slot=v}; number("setField",ID(obj),ID(f),0,0,&value,sizeof value); \
} \
METHOD(virtual##N,T,slot,0,VALUE) \
METHOD(static##N,T,slot,1,VALUE) \
NONVIRTUAL(N,T,slot,VALUE)
#define VALUES(M) M(Object,jobject,l) M(Boolean,jboolean,z) M(Byte,jbyte,b) M(Char,jchar,c) M(Short,jshort,s) \
  M(Int,jint,i) M(Long,jlong,j) M(Float,jfloat,f) M(Double,jdouble,d)
VALUES(MEMBER)
METHOD(virtualVoid,void,l,0,VOID)
METHOD(staticVoid,void,l,1,VOID)
NONVIRTUAL(Void,void,l,VOID)
METHOD(construct,jobject,l,2,VALUE)

struct registered {
  uint32_t key;
  void *fn;
  struct registered *next;
};

EXPORT jint register_natives(JNIEnv *e,jclass cls,const JNINativeMethod *list,jint count) {
  for (jint i=0;i<count;i++) {
    uint32_t key=member(cls,list[i].name,list[i].signature,4);
    if (!key || !list[i].fnPtr) return JNI_ERR;
    struct registered *entry=malloc(sizeof *entry);
    if (!entry) return JNI_ERR;
    entry->key=key; entry->fn=list[i].fnPtr;
    pthread_mutex_lock(&bridge->lock);
    entry->next=bridge->registered_methods; bridge->registered_methods=entry;
    pthread_mutex_unlock(&bridge->lock);
  }
  return JNI_OK;
}
EXPORT jint unregister(JNIEnv *e,jclass cls) { return ASK("unregister",cls,0).i; }


EXPORT jint monitor_enter(JNIEnv *e,jobject obj) { return ASK("enter",obj,0).i; }
EXPORT jint monitor_exit(JNIEnv *e,jobject obj) { return ASK("exit",obj,0).i; }
EXPORT jobject module_of(JNIEnv *e,jclass cls) { return ASK("module",cls,0).l; }
#ifdef JNI_VERSION_21
EXPORT jboolean is_virtual(JNIEnv *e,jobject thread) { return ASK("virtual",thread,0).z; }
#endif
EXPORT jobject reflect_field(JNIEnv *e,jclass cls,jfieldID f,jboolean is_static) {
  return ASK("reflect",f,is_static).l;
}
EXPORT jobject reflect_method(JNIEnv *e,jclass cls,jmethodID m,jboolean is_static) {
  return ASK("reflect",m->id,is_static).l;
}
EXPORT jfieldID field_id(JNIEnv *e,jobject field) {
  return (jfieldID)(uintptr_t)ASK("unreflect",field,0).i;
}
EXPORT jmethodID method_id(JNIEnv *e,jobject method) {
  size_t len;
  unsigned char *buf=request("unreflect",ID(method),1,0,0,NULL,0,&len);
  if (!buf || len<5) return NULL;
  uint32_t id;
  memcpy(&id,buf,4);
  jmethodID result=intern_method(id,(const char *)(buf+4));
  free(buf);
  return result;
}
#ifdef DOPPIO_NODE
/* Only the in-process binding may expose an actual native address. The
 * guest stores a bounded virtual offset and never sees a machine pointer. */
EXPORT jobject direct_buffer(JNIEnv *e,void *address,jlong capacity) {
  if (capacity<0 || capacity>INT_MAX || (!address && capacity)) {
    jclass cls=find_class(e,"java/lang/IllegalArgumentException");
    if (cls) raise_new(e,cls,"Invalid direct buffer region");
    return NULL;
  }
  return number("direct",capacity,0,0,0,&address,sizeof address).l;
}
EXPORT void *direct_address(JNIEnv *e,jobject buffer) { return ASK("address",buffer,0).l; }
EXPORT jlong direct_capacity(JNIEnv *e,jobject buffer) { return ASK("capacity",buffer,0).j; }
#else
/* JNI permits a VM without direct native buffer sharing to signal that
 * capability using NULL and -1. A guest offset is not a C pointer. */
EXPORT jobject direct_buffer(JNIEnv *e,void *address,jlong capacity) { return NULL; }
EXPORT void *direct_address(JNIEnv *e,jobject buffer) { return NULL; }
EXPORT jlong direct_capacity(JNIEnv *e,jobject buffer) { return -1; }
#endif

#define A_TABLE(N,T,code) \
  .New##N##Array=make_##N, .Get##N##ArrayElements=get_##N, .Release##N##ArrayElements=release_##N, \
  .Get##N##ArrayRegion=read_##N, .Set##N##ArrayRegion=write_##N,
#define CALL_TABLE(N) \
  .Call##N##Method=virtual##N, .Call##N##MethodV=virtual##N##V, .Call##N##MethodA=virtual##N##A, \
  .CallStatic##N##Method=static##N, .CallStatic##N##MethodV=static##N##V, .CallStatic##N##MethodA=static##N##A, \
  .CallNonvirtual##N##Method=nv##N, .CallNonvirtual##N##MethodV=nv##N##V, .CallNonvirtual##N##MethodA=nv##N##A,
#define V_TABLE(N,T,slot) \
  .Get##N##Field=read_field_##N, .Set##N##Field=write_field_##N, \
  .GetStatic##N##Field=read_field_##N, .SetStatic##N##Field=write_field_##N, \
  CALL_TABLE(N)
static const struct JNINativeInterface_ env_table={
  .MonitorEnter=monitor_enter, .MonitorExit=monitor_exit, .GetModule=module_of,
  .ToReflectedField=reflect_field, .ToReflectedMethod=reflect_method,
  .FromReflectedField=field_id, .FromReflectedMethod=method_id,
  .NewDirectByteBuffer=direct_buffer, .GetDirectBufferAddress=direct_address, .GetDirectBufferCapacity=direct_capacity,
#ifdef JNI_VERSION_21
  .IsVirtualThread=is_virtual,
#endif
  .DefineClass=define_class, .FatalError=fatal_error,
  .GetVersion=get_version, .GetJavaVM=get_vm, .FindClass=find_class, .GetSuperclass=super_of,
  .GetObjectClass=class_of, .IsInstanceOf=instance_of, .IsAssignableFrom=assignable, .IsSameObject=same,
  .NewGlobalRef=new_global, .NewLocalRef=new_local, .NewWeakGlobalRef=new_weak,
  .DeleteGlobalRef=del_ref, .DeleteLocalRef=del_ref, .DeleteWeakGlobalRef=del_ref, .GetObjectRefType=ref_type,
  .PushLocalFrame=push_frame, .PopLocalFrame=pop_frame, .EnsureLocalCapacity=ensure_local,
  .Throw=raise_object, .ThrowNew=raise_new, .ExceptionCheck=check, .ExceptionOccurred=occurred,
  .ExceptionClear=clear, .ExceptionDescribe=describe, .NewString=new_string, .NewStringUTF=new_utf,
  .GetStringLength=str_len, .GetStringUTFLength=utf_len, .GetStringChars=chars, .GetStringUTFChars=utf,
  .GetStringCritical=chars, .ReleaseStringCritical=release_chars,
  .ReleaseStringChars=release_chars, .ReleaseStringUTFChars=release_utf,
  .GetStringRegion=char_region, .GetStringUTFRegion=utf_region,
#ifdef JNI_VERSION_24
  .GetStringUTFLengthAsLong=utf_len_long,
#endif
  .GetArrayLength=array_len, .NewObjectArray=object_array, .GetObjectArrayElement=get_object,
  .SetObjectArrayElement=set_object, .GetPrimitiveArrayCritical=critical,
  .ReleasePrimitiveArrayCritical=release_critical,
  .GetMethodID=method, .GetStaticMethodID=static_method, .GetFieldID=field, .GetStaticFieldID=static_field,
  .AllocObject=alloc_obj, .NewObject=construct, .NewObjectV=constructV, .NewObjectA=constructA,
  .RegisterNatives=register_natives, .UnregisterNatives=unregister,
  PRIMITIVES(A_TABLE)
  VALUES(V_TABLE)
  CALL_TABLE(Void)
};
static const struct JNIInvokeInterface_ vm_table={
  .DestroyJavaVM=destroy_vm, .DetachCurrentThread=detach,
  .GetEnv=get_env,.AttachCurrentThread=attach,.AttachCurrentThreadAsDaemon=attach_daemon
};
static ffi_type *abi(char kind) {
  switch(kind) {
    case 'B':return &ffi_type_sint8;
    case 'Z':return &ffi_type_uint8;
    case 'S':return &ffi_type_sint16;
    case 'C':return &ffi_type_uint16;
    case 'I':return &ffi_type_sint32;
    case 'J':return &ffi_type_sint64;
    case 'F':return &ffi_type_float;
    case 'D':return &ffi_type_double;
    case 'L':case '[':return &ffi_type_pointer;
    case 'V':return &ffi_type_void;
    default:stop_transport(76);
  }
}
static void done(int error,jvalue result) {
  send_request("done",error,0,0,0,&result,8);
}
static void invoke(unsigned char *msg,size_t len) {
  if (len<8) stop_transport(77);
  uint32_t key;
  memcpy(&key,msg,4);
  char *name=(char *)msg+4,*long_name=name+strlen(name)+1,*kinds=long_name+strlen(long_name)+1;
  unsigned char *data=(unsigned char *)kinds+strlen(kinds)+1;
  unsigned count=strlen(kinds);
  if (!count || count>256 || data-msg+count*8!=len) stop_transport(78);
  void *proc=NULL;
  if (key) {
    pthread_mutex_lock(&bridge->lock);
    for(struct registered *r=bridge->registered_methods;r;r=r->next)
      if (r->key==key) { proc=r->fn; break; }
    pthread_mutex_unlock(&bridge->lock);
  } else {
    proc=dlsym(bridge->library,name);
    if (!proc) proc=dlsym(bridge->library,long_name);
  }
  jvalue result={.j=0};
  if (!proc) { done(1,result); return; }
  ffi_type *types[257]={&ffi_type_pointer,&ffi_type_pointer};
  void *args[257];
  JNIEnv *e=&environment;
  jvalue slots[256];
  memcpy(slots,data,count*8);
  args[0]=&e;
  for (unsigned i=0;i<count;i++) {
    args[i+1]=slots+i;
    if (i) types[i+1]=abi(kinds[i]);
  }
  ffi_cif cif;
  if (ffi_prep_cif(&cif,FFI_DEFAULT_ABI,count+1,abi(kinds[0]),types)!=FFI_OK) stop_transport(79);
#ifdef DOPPIO_NODE
  call_depth++;
#endif
  ffi_call(&cif,FFI_FN(proc),&result,args);
#ifdef DOPPIO_NODE
  call_depth--;
#endif
  done(0,result);
}
#ifndef DOPPIO_NODE
/* Foreign Function & Memory has no JNIEnv or receiver argument. Only
 * embedding-supplied name/signature pairs are resolved. A call packet holds
 * an index and fixed-width scalar slots, never an address or a type string. */
struct scalar_function {
  void (*proc)(void);
  ffi_cif cif;
  ffi_type *types[32];
};
static int scalar_loop(int count,char **pairs) {
  jvalue zero={.j=0};
  if (count<=0 || count%2 || count>512) return 2;
  size_t size=count/2;
  struct scalar_function *functions=calloc(size,sizeof *functions);
  if (!functions) return 2;
  for (size_t i=0;i<size;i++) {
    struct scalar_function *f=functions+i;
    const char *signature=pairs[2*i+1];
    size_t n=strlen(signature);
    if (!n || n>33 || !strchr("VZBCSIJFD",signature[0]) ||
        strspn(signature+1,"ZBCSIJFD")!=n-1) return 2;
    f->proc=FFI_FN(dlsym(bridge->library,pairs[2*i]));
    if (!f->proc) { done(2,zero); return 1; }
    for (size_t j=1;j<n;j++) f->types[j-1]=abi(signature[j]);
    if (ffi_prep_cif(&f->cif,FFI_DEFAULT_ABI,n-1,abi(signature[0]),f->types)!=FFI_OK) return 2;
  }
  done(0,zero);
  for (;;) {
    size_t len;
    unsigned char *msg=receive(&len);
    if (*msg=='Q') { free(msg); break; }
    if (*msg!='F' || len<5) stop_transport(80);
    uint32_t key;
    memcpy(&key,msg+1,4);
    if (key>=size) stop_transport(81);
    struct scalar_function *f=functions+key;
    if (len!=5+8*f->cif.nargs) stop_transport(82);
    jvalue args[32], result={.j=0};
    void *values[32];
    memcpy(args,msg+5,len-5);
    free(msg);
    for (unsigned j=0;j<f->cif.nargs;j++) values[j]=args+j;
    errno=0;
    ffi_call(&f->cif,f->proc,&result,values);
    int error=errno;
    send_request("done",0,error,0,0,&result,8);
  }
  free(functions);
  dlclose(bridge->library);
  return 0;
}
int main(int argc,char **argv) {
  if (argc<3) return 2;
  int scalar=strcmp(argv[2],"--scalar")==0;
  if (!scalar && argc!=3) return 2;
  struct bridge_state state={.lock=PTHREAD_MUTEX_INITIALIZER};
  bridge=&state;
  bridge->owner=pthread_self();
  bridge->version=atoi(argv[2])<<16;
  environment=&env_table;
  bridge->handle=&vm_table;
  bridge->library=dlopen(argv[1],RTLD_LOCAL | RTLD_NOW);
  jvalue zero={.j=0};
  if (!bridge->library) { done(2,zero); return 1; }
  if (scalar) return scalar_loop(argc-3,argv+3);
  jint (*load)(JavaVM *,void *)=dlsym(bridge->library,"JNI_OnLoad");
  if (load && !supported(load(&bridge->handle,NULL))) { done(3,zero); return 1; }
  done(0,zero);
  for (;;) {
    size_t len;
    unsigned char *msg=receive(&len);
    if (*msg=='Q') { free(msg); break; }
    if (*msg!='C') stop_transport(80);
    invoke(msg+1,len-1);
    free(msg);
  }
  void (*unload)(JavaVM *,void *)=dlsym(bridge->library,"JNI_OnUnload");
  if (unload) unload(&bridge->handle,NULL);
  dlclose(bridge->library);
  return 0;
}
#endif
