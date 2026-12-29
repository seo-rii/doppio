#include <jni.h>
#include <string.h>
#define PROBE(name) Java_probes_NativeProbe_##name

static jint increment(JNIEnv *e, jclass cls, jint n) { return n+1; }
JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM *vm, void *opaque) {
#ifdef BAD_VERSION
  return 0x7fffffff;
#endif
  JNIEnv *env=NULL;
  if ((*vm)->GetEnv(vm,(void **)&env,JNI_VERSION_1_8)!=JNI_OK) return JNI_ERR;
  jclass cls=(*env)->FindClass(env,"probes/NativeProbe");
  JNINativeMethod method={"registered","(I)I",(void *)increment};
  if (!cls || (*env)->RegisterNatives(env,cls,&method,1)!=JNI_OK) return JNI_ERR;
  return JNI_VERSION_1_8;
}
JNIEXPORT jclass JNICALL PROBE(define)(JNIEnv *e,jclass cls,jobject loader,jbyteArray data,jboolean named) {
  jsize n=(*e)->GetArrayLength(e,data);
  jbyte *bytes=(*e)->GetByteArrayElements(e,data,NULL);
  if (!bytes) return NULL;
  jclass result=(*e)->DefineClass(e,named?"probes/NativeDefined":NULL,loader,bytes,n);
  (*e)->ReleaseByteArrayElements(e,data,bytes,JNI_ABORT);
  return result;
}
JNIEXPORT jint JNICALL PROBE(version)(JNIEnv *e,jclass cls) { return (*e)->GetVersion(e)>>16; }
JNIEXPORT jlong JNICALL PROBE(fold)(JNIEnv *e,jclass cls,jlong x,jint delta) { return x+delta; }
JNIEXPORT jdouble JNICALL PROBE(scale)(JNIEnv *e,jclass cls,jfloat f,jdouble v) { return f*v; }
JNIEXPORT jint JNICALL PROBE(pick__I)(JNIEnv *e,jclass cls,jint x) { return x+2; }
JNIEXPORT jlong JNICALL PROBE(pick__J)(JNIEnv *e,jclass cls,jlong x) { return x-3; }
JNIEXPORT jstring JNICALL PROBE(echo_1_0bb38_0c790)(JNIEnv *e,jclass cls,jstring s) {
  const char *p=(*e)->GetStringUTFChars(e,s,NULL);
  jstring result=(*e)->GetStringUTFLength(e,s)==12 && strlen(p)==12 ? (*e)->NewStringUTF(e,p) : NULL;
  (*e)->ReleaseStringUTFChars(e,s,p);
  return result;
}
JNIEXPORT jcharArray JNICALL PROBE(chars)(JNIEnv *e,jclass cls,jstring s) {
  jsize n=(*e)->GetStringLength(e,s);
  jcharArray result=(*e)->NewCharArray(e,n);
  const jchar *p=(*e)->GetStringChars(e,s,NULL);
  (*e)->SetCharArrayRegion(e,result,0,n,p);
  (*e)->ReleaseStringChars(e,s,p);
  return result;
}
JNIEXPORT jintArray JNICALL PROBE(bump)(JNIEnv *e,jclass cls,jintArray input) {
  jsize n=(*e)->GetArrayLength(e,input);
  jint *p=(*e)->GetIntArrayElements(e,input,NULL);
  for (int i=0;i<n;i++) p[i]++;
  (*e)->ReleaseIntArrayElements(e,input,p,JNI_COMMIT);
  jintArray out=(*e)->NewIntArray(e,n);
  (*e)->SetIntArrayRegion(e,out,0,n,p);
  (*e)->ReleaseIntArrayElements(e,input,p,JNI_ABORT);
  return out;
}
JNIEXPORT jobjectArray JNICALL PROBE(references)(JNIEnv *e,jclass cls,jobject value) {
  jobject g=(*e)->NewGlobalRef(e,value);
  (*e)->PushLocalFrame(e,8);
  jclass type=(*e)->GetObjectClass(e,value);
  jobjectArray result=(*e)->NewObjectArray(e,2,type,NULL);
  if ((*e)->IsSameObject(e,g,value) && (*e)->GetObjectRefType(e,g)==JNIGlobalRefType)
    (*e)->SetObjectArrayElement(e,result,0,g);
  (*e)->DeleteGlobalRef(e,g);
  return (jobjectArray)(*e)->PopLocalFrame(e,result);
}
JNIEXPORT void JNICALL PROBE(raise)(JNIEnv *e,jclass cls) {
  (*e)->ThrowNew(e,(*e)->FindClass(e,"java/lang/IllegalArgumentException"),"native exception");
}
JNIEXPORT jint JNICALL PROBE(callback)(JNIEnv *e,jobject self,jint n) {
  jclass cls=(*e)->GetObjectClass(e,self);
  jfieldID f=(*e)->GetFieldID(e,cls,"offset","I");
  jfieldID g=(*e)->GetStaticFieldID(e,cls,"counter","J");
  (*e)->SetIntField(e,self,f,(*e)->GetIntField(e,self,f)+1);
  (*e)->SetStaticLongField(e,cls,g,(*e)->GetStaticLongField(e,cls,g)+3);
  jmethodID add=(*e)->GetMethodID(e,cls,"add","(I)I");
  jmethodID twice=(*e)->GetStaticMethodID(e,cls,"twice","(I)I");
  return (*e)->CallStaticIntMethod(e,cls,twice,(*e)->CallIntMethod(e,self,add,n));
}
JNIEXPORT jboolean JNICALL PROBE(recover)(JNIEnv *e,jclass cls) {
  jmethodID method=(*e)->GetStaticMethodID(e,cls,"fail","()I");
  (*e)->CallStaticIntMethod(e,cls,method);
  if (!(*e)->ExceptionCheck(e)) return JNI_FALSE;
  jthrowable err=(*e)->ExceptionOccurred(e);
  (*e)->ExceptionClear(e);
  return (*e)->IsInstanceOf(e,err,(*e)->FindClass(e,"java/lang/IllegalStateException"));
}

JNIEXPORT jint JNICALL PROBE(metadata)(JNIEnv *e,jclass cls,jobject obj,jobject thread) {
  jint mask=0;
  jobject module=(*e)->GetModule(e,cls);
  if (module) mask|=1;
  if ((*e)->MonitorEnter(e,obj)==JNI_OK && (*e)->MonitorExit(e,obj)==JNI_OK) mask|=2;
  jfieldID f=(*e)->GetFieldID(e,cls,"offset","I");
  jobject reflected=(*e)->ToReflectedField(e,cls,f,JNI_FALSE);
  if ((*e)->FromReflectedField(e,reflected)==f) mask|=4;
  jmethodID m=(*e)->GetStaticMethodID(e,cls,"twice","(I)I");
  jobject method=(*e)->ToReflectedMethod(e,cls,m,JNI_TRUE);
  if ((*e)->FromReflectedMethod(e,method)==m) mask|=8;
  if (!(*e)->IsVirtualThread(e,thread)) mask|=16;
  if (!(*e)->FindClass(e,"probes/UnknownClass") && (*e)->ExceptionCheck(e)) {
    (*e)->ExceptionClear(e);
    mask|=32;
  }
  jintArray empty=(*e)->NewIntArray(e,0);
  jint n=0;
  (*e)->GetIntArrayRegion(e,empty,1,1,&n);
  if ((*e)->ExceptionCheck(e)) {
    (*e)->ExceptionClear(e);
    mask|=64;
  }
  return mask;
}
JNIEXPORT jlong JNICALL PROBE(wide)(JNIEnv *e,jclass cls,jlong x,jdouble y) {
  jmethodID method=(*e)->GetStaticMethodID(e,cls,"wideAdd","(JD)J");
  return (*e)->CallStaticLongMethod(e,cls,method,x,y);
}
JNIEXPORT jint JNICALL PROBE(roundtrip)(JNIEnv *e,jclass cls,jint n) {
  jmethodID m=(*e)->GetStaticMethodID(e,cls,"nested","(I)I");
  return (*e)->CallStaticIntMethod(e,cls,m,n);
}

JNIEXPORT jint JNICALL Java_probes_NativeAccess_blocked(JNIEnv *e,jclass cls) { return 42; }

#include <errno.h>
static jint stored;
jlong doppio_adjust(jlong a, jint b) { return a+b; }
jdouble doppio_mix(jfloat a, jdouble b) { return a*b; }
jshort doppio_narrow(jchar a, jshort b, jbyte c, jboolean d) { return a+b+(d?c:-c); }
void doppio_set_error(jint error) { stored=error; errno=error; }
jint doppio_read(void) { return stored; }
jint doppio_unlisted(void) { return -1; }
