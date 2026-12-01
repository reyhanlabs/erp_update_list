/**
 * Attachment helpers shared by Create Issue and the status popup (v5.10.0)
 */
const MAX_FILE = 3 * 1024 * 1024;      // server limit per file (base64 must fit Vercel's 4.5 MB body)

function fmtSize(n){ return n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`; }

async function shrinkImage(file){
  // big screenshots/photos → JPEG, max 2000px, so they fit the 3 MB limit
  if(!/^image\/(png|jpe?g|webp|bmp)$/i.test(file.type) || file.size <= MAX_FILE) return file;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    let scale = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
    for(let q = 0.85; q >= 0.5; q -= 0.1){
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
      const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', q));
      if(blob && blob.size <= MAX_FILE) return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
      scale *= 0.85;
    }
  } catch(_){ /* keep original */ } finally { URL.revokeObjectURL(url); }
  return file;
}

function fileToBase64(file){
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1] || '');
    r.onerror = () => rej(new Error('Could not read ' + file.name));
    r.readAsDataURL(file);
  });
}

export { MAX_FILE, fileToBase64, fmtSize, shrinkImage };
