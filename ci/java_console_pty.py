"""Compare a single compiled console fixture on two fresh Linux terminals."""

import errno
import fcntl
import json
import os
import pty
import select
import subprocess
import sys
import termios
import time


def control_terminal():
    os.setsid()
    fcntl.ioctl(0, termios.TIOCSCTTY, 0)


def run(command, prompts):
    master, slave = pty.openpty()
    output = bytearray()
    sent = 0
    try:
        with subprocess.Popen(command, stdin=slave, stdout=slave, stderr=slave,
                              preexec_fn=control_terminal) as process:
            os.close(slave)
            slave = None
            try:
                deadline = time.monotonic() + 120
                while True:
                    delay = deadline - time.monotonic()
                    if delay <= 0 or not select.select([master], [], [], delay)[0]:
                        raise TimeoutError(repr(output))
                    try:
                        chunk = os.read(master, 4096)
                    except OSError as error:
                        if error.errno != errno.EIO:
                            raise
                        break
                    if not chunk:
                        break
                    output.extend(chunk)
                    if sent < 2 and output.endswith(prompts[sent]):
                        flags = termios.tcgetattr(master)[3]
                        if bool(flags & termios.ECHO) != (sent == 0):
                            raise RuntimeError("Unexpected echo state at prompt " + str(sent))
                        # Both inputs are fixed synthetic test strings.
                        os.write(master, [b"line\n", b"ab\n"][sent])
                        sent += 1
                status = process.wait(timeout=5)
                if status != 0 or sent != 2 or not output.endswith(b"terminal=ok\r\n"):
                    raise RuntimeError((status, sent, repr(output)))
                if not termios.tcgetattr(master)[3] & termios.ECHO:
                    raise RuntimeError("The terminal echo setting was not restored")
            finally:
                if process.poll() is None:
                    process.kill()
    finally:
        os.close(master)
        if slave is not None:
            os.close(slave)
    return output.decode("utf-8").replace("\r\n", "\n")


def check_redirect(command):
    # The fixture asserts System.console() == null for either redirection.
    master, slave = pty.openpty()
    try:
        for stdin, stdout in [(slave, subprocess.DEVNULL), (subprocess.DEVNULL, slave)]:
            result = subprocess.run(command, stdin=stdin, stdout=stdout, stderr=subprocess.PIPE,
                                    timeout=60)
            if result.returncode or result.stderr:
                raise RuntimeError((result.returncode, result.stderr))
    finally:
        os.close(master)
        os.close(slave)


def main(java, node, runner, classes, name, release):
    args = ["-cp", classes, "classes.modern_test." + name, "tty"]
    prompts = ([b"input 21> ", b"echo off> "] if name == "ConsoleContracts"
               else [b"input 1,5 99%> ", b"echo 2.5 %> "])
    native = run([java, "-XX:-UsePerfData", "-Xverify:all"] + args, prompts)
    guest = run([node, "--no-deprecation", runner, "-Ddoppio.java.release=" + release] + args, prompts)
    if native != guest:
        raise RuntimeError((native, guest))
    if name == "ConsoleContracts":
        check_redirect([java, "-XX:-UsePerfData", "-Xverify:all"] + args[:-1])
        check_redirect([node, "--no-deprecation", runner, "-Ddoppio.java.release=" + release] + args[:-1])
    print(json.dumps({"name": name, "release": int(release), "output": native, "matches": True}))


if __name__ == "__main__":
    main(*sys.argv[1:])
