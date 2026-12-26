package java.util;

import java.io.Externalizable;
import java.io.InvalidObjectException;
import java.io.NotSerializableException;
import java.io.ObjectInput;
import java.io.ObjectOutput;

/** Entry point for the retained LinkedList's covariant reversed method. */
public final class DoppioLinkedList {
  private DoppioLinkedList() {}

  public static <E> LinkedList<E> reversed(LinkedList<E> base) {
    return new Reverse<E>(Objects.requireNonNull(base));
  }

  // A LinkedList result must satisfy the List, Deque and SequencedCollection
  // descriptors too. All element storage belongs to the original list.
  private static final class Reverse<E> extends LinkedList<E> implements Externalizable {
    private static final long serialVersionUID = 1L;
    private final LinkedList<E> base;
    private final List<E> list;

    Reverse(LinkedList<E> base) {
      this.base = base;
      this.list = new DoppioReverseList<E>(base);
    }

    public LinkedList<E> reversed() { return base; }
    public int size() { return base.size(); }
    public boolean contains(Object value) { return base.contains(value); }
    public void clear() { base.clear(); }

    public E get(int index) { return list.get(index); }
    public E set(int index, E value) { return list.set(index, value); }
    public void add(int index, E value) { list.add(index, value); }
    public E remove(int index) { return list.remove(index); }
    public int indexOf(Object value) { return list.indexOf(value); }
    public int lastIndexOf(Object value) { return list.lastIndexOf(value); }
    public boolean addAll(Collection<? extends E> values) { return list.addAll(values); }
    public boolean addAll(int index, Collection<? extends E> values) { return list.addAll(index, values); }
    public List<E> subList(int from, int to) { return list.subList(from, to); }
    public void sort(Comparator<? super E> comparator) { list.sort(comparator); }
    public Object[] toArray() { return list.toArray(); }
    public <T> T[] toArray(T[] array) { return list.toArray(array); }
    public ListIterator<E> listIterator(int index) { return list.listIterator(index); }
    public Iterator<E> iterator() { return base.descendingIterator(); }
    public Iterator<E> descendingIterator() { return base.iterator(); }
    public Spliterator<E> spliterator() { return list.spliterator(); }

    public E getFirst() { return base.getLast(); }
    public E getLast() { return base.getFirst(); }
    public void addFirst(E value) { base.addLast(value); }
    public void addLast(E value) { base.addFirst(value); }
    public boolean offerFirst(E value) { return base.offerLast(value); }
    public boolean offerLast(E value) { return base.offerFirst(value); }
    public E peekFirst() { return base.peekLast(); }
    public E peekLast() { return base.peekFirst(); }
    public E pollFirst() { return base.pollLast(); }
    public E pollLast() { return base.pollFirst(); }
    public E removeFirst() { return base.removeLast(); }
    public E removeLast() { return base.removeFirst(); }
    public boolean removeFirstOccurrence(Object value) { return base.removeLastOccurrence(value); }
    public boolean removeLastOccurrence(Object value) { return base.removeFirstOccurrence(value); }
    public boolean add(E value) { addLast(value); return true; }
    public boolean offer(E value) { return offerLast(value); }
    public E element() { return getFirst(); }
    public E peek() { return peekFirst(); }
    public E poll() { return pollFirst(); }
    public E remove() { return removeFirst(); }
    public boolean remove(Object value) { return removeFirstOccurrence(value); }
    public void push(E value) { addFirst(value); }
    public E pop() { return removeFirst(); }

    // Never let LinkedList copy or serialize the unused superclass links.
    public Object clone() { return new LinkedList<E>(this); }
    public void writeExternal(ObjectOutput out) throws NotSerializableException {
      throw new NotSerializableException(getClass().getName());
    }
    public void readExternal(ObjectInput in) throws InvalidObjectException {
      throw new InvalidObjectException("Reverse view");
    }
  }
}
