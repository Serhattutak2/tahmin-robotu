# Canlı Tahmin Asistanı — iPhone (Safari eklentisi)

Bu dal (`safari-eklenti`), Chrome eklentisini iPhone Safari eklentisine çevirip TestFlight'a gönderir.

- `extension/` — eklentinin kendisi (Safari uyumlu)
- `tools/prepare.py` — Xcode projesine simge, Türkçe ad, şifreleme beyanı ekler
- `tools/asc.py` — App Store Connect: paket kimlikleri, test grubu, durum
- `.github/workflows/safari.yml` — her push'ta imzasız derleme; commit mesajında `[testflight]` varsa TestFlight'a yükler

Paket kimliği: `com.serhattutak.canlitahmin` (eklenti: `com.serhattutak.canlitahmin.Extension`)
Gerekli gizli anahtarlar: `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8`, `IOS_TEAM_ID`
