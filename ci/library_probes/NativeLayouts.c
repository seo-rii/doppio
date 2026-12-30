#include <errno.h>
#include <stdint.h>
#include <stdarg.h>
#include <stddef.h>

struct pair { int32_t key; double value; };
struct sample { struct pair first; struct pair second; };
union slot { uint64_t bits; double real; };

struct pair adjust(struct pair p, double factor) {
  p.key+=10;
  p.value*=factor;
  errno=63;
  return p;
}
double combine(struct sample s) {
  return s.first.key*s.first.value+s.second.key*s.second.value;
}
int64_t shift_bits(union slot value) { return (int64_t)(value.bits>>1); }
int32_t *mark(int32_t *p) {
  if (!p) return NULL;
  p[0]=71;
  return p+1;
}
double accumulate(int32_t count, ...) {
  double total=0;
  va_list ap;
  va_start(ap,count);
  for (int i=0;i<count;i++) total+=va_arg(ap,double);
  va_end(ap);
  return total;
}
int32_t transform(int32_t (*f)(int32_t), int32_t n) { return f(n)+f(n+1); }
int32_t triple(int32_t n) { return n*3; }
struct points { int32_t data[3]; };
int32_t sum_points(struct points p) { return p.data[0]+p.data[1]+p.data[2]; }

int32_t *select_max(int32_t *base,int32_t *(*select)(int32_t *,int32_t *)) {
  if (!base) return select(NULL,NULL);
  int32_t *best=select(base,base+1);
  return best ? select(best,base+2) : NULL;
}

int32_t bump_alias(int32_t *base, int32_t *second) {
  if (base+1!=second) return -1;
  base[1]+=2;
  *second+=3;
  return base[1];
}
int64_t bump_long(int64_t *p) { return ++*p; }

struct pair visit_pair(struct pair (*visit)(struct pair,int32_t),struct pair p) {
  struct pair value=visit(p,5);
  value.key+=p.key;
  return value;
}
struct sample visit_sample(struct sample (*visit)(struct sample),struct sample s) {
  return visit(s);
}

struct cursor { int32_t left; int32_t *data; };
struct range { struct cursor position; int32_t *limit; };
struct range advance_range(struct range r) {
  if (r.position.data && r.position.left>0) {
    *r.position.data+=17;
    r.position.data++;
    r.position.left--;
  }
  return r;
}

struct cursor unregistered_pointer(void) {
  static int32_t sentinel;
  return (struct cursor){1,&sentinel};
}

struct range visit_range(struct range (*visit)(struct cursor,struct range),struct range r) {
  if (r.position.data) r.position.data++;
  struct range out=visit(r.position,r);
  if (out.position.data) *out.position.data+=2;
  return out;
}
struct cursor visit_external(struct cursor (*visit)(struct cursor),int32_t inbound) {
  struct cursor empty={0,NULL};
  return visit(inbound ? unregistered_pointer() : empty);
}

union narrow { uint32_t tag; double real; };
union mixed { struct pair item; double coordinates[2]; };
union reverse { struct { double value; int32_t key; } item; double coordinates[2]; };

union narrow change_tag(union narrow n) {
  n.tag+=9;
  return n;
}
union reverse change_order(union mixed m, union narrow n) {
  union reverse result;
  result.item.key=m.item.key+n.tag;
  result.item.value=m.item.value+0.75;
  return result;
}
