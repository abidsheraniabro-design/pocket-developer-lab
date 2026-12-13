package com.pocketdevlab.app.linux;

import org.tukaani.xz.XZInputStream;

import java.io.BufferedInputStream;
import java.io.EOFException;
import java.io.File;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * Streaming .tar.xz extractor for the bundled Ubuntu rootfs.
 *
 * Deliberately dependency-light: XZ for Java plus a small POSIX/GNU tar reader.
 * Android app storage forbids hardlinks, so hardlink entries are copied. Modes,
 * symlinks, PAX paths and GNU long names are honoured.
 */
final class TarXzExtractor {

    interface Listener {
        void onProgress(int percent, String message);
    }

    private static final int BLOCK = 512;
    private static final int MAX_META = 1024 * 1024;

    private final FileOps ops;
    private final Listener listener;
    private final File destination;
    private final String destinationCanonical;
    private final List<File> directoryModes = new ArrayList<>();
    private final List<Integer> directoryModeValues = new ArrayList<>();

    private long compressedTotal;
    private long bytesRead;
    private int lastPercent = -1;
    private long lastReport;
    private int entries;

    private String pendingName;
    private String pendingLink;
    private String paxName;
    private String paxLink;

    TarXzExtractor(File destination, FileOps ops, Listener listener) {
        this.destination = destination;
        this.listener = listener;
        this.ops = ops;
        String canonical;
        try {
            canonical = destination.getCanonicalPath();
        } catch (IOException e) {
            canonical = destination.getAbsolutePath();
        }
        this.destinationCanonical = canonical;
    }

    int extract(InputStream compressed, long compressedLength) throws IOException {
        compressedTotal = compressedLength;
        if (!destination.isDirectory() && !destination.mkdirs()) {
            throw new IOException("Cannot create " + destination);
        }

        CountingInputStream counting = new CountingInputStream(
                new BufferedInputStream(compressed, 128 * 1024));
        try (XZInputStream xz = new XZInputStream(counting)) {
            byte[] header = new byte[BLOCK];
            while (readBlock(xz, header)) {
                if (isZeroBlock(header)) break;
                handleHeader(xz, header);
                report(false);
            }
        }

        // Apply directory modes after all children are written (some rootfs
        // directories are read-only and would block extraction otherwise).
        for (int i = directoryModes.size() - 1; i >= 0; i--) {
            try {
                ops.setMode(directoryModes.get(i), directoryModeValues.get(i));
            } catch (IOException ignored) {
                // A mode failure must not lose the extracted userland.
            }
        }
        report(true);
        return entries;
    }

    private void handleHeader(InputStream in, byte[] header) throws IOException {
        String name = readString(header, 0, 100);
        String prefix = readString(header, 345, 155);
        if (!prefix.isEmpty()) name = prefix + "/" + name;
        if (pendingName != null) {
            name = pendingName;
            pendingName = null;
        }
        if (paxName != null) {
            name = paxName;
            paxName = null;
        }

        long size = parseNumber(header, 124, 12);
        int mode = (int) parseNumber(header, 100, 8) & 0777;
        char type = (char) (header[156] & 0xff);
        String link = readString(header, 157, 100);
        if (pendingLink != null) {
            link = pendingLink;
            pendingLink = null;
        }
        if (paxLink != null) {
            link = paxLink;
            paxLink = null;
        }

        verifyChecksum(header, name);
        if (size < 0 || size > 8L * 1024 * 1024 * 1024L) {
            throw new IOException("Unreasonable tar entry size for " + name + ": " + size);
        }

        if (type == 'L' || type == 'K') {
            byte[] data = readData(in, size);
            String value = new String(data, StandardCharsets.UTF_8).replace("\0", "").trim();
            if (type == 'L') pendingName = value;
            else pendingLink = value;
            return;
        }
        if (type == 'x' || type == 'g') {
            byte[] data = readData(in, size);
            parsePax(data, type == 'x');
            return;
        }
        if (type == 'V') {
            skipData(in, size);
            return;
        }

        entries += 1;
        if (type == '5') {
            if (normalize(name).isEmpty()) {
                // The archive root ("." / "./") is the destination itself.
                skipData(in, size);
                return;
            }
            File dir = resolve(name, true);
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
            if (dir.isDirectory()) {
                directoryModes.add(dir);
                directoryModeValues.add(mode);
            }
            skipData(in, size);
            return;
        }
        if (type == '2') {
            File linkFile = resolve(name, true);
            deleteIfExists(linkFile);
            File parent = linkFile.getParentFile();
            if (parent != null) {
                //noinspection ResultOfMethodCallIgnored
                parent.mkdirs();
            }
            ops.createSymlink(link, linkFile);
            skipData(in, size);
            return;
        }
        if (type == '1') {
            File target = resolve(name, true);
            File source = resolve(link, true);
            deleteIfExists(target);
            ops.copyFile(source, target);
            ops.setMode(target, mode);
            skipData(in, size);
            return;
        }
        if (type == '0' || type == 0) {
            File file = resolve(name, false);
            File parent = file.getParentFile();
            if (parent != null && !parent.isDirectory() && !parent.mkdirs()) {
                throw new IOException("Cannot create directory " + parent);
            }
            deleteIfExists(file);
            try (FileOutputStream out = new FileOutputStream(file)) {
                copyExact(in, out, size);
            }
            ops.setMode(file, mode);
            return;
        }

        // Device nodes, FIFOs and other special entries are not usable inside
        // an unprivileged Android app anyway; skip their payload.
        skipData(in, size);
    }

    private void skipData(InputStream in, long size) throws IOException {
        skipFully(in, size);
        skipPadding(in, size);
    }

    private File resolve(String rawName, boolean allowParentSymlinks) throws IOException {
        String name = normalize(rawName);
        if (name.isEmpty()) throw new IOException("Empty tar path");
        File target = new File(destination, name);
        File parent = target.getParentFile();
        if (parent == null) throw new IOException("Unsafe tar path: " + rawName);
        String canonicalParent = parent.getCanonicalPath();
        if (!canonicalParent.equals(destinationCanonical)
                && !canonicalParent.startsWith(destinationCanonical + File.separator)) {
            throw new IOException("Tar path escapes rootfs: " + rawName);
        }
        if (!allowParentSymlinks && target.isDirectory()) {
            throw new IOException("Tar file expected but found directory: " + rawName);
        }
        return target;
    }

    private static String normalize(String value) throws IOException {
        String name = value == null ? "" : value.replace('\\', '/');
        while (name.startsWith("./")) name = name.substring(2);
        while (name.startsWith("/")) name = name.substring(1);
        if (name.isEmpty() || name.equals(".")) return "";
        if (name.indexOf('\0') >= 0) throw new IOException("NUL in tar path");
        String[] parts = name.split("/");
        StringBuilder clean = new StringBuilder();
        for (String part : parts) {
            if (part.isEmpty() || part.equals(".")) continue;
            if (part.equals("..")) throw new IOException("Unsafe tar path: " + value);
            if (clean.length() > 0) clean.append('/');
            clean.append(part);
        }
        return clean.toString();
    }

    private void deleteIfExists(File file) {
        try {
            ops.delete(file);
        } catch (IOException ignored) {
            // Best-effort cleanup before creating a replacement entry.
        }
    }

    private void parsePax(byte[] data, boolean extended) {
        int offset = 0;
        while (offset < data.length) {
            int space = -1;
            for (int i = offset; i < Math.min(data.length, offset + 12); i++) {
                if (data[i] == ' ') { space = i; break; }
            }
            if (space < 0) break;
            int length;
            try {
                length = Integer.parseInt(new String(data, offset, space - offset, StandardCharsets.US_ASCII).trim());
            } catch (NumberFormatException e) {
                break;
            }
            if (length <= 0 || offset + length > data.length) break;
            String record = new String(data, space + 1, offset + length - space - 2, StandardCharsets.UTF_8);
            int eq = record.indexOf('=');
            if (eq > 0) {
                String key = record.substring(0, eq);
                String value = record.substring(eq + 1);
                if (extended) {
                    if ("path".equals(key)) paxName = value;
                    else if ("linkpath".equals(key)) paxLink = value;
                }
            }
            offset += length;
        }
    }

    private byte[] readData(InputStream in, long size) throws IOException {
        if (size > MAX_META) throw new IOException("Tar metadata too large: " + size);
        byte[] data = new byte[(int) size];
        readFully(in, data, 0, data.length);
        skipPadding(in, size);
        return data;
    }

    private void verifyChecksum(byte[] header, String name) throws IOException {
        int stored = (int) parseNumber(header, 148, 8);
        int sum = 0;
        for (int i = 0; i < BLOCK; i++) {
            sum += (i >= 148 && i < 156) ? 32 : (header[i] & 0xff);
        }
        if (stored != sum) {
            throw new IOException("Corrupt tar header (checksum) at " + name);
        }
    }

    private void copyExact(InputStream in, FileOutputStream out, long size) throws IOException {
        byte[] buffer = new byte[64 * 1024];
        long left = size;
        while (left > 0) {
            int read = in.read(buffer, 0, (int) Math.min(buffer.length, left));
            if (read < 0) throw new EOFException("Unexpected end of tar data");
            out.write(buffer, 0, read);
            left -= read;
        }
        skipPadding(in, size);
    }

    private static void skipPadding(InputStream in, long size) throws IOException {
        long padding = (BLOCK - (size % BLOCK)) % BLOCK;
        skipFully(in, padding);
    }

    private static void skipFully(InputStream in, long count) throws IOException {
        byte[] scratch = new byte[4096];
        long left = count;
        while (left > 0) {
            int read = in.read(scratch, 0, (int) Math.min(scratch.length, left));
            if (read < 0) throw new EOFException("Unexpected end of tar stream");
            left -= read;
        }
    }

    private static void readFully(InputStream in, byte[] data, int offset, int length) throws IOException {
        int done = 0;
        while (done < length) {
            int read = in.read(data, offset + done, length - done);
            if (read < 0) throw new EOFException("Unexpected end of tar stream");
            done += read;
        }
    }

    private static boolean readBlock(InputStream in, byte[] header) throws IOException {
        int done = 0;
        while (done < BLOCK) {
            int read = in.read(header, done, BLOCK - done);
            if (read < 0) {
                if (done == 0) return false;
                throw new EOFException("Truncated tar header");
            }
            done += read;
        }
        return true;
    }

    private static boolean isZeroBlock(byte[] block) {
        for (byte value : block) if (value != 0) return false;
        return true;
    }

    private static String readString(byte[] data, int offset, int length) {
        int end = offset;
        while (end < offset + length && data[end] != 0) end++;
        return new String(data, offset, end - offset, StandardCharsets.UTF_8);
    }

    private static long parseNumber(byte[] data, int offset, int length) throws IOException {
        if ((data[offset] & 0x80) != 0) {
            long value = data[offset] & 0x7f;
            for (int i = 1; i < length; i++) {
                value = (value << 8) | (data[offset + i] & 0xff);
            }
            return value;
        }
        String raw = new String(data, offset, length, StandardCharsets.US_ASCII).trim();
        if (raw.isEmpty()) return 0;
        try {
            return Long.parseLong(raw, 8);
        } catch (NumberFormatException e) {
            throw new IOException("Bad tar number: " + raw);
        }
    }

    private void report(boolean force) {
        if (listener == null) return;
        long now = System.currentTimeMillis();
        int percent = compressedTotal > 0
                ? (int) Math.min(99, (bytesRead * 100) / compressedTotal)
                : 0;
        if (force) percent = 100;
        if (percent != lastPercent || now - lastReport > 300) {
            lastPercent = percent;
            lastReport = now;
            listener.onProgress(percent, force ? "Linux runtime ready" : "Extracting Ubuntu 24.04…");
        }
    }

    private final class CountingInputStream extends FilterInputStream {
        CountingInputStream(InputStream in) {
            super(in);
        }

        @Override
        public int read() throws IOException {
            int value = super.read();
            if (value >= 0) bytesRead += 1;
            return value;
        }

        @Override
        public int read(byte[] buffer, int offset, int length) throws IOException {
            int read = super.read(buffer, offset, length);
            if (read > 0) bytesRead += read;
            return read;
        }

        @Override
        public long skip(long count) throws IOException {
            long skipped = super.skip(count);
            if (skipped > 0) bytesRead += skipped;
            return skipped;
        }
    }
}
