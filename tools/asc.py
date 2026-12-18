#!/usr/bin/env python3
# Canlı Tahmin (Safari eklentisi) — App Store Connect işlemleri (API anahtarıyla).
# Kullanım: python3 tools/asc.py hazirlik | tfgrup | durum
#   hazirlik : uygulama + eklenti paket kimliklerini kaydeder, App Store Connect kaydını kontrol eder
#   tfgrup   : iç TestFlight grubunu kurar, hesap kullanıcılarını testçi yapar
#   durum    : son build'lerin durumunu yazar
# Ortam: KID, ISS, P8
import os, sys, time, json, urllib.request, urllib.error
import jwt

BUNDLE = "com.serhattutak.canlitahmin"
EXT = BUNDLE + ".Extension"
KID = "".join(c for c in os.environ.get("KID", "") if c.isalnum())
ISS = "".join(c for c in os.environ.get("ISS", "") if c.isalnum() or c == "-")
P8 = "\n".join(l.strip() for l in os.environ.get("P8", "").replace("\r", "").split("\n") if l.strip()) + "\n"
BASE = "https://api.appstoreconnect.apple.com"

def token():
    now = int(time.time())
    return jwt.encode({"iss": ISS, "iat": now, "exp": now + 1000, "aud": "appstoreconnect-v1"}, P8, algorithm="ES256", headers={"kid": KID, "typ": "JWT"})

def api(method, path, body=None):
    url = path if path.startswith("http") else BASE + path
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Authorization", "Bearer " + token()); req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=90) as r:
            t = r.read().decode(); return r.status, (json.loads(t) if t.strip() else {})
    except urllib.error.HTTPError as e:
        t = e.read().decode()
        try: j = json.loads(t)
        except Exception: j = {"raw": t[:1500]}
        return e.code, j

def err(r):
    try: return "; ".join((e.get("title", "") + ": " + e.get("detail", "")) for e in r.get("errors", [])) or json.dumps(r)[:800]
    except Exception: return json.dumps(r)[:800]

def find_app():
    st, r = api("GET", f"/v1/apps?filter[bundleId]={BUNDLE}&limit=1")
    return r["data"][0] if st == 200 and r.get("data") else None

def hazirlik():
    st, r = api("GET", f"/v1/bundleIds?filter[identifier]={BUNDLE}&limit=5")
    if st != 200: print("HATA: API anahtarı çalışmadı ->", err(r)); sys.exit(1)
    for bid, nm in ((BUNDLE, "Canli Tahmin"), (EXT, "Canli Tahmin Extension")):
        st, r = api("GET", f"/v1/bundleIds?filter[identifier]={bid}&limit=5")
        if any(b["attributes"]["identifier"] == bid for b in r.get("data", [])): print("  ✓ paket kimliği kayıtlı:", bid); continue
        st, r = api("POST", "/v1/bundleIds", {"data": {"type": "bundleIds", "attributes": {"identifier": bid, "name": nm, "platform": "IOS"}}})
        print(("  ✓ kaydedildi: " if st in (200, 201) else "  ✗ kaydedilemedi: ") + bid + ("" if st in (200, 201) else " -> " + err(r)))
    a = find_app()
    print("APP_STORE_CONNECT_KAYDI:", ("VAR (" + a["attributes"]["name"] + ")") if a else "YOK — App Store Connect > Uygulamalar > + > Yeni Uygulama ile oluşturulmalı (paket kimliği: " + BUNDLE + ")")
    return bool(a)

def tfgrup():
    a = find_app()
    if not a: print("Uygulama kaydı yok, test grubu kurulamadı"); return
    app_id = a["id"]
    st, r = api("GET", f"/v1/apps/{app_id}/betaGroups?limit=20")
    grp = next((g for g in r.get("data", []) if g["attributes"].get("isInternalGroup")), None)
    if not grp:
        st, r = api("POST", "/v1/betaGroups", {"data": {"type": "betaGroups", "attributes": {"name": "Ekip", "isInternalGroup": True, "hasAccessToAllBuilds": True},
            "relationships": {"app": {"data": {"type": "apps", "id": app_id}}}}})
        if st not in (200, 201): print("İç test grubu oluşturulamadı ->", err(r)); return
        grp = r["data"]
    print("İç test grubu:", grp["attributes"]["name"])
    st, r = api("GET", "/v1/users?limit=20"); users = r.get("data", [])
    st, r = api("GET", f"/v1/betaGroups/{grp['id']}/betaTesters?limit=50")
    have = {t["attributes"].get("email", "").lower() for t in r.get("data", [])}
    for u in users:
        at = u["attributes"]; mail = (at.get("username") or "").lower()
        if not mail or mail in have: print("  ✓ zaten testçi"); continue
        st, r = api("POST", "/v1/betaTesters", {"data": {"type": "betaTesters", "attributes": {"email": mail, "firstName": at.get("firstName", ""), "lastName": at.get("lastName", "")},
            "relationships": {"betaGroups": {"data": [{"type": "betaGroups", "id": grp["id"]}]}}}})
        print(("  ✓ testçi eklendi" if st in (200, 201) else "  ✗ testçi eklenemedi -> " + err(r)))

def durum():
    a = find_app()
    if not a: print("Uygulama kaydı yok"); return
    st, r = api("GET", f"/v1/builds?filter[app]={a['id']}&sort=-uploadedDate&limit=5")
    for b in r.get("data", []):
        at = b["attributes"]; print("  build", at.get("version"), at.get("processingState"), at.get("uploadedDate"))

if __name__ == "__main__":
    {"hazirlik": hazirlik, "tfgrup": tfgrup, "durum": durum}[sys.argv[1]]()
