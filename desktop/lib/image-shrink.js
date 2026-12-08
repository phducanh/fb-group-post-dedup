'use strict';

// Thu nhỏ ảnh trước khi gửi cho Gemini: đủ để nhận ra món mà yêu cầu nhẹ, gửi kịp trên mạng tải lên chậm.
const MAX_EDGE = 512;
const JPEG_QUALITY = 80;

/**
 * nativeImage của Electron -> hàm { mimeType, data (base64) } => ảnh JPEG nhỏ hơn. Giữ nguyên ảnh khi không
 * đọc được (nativeImage chỉ đọc JPEG/PNG) hoặc bản thu nhỏ không nhẹ hơn.
 */
function createImageShrinker(nativeImage, { maxEdge = MAX_EDGE, quality = JPEG_QUALITY } = {}) {
  return (image) => {
    const source = nativeImage.createFromBuffer(Buffer.from(image.data, 'base64'));
    if (source.isEmpty()) return image;
    const { width, height } = source.getSize();
    const isLarge = Math.max(width, height) > maxEdge;
    const resized = isLarge ? source.resize(width >= height ? { width: maxEdge } : { height: maxEdge }) : source;
    const data = resized.toJPEG(quality).toString('base64');
    return data.length < image.data.length ? { mimeType: 'image/jpeg', data } : image;
  };
}

module.exports = { createImageShrinker, MAX_EDGE };
