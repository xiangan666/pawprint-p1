package net.pawprint.p1;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.pdf.PdfRenderer;
import android.os.ParcelFileDescriptor;
import android.text.InputType;
import android.util.Base64;
import android.widget.EditText;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.util.function.IntConsumer;

/** Only one selected page crosses the WebView boundary. The source never has a public path. */
final class AiPdf implements Closeable {
    private final PdfRenderer renderer;
    private final int pages;

    static boolean matches(BufferedInputStream in) throws IOException {
        in.mark(5);
        boolean pdf = in.read() == '%' && in.read() == 'P' && in.read() == 'D' && in.read() == 'F' && in.read() == '-';
        in.reset();
        return pdf;
    }

    AiPdf(File cache, BufferedInputStream source) throws IOException {
        File file = File.createTempFile("page-", ".tmp", cache);
        try (RandomAccessFile copy = new RandomAccessFile(file, "rw")) {
            // Unlink before writing so even process death cannot leave a PDF behind.
            if (!file.delete()) throw new IOException();
            byte[] buffer = new byte[16384];
            int total = 0;
            for (int n; (n = source.read(buffer)) != -1;) {
                if (n <= 0 || (total += n) > 16 * 1024 * 1024) throw new IOException();
                copy.write(buffer, 0, n);
            }
            copy.seek(0);
            ParcelFileDescriptor descriptor = ParcelFileDescriptor.dup(copy.getFD());
            try { renderer = new PdfRenderer(descriptor); }
            catch (IOException | RuntimeException | Error e) { descriptor.close(); throw e; }
        }
        pages = renderer.getPageCount();
        if (pages < 1) { close(); throw new IOException(); }
    }

    interface PageChoice { void close(); }

    PageChoice choose(Activity activity, IntConsumer result) {
        EditText number = new EditText(activity);
        number.setInputType(InputType.TYPE_CLASS_NUMBER);
        number.setSingleLine();
        number.setText("1");
        number.selectAll();
        AlertDialog dialog = new AlertDialog.Builder(activity).setTitle("添加 PDF 选页")
                .setMessage("共 " + pages + " 页。输入页码，预览后再发送。每次选择一页，需视觉模型。")
                .setView(number).setNegativeButton("取消", null).setPositiveButton("生成预览", null).create();
        dialog.setOnDismissListener(d -> result.accept(-1));
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(button -> {
            int page = 0;
            try { page = Integer.parseInt(number.getText().toString()); }
            catch (NumberFormatException ignored) { /* Use the same range hint for invalid input. */ }
            if (page < 1 || page > pages) { number.setError("请输入 1 至 " + pages + " 的页码"); return; }
            dialog.setOnDismissListener(null);
            dialog.dismiss();
            result.accept(page - 1);
        });
        return dialog::dismiss;
    }

    String jpeg(int index) throws IOException {
        try (PdfRenderer.Page page = renderer.openPage(index)) {
            int w = page.getWidth(), h = page.getHeight();
            if (w <= 0 || h <= 0) throw new IOException();
            double scale = 1024.0 / Math.max(w, h);
            Bitmap image = Bitmap.createBitmap(Math.max(1, (int)Math.round(w * scale)),
                    Math.max(1, (int)Math.round(h * scale)), Bitmap.Config.ARGB_8888);
            try {
                image.eraseColor(Color.WHITE);
                page.render(image, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                if (!image.compress(Bitmap.CompressFormat.JPEG, 90, bytes) || bytes.size() > 1024 * 1024) throw new IOException();
                return Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
            } finally { image.recycle(); }
        }
    }

    @Override public void close() { renderer.close(); }
}
