(function (root) {
  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('无法读取图片'));
        img.src = reader.result;
      };
      reader.onerror = () => reject(new Error('文件读取失败'));
      reader.readAsDataURL(file);
    });
  }

  function contrastStretch(imageData) {
    const src = imageData.data;
    const pixels = imageData.width * imageData.height;
    const gray = new Uint8Array(pixels);
    let minVal = 255;
    let maxVal = 0;

    for (let i = 0; i < pixels; i += 1) {
      const p = i * 4;
      const lum = Math.round(0.299 * src[p] + 0.587 * src[p + 1] + 0.114 * src[p + 2]);
      gray[i] = lum;
      if (lum < minVal) minVal = lum;
      if (lum > maxVal) maxVal = lum;
    }

    const range = Math.max(1, maxVal - minVal);
    const out = new Uint8ClampedArray(pixels * 4);
    for (let i = 0; i < pixels; i += 1) {
      const stretched = Math.max(0, Math.min(255, Math.round(((gray[i] - minVal) * 255) / range)));
      const p = i * 4;
      out[p] = stretched;
      out[p + 1] = stretched;
      out[p + 2] = stretched;
      out[p + 3] = 255;
    }
    return { data: out, width: imageData.width, height: imageData.height };
  }

  function tryDecodeCanvas(canvas, ctx, img, sx, sy, sw, sh, maxDim) {
    const longSide = Math.max(sw, sh);
    const scale = longSide > maxDim ? maxDim / longSide : 1;
    const w = Math.max(1, Math.round(sw * scale));
    const h = Math.max(1, Math.round(sh * scale));
    canvas.width = w;
    canvas.height = h;
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);

    const imageData = ctx.getImageData(0, 0, w, h);
    let hit = root.jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });
    if (hit && hit.data) return hit.data.trim();

    const stretched = contrastStretch(imageData);
    hit = root.jsQR(stretched.data, stretched.width, stretched.height, { inversionAttempts: 'attemptBoth' });
    return hit && hit.data ? hit.data.trim() : '';
  }

  function makeFallbackThumb(canvas, ctx, img, maxDim = 480) {
    const longSide = Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height);
    const scale = longSide > maxDim ? maxDim / longSide : 1;
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    canvas.width = Math.max(1, Math.round(iw * scale));
    canvas.height = Math.max(1, Math.round(ih * scale));
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.8);
  }

  async function decodeSingleFile(file) {
    if (typeof root.jsQR !== 'function') {
      throw new Error('二维码解码库未加载');
    }
    const img = await loadImageFromFile(file);
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    let qrContent = '';
    const maxDims = [1000, 720, 480];
    for (const dim of maxDims) {
      qrContent = tryDecodeCanvas(canvas, ctx, img, 0, 0, iw, ih, dim);
      if (qrContent) break;
    }

    if (!qrContent) {
      const crops = [
        [0.15, 0.7],
        [0.2, 0.6],
        [0.1, 0.8]
      ];
      for (const [startRatio, sizeRatio] of crops) {
        const sx = Math.floor(iw * startRatio);
        const sy = Math.floor(ih * startRatio);
        const sw = Math.max(1, Math.min(iw - sx, Math.floor(iw * sizeRatio)));
        const sh = Math.max(1, Math.min(ih - sy, Math.floor(ih * sizeRatio)));
        for (const dim of [900, 600]) {
          qrContent = tryDecodeCanvas(canvas, ctx, img, sx, sy, sw, sh, dim);
          if (qrContent) break;
        }
        if (qrContent) break;
      }
    }

    if (qrContent) {
      return { decoded: true, qrContent, fileName: file.name || '', fallbackImage: makeFallbackThumb(canvas, ctx, img, 720) };
    }

    return {
      decoded: false,
      qrContent: '',
      fileName: file.name || '',
      fallbackImage: makeFallbackThumb(canvas, ctx, img, 480)
    };
  }

  async function decodeFileList(fileList, onProgress) {
    const files = Array.from(fileList || []).slice(0, 12);
    const results = [];
    for (const file of files) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      try {
        results.push(await decodeSingleFile(file));
      } catch (err) {
        results.push({
          decoded: false,
          qrContent: '',
          fileName: file.name || '',
          fallbackImage: '',
          error: (err && err.message) || '图片解析失败'
        });
      }
      if (typeof onProgress === 'function') onProgress(results.length, files.length);
    }
    return results;
  }

  root.ParkQrBatch = {
    decodeSingleFile,
    decodeFileList
  };
})(typeof window !== 'undefined' ? window : globalThis);
