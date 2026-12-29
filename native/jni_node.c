/* Optional in-process Node-API transport for trusted, host-granted JNI
 * libraries. The standalone executable remains independent of Node-API. */
#define _GNU_SOURCE
#include <node_api.h>
#include <sys/socket.h>
#define DOPPIO_NODE 1
#include "jni_bridge.c"
#include "ffi_binding.h"

static void disconnect(void) {
  if (!bridge) return;
  struct bridge_state *state=bridge;
  if (pthread_equal(state->owner,pthread_self())) {
    pthread_mutex_lock(&state->lock);
    state->closing=1;
    pthread_mutex_unlock(&state->lock);
  }
  close(channel);
  channel=-1;
  bridge=NULL;
  environment=NULL;
  napi_release_threadsafe_function(state->sockets,napi_tsfn_release);
}

static void finalize_state(napi_env env,void *ptr,void *hint) {
  struct bridge_state *state=ptr;
  while (state->methods) {
    jmethodID m=state->methods;
    state->methods=m->next;
    free(m);
  }
  while (state->registered_methods) {
    struct registered *r=state->registered_methods;
    state->registered_methods=r->next;
    free(r);
  }
  /* A JNI library can own buffers still visible to other references.
   * The module is kept mapped for the lifetime of this Node process. */
  if (state->library) dlclose(state->library);
  pthread_mutex_destroy(&state->lock);
  free(state->path);
  free(state);
}

static void accept_stream(napi_env env,napi_value callback,void *context,void *data) {
  int fd=(int)((intptr_t)data-1);
  napi_value receiver,argument;
  if (!env || napi_get_undefined(env,&receiver)!=napi_ok ||
      napi_create_int32(env,fd,&argument)!=napi_ok ||
      napi_call_function(env,receiver,callback,1,&argument,NULL)!=napi_ok) close(fd);
}

static void *worker(void *arg) {
  bridge=arg;
  environment=&env_table;
  channel=bridge->start_fd;
  bridge->owner=pthread_self();
  bridge->library=dlopen(bridge->path,RTLD_LOCAL|RTLD_NOW|(bridge->foreign ? 0 : RTLD_NODELETE));
  jvalue zero={.j=0};
  if (!bridge->library) {
    done(2,zero);
    disconnect();
    return NULL;
  }
  if (bridge->foreign) {
    process_foreign();
    disconnect();
    return NULL;
  }
  jint (*load)(JavaVM *,void *)=dlsym(bridge->library,"JNI_OnLoad");
  if (load && !supported(load(&bridge->handle,NULL))) {
    done(3,zero);
    disconnect();
    return NULL;
  }
  done(0,zero);
  for (;;) {
    size_t len;
    unsigned char *msg=receive(&len);
    if (*msg=='Q') { free(msg); break; }
    if (*msg!='C') { free(msg); disconnect(); return NULL; }
    invoke(msg+1,len-1);
    free(msg);
  }
  void (*unload)(JavaVM *,void *)=dlsym(bridge->library,"JNI_OnUnload");
  if (unload) unload(&bridge->handle,NULL);
  disconnect();
  return NULL;
}

static napi_value failure(napi_env env,const char *message) {
  napi_throw_error(env,NULL,message);
  return NULL;
}

/* Channels are full duplex Unix socketpairs. Each native thread may
 * independently block on its Java callback, including nested native calls. */
static napi_value open_bridge(napi_env env,napi_callback_info info) {
  size_t n=3, len=0;
  napi_value args[3],name,result;
  int32_t feature;
  void *mode=NULL;
  if (napi_get_cb_info(env,info,&n,args,NULL,&mode)!=napi_ok || n!=3 ||
      napi_get_value_string_utf8(env,args[0],NULL,0,&len)!=napi_ok || !len ||
      napi_get_value_int32(env,args[1],&feature)!=napi_ok || (feature!=21 && feature!=24) ||
      napi_create_string_utf8(env,"Doppio JNI",NAPI_AUTO_LENGTH,&name)!=napi_ok)
    return failure(env,"Invalid JNI registration");
  int pair[2];
  if (socketpair(AF_UNIX,SOCK_STREAM|SOCK_CLOEXEC,0,pair)!=0)
    return failure(env,"Cannot create JNI stream");
  struct bridge_state *state=calloc(1,sizeof *state);
  if (!state || !(state->path=malloc(len+1)) ||
      napi_get_value_string_utf8(env,args[0],state->path,len+1,NULL)!=napi_ok ||
      napi_create_int32(env,pair[1],&result)!=napi_ok || pthread_mutex_init(&state->lock,NULL)!=0) {
    close(pair[0]); close(pair[1]);
    if (state) free(state->path);
    free(state);
    return failure(env,"Cannot initialize JNI state");
  }
  state->handle=&vm_table;
  state->version=feature<<16;
  state->foreign=mode!=NULL;
  state->start_fd=pair[0];
  if (napi_create_threadsafe_function(env,args[2],NULL,name,0,1,state,finalize_state,NULL,
                                      accept_stream,&state->sockets)!=napi_ok) {
    close(pair[0]); close(pair[1]);
    finalize_state(env,state,NULL);
    return failure(env,"Cannot dispatch JNI callbacks");
  }
  pthread_t thread;
  if (pthread_create(&thread,NULL,worker,state)!=0) {
    close(pair[0]); close(pair[1]);
    napi_release_threadsafe_function(state->sockets,napi_tsfn_release);
    return failure(env,"Cannot start JNI worker");
  }
  pthread_detach(thread);
  return result;
}

static napi_value address_of(napi_env env,napi_callback_info info) {
  napi_value arg,result;
  size_t n=1,length;
  void *bytes;
  if (napi_get_cb_info(env,info,&n,&arg,NULL,NULL)!=napi_ok || n!=1 ||
      napi_get_buffer_info(env,arg,&bytes,&length)!=napi_ok ||
      napi_create_buffer_copy(env,sizeof bytes,&bytes,NULL,&result)!=napi_ok)
    return failure(env,"Expected direct byte storage");
  return result;
}

static void borrowed(napi_env env,void *data,void *hint) {
  /* JNI NewDirectByteBuffer leaves ownership with its native creator. */
}
static napi_value native_view(napi_env env,napi_callback_info info) {
  napi_value args[2],result;
  size_t n=2,length;
  uint32_t size;
  void *encoded,*bytes;
  if (napi_get_cb_info(env,info,&n,args,NULL,NULL)!=napi_ok || n!=2 ||
      napi_get_buffer_info(env,args[0],&encoded,&length)!=napi_ok || length!=sizeof bytes ||
      napi_get_value_uint32(env,args[1],&size)!=napi_ok || size>INT_MAX)
    return failure(env,"Invalid native region");
  memcpy(&bytes,encoded,sizeof bytes);
  if ((!bytes && size) || napi_create_external_buffer(env,size,bytes,borrowed,NULL,&result)!=napi_ok)
    return failure(env,"Cannot expose native storage");
  return result;
}
static napi_value initialize(napi_env env,napi_value exports) {
  napi_property_descriptor functions[]={
    {"openForeign",NULL,open_bridge,NULL,NULL,NULL,napi_default,(void *)1},
    {"open",NULL,open_bridge,NULL,NULL,NULL,napi_default,NULL},
    {"address",NULL,address_of,NULL,NULL,NULL,napi_default,NULL},
    {"view",NULL,native_view,NULL,NULL,NULL,napi_default,NULL}
  };
  if (napi_define_properties(env,exports,sizeof functions/sizeof functions[0],functions)!=napi_ok)
    return failure(env,"Cannot export JNI binding");
  return exports;
}
NAPI_MODULE(doppio_jni,initialize)
