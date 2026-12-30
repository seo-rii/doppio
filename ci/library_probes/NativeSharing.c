#include <jni.h>
#include <pthread.h>
#include <stdio.h>

#define SHARED(name) Java_probes_NativeSharing_##name
static unsigned char storage[64];

JNIEXPORT jobject JNICALL SHARED(memory)(JNIEnv *e,jclass clazz) {
  jobject empty=(*e)->NewDirectByteBuffer(e,storage+3,0);
  if (!empty || (*e)->GetDirectBufferCapacity(e,empty)!=0 ||
      (*e)->GetDirectBufferAddress(e,empty)!=storage+3) return NULL;
  return (*e)->NewDirectByteBuffer(e,storage,sizeof storage);
}
JNIEXPORT jint JNICALL SHARED(getByte)(JNIEnv *e,jclass clazz,jint index) {
  return index>=0 && index<64 ? storage[index] : -1;
}
JNIEXPORT void JNICALL SHARED(setByte)(JNIEnv *e,jclass clazz,jint index,jint value) {
  if (index>=0 && index<64) storage[index]=value;
}
JNIEXPORT void JNICALL SHARED(inspect)(JNIEnv *e,jclass clazz,jobject part,jobject words,jobject heap) {
  unsigned char *p=(*e)->GetDirectBufferAddress(e,part);
  if (!p || *p!=33 || (*e)->GetDirectBufferCapacity(e,part)!=16 ||
      (*e)->GetDirectBufferAddress(e,words)!=p || (*e)->GetDirectBufferCapacity(e,words)!=4 ||
      (*e)->GetDirectBufferAddress(e,heap) || (*e)->GetDirectBufferCapacity(e,heap)!=-1) {
    (*e)->ThrowNew(e,(*e)->FindClass(e,"java/lang/AssertionError"),"unexpected buffer");
    return;
  }
  p[1]=59;
  jmethodID edit=(*e)->GetStaticMethodID(e,clazz,"edit","(Ljava/nio/ByteBuffer;)V");
  if (edit) (*e)->CallStaticVoidMethod(e,clazz,edit,part);
  if (!(*e)->ExceptionCheck(e) && p[3]==76) p[15]=254;
}
JNIEXPORT jint JNICALL SHARED(nested)(JNIEnv *e,jclass clazz,jint id) {
  JavaVM *vm;
  if ((*e)->GetJavaVM(e,&vm)!=JNI_OK || (*vm)->DetachCurrentThread(vm)!=JNI_ERR) return -1;
  return id+120;
}

struct worker { JavaVM *vm; jclass owner; jobject group; int id,ok; };
static void *run(void *argument) {
  struct worker *w=argument;
  JavaVM *vm=w->vm;
  JNIEnv *e=NULL;
  if ((*vm)->GetEnv(vm,(void **)&e,JNI_VERSION_1_8)!=JNI_EDETACHED || e) return NULL;
  char name[32];
  snprintf(name,sizeof name,"native-%d",w->id);
  JavaVMAttachArgs args={JNI_VERSION_1_8,name,w->group};
  jint rc=w->id%2 ? (*vm)->AttachCurrentThreadAsDaemon(vm,(void **)&e,&args) :
                    (*vm)->AttachCurrentThread(vm,(void **)&e,&args);
  if (rc!=JNI_OK || !e) return NULL;
  void *again=NULL;
  if ((*vm)->AttachCurrentThread(vm,&again,NULL)==JNI_OK && again==e &&
      (*vm)->GetEnv(vm,&again,JNI_VERSION_1_8)==JNI_OK && again==e) {
    jmethodID report=(*e)->GetStaticMethodID(e,w->owner,"report","(I)I");
    jint n=report?(*e)->CallStaticIntMethod(e,w->owner,report,w->id):-1;
    if ((*e)->ExceptionCheck(e)) (*e)->ExceptionDescribe(e);
    else if (n==w->id+120) w->ok=1;
  }
  /* Detach must release outstanding JNI locks, including recursive holds. */
  if (w->id==0 && ((*e)->MonitorEnter(e,w->owner)!=JNI_OK ||
                   (*e)->MonitorEnter(e,w->owner)!=JNI_OK ||
                   (*e)->MonitorExit(e,w->owner)!=JNI_OK)) w->ok=0;
  if (w->id==2) {
    jmethodID fail=(*e)->GetStaticMethodID(e,w->owner,"failOnDetach","()V");
    if (fail) (*e)->CallStaticVoidMethod(e,w->owner,fail);
    if (!fail || !(*e)->ExceptionCheck(e)) w->ok=0;
  }
  if ((*vm)->DetachCurrentThread(vm)!=JNI_OK ||
      (*vm)->GetEnv(vm,&again,JNI_VERSION_1_8)!=JNI_EDETACHED || again) w->ok=0;
  if (w->id==2 && w->ok) {
    args.name="reattached";
    if ((*vm)->AttachCurrentThreadAsDaemon(vm,(void **)&e,&args)!=JNI_OK) w->ok=0;
    else {
      jmethodID check=(*e)->GetStaticMethodID(e,w->owner,"reattached","()Z");
      if (!check || !(*e)->CallStaticBooleanMethod(e,w->owner,check)) w->ok=0;
      if ((*vm)->DetachCurrentThread(vm)!=JNI_OK) w->ok=0;
    }
  }
  return NULL;
}
JNIEXPORT jint JNICALL SHARED(runWorkers)(JNIEnv *e,jclass clazz,jobject group) {
  JavaVM *vm;
  if ((*e)->GetJavaVM(e,&vm)!=JNI_OK) return -1;
  pthread_t ids[4];
  struct worker jobs[4];
  jclass owner=(*e)->NewGlobalRef(e,clazz);
  jobject team=(*e)->NewGlobalRef(e,group);
  int n=0,total=0;
  for (;n<4;n++) {
    jobs[n]=(struct worker){vm,owner,team,n,0};
    if (pthread_create(ids+n,NULL,run,jobs+n)!=0) break;
  }
  for (int i=0;i<n;i++) { pthread_join(ids[i],NULL); total+=jobs[i].ok; }
  (*e)->DeleteGlobalRef(e,owner);
  (*e)->DeleteGlobalRef(e,team);
  return total;
}
