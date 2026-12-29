/* Extended downcall transport for Linux Node. Only the embedding host
 * supplies type strings. Java requests are checked against the registration
 * before marshalling. Never parse Java descriptors as C declarations. */
struct native_callback {
  ffi_cif cif;
  ffi_type *arguments[32];
  ffi_closure *closure;
  void *code;
  uint32_t index;
  pthread_t owner;
};
struct native_export {
  void (*address)(void);
  ffi_cif cif;
  ffi_type *types[32];
  struct native_callback *callbacks[32];
};

struct ffi_session {
  size_t count;
  struct native_export functions[256];
};
static _Thread_local struct ffi_session *session;
static void foreign_invoke(const unsigned char *message,size_t length);

static void callback_entry(ffi_cif *cif,void *output,void **arguments,void *data) {
  struct native_callback *callback=data;
  uint64_t slots[32]={0};
  uint64_t result=0;
  if (pthread_equal(callback->owner,pthread_self()) && session) {
    for (unsigned i=0;i<cif->nargs;i++)
      memcpy(&slots[i],arguments[i],cif->arg_types[i]->size);
    send_request("upcall",callback->index,0,0,0,slots,8*cif->nargs);
    for (;;) {
      size_t length;
      unsigned char *message=receive(&length);
      if (*message=='F') {
        foreign_invoke(message,length);
        free(message);
        continue;
      }
      if (*message=='=' && length==9) memcpy(&result,message+1,8);
      free(message);
      break;
    }
  }
  if (cif->rtype!=&ffi_type_void) {
    size_t width=cif->rtype->size;
    if (width<4 || cif->rtype==&ffi_type_sint32) {
      if (cif->rtype==&ffi_type_sint8) result=(int8_t)result;
      if (cif->rtype==&ffi_type_sint16) result=(int16_t)result;
      if (cif->rtype==&ffi_type_sint32) result=(int32_t)result;
      width=sizeof(ffi_arg);
    }
    memcpy(output,&result,width);
  }
}

static void destroy_type(ffi_type *type) {
  if (!type || type->type!=FFI_TYPE_STRUCT) return;
  for (ffi_type **p=type->elements;*p;p++) destroy_type(*p);
  free(type->elements);
  free(type);
}
static ffi_type *parse_type(const char **cursor,int depth) {
  const char kind=**cursor;
  if (!kind || depth>16) return NULL;
  (*cursor)++;
  if (strchr("ZBCSIJFD",kind)) return abi(kind);
  if (kind=='P' && !depth) return &ffi_type_pointer;
  if (kind!='{') return NULL;
  ffi_type *record=calloc(1,sizeof *record);
  if (!record) return NULL;
  record->type=FFI_TYPE_STRUCT;
  record->elements=calloc(257,sizeof(ffi_type *));
  if (!record->elements) { free(record); return NULL; }
  unsigned i=0;
  while (**cursor!='}') {
    if (i==256 || !(record->elements[i]=parse_type(cursor,depth+1))) {
      destroy_type(record);
      return NULL;
    }
    i++;
  }
  (*cursor)++;
  if (!i) { destroy_type(record); return NULL; }
  return record;
}
static int make_callback(struct native_export *f,const char **cursor,unsigned i) {
  struct native_callback *cb=f->callbacks[i]=calloc(1,sizeof *cb);
  if (!cb) return 0;
  cb->index=i;
  cb->owner=pthread_self();
  const char *p=*cursor+1;
  if (!*p || !strchr("VZBCSIJFDP",*p)) return 0;
  ffi_type *result=*p=='P'?&ffi_type_pointer:abi(*p);
  p++;
  unsigned count=0;
  while (*p!=')') {
    if (!*p || !strchr("ZBCSIJFDP",*p) || count>=32) return 0;
    cb->arguments[count++]=*p=='P'?&ffi_type_pointer:abi(*p);
    p++;
  }
  *cursor=p+1;
  if (ffi_prep_cif(&cb->cif,FFI_DEFAULT_ABI,count,result,cb->arguments)!=FFI_OK) return 0;
  cb->closure=ffi_closure_alloc(sizeof(ffi_closure),&cb->code);
  return cb->closure && ffi_prep_closure_loc(cb->closure,&cb->cif,callback_entry,cb,cb->code)==FFI_OK;
}
static int prepare_export(struct native_export *f,const char *name,const char *p) {
  f->address=FFI_FN(dlsym(bridge->library,name));
  if (!f->address) return 0;
  ffi_type *result;
  if (*p=='V') { p++; result=&ffi_type_void; }
  else result=parse_type(&p,0);
  if (!result) return 0;
  f->cif.rtype=result;
  int fixed=-1;
  unsigned count=0;
  while (*p) {
    if (*p==':') {
      if (fixed>=0) return 0;
      fixed=(int)count;
      p++;
      continue;
    }
    if (count>=32) return 0;
    if (*p=='(') {
      if (!make_callback(f,&p,count)) return 0;
      f->types[count]=&ffi_type_pointer;
    } else {
      f->types[count]=parse_type(&p,0);
      if (!f->types[count]) return 0;
    }
    count++;
  }
  ffi_status status=fixed<0?ffi_prep_cif(&f->cif,FFI_DEFAULT_ABI,count,result,f->types):
    ffi_prep_cif_var(&f->cif,FFI_DEFAULT_ABI,(unsigned)fixed,count,result,f->types);
  return status==FFI_OK;
}
static void foreign_invoke(const unsigned char *message,size_t length) {
  uint32_t index;
  if (length<5) stop_transport(81);
  memcpy(&index,message+1,4);
  if (index>=session->count) stop_transport(81);
  struct native_export *f=session->functions+index;
  if (length!=5+12*f->cif.nargs) stop_transport(82);
  void *values[32];
  uint64_t slots[32];
  for (unsigned i=0;i<f->cif.nargs;i++) {
    memcpy(slots+i,message+5+12*i,8);
    if (f->callbacks[i]) {
      values[i]=&f->callbacks[i]->code;
    } else if (f->types[i]->type==FFI_TYPE_STRUCT) {
      uint32_t bytes;
      memcpy(&bytes,message+13+12*i,4);
      if (!slots[i] || bytes<f->types[i]->size) stop_transport(82);
      values[i]=(void *)(uintptr_t)slots[i];
    } else values[i]=slots+i;
  }
  ffi_type *type=f->cif.rtype;
  size_t size=type->type==FFI_TYPE_STRUCT ? type->size : 8;
  if (!size || size>LIMIT) stop_transport(82);
  void *result=calloc(1,size<8?8:size);
  if (!result) stop_transport(72);
  errno=0;
  ffi_call(&f->cif,f->address,result,values);
  int error=errno;
  send_request("done",0,error,0,0,result,size);
  free(result);
}

static void free_session(void *data) {
  struct ffi_session *table=data;
  for (unsigned i=0;i<table->count;i++) {
    struct native_export *f=table->functions+i;
    for (unsigned j=0;j<32;j++) {
      if (f->callbacks[j]) {
        if (f->callbacks[j]->closure) ffi_closure_free(f->callbacks[j]->closure);
        free(f->callbacks[j]);
      }
      destroy_type(f->types[j]);
    }
    destroy_type(f->cif.rtype);
  }
  session=NULL;
  free(table);
}

static void process_foreign(void) {
  session=calloc(1,sizeof *session);
  if (!session) stop_transport(72);
  pthread_cleanup_push(free_session,session);
  size_t n;
  unsigned char *msg=receive(&n);
  const char *end=(const char *)msg+n,*p=(const char *)msg+1;
  int ok=*msg=='B' && n>1;
  while (ok && p<end) {
    const char *name=p;
    p+=strlen(p)+1;
    if (session->count>=256 || p>=end) { ok=0; break; }
    const char *signature=p;
    p+=strlen(p)+1;
    ok=p<=end && prepare_export(&session->functions[session->count++],name,signature);
  }
  free(msg);
  jvalue zero={.j=0};
  done(ok?0:2,zero);
  while (ok) {
    msg=receive(&n);
    if (*msg!='F') { free(msg); break; }
    foreign_invoke(msg,n);
    free(msg);
  }
  pthread_cleanup_pop(1);
}
