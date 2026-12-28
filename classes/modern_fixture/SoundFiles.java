package classes.modern_test;

import java.io.*;
import javax.sound.SoundClip;

public class SoundFiles {
  public static void main(String... args) throws Exception {
    try { SoundClip.createSoundClip(null); throw new AssertionError(); }
    catch (NullPointerException expected) {}
    File file = new File("doppio-sound-unsupported.dat");
    if (!file.createNewFile()) throw new AssertionError();
    try {
      try { SoundClip.createSoundClip(file); throw new AssertionError(); }
      catch (EOFException expected) {}
      System.out.println("sound=null|empty");
      try (FileOutputStream out = new FileOutputStream(file)) { out.write(new byte[24]); }
      SoundClip clip = SoundClip.createSoundClip(file);
      if (clip.canPlay() || clip.isPlaying()) throw new AssertionError();
      clip.play();
      clip.loop();
      clip.stop();
      if (clip.isPlaying()) throw new AssertionError();
      System.out.println("sound=unrecognized|inactive");
    } finally {
      if (!file.delete()) throw new AssertionError();
    }
    try { SoundClip.createSoundClip(file); throw new AssertionError(); }
    catch (FileNotFoundException expected) {}
    System.out.println("sound=missing");
  }
}
