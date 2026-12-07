/**
 * A scan box: type or use a barcode scanner (Enter), or tap Camera to read a QR / barcode with the
 * phone's camera. The camera uses the browser's BarcodeDetector (Chrome on Android, Windows, ChromeOS);
 * where it is missing (e.g. Safari on iPhone/iPad) the box still works by typing.
 */
import { useEffect, useRef, useState } from 'react';

type Detector = { detect(source: HTMLVideoElement): Promise<Array<{ rawValue: string }>> };
type DetectorClass = new (options?: { formats?: string[] }) => Detector;
const detectorClass = (): DetectorClass | undefined => (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;

export function Scanner({ placeholder, onCode, autoFocus }: { placeholder: string; onCode: (code: string) => void; autoFocus?: boolean }) {
  const [text, setText] = useState('');
  const [camera, setCamera] = useState(false);
  const [problem, setProblem] = useState('');
  const send = (code: string) => { const value = code.trim(); if (value) onCode(value); setText(''); };
  return (
    <div className="scanner">
      <div className="search-row">
        <input className="input" autoFocus={autoFocus} value={text} placeholder={placeholder} onChange={event => setText(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') send(text); }} />
        <button className="btn" onClick={() => send(text)}>Go</button>
        <button className="btn primary" onClick={() => {
          if (!detectorClass()) return setProblem("This device's browser can't read codes with the camera. Type the code or use a scanner.");
          setProblem(''); setCamera(open => !open);
        }}>{camera ? 'Stop camera' : 'Camera'}</button>
      </div>
      {problem && <p className="muted">{problem}</p>}
      {camera && <CameraReader onCode={code => { setCamera(false); send(code); }} onFail={message => { setCamera(false); setProblem(message); }} />}
    </div>
  );
}

function CameraReader({ onCode, onFail }: { onCode: (code: string) => void; onFail: (message: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    let stream: MediaStream | undefined;
    let stopped = false;
    const Detector = detectorClass();
    if (!Detector) return;
    const detector = new Detector({ formats: ['qr_code', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39'] });
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (stopped || !video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        while (!stopped) {
          const found = await detector.detect(video.current).catch(() => []);
          if (found[0]?.rawValue) { onCode(found[0].rawValue); return; }
          await new Promise(resolve => setTimeout(resolve, 250));
        }
      } catch {
        if (!stopped) onFail('The camera could not start. Allow camera access, or type the code.');
      }
    })();
    return () => { stopped = true; stream?.getTracks().forEach(track => track.stop()); };
  }, []);
  return <video ref={video} className="scanner-video" muted playsInline style={{ width: '100%', maxHeight: 320, borderRadius: 12, background: '#000' }} />;
}
