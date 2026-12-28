package javax.sound;

import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.util.Objects;
import javax.sound.sampled.AudioInputStream;
import javax.sound.sampled.AudioSystem;
import javax.sound.sampled.Clip;
import javax.sound.sampled.LineUnavailableException;
import javax.sound.sampled.UnsupportedAudioFileException;

/** Sampled clips require both a decoder and a mixer on the host. */
public final class SoundClip {
  private final Clip clip;

  private SoundClip(Clip clip) { this.clip = clip; }

  public static SoundClip createSoundClip(File file) throws IOException {
    Objects.requireNonNull(file);
    try (DataInputStream stream = new DataInputStream(new FileInputStream(file))) {
      stream.readInt();
    }
    try (AudioInputStream stream = AudioSystem.getAudioInputStream(file)) {
      Clip line = AudioSystem.getClip();
      try {
        line.open(stream);
        return new SoundClip(line);
      } catch (IOException | LineUnavailableException | RuntimeException failure) {
        line.close();
        throw failure;
      }
    } catch (UnsupportedAudioFileException | IllegalArgumentException | LineUnavailableException |
        UnsatisfiedLinkError unavailable) {
      return new SoundClip(null);
    }
  }

  public boolean canPlay() { return clip != null && clip.isOpen(); }
  public boolean isPlaying() { return canPlay() && clip.isRunning(); }

  public void play() { start(0); }
  public void loop() { start(Clip.LOOP_CONTINUOUSLY); }

  private synchronized void start(int count) {
    if (canPlay()) {
      clip.stop();
      clip.setFramePosition(0);
      clip.loop(count);
    }
  }

  public synchronized void stop() {
    if (canPlay()) clip.stop();
  }
}
