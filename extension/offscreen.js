/* TVX Companion: find this Chromebook's network addresses
   Opened briefly by background.js (PHONE ADDRESS). A WebRTC connection that
   goes nowhere lists the device's own addresses as ICE candidates; in an
   extension page Chrome shows the real ones. Nothing is sent anywhere: no
   STUN server, no peer, and the connection is closed straight away. */
(() => {
  const found = [];
  let sent = false;
  const finish = () => {
    if (sent) return;
    sent = true;
    try { pc.close(); } catch {}
    chrome.runtime.sendMessage({ lanAddresses: found }).catch(() => {});
  };
  const pc = new RTCPeerConnection({ iceServers: [] });
  pc.createDataChannel('tvx');
  pc.onicecandidate = (e) => {
    if (!e.candidate) { finish(); return; }
    const parts = e.candidate.candidate.split(' ');   // "candidate:… udp 2122260223 192.168.1.20 54321 typ host"
    if (parts[4]) found.push(parts[4]);
  };
  pc.createOffer().then((offer) => pc.setLocalDescription(offer)).catch(finish);
  setTimeout(finish, 4000);
})();
