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
    <uses-feature android:name="android.hardware.location.gps" android:required="false" />'''))
edit('android/app/src/main/res/values/ic_launcher_background.xml', lambda s: s.replace('#FFFFFF', '#0B0D16'))

# 4. App icon (drawn here, original artwork) --------------------------------------------------
BG = (11, 13, 22)


def pin(size, safe=1.0, bg=None, rounded=False):
    S = size * 4
    im = Image.new('RGBA', (S, S), bg + (255,) if bg else (0, 0, 0, 0))
    cx, r, cy = S / 2, S * 0.2 * safe, S * 0.42
    for i, a in enumerate((45, 70, 100)):
        rr = r * (1.55 - i * 0.18)
        g = Image.new('RGBA', (S, S), (0, 0, 0, 0))
        ImageDraw.Draw(g).ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=(255, 45, 120, a))
        im = Image.alpha_composite(im, g)
    d = ImageDraw.Draw(im)
    d.polygon([(cx - r * .92, cy + r * .45), (cx + r * .92, cy + r * .45), (cx, cy + r * 2.35)], fill=(255, 214, 10, 255))
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(255, 214, 10, 255))
    ri = r * .45
    d.ellipse([cx - ri, cy - ri, cx + ri, cy + ri], fill=BG + (255,))
    pts = []
    for k in range(10):
        ang = -math.pi / 2 + k * math.pi / 5
        rad = ri * .85 if k % 2 == 0 else ri * .36
        pts.append((cx + rad * math.cos(ang), cy + rad * math.sin(ang)))
    d.polygon(pts, fill=(0, 229, 255, 255))
    im = im.resize((size, size), Image.LANCZOS)
    if rounded:
        m = Image.new('L', (size, size), 0)
        ImageDraw.Draw(m).rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * .22), fill=255)
        out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
        out.paste(im, (0, 0), m)
        im = out
    return im


def circ(im):
    s = im.size[0]
    m = Image.new('L', (s, s), 0)
    ImageDraw.Draw(m).ellipse([0, 0, s - 1, s - 1], fill=255)
    o = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    o.paste(im, (0, 0), m)
    return o


fg = {'mdpi': 108, 'hdpi': 162, 'xhdpi': 216, 'xxhdpi': 324, 'xxxhdpi': 432}
lg = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
res = 'android/app/src/main/res/'
for k in fg:
    pin(fg[k], safe=.78).save('%smipmap-%s/ic_launcher_foreground.png' % (res, k))
    pin(lg[k], bg=BG, rounded=True).save('%smipmap-%s/ic_launcher.png' % (res, k))
    circ(pin(lg[k], bg=BG)).save('%smipmap-%s/ic_launcher_round.png' % (res, k))
print('prepare.py finished OK')
