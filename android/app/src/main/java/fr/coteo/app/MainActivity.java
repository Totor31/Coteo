package fr.coteo.app;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/** Cotéo : affiche les pages embarquées dans l'appli et leur donne accès au téléphone. */
public class MainActivity extends Activity {
    /** Domaine réservé par Google à cet usage : rien n'y est jamais demandé sur internet. */
    static final String HOST = "appassets.androidplatform.net";
    static final String DB_URL = "https://raw.githubusercontent.com/Totor31/Coteo/HEAD/data/db.json";
    static final int REQ_CAMERA = 1, REQ_FILE = 2, REQ_SAVE = 3;

    WebView web;
    PermissionRequest pendingCamera;
    ValueCallback<Uri[]> pendingFile;
    String pendingSave;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.setBackgroundColor(0xFF0E1120);
        web.setOverScrollMode(WebView.OVER_SCROLL_NEVER);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);

        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new Phone());
        web.addJavascriptInterface(new Bridge(), "CoteoNative");
        web.loadUrl("https://" + HOST + "/index.html");
        refreshDb();
    }

    static boolean isLocal(Uri u) { return u != null && "https".equals(u.getScheme()) && HOST.equals(u.getHost()); }

    void openOutside(Uri u) {
        String sch = u.getScheme();
        if (!"https".equals(sch) && !"http".equals(sch)) return;
        try { startActivity(new Intent(Intent.ACTION_VIEW, u)); }
        catch (ActivityNotFoundException e) { toast("Aucun navigateur trouvé."); }
    }

    void toast(String t) { Toast.makeText(this, t, Toast.LENGTH_LONG).show(); }

    /* ---------- pages embarquées ---------- */
    class Pages extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            if (isLocal(r.getUrl())) return false;
            openOutside(r.getUrl());
            return true;
        }

        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            if (!isLocal(r.getUrl())) return null;
            String path = r.getUrl().getPath();
            path = path == null || path.equals("/") ? "index.html" : path.substring(1);
            try {
                InputStream in;
                if (path.equals("data/db.json") && dbFile().exists()) in = new FileInputStream(dbFile());
                else in = getAssets().open("www/" + path);
                String m = mime(path);
                boolean text = m.startsWith("text/") || m.contains("json") || m.contains("svg");
                Map<String, String> h = new HashMap<>();
                h.put("Cache-Control", "no-store");
                return new WebResourceResponse(m, text ? "utf-8" : null, 200, "OK", h, in);
            } catch (IOException e) {
                return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<>(), new ByteArrayInputStream(new byte[0]));
            }
        }

        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            v.destroy();
            web = null;
            recreate();
            return true;
        }
    }

    static String mime(String p) {
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js")) return "text/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".woff2")) return "font/woff2";
        return "application/octet-stream";
    }

    /* ---------- caméra et choix de fichier ---------- */
    class Phone extends WebChromeClient {
        @Override public void onPermissionRequest(PermissionRequest r) {
            boolean video = false;
            for (String x : r.getResources()) if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(x)) video = true;
            if (!video || !isLocal(r.getOrigin())) { r.deny(); return; }
            if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) { allowCamera(r); return; }
            if (pendingCamera != null) pendingCamera.deny();
            pendingCamera = r;
            requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA);
        }

        @Override public void onPermissionRequestCanceled(PermissionRequest r) { if (pendingCamera == r) pendingCamera = null; }

        @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
            if (pendingFile != null) pendingFile.onReceiveValue(null);
            pendingFile = cb;
            boolean image = false;
            for (String a : p.getAcceptTypes()) if (a.startsWith("image/")) image = true;
            Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType(image ? "image/*" : "*/*");
            try { startActivityForResult(i, REQ_FILE); }
            catch (ActivityNotFoundException e) { pendingFile = null; toast("Impossible d'ouvrir les fichiers."); return false; }
            return true;
        }
    }

    static void allowCamera(PermissionRequest r) { r.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE}); }

    @Override public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        if (code != REQ_CAMERA || pendingCamera == null) return;
        PermissionRequest r = pendingCamera;
        pendingCamera = null;
        if (res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED) allowCamera(r); else r.deny();
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        Uri u = result == RESULT_OK && data != null ? data.getData() : null;
        if (code == REQ_FILE && pendingFile != null) {
            pendingFile.onReceiveValue(u == null ? null : new Uri[]{u});
            pendingFile = null;
        } else if (code == REQ_SAVE) {
            String txt = pendingSave;
            pendingSave = null;
            if (u == null || txt == null) return;
            try (OutputStream o = getContentResolver().openOutputStream(u, "w")) {
                o.write(txt.getBytes(StandardCharsets.UTF_8));
                toast("Sauvegarde enregistrée");
            } catch (Exception e) { toast("La sauvegarde n'a pas pu être enregistrée."); }
        }
    }

    /* ---------- fonctions appelées par app.js ---------- */
    class Bridge {
        @JavascriptInterface public void save(String name, String text) {
            runOnUiThread(() -> {
                pendingSave = text;
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("application/json").putExtra(Intent.EXTRA_TITLE, name);
                try { startActivityForResult(i, REQ_SAVE); }
                catch (ActivityNotFoundException e) { pendingSave = null; share(name, text); }
            });
        }

        @JavascriptInterface public void share(String title, String text) {
            runOnUiThread(() -> startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain")
                    .putExtra(Intent.EXTRA_SUBJECT, title).putExtra(Intent.EXTRA_TEXT, text), title)));
        }

        @JavascriptInterface public void copy(String text) {
            runOnUiThread(() -> getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Cotéo", text)));
        }

        /** "0" : échec, "1" : enregistrée dans l'appli, "2" : copiée aussi dans Téléchargements. */
        @JavascriptInterface public synchronized String autoSave(String text) {
            byte[] data = text.getBytes(StandardCharsets.UTF_8);
            if (!writeAuto(data)) return "0";
            return writeDownloads(data) ? "2" : "1";
        }

        @JavascriptInterface public synchronized String readAuto() {
            try { return autoFile().exists() ? new String(readAll(autoFile()), StandardCharsets.UTF_8) : ""; }
            catch (IOException e) { return ""; }
        }

        @JavascriptInterface public boolean savePhoto(String name, String base64) {
            if (Build.VERSION.SDK_INT < 29) return false;
            return insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, name, "image/jpeg", Environment.DIRECTORY_PICTURES, Base64.decode(base64, Base64.DEFAULT)) != null;
        }

        @JavascriptInterface public void keepAwake(boolean on) {
            runOnUiThread(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }
    }

    /* ---------- sauvegarde automatique et photos ---------- */
    /** Seul ce dossier est repris par la sauvegarde Google du téléphone (voir res/xml). */
    File autoFile() { return new File(new File(getFilesDir(), "sauvegarde"), "coteo.json"); }

    static byte[] readAll(File f) throws IOException {
        try (InputStream in = new FileInputStream(f); java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream()) {
            byte[] b = new byte[16384];
            int n;
            while ((n = in.read(b)) > 0) o.write(b, 0, n);
            return o.toByteArray();
        }
    }

    boolean writeAuto(byte[] data) {
        File f = autoFile(), tmp = new File(f.getPath() + ".tmp");
        if (!f.getParentFile().isDirectory() && !f.getParentFile().mkdirs()) return false;
        try (FileOutputStream o = new FileOutputStream(tmp)) {
            o.write(data);
            o.getFD().sync();
        } catch (IOException e) { return false; }
        return tmp.renameTo(f); // l'ancienne sauvegarde reste intacte tant que la nouvelle n'est pas complète
    }

    /** Copie dans Téléchargements/Coteo : elle reste sur le téléphone même si l'appli est désinstallée. */
    boolean writeDownloads(byte[] data) {
        if (Build.VERSION.SDK_INT < 29) return false;
        android.content.SharedPreferences p = getSharedPreferences("sauvegarde", MODE_PRIVATE);
        String known = p.getString("uri", null);
        if (known != null) {
            try (OutputStream o = getContentResolver().openOutputStream(Uri.parse(known), "wt")) {
                if (o != null) { o.write(data); return true; }
            } catch (Exception e) { /* fichier supprimé : on en crée un autre */ }
        }
        Uri u = insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, "coteo-sauvegarde-auto.json", "application/json", Environment.DIRECTORY_DOWNLOADS, data);
        if (u == null) return false;
        p.edit().putString("uri", u.toString()).apply();
        return true;
    }

    Uri insert(Uri where, String name, String type, String dir, byte[] data) {
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        v.put(MediaStore.MediaColumns.MIME_TYPE, type);
        v.put(MediaStore.MediaColumns.RELATIVE_PATH, dir + "/Coteo");
        Uri u = null;
        try {
            u = getContentResolver().insert(where, v);
            if (u == null) return null;
            try (OutputStream o = getContentResolver().openOutputStream(u)) { o.write(data); }
            return u;
        } catch (Exception e) {
            if (u != null) try { getContentResolver().delete(u, null, null); } catch (Exception ignored) { }
            return null;
        }
    }

    /* ---------- bouton retour, veille ---------- */
    @Override public void onBackPressed() {
        if (web == null) { finish(); return; }
        web.evaluateJavascript("!!(window.coteoBack&&window.coteoBack())", r -> { if (!"true".equals(r)) finish(); });
    }

    @Override protected void onPause() { super.onPause(); if (web != null) web.onPause(); }

    @Override protected void onResume() { super.onResume(); if (web != null) web.onResume(); }

    @Override protected void onDestroy() {
        if (web != null) { ((android.view.ViewGroup) web.getParent()).removeView(web); web.destroy(); web = null; }
        super.onDestroy();
    }

    /* ---------- prix : base téléchargée depuis GitHub, au plus une fois par jour ---------- */
    File dbFile() { return new File(getFilesDir(), "db.json"); }

    static boolean validDb(File f) {
        if (f.length() < 200_000) return false;
        try (android.util.JsonReader r = new android.util.JsonReader(new java.io.InputStreamReader(new FileInputStream(f), StandardCharsets.UTF_8))) {
            boolean sets = false, cards = false;
            r.beginObject();
            while (r.hasNext()) {
                String k = r.nextName();
                if (k.equals("sets")) sets = true;
                if (k.equals("cards")) cards = true;
                r.skipValue();
            }
            r.endObject();
            return sets && cards;
        } catch (Exception e) { return false; }
    }

    void refreshDb() {
        final File f = dbFile();
        try { // une nouvelle version de l'appli contient une base plus fraîche que l'ancien téléchargement
            long updated = getPackageManager().getPackageInfo(getPackageName(), 0).lastUpdateTime;
            if (f.exists() && f.lastModified() < updated) f.delete();
        } catch (PackageManager.NameNotFoundException ignored) { }
        if (f.exists() && System.currentTimeMillis() - f.lastModified() < 24 * 3600_000L) return;
        new Thread(() -> {
            File tmp = new File(getFilesDir(), "db.tmp");
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(DB_URL).openConnection();
                c.setConnectTimeout(15000);
                c.setReadTimeout(30000);
                if (c.getResponseCode() != 200) return;
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(tmp)) {
                    byte[] b = new byte[16384];
                    int n;
                    while ((n = in.read(b)) > 0) out.write(b, 0, n);
                }
                if (validDb(tmp)) tmp.renameTo(f); // servie au prochain lancement
            } catch (Exception ignored) { }
        }).start();
    }
}
