"""Builds the Android project from the flat files in this repo. Run by the GitHub workflow.
Nothing here needs to be run by hand."""
import math, os, re, shutil, subprocess
from PIL import Image, ImageDraw


def sh(*a):
    print('+', ' '.join(a), flush=True)
    subprocess.run(a, check=True)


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
    <uses-feature android:name="android.hardware.location.gps" android:required="false" />'''))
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


def art(size, safe=1.0, rounded=False, circle=False):
    S = size * 4

    def T(x, y):
        return (S * (0.5 + (x - 0.5) * safe), S * (0.5 + (y - 0.5) * safe))

    hy = T(0, 0.74)[1]
    im = Image.new('RGBA', (S, S), INK)
    px = ImageDraw.Draw(im)
    for y in range(S):
        if y < hy:
            px.line([(0, y), (S, y)], fill=grad(SKY, y / hy) + (255,))
    # sun with retro slits
    cx, cy = T(0.5, 0.5)
    r = S * 0.2 * safe
    sun = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    sd = ImageDraw.Draw(sun)
    for y in range(int(cy - r), int(cy + r) + 1):
        dy = y - cy
        if abs(dy) > r:
            continue
        hw = (r * r - dy * dy) ** 0.5
        sd.line([(cx - hw, y), (cx + hw, y)], fill=grad(SUN, (y - (cy - r)) / (2 * r)) + (255,))
    for k in range(4):
        y0 = cy + r * (0.12 + k * 0.2)
        sd.rectangle([0, y0, S, y0 + r * (0.03 + k * 0.025)], fill=(0, 0, 0, 0))
    glow = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    for i, a in enumerate((30, 45, 70)):
        rr = r * (1.6 - i * 0.2)
        gd.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=(255, 80, 150, a))
    im = Image.alpha_composite(im, glow)
    im = Image.alpha_composite(im, sun)
    d = ImageDraw.Draw(im)
    # ground + neon horizon + water stripes
    d.rectangle([0, hy, S, S], fill=INK)
    d.rectangle([0, hy, S, hy + S * 0.008 * safe + 2], fill=(255, 90, 170, 255))
    for k in range(5):
        y = hy + S * safe * (0.035 + k * 0.03)
        w = S * safe * (0.34 - k * 0.05)
        d.rectangle([cx - w, y, cx + w, y + S * safe * (0.007 + k * 0.002)], fill=(255, 120, 150, 230 - k * 35))

    def palm(bx, by, tx, ty, lean, scale):
        # trunk
        mid = ((bx + tx) / 2 + lean, (by + ty) / 2)
        pts = bez(T(bx, by), T(*mid), T(tx, ty))
        for i in range(len(pts) - 1):
            w = S * safe * scale * (0.026 - 0.012 * i / len(pts))
            d.line([pts[i], pts[i + 1]], fill=INK, width=max(2, int(w)))
        top = T(tx, ty)
        # fronds: quadratic curves drooping from the crown
        for ang, ln in ((-170, .17), (-140, .2), (-105, .17), (-70, .17), (-38, .2), (-8, .17), (-155, .12), (-25, .12)):
            a = math.radians(ang)
            ex = top[0] + math.cos(a) * S * safe * scale * ln * 1.3
            ey = top[1] + math.sin(a) * S * safe * scale * ln * 0.55 + S * safe * scale * ln * 0.55
            ctrl = (top[0] + math.cos(a) * S * safe * scale * ln * 0.7, top[1] + math.sin(a) * S * safe * scale * ln * 1.2 - S * safe * scale * 0.03)
            fp = bez(top, ctrl, (ex, ey), 14)
            for i in range(len(fp) - 1):
                w = S * safe * scale * 0.018 * (1 - i / len(fp)) + 2
                d.line([fp[i], fp[i + 1]], fill=INK, width=int(w))
        d.ellipse([top[0] - S * .012 * safe, top[1] - S * .012 * safe, top[0] + S * .012 * safe, top[1] + S * .012 * safe], fill=INK)

    palm(0.17, 0.86, 0.27, 0.4, -0.05, 1.0)
    palm(0.86, 0.86, 0.76, 0.5, 0.04, 0.8)
    # map pin in front of the sun
    pr = S * 0.062 * safe
    pcx, pcy = T(0.5, 0.45)
    d.polygon([(pcx - pr * .9, pcy + pr * .5), (pcx + pr * .9, pcy + pr * .5), (pcx, pcy + pr * 2.5)], fill=INK)
    d.ellipse([pcx - pr, pcy - pr, pcx + pr, pcy + pr], fill=INK)
    ri = pr * .42
    d.ellipse([pcx - ri, pcy - ri, pcx + ri, pcy + ri], fill=(0, 229, 255, 255))
    im = im.resize((size, size), Image.LANCZOS)
    mask = None
    if rounded:
        mask = Image.new('L', (size, size), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * .22), fill=255)
    if circle:
        mask = Image.new('L', (size, size), 0)
        ImageDraw.Draw(mask).ellipse([0, 0, size - 1, size - 1], fill=255)
    if mask is not None:
        out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
        out.paste(im, (0, 0), mask)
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
        registerPlugin(UpdaterPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
""")
open(pkg_dir + 'UpdaterPlugin.java', 'w', encoding='utf-8').write("""package com.family.missionboard;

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
        if (address == null || !address.startsWith("https://")) {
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
ver_js = open('web/version.js', encoding='utf-8').read().rstrip()
# the web page is always the latest version, so it has no in-app updater
open('web/version.js', 'w', encoding='utf-8').write(ver_js + '\nwindow.MB_BUILD.web = true;\n')
art(180).save('web/apple-touch-icon.png')
art(192).save('web/icon-192.png')
art(512).save('web/icon-512.png')
open('web/manifest.webmanifest', 'w', encoding='utf-8').write("""{
  "name": "SASANEEPRA",
  "short_name": "SASANEEPRA",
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
<meta name="apple-mobile-web-app-title" content="SASANEEPRA">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">"""
html = open('web/index.html', encoding='utf-8').read()
assert '<meta name="theme-color" content="#12162b">' in html
open('web/index.html', 'w', encoding='utf-8').write(html.replace('<meta name="theme-color" content="#12162b">', head_tags, 1))

print('prepare.py finished OK')
