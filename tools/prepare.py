#!/usr/bin/env python3
# safari-web-extension-converter çıktısını App Store/TestFlight'a uygun hale getirir:
# 1024 uygulama simgesi, Türkçe ad, şifreleme beyanı, Türkçe açılış ekranı.
import os, sys, json, glob, plistlib, shutil, re
root = sys.argv[1]; icon = sys.argv[2]
n = 0
for d in glob.glob(os.path.join(root, '**', 'AppIcon.appiconset'), recursive=True):
    for f in glob.glob(os.path.join(d, '*.png')): os.remove(f)
    shutil.copy(icon, os.path.join(d, 'icon-1024.png'))
    json.dump({"images": [{"filename": "icon-1024.png", "idiom": "universal", "platform": "ios", "size": "1024x1024"}], "info": {"author": "xcode", "version": 1}},
              open(os.path.join(d, 'Contents.json'), 'w'), indent=2)
    n += 1; print('simge:', d)
if not n: print('UYARI: AppIcon.appiconset bulunamadı')
for p in glob.glob(os.path.join(root, '**', 'Info.plist'), recursive=True):
    if '/build/' in p: continue
    try: d = plistlib.load(open(p, 'rb'))
    except Exception: continue
    ext = 'NSExtension' in d
    d['CFBundleDisplayName'] = 'Canlı Tahmin' if not ext else 'Canlı Tahmin Asistanı'
    if not ext:
        d['ITSAppUsesNonExemptEncryption'] = False
        d['LSApplicationCategoryType'] = 'public.app-category.sports'
    plistlib.dump(d, open(p, 'wb')); print('plist:', p, '(eklenti)' if ext else '(uygulama)')
# paket kimliklerini sabitle (eklenti, uygulama kimliğiyle başlamalı)
for pb in glob.glob(os.path.join(root, '**', 'project.pbxproj'), recursive=True):
    t = open(pb, encoding='utf-8').read()
    print('önceki kimlikler:', sorted(set(re.findall(r'PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);', t))))
    t = re.sub(r'PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);', lambda m: 'PRODUCT_BUNDLE_IDENTIFIER = ' + ('com.serhattutak.canlitahmin.Extension' if 'xtension' in m.group(1) else 'com.serhattutak.canlitahmin') + ';', t)
    open(pb, 'w', encoding='utf-8').write(t)
    print('yeni kimlikler:', sorted(set(re.findall(r'PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);', t))))
TR = """<p>Canlı Tahmin Asistanı bir Safari eklentisidir.</p>
<p><b>Açmak için:</b> Ayarlar › Uygulamalar › Safari › Uzantılar › <b>Canlı Tahmin Asistanı</b> → Aç. "Tüm Web Siteleri" için <b>İzin Ver</b> seç.</p>
<p>Sonra Safari'de <b>sofascore.com/tr</b> adresinde bir maç aç: tahmin kutusu sağ altta çıkar.</p>"""
for p in glob.glob(os.path.join(root, '**', 'Main.html'), recursive=True):
    s = open(p, encoding='utf-8').read()
    s2 = re.sub(r'<p class="platform-ios">.*?</p>', lambda m: '<div class="platform-ios">' + TR + '</div>', s, flags=re.S)
    if s2 == s: s2 = re.sub(r'<body>(.*?)</body>', '<body>' + TR + '</body>', s, flags=re.S)
    open(p, 'w', encoding='utf-8').write(s2); print('açılış ekranı:', p)
