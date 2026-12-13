package com.pocketdevlab.app.linux;

import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.os.StatFs;
import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import android.system.StructStat;
import android.util.Log;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Installs and maintains the bundled Ubuntu 24.04 arm64 userland.
 *
 * Everything lives in the app's private storage:
 *   files/linux/rootfs        extracted Ubuntu
 *   files/linux/bin/proot     PRoot binary
 *   files/linux/lib           PRoot runtime libraries
 *   files/linux/libexec/proot PRoot loader
 *   files/linux/workspace     projects exposed to the guest at /workspace
 *
 * No root, no chroot, no Termux installation.
 */
final class LinuxInstaller {

    private static final String TAG = "PdlLinux";
    static final int BOOTSTRAP_VERSION = 1;

    private static final String ASSET_BOOTSTRAP = "linux/bootstrap.tar.xz";
    private static final String ASSET_PROOT = "linux/bin/proot";
    private static final String ASSET_PTY = "linux/bin/pdlpty";
    private static final String ASSET_LOADER = "linux/libexec/proot/loader";
    private static final String ASSET_TALLOC = "linux/lib/libtalloc.so.2";
    private static final String ASSET_SHMEM = "linux/lib/libandroid-shmem.so";

    private final Context context;
    private final File linuxDir;
    private final File rootfs;
    private final File binDir;
    private final File libDir;
    private final File libexecDir;
    private final File tmpDir;
    private final File workspaceRoot;
    private final File marker;

    LinuxInstaller(Context context) {
        this.context = context.getApplicationContext();
        this.linuxDir = new File(this.context.getFilesDir(), "linux");
        this.rootfs = new File(linuxDir, "rootfs");
        this.binDir = new File(linuxDir, "bin");
        this.libDir = new File(linuxDir, "lib");
        this.libexecDir = new File(linuxDir, "libexec/proot");
        this.tmpDir = new File(linuxDir, "tmp");
        this.workspaceRoot = new File(linuxDir, "workspace");
        this.marker = new File(linuxDir, "installed.json");
    }

    File getRootfs() { return rootfs; }
    File getBinDir() { return binDir; }
    File getLibDir() { return libDir; }
    File getLibexecDir() { return libexecDir; }
    File getTmpDir() { return tmpDir; }
    File getWorkspaceRoot() { return workspaceRoot; }
    File getLinuxDir() { return linuxDir; }

    File getProot() { return new File(binDir, "proot"); }
    File getPdlPty() { return new File(binDir, "pdlpty"); }
    File getLoader() { return new File(libexecDir, "loader"); }
    File getTalloc() { return new File(libDir, "libtalloc.so.2"); }
    File getShmem() { return new File(libDir, "libandroid-shmem.so"); }

    boolean isInstalled() {
        return marker.isFile() && new File(rootfs, "bin/bash").isFile()
                && new File(rootfs, "usr/bin/apt-get").isFile();
    }

    boolean toolsReady() {
        return getProot().isFile() && getPdlPty().isFile() && getLoader().isFile()
                && getTalloc().isFile() && getShmem().isFile();
    }

    int installedVersion() {
        if (!marker.isFile()) return -1;
        try {
            JSONObject json = new JSONObject(readSmallText(marker));
            return json.optInt("version", -1);
        } catch (Exception e) {
            return -1;
        }
    }

    long installedBytes() {
        if (!marker.isFile()) return 0;
        try {
            JSONObject json = new JSONObject(readSmallText(marker));
            return json.optLong("bytes", 0);
        } catch (Exception e) {
            return 0;
        }
    }

    JSONObject statusJson() {
        JSONObject json = new JSONObject();
        try {
            json.put("available", true);
            json.put("installed", isInstalled());
            json.put("toolsReady", toolsReady());
            json.put("bootstrapVersion", BOOTSTRAP_VERSION);
            json.put("version", installedVersion());
            json.put("size", installedBytes());
            json.put("needsReset", isInstalled() && installedVersion() != BOOTSTRAP_VERSION);
            json.put("rootfs", rootfs.getAbsolutePath());
            json.put("arch", android.os.Build.SUPPORTED_ABIS.length > 0
                    ? android.os.Build.SUPPORTED_ABIS[0] : "");
        } catch (Exception e) {
            try { json.put("error", e.getMessage()); } catch (Exception ignored) { }
        }
        return json;
    }

    void ensureTools() throws IOException {
        mkdirs(linuxDir);
        mkdirs(binDir);
        mkdirs(libDir);
        mkdirs(libexecDir);
        mkdirs(tmpDir);
        mkdirs(workspaceRoot);

        copyAsset(ASSET_PROOT, getProot(), 0755);
        copyAsset(ASSET_PTY, getPdlPty(), 0755);
        copyAsset(ASSET_LOADER, getLoader(), 0755);
        copyAsset(ASSET_TALLOC, getTalloc(), 0755);
        copyAsset(ASSET_SHMEM, getShmem(), 0755);
    }

    void install(ProgressListener listener) throws IOException {
        if (listener == null) listener = (percent, message) -> { };
        final TarXzExtractor.Listener tarListener = listener::onProgress;
        ensureTools();
        listener.onProgress(1, "Preparing the Linux runtime…");
        long freeBytes = new StatFs(linuxDir.getAbsolutePath()).getAvailableBytes();
        long requiredBytes = 360L * 1024 * 1024 + (rootfs.exists() ? 340L * 1024 * 1024 : 0);
        if (freeBytes < requiredBytes) {
            throw new IOException(String.format(Locale.US,
                    "Not enough free storage: %d MB available, about %d MB needed",
                    freeBytes / (1024 * 1024), requiredBytes / (1024 * 1024)));
        }

        File staging = new File(linuxDir, "rootfs.new");
        AndroidFileOps ops = new AndroidFileOps();
        AndroidFileOps.deleteRecursive(staging);
        if (!staging.mkdirs()) throw new IOException("Cannot create " + staging);

        long total;
        try (android.content.res.AssetFileDescriptor afd =
                     context.getAssets().openFd(ASSET_BOOTSTRAP)) {            total = afd.getLength();
            try (InputStream in = afd.createInputStream()) {
                TarXzExtractor extractor = new TarXzExtractor(staging, ops, tarListener);
                int entries = extractor.extract(in, total);
                Log.i(TAG, "Extracted " + entries + " rootfs entries");
            }
        } catch (IOException e) {
            // AAPT may have compressed the asset unexpectedly; still try the
            // stream path, with progress driven by the extractor's entries.
            try (InputStream in = context.getAssets().open(ASSET_BOOTSTRAP)) {
                TarXzExtractor extractor = new TarXzExtractor(staging, ops, tarListener);
                int entries = extractor.extract(in, 0);
                Log.i(TAG, "Extracted " + entries + " rootfs entries (stream mode)");
            } catch (IOException second) {
                AndroidFileOps.deleteRecursive(staging);
                throw second;
            }
        }

        verifyRootfs(staging);
        listener.onProgress(97, "Configuring Ubuntu…");
        writeSystemFiles(staging);
        int rewrites = rewriteTermuxPaths(staging);
        if (rewrites > 0) Log.i(TAG, "Rewrote " + rewrites + " Termux path references");

        long bytes = treeSize(staging);
        File old = new File(linuxDir, "rootfs.old");
        AndroidFileOps.deleteRecursive(old);
        if (rootfs.exists() && !rootfs.renameTo(old)) {
            AndroidFileOps.deleteRecursive(staging);
            throw new IOException("Cannot replace the previous rootfs");
        }
        if (!staging.renameTo(rootfs)) {
            if (old.exists()) old.renameTo(rootfs);
            AndroidFileOps.deleteRecursive(staging);
            throw new IOException("Cannot activate the new rootfs");
        }
        AndroidFileOps.deleteRecursive(old);

        JSONObject json = new JSONObject();
        try {
            json.put("version", BOOTSTRAP_VERSION);
            json.put("bytes", bytes);
            json.put("installedAt", System.currentTimeMillis());
        } catch (Exception ignored) { }
        writeSmallText(marker, json.toString(), 0644);
        listener.onProgress(100, "Ubuntu 24.04 is ready");
    }

    void deleteRuntime() {
        AndroidFileOps.deleteRecursive(rootfs);
        AndroidFileOps.deleteRecursive(new File(linuxDir, "rootfs.new"));
        AndroidFileOps.deleteRecursive(new File(linuxDir, "rootfs.old"));
        //noinspection ResultOfMethodCallIgnored
        marker.delete();
    }

    File workspaceFor(String projectId) {
        String safe = safeId(projectId);
        File dir = new File(workspaceRoot, safe);
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        return dir;
    }

    private static String safeId(String value) {
        String id = value == null ? "" : value.replaceAll("[^A-Za-z0-9_-]", "");
        if (id.isEmpty()) id = "default";
        if (id.length() > 64) id = id.substring(0, 64);
        return id;
    }

    private void verifyRootfs(File root) throws IOException {
        String[] required = {
                "bin/bash", "usr/bin/apt-get", "usr/bin/python3",
                "usr/bin/node", "usr/bin/npm", "usr/bin/env"
        };
        for (String relative : required) {
            File file = new File(root, relative);
            if (!file.exists()) {
                throw new IOException("Bootstrap is missing " + relative);
            }
        }
    }

    private void writeSystemFiles(File root) throws IOException {
        writeFile(new File(root, "etc/hosts"),
                "127.0.0.1 localhost\n::1 localhost ip6-localhost ip6-loopback\n", 0644);

        writeFile(new File(root, "etc/apt/apt.conf.d/99pdl"),
                "APT::Sandbox::User \"root\";\n"
                        + "Acquire::Retries \"3\";\n"
                        + "Acquire::http::Timeout \"30\";\n", 0644);

        writeFile(new File(root, "etc/profile.d/pdl.sh"),
                "export LANG=C.UTF-8\n"
                        + "export LC_ALL=C.UTF-8\n"
                        + "export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\n", 0644);

        String bashrc = "export TERM=xterm-256color\n"
                + "export LANG=C.UTF-8\n"
                + "export LC_ALL=C.UTF-8\n"
                + "export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\n"
                + "export PS1='\\[\\e[38;5;42m\\]pdl\\[\\e[0m\\]:\\[\\e[38;5;75m\\]\\w\\[\\e[0m\\]\\$ '\n"
                + "alias ll='ls -alF'\n"
                + "if [ -z \"$PDL_WELCOME\" ]; then\n"
                + "  export PDL_WELCOME=1\n"
                + "  printf '\\033[38;5;42mPocket Developer Lab\\033[0m · Ubuntu 24.04 · PRoot\\n'\n"
                + "  printf '\\033[2mReal Linux on this device — no root, no Termux.\\033[0m\\n'\n"
                + "  printf '\\033[2mProject files: /workspace · Try python3 --version, node -v, npm -v, apt update\\033[0m\\n'\n"
                + "fi\n"
                + "if [ -d /workspace ]; then cd /workspace; fi\n";
        writeFile(new File(root, "root/.bashrc"), bashrc, 0644);
        writeFile(new File(root, "root/.bash_profile"),
                "[ -f ~/.bashrc ] && . ~/.bashrc\n", 0644);

        File workspace = new File(root, "workspace");
        //noinspection ResultOfMethodCallIgnored
        workspace.mkdirs();
        chmod(workspace, 0755);

        File tmp = new File(root, "tmp");
        //noinspection ResultOfMethodCallIgnored
        tmp.mkdirs();
        chmod(tmp, 0777);
        File varTmp = new File(root, "var/tmp");
        //noinspection ResultOfMethodCallIgnored
        varTmp.mkdirs();
        chmod(varTmp, 0777);

        // The bundled rootfs has no real machine id and proot has no systemd.
        File machineId = new File(root, "etc/machine-id");
        //noinspection ResultOfMethodCallIgnored
        machineId.delete();

        writeResolvConf(root);
    }

    void writeResolvConf() {
        if (!isInstalled()) return;
        try {
            writeResolvConf(rootfs);
        } catch (IOException e) {
            Log.w(TAG, "Could not refresh resolv.conf", e);
        }
    }

    private void writeResolvConf(File root) throws IOException {
        List<String> servers = systemDnsServers();
        StringBuilder text = new StringBuilder();
        for (String server : servers) {
            text.append("nameserver ").append(server).append('\n');
        }
        text.append("options timeout:2 attempts:2\n");
        writeFile(new File(root, "etc/resolv.conf"), text.toString(), 0644);
    }

    private List<String> systemDnsServers() {
        List<String> out = new ArrayList<>();
        try {
            ConnectivityManager cm = (ConnectivityManager)
                    context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) {
                Network network = cm.getActiveNetwork();
                LinkProperties props = network == null ? null : cm.getLinkProperties(network);
                if (props != null) {
                    for (InetAddress address : props.getDnsServers()) {
                        String host = address.getHostAddress();
                        if (host == null) continue;
                        int zone = host.indexOf('%');
                        if (zone > 0) host = host.substring(0, zone);
                        if (!host.isEmpty() && !out.contains(host)) out.add(host);
                    }
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "DNS lookup failed; using public resolvers", e);
        }
        if (out.isEmpty()) {
            out.add("1.1.1.1");
            out.add("8.8.8.8");
        }
        return out;
    }

    /**
     * Rewrites text-only Termux prefixes in guest configuration. Binaries are
     * never touched. The runtime itself uses an explicit PROOT_LOADER, so the
     * PRoot copy does not depend on a hardcoded Termux path either.
     */
    private int rewriteTermuxPaths(File root) {
        int[] count = {0};
        String[] dirs = {"etc", "root", "usr/local", "opt", "home"};
        for (String dir : dirs) rewriteDir(new File(root, dir), count);
        return count[0];
    }

    private void rewriteDir(File file, int[] count) {
        if (file == null || count[0] > 500) return;
        if (isSymlink(file)) return;
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children == null) return;
            for (File child : children) rewriteDir(child, count);
            return;
        }
        if (!file.isFile() || file.length() <= 0 || file.length() > 512 * 1024) return;
        byte[] data;
        try {
            data = readAll(file, 512 * 1024);
        } catch (IOException e) {
            return;
        }
        for (byte value : data) if (value == 0) return;
        String text = new String(data, StandardCharsets.ISO_8859_1);
        String next = text
                .replace("/data/data/com.termux/files/usr", "/usr")
                .replace("/data/data/com.termux/files/home", "/root")
                .replace("/data/data/com.termux", "/")
                .replace("com.termux", "com.pocketdevlab.app");
        if (next.equals(text)) return;
        try {
            writeBytes(file, next.getBytes(StandardCharsets.ISO_8859_1), -1);
            count[0] += 1;
        } catch (IOException e) {
            Log.w(TAG, "Path rewrite failed for " + file, e);
        }
    }

    private static boolean isSymlink(File file) {
        try {
            StructStat stat = Os.lstat(file.getAbsolutePath());
            return (stat.st_mode & OsConstants.S_IFMT) == OsConstants.S_IFLNK;
        } catch (ErrnoException e) {
            return false;
        }
    }

    private long treeSize(File file) {
        if (file == null || isSymlink(file)) return 0;
        if (file.isFile()) return file.length();
        File[] children = file.listFiles();
        if (children == null) return 0;
        long total = 0;
        for (File child : children) total += treeSize(child);
        return total;
    }

    private void copyAsset(String asset, File target, int mode) throws IOException {
        mkdirs(target.getParentFile());
        File tmp = new File(target.getParentFile(), target.getName() + ".tmp");
        //noinspection ResultOfMethodCallIgnored
        tmp.delete();
        try (InputStream in = context.getAssets().open(asset);
             OutputStream out = new FileOutputStream(tmp)) {
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
        }
        chmod(tmp, mode);
        //noinspection ResultOfMethodCallIgnored
        target.delete();
        if (!tmp.renameTo(target)) {
            throw new IOException("Cannot install " + target);
        }
        chmod(target, mode);
    }

    private void writeFile(File file, String content, int mode) throws IOException {
        writeBytes(file, content.getBytes(StandardCharsets.UTF_8), mode);
    }

    private void writeBytes(File file, byte[] content, int mode) throws IOException {
        File parent = file.getParentFile();
        if (parent != null) mkdirs(parent);
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(content);
        }
        if (mode >= 0) chmod(file, mode);
    }

    private void writeSmallText(File file, String content, int mode) throws IOException {
        writeFile(file, content, mode);
    }

    private String readSmallText(File file) throws IOException {
        return new String(readAll(file, 64 * 1024), StandardCharsets.UTF_8);
    }

    private static byte[] readAll(File file, int limit) throws IOException {
        try (InputStream in = new FileInputStream(file);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = in.read(buffer)) != -1) {
                out.write(buffer, 0, read);
                if (out.size() > limit) break;
            }
            return out.toByteArray();
        }
    }

    private static void mkdirs(File dir) throws IOException {
        if (dir == null || dir.isDirectory()) return;
        if (!dir.mkdirs() && !dir.isDirectory()) throw new IOException("Cannot create " + dir);
    }

    private static void chmod(File file, int mode) {
        try {
            Os.chmod(file.getAbsolutePath(), mode);
        } catch (ErrnoException e) {
            Log.w(TAG, "chmod failed for " + file + ": " + e.getMessage());
        }
    }

    /** Called by the manager while a long extraction is running. */
    interface ProgressListener {
        void onProgress(int percent, String message);
    }
}
