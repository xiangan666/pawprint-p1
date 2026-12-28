package net.pawprint.p1;

import android.content.ContentResolver;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.PorterDuff;
import android.media.ExifInterface;
import android.net.Uri;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Locale;

/** Decode only a user-selected image. Never give the WebView a file URI or the original EXIF. */
final class CalibrationPhoto {
    private static InputStream open(ContentResolver resolver, Uri uri) throws IOException {
        InputStream input = resolver.openInputStream(uri);
        if (input == null) throw new IOException();
        return input;
    }

    static String decode(ContentResolver resolver, Uri uri, boolean artwork) throws IOException {
        if (uri == null || !"content".equals(uri.getScheme())) throw new IOException();
        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inJustDecodeBounds = true;
        try (InputStream in = open(resolver, uri)) { BitmapFactory.decodeStream(in,null,opts); }
        int w=opts.outWidth, h=opts.outHeight;
        if (Math.min(w,h)<(artwork ? 1 : 160) || Math.max(w,h)>24000 || (long)w*h>160000000L ||
                opts.outMimeType==null || !opts.outMimeType.toLowerCase(Locale.ROOT).startsWith("image/")) throw new IOException();
        int orientation=1;
        try (InputStream in=open(resolver, uri)) {
            orientation = new ExifInterface(in).getAttributeInt(ExifInterface.TAG_ORIENTATION,1);
        } catch (IOException ignored) { /* The asymmetric target also resolves quarter-turns. */ }
        opts.inJustDecodeBounds=false;
        opts.inSampleSize=1;
        int limit = artwork ? 768 : 1280;
        // Leave room for decoder rounding so even a 1px strip scales by at least 0.5.
        int sampleLimit = artwork ? 2 * limit - 1 : 2200;
        while (Math.max(w,h)/opts.inSampleSize>sampleLimit) opts.inSampleSize*=2;
        opts.inPreferredConfig=Bitmap.Config.ARGB_8888;
        opts.inMutable=artwork;
        Bitmap image;
        try (InputStream in=open(resolver, uri)) { image=BitmapFactory.decodeStream(in,null,opts); }
        if (image==null) throw new IOException();
        try {
            if (artwork && image.hasAlpha()) {
                // JPEG has no alpha: composite the icon over white paper before resizing.
                new Canvas(image).drawColor(Color.WHITE, PorterDuff.Mode.DST_OVER);
                image.setHasAlpha(false);
            }
            Matrix m=new Matrix();
            switch (orientation) {
                case 2: m.setScale(-1,1); break;
                case 3: m.setRotate(180); break;
                case 4: m.setScale(1,-1); break;
                case 5: m.setRotate(90); m.postScale(-1,1); break;
                case 6: m.setRotate(90); break;
                case 7: m.setRotate(-90); m.postScale(-1,1); break;
                case 8: m.setRotate(-90); break;
            }
            float scale=Math.min(1f,(float)limit/Math.max(image.getWidth(),image.getHeight()));
            m.postScale(scale,scale);
            Bitmap view=m.isIdentity() ? image : Bitmap.createBitmap(image,0,0,image.getWidth(),image.getHeight(),m,true);
            try {
                ByteArrayOutputStream out=new ByteArrayOutputStream();
                for(int quality:new int[]{93,82,68,50}) {
                    out.reset();
                    if(view.compress(Bitmap.CompressFormat.JPEG,quality,out) && out.size()<=590000)
                        return Base64.encodeToString(out.toByteArray(),Base64.NO_WRAP);
                }
                throw new IOException();
            } finally { if(view!=image) view.recycle(); }
        } finally { image.recycle(); }
    }
}
