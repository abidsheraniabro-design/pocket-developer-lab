package com.pocketdevlab.app.linux;

import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/** Android implementation backed by bionic syscalls. */
final class AndroidFileOps implements FileOps {

    @Override
    public void setMode(File file, int mode) throws IOException {
        try {
            Os.chmod(file.getAbsolutePath(), mode & 0777);
        } catch (ErrnoException e) {
            throw new IOException("chmod " + file + ": " + e.getMessage(), e);
        }
    }

    @Override
    public void createSymlink(String target, File link) throws IOException {
        try {
            Os.symlink(target, link.getAbsolutePath());
        } catch (ErrnoException e) {
            // Some Android filesystems disallow symlinks; fall back to a copy
            // when the target is a plain file inside the same rootfs.
            File resolved = link.getParentFile() == null
                    ? new File(target)
                    : new File(link.getParentFile(), target);
            if (resolved.isFile()) {
                copyFile(resolved, link);
                return;
            }
            throw new IOException("symlink " + link + " -> " + target + ": " + e.getMessage(), e);
        }
    }

    @Override
    public void copyFile(File source, File target) throws IOException {
        if (!source.isFile()) {
            throw new IOException("hardlink target missing: " + source);
        }
        File parent = target.getParentFile();
        if (parent != null && !parent.isDirectory() && !parent.mkdirs()) {
            throw new IOException("mkdirs " + parent);
        }
        try (InputStream in = new FileInputStream(source);
             OutputStream out = new FileOutputStream(target)) {
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = in.read(buffer)) != -1) {
                out.write(buffer, 0, read);
            }
        }
    }

    @Override
    public void delete(File file) {
        deleteRecursive(file);
    }

    /** Deletes a tree without following symlinks. */
    static void deleteRecursive(File file) {
        if (file == null || !file.exists()) return;
        try {
            android.system.StructStat stat = Os.lstat(file.getAbsolutePath());
            if ((stat.st_mode & OsConstants.S_IFMT) == OsConstants.S_IFLNK) {
                Os.remove(file.getAbsolutePath());
                return;
            }
        } catch (ErrnoException ignored) {
            return;
        }
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File child : children) deleteRecursive(child);
            }
        }
        //noinspection ResultOfMethodCallIgnored
        file.delete();
    }
}
