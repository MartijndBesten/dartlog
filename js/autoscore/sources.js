// OKKIE. AutoScore — beeldbronnen. Elke bron levert iets wat op een canvas getekend kan worden (video-element,
// VideoFrame) en de afmetingen. Nieuwe cameramerken komen er als extra bron bij; de herkenning merkt daar niets van.
//
// - toestel: camera van telefoon, tablet of laptop (getUserMedia). Werkt in de PWA en in de apps.
// - brug:    IP-camera (RTSP) via de camerabrug op het thuisnetwerk (tools/camerabrug). Zie bridge-client.js.

export async function listDeviceCameras() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter(d => d.kind === 'videoinput').map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` }));
}

// Camera van dit toestel. Vraagt het scherpste beeld tot 1920 breed (meer helpt de herkenning niet, en kost
// rekentijd); op een telefoon standaard de camera aan de achterkant.
export async function openDeviceCamera({ deviceId = '', width = 1920, height = 1080 } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Deze browser geeft geen toegang tot de camera.');
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.setAttribute('playsinline', '');
  // Sommige browsers (Safari, headless Chromium) leveren pas beelden als de video in het document staat.
  video.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
  video.setAttribute('aria-hidden', 'true');
  document.body.append(video);
  const constraints = { audio: false, video: { width: { ideal: width }, height: { ideal: height }, ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } }) } };
  const stream = await navigator.mediaDevices.getUserMedia(constraints);
  video.srcObject = stream;
  await video.play();
  await new Promise(r => (video.videoWidth ? r() : video.addEventListener('loadedmetadata', r, { once: true })));
  const track = stream.getVideoTracks()[0];
  // Eén teller per nieuw camerabeeld. Het scherm tekent tot 60× per seconde, de camera levert er 10–30: zonder deze
  // teller ziet de herkenning hetzelfde beeld meerdere keren en lijkt een snelle hand even 'stil'.
  let frames = 0, rvfc = typeof video.requestVideoFrameCallback === 'function';
  const tick = (_, meta) => { frames = meta?.presentedFrames ?? frames + 1; video.requestVideoFrameCallback(tick); };
  if (rvfc) video.requestVideoFrameCallback(tick);
  return {
    kind: 'toestel',
    label: track?.label || 'Camera',
    deviceId: track?.getSettings?.().deviceId || deviceId,
    get width() { return video.videoWidth; },
    get height() { return video.videoHeight; },
    drawable() { return video.readyState >= 2 ? video : null; },
    // Zelfde beeld als vorige keer? (dan hoeft de herkenning niets te doen)
    frameId() { return rvfc ? frames : video.currentTime; },
    stop() { stream.getTracks().forEach(t => t.stop()); video.srcObject = null; video.remove(); },
    get live() { return track?.readyState === 'live'; },
  };
}
