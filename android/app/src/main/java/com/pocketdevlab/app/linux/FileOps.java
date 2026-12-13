package com.pocketdevlab.app.linux;

import java.io.File;
import java.io.IOException;

/**
 * Small platform abstraction so the tar extractor can be tested on a normal JVM
 * while Android uses {@link android.system.Os} directly.
 */
interface FileOps {
    void setMode(File file, int mode) throws IOException;

    void createSymlink(String target, File link) throws IOException;

    void copyFile(File source, File target) throws IOException;

    /** Deletes a file or a whole tree, never following symlinks. */
    void delete(File file) throws IOException;
}
