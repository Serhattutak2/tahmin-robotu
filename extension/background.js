// Sadece simge rozeti: içerik betiği "değerli tahmin sayısı"nı gönderir
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === 'badge' && sender.tab) {
    try { chrome.action.setBadgeText({ tabId: sender.tab.id, text: msg.text || '' }); } catch (e) {}
    try { chrome.action.setBadgeBackgroundColor({ tabId: sender.tab.id, color: '#16a34a' }); } catch (e) {}
  }
});
