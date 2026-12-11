"""Builds the Android project from the flat files in this repo. Run by the GitHub workflow.
Nothing here needs to be run by hand."""
import math, os, re, shutil, subprocess
from PIL import Image, ImageDraw


def sh(*a):
    print('+', ' '.join(a), flush=True)
    subprocess.run(a, check=True)


# MB_PLAY=1 builds the Google Play version: its own app id, no self-updater, no "install packages" permission.
PLAY = os.environ.get('MB_PLAY') == '1'
PLAY_ID = 'com.famneedme.app'


# 1. Assemble the web app folder (www) ---------------------------------------------------------
shutil.rmtree('www', ignore_errors=True)
os.makedirs('www/vendor/images')
os.makedirs('www/fonts')
for f in ('index.html', 'app.js', 'core.js', 'style.css', 'version.js'):
    shutil.copy(f, 'www/' + f)
lf = 'node_modules/leaflet/dist/'
shutil.copy(lf + 'leaflet.js', 'www/vendor/leaflet.js')
shutil.copy(lf + 'leaflet.css', 'www/vendor/leaflet.css')
for f in os.listdir(lf + 'images'):
    shutil.copy(lf + 'images/' + f, 'www/vendor/images/' + f)
for w in ('500', '700'):
    n = 'oswald-latin-%s-normal.woff2' % w
    shutil.copy('node_modules/@fontsource/oswald/files/' + n, 'www/fonts/' + n)

# 2. Create the Android project ---------------------------------------------------------------
shutil.rmtree('android', ignore_errors=True)
sh('npx', 'cap', 'add', 'android')


def edit(path, fn):
    s = open(path, encoding='utf-8').read()
    t = fn(s)
    assert t != s, 'patch did not change ' + path
    open(path, 'w', encoding='utf-8').write(t)


# 3. Version number, signing key, permissions -------------------------------------------------
def gradle(s):
    s = s.replace('\nandroid {', '''
def mbVersionCode = Integer.parseInt(System.getenv("MB_VERSION_CODE") ?: "1")
def mbVersionName = System.getenv("MB_VERSION_NAME") ?: "1.0"

android {''', 1)
    s = re.sub(r'versionCode \d+', 'versionCode mbVersionCode', s)
    s = re.sub(r'versionName "[^"]*"', 'versionName mbVersionName', s)
    if PLAY:
        s, n = re.subn(r'applicationId\s*=?\s*"com\.family\.missionboard"', 'applicationId "%s"' % PLAY_ID, s)
        assert n == 1, 'could not set the Play application id'
    s = s.replace('    buildTypes {', '''    signingConfigs {
        release {
            def ks = System.getenv("KEYSTORE_PATH")
            if (ks) {
                storeFile file(ks)
                storePassword System.getenv("KEYSTORE_PASSWORD")
                keyAlias System.getenv("KEY_ALIAS")
                keyPassword System.getenv("KEY_PASSWORD")
            }
        }
    }
    buildTypes {''', 1)
    s = s.replace('        release {\n            minifyEnabled true', '''        release {
            if (System.getenv("KEYSTORE_PATH")) { signingConfig signingConfigs.release }
            minifyEnabled false''', 1)
    return s


edit('android/app/build.gradle', gradle)
edit('android/app/src/main/AndroidManifest.xml', lambda s: s.replace(
    '<uses-permission android:name="android.permission.INTERNET" />',
    '''<uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
    <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />
    <uses-feature android:name="android.hardware.location.gps" android:required="false" />''').replace(
    'android:allowBackup="true"', 'android:allowBackup="false" android:usesCleartextTraffic="false"'))
if PLAY:   # Google Play handles updates, so the app must not ask to install other apps
    edit('android/app/src/main/AndroidManifest.xml', lambda s: s.replace(
        '    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n', ''))
edit('android/app/src/main/res/values/ic_launcher_background.xml', lambda s: s.replace('#FFFFFF', '#0B0D16'))

# 4. App icon (drawn here, original artwork: neon sunset, striped sun, palms, map pin) ---------
def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def grad(stops, t):
    t = max(0.0, min(1.0, t))
    for i in range(len(stops) - 1):
        t0, c0 = stops[i]
        t1, c1 = stops[i + 1]
        if t <= t1:
            return lerp(c0, c1, (t - t0) / (t1 - t0) if t1 > t0 else 0)
    return stops[-1][1]


SKY = [(0.0, (30, 8, 78)), (0.45, (122, 24, 150)), (0.75, (255, 45, 138)), (1.0, (255, 154, 60))]
SUN = [(0.0, (255, 226, 90)), (0.55, (255, 130, 80)), (1.0, (255, 45, 138))]
INK = (14, 5, 30, 255)


def bez(p0, p1, p2, n=18):
    pts = []
    for i in range(n + 1):
        t = i / n
        pts.append(((1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0],
                    (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1]))
    return pts


FAMILY = [(255, 154, 200), (143, 216, 255), (255, 211, 107), (127, 232, 181)]   # the same colours the app gives each person
DAWN = [(0.0, (58, 22, 128)), (0.5, (255, 72, 142)), (1.0, (255, 176, 72))]


def art(size, safe=1.0, rounded=False, circle=False):
    """Original family icon: a big white map pin with a family of four inside, on a warm sunrise."""
    from PIL import ImageFilter
    S = size * 4

    def T(x, y):
        return (S * (0.5 + (x - 0.5) * safe), S * (0.5 + (y - 0.5) * safe))

    im = Image.new('RGBA', (S, S), INK)
    px = ImageDraw.Draw(im)
    for y in range(S):
        px.line([(0, y), (S, y)], fill=grad(DAWN, y / S) + (255,))
    cx, cy = T(0.5, 0.43)
    pr = S * 0.255 * safe
    # soft glow behind the pin
    glow = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    for i, a in enumerate((26, 34, 46)):
        rr = pr * (2.3 - i * 0.45)
        gd.ellipse([cx - rr, cy - rr * 0.9, cx + rr, cy + rr * 1.1], fill=(255, 225, 170, a))
    im = Image.alpha_composite(im, glow.filter(ImageFilter.GaussianBlur(S * 0.02)))

    def pin(draw, ox, oy, fill):
        tip = (cx + ox, cy + oy + pr * 2.05)
        draw.ellipse([cx + ox - pr, cy + oy - pr, cx + ox + pr, cy + oy + pr], fill=fill)
        draw.polygon([(cx + ox - pr * .866, cy + oy + pr * .5), (cx + ox + pr * .866, cy + oy + pr * .5), tip], fill=fill)

    shadow = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    pin(ImageDraw.Draw(shadow), S * 0.012, S * 0.022 * safe, (40, 0, 60, 120))
    im = Image.alpha_composite(im, shadow.filter(ImageFilter.GaussianBlur(S * 0.014)))
    d = ImageDraw.Draw(im)
    pin(d, 0, 0, (255, 255, 255, 255))
    R = pr * 0.78
    # dark disc the family stands in
    disc = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    dd = ImageDraw.Draw(disc)
    for i in range(int(R)):
        t = i / R
        dd.ellipse([cx - R + i, cy - R + i, cx + R - i, cy + R - i], fill=lerp((78, 36, 150), (34, 16, 84), t) + (255,))
    fig = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    fd = ImageDraw.Draw(fig)

    def person(dx, head_dy, head_r, body_w, col):
        x = cx + dx * R
        hy = cy + head_dy * R
        hr = head_r * R
        bw = body_w * R
        top = hy + hr * 1.18
        fd.rounded_rectangle([x - bw / 2, top, x + bw / 2, cy + R * 1.2], radius=bw * 0.46, fill=col + (255,))
        fd.ellipse([x - hr, hy - hr, x + hr, hy + hr], fill=col + (255,))

    person(-0.50, -0.20, 0.19, 0.46, FAMILY[0])
    person(0.50, -0.26, 0.19, 0.46, FAMILY[3])
    person(-0.17, 0.04, 0.15, 0.34, FAMILY[1])
    person(0.17, 0.08, 0.15, 0.34, FAMILY[2])
    disc = Image.alpha_composite(disc, fig)
    mask = Image.new('L', (S, S), 0)
    ImageDraw.Draw(mask).ellipse([cx - R, cy - R, cx + R, cy + R], fill=255)
    clipped = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    clipped.paste(disc, (0, 0), mask)
    im = Image.alpha_composite(im, clipped)
    # a little heart above the pin
    hx, hy2 = T(0.5, 0.115)
    hs = S * 0.035 * safe
    d = ImageDraw.Draw(im)
    d.ellipse([hx - hs * 1.05, hy2 - hs * .95, hx + hs * .05, hy2 + hs * .15], fill=(255, 255, 255, 255))
    d.ellipse([hx - hs * .05, hy2 - hs * .95, hx + hs * 1.05, hy2 + hs * .15], fill=(255, 255, 255, 255))
    d.polygon([(hx - hs * 1.02, hy2 - hs * .1), (hx + hs * 1.02, hy2 - hs * .1), (hx, hy2 + hs * 1.15)], fill=(255, 255, 255, 255))
    im = im.resize((size, size), Image.LANCZOS)
    mk = None
    if rounded:
        mk = Image.new('L', (size, size), 0)
        ImageDraw.Draw(mk).rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * .22), fill=255)
    if circle:
        mk = Image.new('L', (size, size), 0)
        ImageDraw.Draw(mk).ellipse([0, 0, size - 1, size - 1], fill=255)
    if mk is not None:
        out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
        out.paste(im, (0, 0), mk)
        im = out
    return im


fg = {'mdpi': 108, 'hdpi': 162, 'xhdpi': 216, 'xxhdpi': 324, 'xxxhdpi': 432}
lg = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
res = 'android/app/src/main/res/'
for k in fg:
    art(fg[k], safe=.62).save('%smipmap-%s/ic_launcher_foreground.png' % (res, k))
    art(lg[k], rounded=True).save('%smipmap-%s/ic_launcher.png' % (res, k))
    art(lg[k], circle=True).save('%smipmap-%s/ic_launcher_round.png' % (res, k))


# 5. In-app updater: a small native plugin that downloads the new APK and opens Android's installer --------
pkg_dir = 'android/app/src/main/java/com/family/missionboard/'
os.makedirs(pkg_dir, exist_ok=True)
open(pkg_dir + 'MainActivity.java', 'w', encoding='utf-8').write("""package com.family.missionboard;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        %s
        super.onCreate(savedInstanceState);
    }
}
""" % ('' if PLAY else 'registerPlugin(UpdaterPlugin.class);'))
open(pkg_dir + ('UpdaterPlugin.java.unused' if PLAY else 'UpdaterPlugin.java'), 'w', encoding='utf-8').write("""package com.family.missionboard;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

@CapacitorPlugin(name = "Updater")
public class UpdaterPlugin extends Plugin {

    @PluginMethod
    public void install(final PluginCall call) {
        final String address = call.getString("url");
        if (address == null || !address.startsWith("https://github.com/") || !address.contains("/releases/download/")) {
            call.reject("Bad update address");
            return;
        }
        if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
            Intent s = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
            s.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(s);
            call.reject("NEEDS_PERMISSION");
            return;
        }
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    HttpURLConnection c = (HttpURLConnection) new URL(address).openConnection();
                    c.setInstanceFollowRedirects(true);
                    c.setConnectTimeout(20000);
                    c.setReadTimeout(30000);
                    int code = c.getResponseCode();
                    if (code != 200) {
                        call.reject("Download failed (HTTP " + code + ")");
                        return;
                    }
                    long total = c.getContentLengthLong();
                    File f = new File(getContext().getCacheDir(), "update.apk");
                    InputStream in = c.getInputStream();
                    FileOutputStream out = new FileOutputStream(f);
                    byte[] buf = new byte[65536];
                    long done = 0;
                    int last = -1;
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        done += n;
                        if (total > 0) {
                            int pct = (int) (done * 100 / total);
                            if (pct != last) {
                                last = pct;
                                JSObject o = new JSObject();
                                o.put("pct", pct);
                                notifyListeners("progress", o);
                            }
                        }
                    }
                    out.close();
                    in.close();
                    Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
                    Intent i = new Intent(Intent.ACTION_VIEW);
                    i.setDataAndType(uri, "application/vnd.android.package-archive");
                    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(i);
                    call.resolve();
                } catch (Exception e) {
                    call.reject("Update failed: " + e.getMessage());
                }
            }
        }).start();
    }
}
""")
# make sure the installer can read files from the app cache
open('android/app/src/main/res/xml/file_paths.xml', 'w', encoding='utf-8').write("""<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <external-path name="my_images" path="." />
    <cache-path name="my_cache_images" path="." />
    <files-path name="my_files" path="." />
</paths>
""")

# 6. Web version for iPhone: the same app as a home-screen web app, published on GitHub Pages ------------
shutil.rmtree('web', ignore_errors=True)
shutil.copytree('www', 'web')
shutil.copy('privacy.html', 'web/privacy.html')   # the public privacy policy page (needed for Google Play)
shutil.copy('child-safety.html', 'web/child-safety.html')   # the public child safety standards page (needed for Google Play)
ver_js = open('web/version.js', encoding='utf-8').read().rstrip()
# the web page is always the latest version, so it has no in-app updater
open('web/version.js', 'w', encoding='utf-8').write(ver_js + '\nwindow.MB_BUILD.web = true;\n')
art(180).save('web/apple-touch-icon.png')
art(192).save('web/icon-192.png')
art(512).save('web/icon-512.png')
open('web/manifest.webmanifest', 'w', encoding='utf-8').write("""{
  "name": "FamNeedMe",
  "short_name": "FamNeedMe",
  "start_url": "./",
  "scope": "./",
  "display": "standalone",
  "orientation": "portrait",
  "background_color": "#0B0D16",
  "theme_color": "#12162b",
  "icons": [
    { "src": "icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "icon-512.png", "sizes": "512x512", "type": "image/png" }
  ]
}
""")
head_tags = """<meta name="theme-color" content="#12162b">
<link rel="manifest" href="manifest.webmanifest">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="icon" href="icon-192.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="FamNeedMe">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">"""
html = open('web/index.html', encoding='utf-8').read()
assert '<meta name="theme-color" content="#12162b">' in html
# the web version is plain files, so it can take a strict content security policy (the Android app keeps the lighter one)
_csp_old = "content=\"connect-src 'self'"
assert _csp_old in html
html = html.replace(_csp_old, "content=\"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://basemaps.cartocdn.com https://tile.openstreetmap.org; font-src 'self'; manifest-src 'self'; connect-src 'self'", 1)
open('web/index.html', 'w', encoding='utf-8').write(html.replace('<meta name="theme-color" content="#12162b">', head_tags, 1))

print('prepare.py finished OK')
