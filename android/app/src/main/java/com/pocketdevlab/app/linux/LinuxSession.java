package com.pocketdevlab.app.linux;

import android.content.Context;
import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import android.util.Base64;
import android.util.Log;

import org.json.JSONObject;

import java.io.File;
import java.io.FileDescriptor;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * One live PRoot shell attached to a real PTY.
 *
 * Java writes/reads pipes, pdlpty owns the PTY and forwards window-size
 * changes, and PRoot runs /bin/bash inside the bundled Ubuntu rootfs.
 */
final class LinuxSession {

    private static final String TAG = "PdlLinuxSession";

    private final Context context;
    private final LinuxInstaller installer;
    private final EventSink sink;

    private Process process;
    private OutputStream stdin;
    private Thread reader;
    private volatile boolean running;
    private volatile int generation;

    private FileDescriptor ctrlFd;
    private String fifoPath;
    private int cols = 80;
    private int rows = 24;
    private final Object writeLock = new Object();

    LinuxSession(Context context, LinuxInstaller installer, EventSink sink) {
        this.context = context.getApplicationContext();
        this.installer = installer;
        this.sink = sink;
    }

    boolean isRunning() {
        return running;
    }

    synchronized void start(int requestedCols, int requestedRows, File workspace) throws IOException {
        stopInternal(true);
        if (!installer.isInstalled()) throw new IOException("Linux runtime is not installed");
        if (!installer.toolsReady()) throw new IOException("Terminal tools are missing");
        cols = clamp(requestedCols, 20, 400);
        rows = clamp(requestedRows, 6, 200);

        File helper = new File(context.getApplicationInfo().nativeLibraryDir, "libpdlpty.so");
        if (!helper.isFile()) helper = installer.getPdlPty();
        if (!helper.isFile()) throw new IOException("PTY helper is missing");

        File proot = installer.getProot();
        File rootfs = installer.getRootfs();
        File loader = installer.getLoader();
        File libDir = installer.getLibDir();
        File tmpDir = installer.getTmpDir();
        if (!tmpDir.isDirectory() && !tmpDir.mkdirs()) throw new IOException("Cannot create " + tmpDir);

        // A unique FIFO per session avoids stale writers after a crash.
        File cache = context.getCacheDir();
        fifoPath = new File(cache, "pdl-term-" + android.os.Process.myPid() + "-"
                + System.currentTimeMillis() + ".fifo").getAbsolutePath();
        try {
            Os.mkfifo(fifoPath, 0600);
        } catch (ErrnoException e) {
            makeFifoFallback();
            if (!new File(fifoPath).exists()) {
                throw new IOException("Cannot create PTY control FIFO: " + e.getMessage(), e);
            }
        }

        boolean useWorkspace = workspace != null && workspace.isDirectory();
        String workDir = useWorkspace ? "/workspace" : "/root";

        List<String> cmd = new ArrayList<>();
        cmd.add(helper.getAbsolutePath());
        cmd.add("--cols");
        cmd.add(String.valueOf(cols));
        cmd.add("--rows");
        cmd.add(String.valueOf(rows));
        cmd.add("--fifo");
        cmd.add(fifoPath);
        cmd.add("--");
        cmd.add(proot.getAbsolutePath());
        cmd.add("--link2symlink");
        cmd.add("-0");
        cmd.add("-r");
        cmd.add(rootfs.getAbsolutePath());
        cmd.add("-b");
        cmd.add("/dev");
        cmd.add("-b");
        cmd.add("/proc");
        cmd.add("-b");
        cmd.add("/sys");
        if (useWorkspace) {
            cmd.add("-b");
            cmd.add(workspace.getAbsolutePath() + ":/workspace");
        }
        cmd.add("-w");
        cmd.add(workDir);
        cmd.add("/usr/bin/env");
        cmd.add("-i");
        cmd.add("HOME=/root");
        cmd.add("TERM=xterm-256color");
        cmd.add("LANG=C.UTF-8");
        cmd.add("LC_ALL=C.UTF-8");
        cmd.add("PATH=/root/.npm-global/bin:/root/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin");
        cmd.add("/bin/bash");
        cmd.add("-l");

        ProcessBuilder builder = new ProcessBuilder(cmd);
        builder.redirectErrorStream(true);
        builder.directory(cache);
        builder.environment().put("LD_LIBRARY_PATH", libDir.getAbsolutePath());
        builder.environment().put("PROOT_LOADER", loader.getAbsolutePath());
        builder.environment().put("PROOT_TMP_DIR", tmpDir.getAbsolutePath());
        builder.environment().put("PROOT_NO_SECCOMP", "1");
        builder.environment().put("TMPDIR", tmpDir.getAbsolutePath());

        final int myGeneration = ++generation;
        running = true;
        try {
            process = builder.start();
            stdin = process.getOutputStream();
        } catch (IOException e) {
            running = false;
            cleanupFifo();
            throw new IOException("Cannot start PRoot: " + e.getMessage(), e);
        }

        openControlFifo();

        JSONObject payload = new JSONObject();
        try {
            payload.put("cols", cols);
            payload.put("rows", rows);
            payload.put("workspace", useWorkspace);
        } catch (Exception ignored) { }
        sink.emit("term-start", payload);

        reader = new Thread(() -> readLoop(myGeneration), "pdl-linux-reader");
        reader.setDaemon(true);
        reader.start();
    }

    private void readLoop(int myGeneration) {
        InputStream out = process.getInputStream();
        byte[] buffer = new byte[8192];
        try {
            int read;
            while ((read = out.read(buffer)) != -1) {
                if (read == 0) continue;
                if (myGeneration != generation) return;
                JSONObject payload = new JSONObject();
                try {
                    payload.put("b64", Base64.encodeToString(buffer, 0, read, Base64.NO_WRAP));
                } catch (Exception e) {
                    continue;
                }
                sink.emit("term-data", payload);
            }
        } catch (IOException e) {
            if (myGeneration == generation && running) {
                Log.w(TAG, "PTY read ended: " + e.getMessage());
            }
        }

        int code = -1;
        try {
            code = process.waitFor();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        if (myGeneration != generation) return;
        running = false;
        closeQuietly(stdin);
        stdin = null;
        closeControl();
        cleanupFifo();
        JSONObject payload = new JSONObject();
        try { payload.put("code", code); } catch (Exception ignored) { }
        sink.emit("term-exit", payload);
    }

    void writeBase64(String base64) {
        if (!running || base64 == null) return;
        final byte[] data;
        try {
            data = Base64.decode(base64, Base64.DEFAULT);
        } catch (Exception e) {
            return;
        }
        synchronized (writeLock) {
            if (!running || stdin == null) return;
            try {
                stdin.write(data);
                stdin.flush();
            } catch (IOException e) {
                Log.w(TAG, "PTY write failed", e);
            }
        }
    }

    void resize(int newCols, int newRows) {
        int c = clamp(newCols, 20, 400);
        int r = clamp(newRows, 6, 200);
        if (c == cols && r == rows) return;
        cols = c;
        rows = r;
        if (ctrlFd == null) return;
        byte[] data = (c + " " + r + "\n").getBytes(StandardCharsets.US_ASCII);
        try {
            Os.write(ctrlFd, data, 0, data.length);
        } catch (ErrnoException | java.io.InterruptedIOException e) {
            Log.w(TAG, "PTY resize failed: " + e.getMessage());
            closeControl();
        }
    }

    synchronized void stop() {
        stopInternal(false);
    }

    private void stopInternal(boolean silent) {
        int previous = generation;
        generation += 1;
        running = false;
        closeControl();
        closeQuietly(stdin);
        stdin = null;
        if (process != null) {
            process.destroy();
            try {
                // pdlpty handles SIGTERM and reaps the shell, so this returns
                // promptly. waitFor(timeout) needs API 26; keep minSdk 24 happy.
                process.waitFor();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            process = null;
        }
        cleanupFifo();
        if (!silent && previous == generation - 1) {
            JSONObject payload = new JSONObject();
            try { payload.put("code", -1); } catch (Exception ignored) { }
            sink.emit("term-exit", payload);
        }
    }

    private void openControlFifo() {
        long deadline = System.currentTimeMillis() + 4000;
        while (System.currentTimeMillis() < deadline) {
            try {
                ctrlFd = Os.open(fifoPath, OsConstants.O_WRONLY | OsConstants.O_NONBLOCK, 0);
                return;
            } catch (ErrnoException e) {
                if (e.errno != OsConstants.ENXIO && e.errno != OsConstants.EAGAIN
                        && e.errno != OsConstants.ENOENT) {
                    Log.w(TAG, "PTY control open failed: " + e.getMessage());
                    return;
                }
                try {
                    Thread.sleep(40);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    return;
                }
            }
        }
        Log.w(TAG, "PTY control FIFO was not opened; live resize is disabled");
    }

    private void makeFifoFallback() throws IOException {
        try {
            Process p = new ProcessBuilder("/system/bin/mkfifo", fifoPath)
                    .redirectErrorStream(true).start();
            p.waitFor();
        } catch (Exception e) {
            throw new IOException("mkfifo failed", e);
        }
    }

    private void closeControl() {
        if (ctrlFd != null) {
            try { Os.close(ctrlFd); } catch (ErrnoException ignored) { }
            ctrlFd = null;
        }
    }

    private void cleanupFifo() {
        if (fifoPath == null) return;
        try { Os.remove(fifoPath); } catch (ErrnoException ignored) { }
        fifoPath = null;
    }

    private static void closeQuietly(java.io.Closeable closeable) {
        if (closeable == null) return;
        try { closeable.close(); } catch (IOException ignored) { }
    }

    private static int clamp(int value, int min, int max) {
        return Math.max(min, Math.min(max, value));
    }

    /** Exposed for the AI/non-interactive command runner. */
    static String[] prootPrefix(LinuxInstaller installer, String cwd) {
        return new String[]{
                installer.getProot().getAbsolutePath(),
                "--link2symlink", "-0",
                "-r", installer.getRootfs().getAbsolutePath(),
                "-b", "/dev", "-b", "/proc", "-b", "/sys",
                "-w", cwd
        };
    }

    static void applyProotEnvironment(ProcessBuilder builder, LinuxInstaller installer) {
        builder.environment().put("LD_LIBRARY_PATH", installer.getLibDir().getAbsolutePath());
        builder.environment().put("PROOT_LOADER", installer.getLoader().getAbsolutePath());
        builder.environment().put("PROOT_TMP_DIR", installer.getTmpDir().getAbsolutePath());
        builder.environment().put("PROOT_NO_SECCOMP", "1");
    }
}
