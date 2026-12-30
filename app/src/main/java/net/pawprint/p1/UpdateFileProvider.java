package net.pawprint.p1;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;

/** A temporary read grant covers one verified APK, never a directory or the download staging files. */
public final class UpdateFileProvider extends ContentProvider {
    static final String MIME = "application/vnd.android.package-archive";
    static UpdateFiles files(Context context) { return new UpdateFiles(context.getNoBackupFilesDir()); }

    // Exercise the same provider path the installer will use before asking Android to open it.
    static Uri checkedUri(Context context, File apk, long expected) throws IOException {
        Uri uri = Uri.parse(UpdateFiles.uri(apk));
        try (ParcelFileDescriptor fd = context.getContentResolver().openFileDescriptor(uri, "r")) {
            if (fd == null || fd.getStatSize() != expected) throw new IOException();
        }
        return uri;
    }

    private File resolve(Uri uri) { return files(getContext()).resolve(uri.toString()); }

    @Override public boolean onCreate() { return true; }
    @Override public String getType(Uri uri) { return resolve(uri) == null ? null : MIME; }
    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new FileNotFoundException("Read only");
        File file = resolve(uri);
        if (file == null) throw new FileNotFoundException("安装包已失效，请重新下载");
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }
    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String sort) {
        File file = resolve(uri);
        String[] columns = projection != null ? projection : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        MatrixCursor cursor = new MatrixCursor(columns, 1);
        if (file == null) return cursor;
        MatrixCursor.RowBuilder row = cursor.newRow();
        for (String key : columns) {
            if (OpenableColumns.DISPLAY_NAME.equals(key)) row.add(file.getName());
            else if (OpenableColumns.SIZE.equals(key)) row.add(file.length());
            else if (MediaStore.MediaColumns.MIME_TYPE.equals(key)) row.add(MIME);
            else row.add(null);
        }
        return cursor;
    }
    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues values, String s, String[] args) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String s, String[] args) { throw new UnsupportedOperationException(); }
}
