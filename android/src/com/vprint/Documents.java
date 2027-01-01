package com.vprint;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.pdf.PdfRenderer;
import android.os.ParcelFileDescriptor;
import com.vprint.core.Raster;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;

/** Renders PDF, PNG and JPEG documents onto white sheets. */
final class Documents implements Raster.Renderer {
    /** Rotate when the page is landscape, then fit and centre on the sheet. */
    private static Matrix fit(int contentW, int contentH, int w, int h) {
        Matrix m = new Matrix();
        float cw = contentW, ch = contentH;
        if (contentW > contentH) {
            m.postRotate(90);
            m.postTranslate(contentH, 0);
            cw = contentH;
            ch = contentW;
        }
        float s = Math.min(w / cw, h / ch);
        m.postScale(s, s);
        m.postTranslate((w - cw * s) / 2, (h - ch * s) / 2);
        return m;
    }

    private static Raster.Sheet sheet(final Bitmap b) {
        return new Raster.Sheet() {
            @Override public void row(int y, int[] into) { b.getPixels(into, 0, into.length, 0, y, into.length, 1); }
            @Override public void close() { b.recycle(); }
        };
    }

    private static Bitmap blank(int w, int h) {
        Bitmap b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        b.eraseColor(Color.WHITE);
        return b;
    }

    @Override
    public Raster.Pages open(final File file) throws Exception {
        int first;
        FileInputStream in = new FileInputStream(file);
        try {
            first = in.read();
        } finally {
            in.close();
        }
        if (first == '%') {
            final PdfRenderer pdf = new PdfRenderer(ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY));
            return new Raster.Pages() {
                @Override public int count() { return pdf.getPageCount(); }
                @Override public Raster.Sheet render(int i, int w, int h) {
                    PdfRenderer.Page page = pdf.openPage(i);
                    try {
                        Bitmap b = blank(w, h);
                        page.render(b, null, fit(page.getWidth(), page.getHeight(), w, h), PdfRenderer.Page.RENDER_MODE_FOR_PRINT);
                        return sheet(b);
                    } finally {
                        page.close();
                    }
                }
                @Override public void close() { pdf.close(); }
            };
        }
        return new Raster.Pages() {
            @Override public int count() { return 1; }
            @Override public Raster.Sheet render(int i, int w, int h) throws IOException {
                BitmapFactory.Options o = new BitmapFactory.Options();
                o.inJustDecodeBounds = true;
                BitmapFactory.decodeFile(file.getPath(), o);
                o.inSampleSize = 1;
                while (Math.max(o.outWidth, o.outHeight) / o.inSampleSize > 2 * Math.max(w, h)) o.inSampleSize *= 2;
                o.inJustDecodeBounds = false;
                Bitmap image = BitmapFactory.decodeFile(file.getPath(), o);
                if (image == null) throw new IOException("Not a readable image");
                Bitmap b = blank(w, h);
                new Canvas(b).drawBitmap(image, fit(image.getWidth(), image.getHeight(), w, h), new Paint(Paint.FILTER_BITMAP_FLAG));
                image.recycle();
                return sheet(b);
            }
            @Override public void close() { }
        };
    }
}
