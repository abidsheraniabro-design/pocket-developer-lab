/*
 * pdlpty — a tiny PTY proxy for Pocket Developer Lab.
 *
 * The Android WebView owns the terminal UI (xterm.js). This helper gives the
 * guest Linux process a real PTY so bash, readline, colours, Python REPL and
 * interactive tools behave correctly, while the Java layer only has to deal
 * with ordinary stdin/stdout pipes.
 *
 * Layout:
 *   Java  <-- pipes -->  pdlpty  <-- PTY master -->  proot -> /bin/bash
 *                          ^
 *                          |  control FIFO: "COLS ROWS\n"
 *
 * Built for Android with:
 *   clang -O2 -fPIE -pie -o libpdlpty.so pdlpty.c
 *
 * This file is part of Pocket Developer Lab and is distributed under the MIT
 * licence. PRoot itself is GPLv2; see third-party notices in the app.
 */
#define _GNU_SOURCE

#include <errno.h>
#include <fcntl.h>
#include <pty.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/select.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <termios.h>
#include <unistd.h>

static volatile sig_atomic_t g_stop = 0;
static volatile sig_atomic_t g_child_done = 0;
static pid_t g_child = -1;

static void on_signal(int sig) {
  (void)sig;
  g_stop = 1;
}

static void on_child(int sig) {
  (void)sig;
  g_child_done = 1;
}

static int write_all(int fd, const char *buf, size_t len) {
  size_t off = 0;
  while (off < len) {
    ssize_t n = write(fd, buf + off, len - off);
    if (n < 0) {
      if (errno == EINTR) continue;
      return -1;
    }
    off += (size_t)n;
  }
  return 0;
}

static void usage(void) {
  fprintf(stderr,
          "usage: pdlpty [--cols N] [--rows N] [--fifo PATH] -- COMMAND [ARGS...]\n");
}

int main(int argc, char **argv) {
  int cols = 80;
  int rows = 24;
  const char *fifo_path = NULL;
  int i = 1;

  for (; i < argc; i++) {
    if (strcmp(argv[i], "--cols") == 0 && i + 1 < argc) {
      cols = atoi(argv[++i]);
    } else if (strcmp(argv[i], "--rows") == 0 && i + 1 < argc) {
      rows = atoi(argv[++i]);
    } else if (strcmp(argv[i], "--fifo") == 0 && i + 1 < argc) {
      fifo_path = argv[++i];
    } else if (strcmp(argv[i], "--") == 0) {
      i++;
      break;
    } else {
      break;
    }
  }
  if (i >= argc) {
    usage();
    return 2;
  }
  if (cols < 2 || cols > 1000) cols = 80;
  if (rows < 2 || rows > 1000) rows = 24;

  struct winsize ws;
  memset(&ws, 0, sizeof(ws));
  ws.ws_col = (unsigned short)cols;
  ws.ws_row = (unsigned short)rows;

  int master = -1;
  pid_t pid = forkpty(&master, NULL, NULL, &ws);
  if (pid < 0) {
    perror("forkpty");
    return 1;
  }
  if (pid == 0) {
    /* Child: the PTY slave is already stdin/stdout/stderr and the session
     * leader. Execute the requested program directly, without a shell. */
    signal(SIGCHLD, SIG_DFL);
    signal(SIGTERM, SIG_DFL);
    signal(SIGINT, SIG_DFL);
    signal(SIGPIPE, SIG_DFL);
    execvp(argv[i], &argv[i]);
    perror("pdlpty: exec");
    _exit(127);
  }

  g_child = pid;
  signal(SIGCHLD, on_child);
  signal(SIGTERM, on_signal);
  signal(SIGINT, on_signal);
  signal(SIGHUP, on_signal);
  signal(SIGPIPE, SIG_IGN);

  int ctrl_fd = -1;
  if (fifo_path != NULL) {
    /* O_RDWR keeps a writer attached so select() never reports a permanent
     * EOF when Java has not opened its end yet. That removes the start-up
     * race that otherwise disabled live resize. */
    ctrl_fd = open(fifo_path, O_RDWR | O_NONBLOCK);
    if (ctrl_fd < 0) {
      /* Not fatal: the shell still works, only live resize is lost. */
      fprintf(stderr, "pdlpty: control fifo unavailable: %s\n", strerror(errno));
    }
  }

  char buf[8192];
  int exit_code = 0;

  for (;;) {
    if (g_stop) {
      /* Forward termination to the whole guest process group. */
      if (g_child > 0) kill(-g_child, SIGHUP);
      if (g_child > 0) kill(g_child, SIGTERM);
      break;
    }

    fd_set rfds;
    FD_ZERO(&rfds);
    FD_SET(STDIN_FILENO, &rfds);
    FD_SET(master, &rfds);
    int maxfd = master > STDIN_FILENO ? master : STDIN_FILENO;
    if (ctrl_fd >= 0) {
      FD_SET(ctrl_fd, &rfds);
      if (ctrl_fd > maxfd) maxfd = ctrl_fd;
    }

    int ready = select(maxfd + 1, &rfds, NULL, NULL, NULL);
    if (ready < 0) {
      if (errno == EINTR) continue;
      perror("pdlpty: select");
      break;
    }

    if (FD_ISSET(STDIN_FILENO, &rfds)) {
      ssize_t n = read(STDIN_FILENO, buf, sizeof(buf));
      if (n <= 0) {
        /* The WebView session is gone. */
        g_stop = 1;
        if (g_child > 0) kill(-g_child, SIGHUP);
        break;
      }
      if (write_all(master, buf, (size_t)n) != 0) break;
    }

    if (FD_ISSET(master, &rfds)) {
      ssize_t n = read(master, buf, sizeof(buf));
      if (n > 0) {
        if (write_all(STDOUT_FILENO, buf, (size_t)n) != 0) break;
      } else if (n == 0) {
        break;
      } else if (errno != EAGAIN && errno != EINTR) {
        /* EIO is the normal end-of-PTY condition on Linux. */
        break;
      }
    }

    if (ctrl_fd >= 0 && FD_ISSET(ctrl_fd, &rfds)) {
      ssize_t n = read(ctrl_fd, buf, sizeof(buf) - 1);
      if (n > 0) {
        int new_cols = 0;
        int new_rows = 0;
        buf[n] = '\0';
        if (sscanf(buf, "%d %d", &new_cols, &new_rows) == 2 &&
            new_cols >= 2 && new_cols <= 1000 &&
            new_rows >= 2 && new_rows <= 1000) {
          struct winsize nw;
          memset(&nw, 0, sizeof(nw));
          nw.ws_col = (unsigned short)new_cols;
          nw.ws_row = (unsigned short)new_rows;
          ioctl(master, TIOCSWINSZ, &nw);
        }
      } else if (n == 0) {
        /* O_RDWR keeps the FIFO open; a zero-length read carries no command. */
      }
    }

    if (g_child_done) {
      /* Drain whatever the child wrote before exiting. */
      for (;;) {
        ssize_t n = read(master, buf, sizeof(buf));
        if (n > 0) {
          if (write_all(STDOUT_FILENO, buf, (size_t)n) != 0) break;
        } else if (n < 0 && errno == EINTR) {
          continue;
        } else {
          break;
        }
      }
      break;
    }
  }

  if (ctrl_fd >= 0) close(ctrl_fd);

  int status = 0;
  if (g_child > 0) {
    /* Give the child a moment to exit after a hangup. */
    for (int tries = 0; tries < 20; tries++) {
      pid_t got = waitpid(g_child, &status, WNOHANG);
      if (got == g_child) break;
      if (got < 0 && errno != EINTR) break;
      usleep(50000);
    }
    if (g_child_done || g_stop) {
      kill(g_child, SIGKILL);
      waitpid(g_child, &status, 0);
    }
  }
  close(master);

  if (WIFEXITED(status)) exit_code = WEXITSTATUS(status);
  else if (WIFSIGNALED(status)) exit_code = 128 + WTERMSIG(status);
  return exit_code;
}
